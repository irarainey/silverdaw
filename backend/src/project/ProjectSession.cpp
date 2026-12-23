#include "ProjectSession.h"

#include "AudioEngine.h"
#include "BeatRepeatCommands.h"
#include "DecodedCache.h"
#include "EnginePlaybackPath.h"
#include "LibraryAnalysis.h"
#include "Log.h"
#include "ProjectFile.h"
#include "ProjectPerformanceTrace.h"
#include "ProjectSettingsCommands.h"
#include "ProjectState.h"
#include "SharedFx.h"

#include <algorithm>
#include <atomic>
#include <optional>
#include <unordered_map>
#include <vector>
#include <windows.h>

namespace silverdaw
{

juce::StringArray collectClipIds(const silverdaw::ProjectState& projectState)
{
    juce::StringArray ids;
    const auto& root = projectState.getTree();
    for (int t = 0; t < root.getNumChildren(); ++t)
    {
        const auto track = root.getChild(t);
        for (int c = 0; c < track.getNumChildren(); ++c)
        {
            const auto clip = track.getChild(c);
            if (clip.hasType(juce::Identifier{"CLIP"}))
            {
                ids.add(clip.getProperty("id").toString());
            }
        }
    }
    return ids;
}

namespace
{
// Apply a clip's non-structural effect state (warp, envelope, reverse, brake, backspin) to the
// engine from its ValueTree. Applied UNCONDITIONALLY — a disabled/empty value is pushed too — so
// this is correct both when replaying onto a freshly added clip (rebuild) and when reconciling an
// already-attached clip after undo/redo (where a reverted effect must actually be turned off in
// the engine, not just skipped).
void applyClipEffectsToEngine(silverdaw::AudioEngine& engine, silverdaw::ProjectState& projectState,
                              const juce::ValueTree& clip)
{
    const juce::String clipId = clip.getProperty("id").toString();
    if (clipId.isEmpty()) return;

    const bool warpEnabled = static_cast<bool>(clip.getProperty("warpEnabled", false));
    if (warpEnabled)
    {
        const auto warpMode = clip.getProperty("warpMode", "rhythmic").toString();
        std::optional<double> tempoRatio;
        if (clip.hasProperty("tempoRatio"))
            tempoRatio = static_cast<double>(clip.getProperty("tempoRatio", 1.0));
        else
        {
            // No pin: follow project BPM against source BPM.
            const auto warpLibraryItemId = clip.getProperty("libraryItemId", {}).toString();
            const double sourceBpm = projectState.getLibraryItemBpm(warpLibraryItemId);
            const double projectBpm = projectState.getBpm();
            if (sourceBpm > 0.0 && projectBpm > 0.0) tempoRatio = projectBpm / sourceBpm;
        }
        const std::optional<double> semitones =
            clip.hasProperty("semitones")
                ? std::optional<double>{static_cast<double>(clip.getProperty("semitones", 0.0))}
                : std::nullopt;
        const std::optional<double> cents =
            clip.hasProperty("cents")
                ? std::optional<double>{static_cast<double>(clip.getProperty("cents", 0.0))}
                : std::nullopt;
        engine.setClipWarp(clipId, true, warpMode, tempoRatio, semitones, cents);
    }
    else
    {
        engine.setClipWarp(clipId, false, std::nullopt, std::nullopt, std::nullopt, std::nullopt);
    }

    // Envelope — an empty array clears it (setClipEnvelope publishes nullptr for empty).
    if (clip.hasProperty("envelopePoints") && clip.getProperty("envelopePoints").isArray())
        engine.setClipEnvelope(clipId, *clip.getProperty("envelopePoints").getArray());
    else
        engine.setClipEnvelope(clipId, {});

    engine.setClipReversed(clipId, static_cast<bool>(clip.getProperty("reversed", false)));

    // Brake / backspin — 0 seconds clears the effect.
    if (static_cast<bool>(clip.getProperty("brake", false)))
        engine.setClipBrake(clipId, engine.getBrakeDefaultSeconds(), engine.getBrakeDefaultCurve());
    else
        engine.setClipBrake(clipId, 0.0, engine.getBrakeDefaultCurve());

    if (static_cast<bool>(clip.getProperty("backspin", false)))
        engine.setClipBackspin(clipId, engine.getBackspinDefaultSeconds(),
                               engine.getBackspinDefaultSpeed(), engine.getBackspinDefaultCurve());
    else
        engine.setClipBackspin(clipId, 0.0, engine.getBackspinDefaultSpeed(),
                               engine.getBackspinDefaultCurve());
}
} // namespace

bool applyUndoClipChangesIncremental(silverdaw::AudioEngine& engine,
                                     silverdaw::ProjectState& projectState,
                                     const juce::StringArray& clipIds)
{
    const auto& root = projectState.getTree();
    for (const auto& clipId : clipIds)
    {
        bool applied = false;
        for (int t = 0; t < root.getNumChildren() && !applied; ++t)
        {
            const auto track = root.getChild(t);
            if (!track.hasType(juce::Identifier{"TRACK"})) continue;
            for (int c = 0; c < track.getNumChildren(); ++c)
            {
                const auto clip = track.getChild(c);
                if (!clip.hasType(juce::Identifier{"CLIP"})) continue;
                if (clip.getProperty("id").toString() != clipId) continue;

                const juce::String trackId = track.getProperty("id").toString();
                const double offsetMs = static_cast<double>(clip.getProperty("offsetMs", 0.0));
                const double inMs = static_cast<double>(clip.getProperty("inMs", 0.0));
                const double durationMs = static_cast<double>(clip.getProperty("durationMs", 0.0));
                // setClipTrim positions the clip window (start = offset) and its in/duration in one
                // atomic write — covers both a move and a trim without re-opening the reader.
                if (!engine.setClipTrim(clipId, offsetMs, inMs, durationMs)) return false;
                engine.setClipGain(clipId, projectState.getEffectiveTrackGain(trackId));
                applyClipEffectsToEngine(engine, projectState, clip);
                applied = true;
                break;
            }
        }
        // A touched clip that is no longer in the project means the transaction was structural
        // after all; bail so the caller falls back to a full rebuild.
        if (!applied) return false;
    }

    // A moved/trimmed clip changes the crossfade shape at any transition boundary it touches. The
    // undo/redo already restored the transition nodes in the tree, so there's nothing to reconcile
    // here (and reconciling with useUndo=false would mutate the tree outside the undo stack). Only
    // refresh the engine's edge fades, and only when the project actually has transitions — this
    // mirrors the forward geometry-edit path (reconcileTransitionsAfterGeometryEdit) and keeps a
    // transition-free undo genuinely O(touched clips) with no project-wide prefetch churn.
    if (projectState.hasAnyTransition())
        silverdaw::syncClipEdgeFades(engine, projectState);
    return true;
}

juce::var buildProjectStateEnvelope(const ProjectSession& session, const silverdaw::ProjectState& projectState,
                                    bool reset)
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("filePath", session.currentPath.isEmpty() ? juce::var() : juce::var(session.currentPath));
    obj->setProperty("projectSessionId", session.projectSessionId);
    obj->setProperty("name", projectState.getName());
    // Authoritative unsaved-changes flag so incremental rebroadcasts (e.g. a
    // transition create) don't let the renderer drop the project's dirty state.
    obj->setProperty("dirty", projectState.isDirty());
    if (reset)
    {
        obj->setProperty("reset", true);
    }
    obj->setProperty("tracks", projectState.tracksAsJson());
    obj->setProperty("library", projectState.libraryAsJson());
    obj->setProperty("markers", projectState.markersAsJson());
    obj->setProperty("scratchPatterns", projectState.scratchPatternsAsJson());
    obj->setProperty("viewPxPerSecond", projectState.getViewPxPerSecond());
    obj->setProperty("viewScrollX", projectState.getViewScrollX());
    obj->setProperty("viewSelectedTrack", projectState.getViewSelectedTrack());
    obj->setProperty("viewFxPanelOpen", projectState.getViewFxPanelOpen());
    // Omit an unset tab so the renderer applies its own default, as for the grid below.
    {
        const auto fxTab = projectState.getViewFxTab();
        if (fxTab.isNotEmpty()) obj->setProperty("viewFxTab", fxTab);
    }
    // Omit an unset grid so the renderer applies its own default.
    {
        const auto snapGrid = projectState.getViewSnapGrid();
        if (snapGrid.isNotEmpty()) obj->setProperty("viewSnapGrid", snapGrid);
    }
    if (const auto selection = projectState.getViewTimelineSelection())
    {
        auto* selectionObj = new juce::DynamicObject();
        selectionObj->setProperty("startMs", selection->startMs);
        selectionObj->setProperty("endMs", selection->endMs);
        obj->setProperty("timelineSelection", juce::var(selectionObj));
        obj->setProperty("loopTimelineSelection", selection->loop);
    }
    else
    {
        obj->setProperty("timelineSelection", juce::var());
        obj->setProperty("loopTimelineSelection", false);
    }
    obj->setProperty("playheadMs", projectState.getPlayheadMs());
    obj->setProperty("bpm", projectState.getBpm());
    // The renderer's drop auto-warp needs to know whether the tempo is established
    // (a seeded tempo is a real target to warp to) rather than inferring it from
    // whether any clip happens to be on the timeline.
    obj->setProperty("bpmSeeded", projectState.isBpmSeeded());
    obj->setProperty("projectLengthMs", projectState.getProjectLengthMs());
    // Null lets the renderer distinguish unset from explicitly cleared.
    {
        const auto outType = projectState.getAudioOutputTypeName();
        const auto outDevice = projectState.getAudioOutputDeviceName();
        obj->setProperty("audioOutputTypeName", outType.isEmpty() ? juce::var() : juce::var(outType));
        obj->setProperty("audioOutputDeviceName", outDevice.isEmpty() ? juce::var() : juce::var(outDevice));
    }
    // Omit absent project sample-rate overrides so user-scope defaults still apply.
    {
        const auto rate = projectState.getTargetSampleRate();
        if (rate > 0) obj->setProperty("targetSampleRate", rate);
    }
    // Renderer-owned export settings are absent until first export.
    {
        const auto exportSettings = projectState.getExportSettingsJson();
        if (exportSettings.isNotEmpty()) obj->setProperty("exportSettingsJson", exportSettings);
    }
    // Omit unity master volume so legacy projects round-trip without extra fields.
    {
        const auto masterVolume = projectState.getMasterVolume();
        if (! juce::approximatelyEqual(masterVolume, 1.0F))
            obj->setProperty("masterVolume", masterVolume);
    }
    if (! projectState.getSafetyLimiterEnabled())
        obj->setProperty("safetyLimiterEnabled", false);
    {
        const auto mixGlueAmount = projectState.getProjectMixGlueAmount();
        if (mixGlueAmount > 1.0e-4F) obj->setProperty("mixGlueAmount", mixGlueAmount);
    }
    // Omit default (one) bar settings so legacy projects round-trip byte-clean.
    {
        const auto barCounterStart = projectState.getBarCounterStart();
        if (barCounterStart != 1) obj->setProperty("barCounterStart", barCounterStart);
        const auto mixdownStartBar = projectState.getMixdownStartBar();
        if (mixdownStartBar != 1) obj->setProperty("mixdownStartBar", mixdownStartBar);
    }
    // Omit the default-off metronome so legacy projects round-trip byte-clean.
    if (projectState.getMetronomeEnabled()) obj->setProperty("metronomeEnabled", true);
    if (projectState.getClipEditorMetronomeEnabled())
        obj->setProperty("clipEditorMetronomeEnabled", true);
    // Emit only non-default shared FX so legacy projects stay byte-clean.
    {
        const auto emitUnit = [obj](const char* key, float v) {
            if (v > 1.0e-4f) obj->setProperty(key, v);
        };
        emitUnit("reverbSize", projectState.getProjectReverbSize());
        emitUnit("reverbDecay", projectState.getProjectReverbDecay());
        emitUnit("reverbTone", projectState.getProjectReverbTone());
        emitUnit("reverbMix", projectState.getProjectReverbMix());
        const auto noteValue = projectState.getProjectDelayNoteValue();
        if (noteValue != "1/8") obj->setProperty("delayNoteValue", noteValue);
        emitUnit("delayFeedback", projectState.getProjectDelayFeedback());
        emitUnit("delayTone", projectState.getProjectDelayTone());
        emitUnit("delayMix", projectState.getProjectDelayMix());
    }
    return {obj};
}

juce::var buildSoftReplaceProjectStateEnvelope(const ProjectSession& session,
                                                silverdaw::ProjectState& projectState)
{
    auto envelope = buildProjectStateEnvelope(session, projectState, false);
    if (auto* obj = envelope.getDynamicObject())
    {
        obj->setProperty("softReplace", true);
    }
    return envelope;
}

void captureTrackPluginStates(silverdaw::AudioEngine& engine,
                              silverdaw::ProjectState& projectState,
                              const juce::String& onlyTrack, const juce::String& onlySlot)
{
    if (engine.consumePluginEdits()) projectState.markPluginEdited();
    const auto& root = projectState.getTree();
    for (int t = 0; t < root.getNumChildren(); ++t)
    {
        const auto track = root.getChild(t);
        if (!track.hasType(juce::Identifier{"TRACK"})) continue;

        const auto trackId = track.getProperty("id").toString();
        if (onlyTrack.isNotEmpty() && onlyTrack != trackId) continue;
        for (const auto& slot : projectState.getTrackPlugins(trackId))
        {
            if (onlySlot.isNotEmpty() && onlySlot != slot.slotId) continue;
            const auto chunk = engine.getTrackPluginState(trackId, slot.slotId);
            // An unresolved slot has nothing live to read, so leave its saved chunk alone.
            if (chunk.isEmpty()) continue;

            projectState.setTrackPluginState(trackId, slot.slotId,
                                             silverdaw::plugins::encodeStateChunk(chunk));
        }
    }
    if (onlyTrack.isEmpty() && onlySlot.isEmpty()) projectState.pluginStatesCaptured();
}

void syncEngineProjectSettings(silverdaw::AudioEngine& engine, silverdaw::ProjectState& projectState)
{
    // Every project-scoped engine setting that does not depend on clips, in one place.
    // A new project realigns the same settings a load does, so it must not be a
    // hand-maintained second list: when it was, a timeline loop armed in the previous
    // project survived PROJECT_NEW and silently wrapped playback in the new one.
    engine.setMasterGain(projectState.getMasterVolume());
    engine.setSafetyLimiterEnabled(projectState.getSafetyLimiterEnabled(), /*snap*/ true);
    engine.setProjectMixGlue(projectState.getProjectMixGlueAmount(), /*snap*/ true);

    // Keep the monitoring metronome aligned with the loaded tempo + toggle state.
    engine.setMetronomeBpm(projectState.getBpm());
    engine.setMetronomeEnabled(projectState.getMetronomeEnabled());
    syncBeatRepeatRegions(engine, projectState);
    // A loaded/undone project brings its own saved loop range with it; a new one has
    // none, which disarms whatever the previous project left armed.
    syncTimelineLoop(engine, projectState);

    // Always reset shared FX on new/load so projects never inherit prior settings.
    engine.setProjectReverb(projectState.getProjectReverbSize(),
                            projectState.getProjectReverbDecay(),
                            projectState.getProjectReverbTone(),
                            projectState.getProjectReverbMix(), /*snap*/ true);
    engine.setProjectDelay(
        silverdaw::delayNoteToMs(projectState.getProjectDelayNoteValue(), projectState.getBpm()),
        projectState.getProjectDelayFeedback(), projectState.getProjectDelayTone(),
        projectState.getProjectDelayMix(), /*snap*/ true);
}

void rebuildEngineFromProject(silverdaw::AudioEngine& engine, silverdaw::ProjectState& projectState,
                              juce::ThreadPool& peakPool, const silverdaw::DecodedCache& decodedCache)
{
    const auto& root = projectState.getTree();
    engine.setPostFxTrackGain(projectState.usesPostFxTrackGain());
    int rebuilt = 0;
    int failed = 0;
    // Open every clip's audio reader up front, in parallel, BEFORE the serial attach loop below.
    // Per-clip opens (file header reads) are I/O-bound and, done one-at-a-time on the message
    // thread, dominate cold-load latency — especially for cloud-synced project directories.
    // Overlapping them across a few workers cuts that cost; the actual audio-graph mutation still
    // happens serially on the message thread in the loop below, so real-time safety is unchanged.
    struct PreopenedReader
    {
        juce::String engineFilePath;
        std::unique_ptr<juce::AudioFormatReader> reader;
    };
    std::unordered_map<juce::String, PreopenedReader> preopened;
    {
        std::vector<juce::String> orderedClipIds;
        for (int t = 0; t < root.getNumChildren(); ++t)
        {
            const auto track = root.getChild(t);
            if (!track.hasType(juce::Identifier{"TRACK"})) continue;
            for (int c = 0; c < track.getNumChildren(); ++c)
            {
                const auto clip = track.getChild(c);
                if (!clip.hasType(juce::Identifier{"CLIP"})) continue;
                const juce::String clipId = clip.getProperty("id").toString();
                const juce::String libraryItemId = clip.getProperty("libraryItemId", {}).toString();
                const juce::String filePath = projectState.getLibraryItemFilePath(libraryItemId);
                if (clipId.isEmpty() || libraryItemId.isEmpty() || filePath.isEmpty()) continue;
                // Resolve the playback path (decoded WAV preferred) on the message thread — it can
                // touch projectState — before the workers, which only read files, start.
                const juce::String engineFilePath =
                    silverdaw::resolveEnginePlaybackPath(filePath, projectState, decodedCache);
                if (preopened.emplace(clipId, PreopenedReader{engineFilePath, nullptr}).second)
                    orderedClipIds.push_back(clipId);
            }
        }
        if (!orderedClipIds.empty())
        {
            // Open on the PERSISTENT peak worker pool (not transient threads): a Media Foundation
            // reader for a compressed source holds COM objects tied to its creating thread, so the
            // opener thread must outlive the reader — exactly why the shipped AUDIO_FILE_PROBE path
            // uses this pool too. ensureDecodedCache is deferred to the attach loop below so its
            // decode jobs never contend with these opens.
            const double tOpen0 = juce::Time::getMillisecondCounterHiRes();
            std::atomic<int> remaining{static_cast<int>(orderedClipIds.size())};
            juce::WaitableEvent allOpened;
            for (const auto& clipId : orderedClipIds)
            {
                peakPool.addJob(
                    [&engine, &preopened, &remaining, &allOpened, clipId]
                    {
                        // Keys are pre-inserted, so find() never mutates the map and each job
                        // writes a distinct element — safe without a lock.
                        const auto it = preopened.find(clipId);
                        it->second.reader =
                            engine.createReaderForClip(juce::File(it->second.engineFilePath));
                        if (remaining.fetch_sub(1, std::memory_order_acq_rel) == 1)
                            allOpened.signal();
                    });
            }
            allOpened.wait();
            silverdaw::log::info("project",
                                 "pre-opened " + juce::String(static_cast<int>(orderedClipIds.size())) +
                                     " clip reader(s) in " +
                                     juce::String(juce::Time::getMillisecondCounterHiRes() - tOpen0, 1) +
                                     " ms");
        }
    }

    for (int t = 0; t < root.getNumChildren(); ++t)
    {
        const auto track = root.getChild(t);
        if (!track.hasType(juce::Identifier{"TRACK"}))
        {
            continue;
        }
        // Apply the track's FX state unconditionally — including defaults — so this rebuild is
        // idempotent regardless of the engine's prior state. Undo/redo reuse it as a fallback
        // path: only re-applying non-default values would leave a tone/leveler/send/pan value
        // that undo reverted back to default stale and still live in the engine.
        {
            const auto toneTrackId = track.getProperty("id").toString();

            // Clear stale automation FIRST: clearAllTrackAutomation snaps every previously
            // automated param back to neutral, so it must run before the authoritative static
            // values below — otherwise it would clobber a just-restored pan/tone/send/leveler value
            // for a param whose lane was removed by the undo.
            engine.clearAllTrackAutomation(toneTrackId);

            engine.setTrackTone(toneTrackId,
                                projectState.getTrackToneBassDb(toneTrackId),
                                projectState.getTrackToneMidDb(toneTrackId),
                                projectState.getTrackToneTrebleDb(toneTrackId),
                                projectState.getTrackToneFilter(toneTrackId), /*snap*/ true);
            engine.setTrackLeveler(toneTrackId, projectState.getTrackLevelerAmount(toneTrackId),
                                   /*snap*/ true);
            engine.setTrackPunch(toneTrackId, projectState.getTrackPunchAmount(toneTrackId),
                                 /*snap*/ true);
            engine.setTrackSaturation(toneTrackId,
                                      projectState.getTrackSaturationDrive(toneTrackId),
                                      projectState.getTrackSaturationMix(toneTrackId),
                                      /*snap*/ true);
            engine.setTrackBitCrusher(toneTrackId,
                                      projectState.getTrackBitCrusherRate(toneTrackId),
                                      projectState.getTrackBitCrusherBits(toneTrackId),
                                      projectState.getTrackBitCrusherBoost(toneTrackId),
                                      projectState.getTrackBitCrusherMix(toneTrackId),
                                      /*snap*/ true);
            engine.setTrackSends(toneTrackId, projectState.getTrackReverbSend(toneTrackId),
                                 projectState.getTrackDelaySend(toneTrackId));
            engine.setTrackPan(toneTrackId, projectState.getTrackPan(toneTrackId));
            engine.setTrackPluginsFromState(toneTrackId,
                                            projectState.getTrackPlugins(toneTrackId));

            // Reapply the project's current automation lanes on top of the restored static state.
            const auto lanes = projectState.getTrackAutomationLanes(toneTrackId);
            for (const auto& lane : lanes)
            {
                const juce::String paramId =
                    lane.getProperty(juce::Identifier{"paramId"}, juce::var()).toString();
                const auto& pts = lane.getProperty(juce::Identifier{"points"}, juce::var());
                if (paramId.isNotEmpty() && pts.isArray())
                    engine.setTrackAutomation(toneTrackId, paramId, *pts.getArray());
            }
        }
        for (int c = 0; c < track.getNumChildren(); ++c)
        {
            const auto clip = track.getChild(c);
            if (!clip.hasType(juce::Identifier{"CLIP"}))
            {
                continue;
            }
            const juce::String clipId = clip.getProperty("id").toString();
            const juce::String libraryItemId = clip.getProperty("libraryItemId", {}).toString();
            const juce::String filePath = projectState.getLibraryItemFilePath(libraryItemId);
            const double offsetMs = static_cast<double>(clip.getProperty("offsetMs", 0.0));
            const double inMs = static_cast<double>(clip.getProperty("inMs", 0.0));
            const double durationMs = static_cast<double>(clip.getProperty("durationMs", 0.0));
            if (clipId.isEmpty() || libraryItemId.isEmpty() || filePath.isEmpty())
            {
                ++failed;
                silverdaw::log::warn("project", "skip clipId=" + clipId + " libraryItemId=" + libraryItemId +
                                                    " (no resolvable source)");
                continue;
            }
            // Reader + resolved path came from the parallel pre-open above; fall back to a
            // synchronous resolve/open only if this clip somehow wasn't pre-opened.
            const auto preIt = preopened.find(clipId);
            const juce::String engineFilePath =
                preIt != preopened.end()
                    ? preIt->second.engineFilePath
                    : silverdaw::resolveEnginePlaybackPath(filePath, projectState, decodedCache);
            if (engineFilePath == filePath)
            {
                silverdaw::ensureDecodedCache(filePath, engine, projectState, peakPool, decodedCache);
            }
            juce::String err;
            // Use effective gain so mute/solo state is audible immediately after load.
            const auto trackId = track.getProperty("id").toString();
            const auto effectiveGain = projectState.getEffectiveTrackGain(trackId);
            const bool added =
                (preIt != preopened.end() && preIt->second.reader != nullptr)
                    ? engine.addClip(trackId, clipId, std::move(preIt->second.reader),
                                     juce::File(engineFilePath), offsetMs, inMs, durationMs, effectiveGain,
                                     &err)
                    : engine.addClip(trackId, clipId, juce::File(engineFilePath), offsetMs, inMs,
                                     durationMs, effectiveGain, &err);
            if (added)
            {
                ++rebuilt;
                // Replay the clip's persisted effect state (warp / envelope / reverse / brake /
                // backspin) so a loaded or rebuilt clip matches how it was saved.
                applyClipEffectsToEngine(engine, projectState, clip);
            }
            else
            {
                ++failed;
                silverdaw::log::warn("project", "addClip failed clipId=" + clipId + " path=" + filePath +
                                                     " err=" + err);
            }
        }
    }
    if (failed > 0)
    {
        silverdaw::log::warn("project",
                             "rebuilt " + juce::String(rebuilt) + " clip(s); " + juce::String(failed) +
                                 " failed (audio for those clips will be silent)");
    }
    // Load-time transition cleanup stays out of undo history before publishing fades.
    projectState.reconcileTransitions(/*useUndo*/ false);
    silverdaw::syncClipEdgeFades(engine, projectState);

    syncEngineProjectSettings(engine, projectState);
}

juce::File tempArtifactsRoot()
{
    // New Project clears this tree recursively. Accept only a profile identifier,
    // never a caller-supplied path, and keep the normal workspace for older hosts.
    const auto temp = juce::File::getSpecialLocation(juce::File::tempDirectory);
    const auto id = juce::SystemStats::getEnvironmentVariable("SILVERDAW_WORKSPACE_ID", {});
    if (id.isEmpty()) return temp.getChildFile("Silverdaw");
    if (id.length() == 16 && id.containsOnly("0123456789abcdef"))
        return temp.getChildFile("Silverdaw-" + id);
    log::warn("project", "Invalid temporary workspace identifier; using an isolated folder");
    static const auto isolated = temp.getChildFile("Silverdaw-" + juce::Uuid().toString());
    return isolated;
}

juce::File projectArtifactsBaseDir(const juce::String& projectPath, const juce::String& subdir)
{
    if (projectPath.isNotEmpty())
    {
        const auto projectDir = juce::File(projectPath).getParentDirectory();
        if (projectDir.getFullPathName().isNotEmpty())
            return projectDir.getChildFile(subdir);
    }
    return tempArtifactsRoot().getChildFile(subdir);
}

namespace
{
juce::Result copyArtifacts(const juce::File& src, const juce::File& dest, std::vector<juce::File>& created)
{
    if (!dest.isDirectory())
    {
        const auto result = dest.createDirectory();
        if (result.failed()) return result;
        created.push_back(dest);
    }
    for (const auto& child : src.findChildFiles(juce::File::findFilesAndDirectories, false))
    {
        const auto target = dest.getChildFile(child.getFileName());
        if (child.isDirectory())
        {
            const auto result = copyArtifacts(child, target, created);
            if (result.failed()) return result;
        }
        else
        {
            // MoveFileW never replaces another project's file, even if it appears during the copy.
            juce::TemporaryFile staged(target);
            if (!child.copyFileTo(staged.getFile()))
                return juce::Result::fail("Could not copy generated file: " + child.getFullPathName());
            if (!MoveFileW(staged.getFile().getFullPathName().toWideCharPointer(),
                           target.getFullPathName().toWideCharPointer()))
                return juce::Result::fail("Could not create " + target.getFullPathName()
                                          + " without overwriting existing files. Choose another folder.");
            created.push_back(target);
        }
    }
    return juce::Result::ok();
}
} // namespace

juce::Result saveProjectWithTempArtifacts(const juce::File& projectFile, const juce::File& tempRoot,
                                          AudioEngine& engine, ProjectState& projectState,
                                          juce::ThreadPool& peakPool, const DecodedCache& decodedCache)
{
    static const char* kCategories[] = {"stems", "samples", "channels", "scratches", "recordings"};
    const auto projectDir = projectFile.getParentDirectory();
    if (projectDir == tempRoot || projectDir.isAChildOf(tempRoot))
        return juce::Result::fail("Choose a project folder outside the temporary workspace.");

    ProjectPerformanceTrace::checkpoint(ProjectPerformancePhase::MigrateArtifacts);
    std::vector<juce::File> created;
    juce::ScopeGuard rollback{[&] {
        // Remove only this attempt's files and newly created, now-empty directories.
        for (auto it = created.rbegin(); it != created.rend(); ++it)
            if (!it->deleteFile())
                log::warn("project", "could not roll back artifact: " + it->getFullPathName());
    }};
    for (const auto* category : kCategories)
    {
        const auto src = tempRoot.getChildFile(category);
        if (!src.isDirectory()) continue;
        const auto copied = copyArtifacts(src, projectDir.getChildFile(category), created);
        if (copied.failed()) return copied;
    }

    ProjectPerformanceTrace::checkpoint(ProjectPerformancePhase::SaveFile);
    if (created.empty()) return ProjectFile::save(projectFile, projectState);
    const auto saved = ProjectFile::save(projectFile, projectState, tempRoot);
    if (saved.failed()) return saved;
    created.clear();

    const double playheadMs = engine.getPositionMs();
    engine.stop();
    for (const auto& id : collectClipIds(projectState))
        engine.removeClip(id);
    const int rewritten = projectState.rebaseArtifactPaths(tempRoot, projectDir);
    rebuildEngineFromProject(engine, projectState, peakPool, decodedCache);
    if (playheadMs > 0.0) engine.setPositionMs(playheadMs);

    if (!tempRoot.deleteRecursively())
        log::warn("project", "could not clear migrated temporary artifacts: " + tempRoot.getFullPathName());

    silverdaw::log::info("project", "migrated temp artifacts into project dir; rewrote " +
                                        juce::String(rewritten) + " path(s)");
    return juce::Result::ok();
}

} // namespace silverdaw
