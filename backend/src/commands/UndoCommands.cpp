#include "UndoCommands.h"

#include "AudioEngine.h"
#include "BridgeServer.h"
#include "DecodedCache.h"
#include "Log.h"
#include "PayloadHelpers.h"
#include "ProjectState.h"

namespace silverdaw
{

using silverdaw::bridge::readOptionalBool;
using silverdaw::bridge::readOptionalString;

bool isUndoableEnvelopeType(const juce::String& type) noexcept
{
    return type == "CLIP_ADD" || type == "CLIP_MOVE" || type == "CLIP_TRIM" || type == "CLIP_COLOR" ||
           type == "CLIP_SET_LOCKED" ||
           type == "CLIP_REMOVE" || type == "CLIP_RENAME" || type == "CLIP_REBIND" ||
           type == "CLIP_SET_WARP" ||
           type == "CLIP_RELINK" ||
           type == "TRACK_ADD" || type == "TRACK_REMOVE" || type == "TRACK_RENAME" ||
           type == "TRACK_GAIN" || type == "TRACK_MUTE" || type == "TRACK_SOLO" ||
           type == "TRACK_SET_HEIGHT" || type == "TRACK_SET_AUTOMATION_LANE_VIEW" ||
           type == "TRACK_REORDER" ||
           type == "TRACK_SET_SENDS" || type == "TRACK_SET_TONE" || type == "TRACK_SET_LEVELER" ||
           type == "TRACK_SET_PUNCH" ||
           type == "TRACK_SET_SATURATION" ||
           type == "TRACK_SET_BIT_CRUSHER" ||
           type == "TRACK_SET_PAN" ||
           type == "TRACK_SET_AUTOMATION" ||
           type == "TRACK_BEAT_REPEAT_ADD" || type == "TRACK_BEAT_REPEAT_DELETE" ||
           type == "TRACK_ADD_PLUGIN" || type == "TRACK_REMOVE_PLUGIN" ||
           type == "TRACK_REORDER_PLUGIN" || type == "TRACK_SET_PLUGIN_BYPASS" ||
           type == "CLIP_SET_ENVELOPE" ||
           type == "CLIP_SET_REVERSED" || type == "CLIP_SET_BRAKE" ||
           type == "CLIP_SET_BACKSPIN" || type == "CLIP_SET_BEAT_OFFSET" ||
           type == "PROJECT_SET_REVERB" || type == "PROJECT_SET_DELAY" ||
           type == "PROJECT_SET_MIX_GLUE" ||
           type == "LIBRARY_ADD" || type == "LIBRARY_REMOVE" ||
           type == "LIBRARY_REANALYSE" || type == "LIBRARY_ITEM_RELINK" ||
           type == "LIBRARY_ITEM_SET_AUDIO_TYPE" ||
           type == "LIBRARY_ITEM_SET_MANUAL_TEMPO" ||
           type == "LIBRARY_ITEM_CORRECT_TEMPO" ||
           type == "PROJECT_IMPORT_ASSETS" ||
           type == "PROJECT_RENAME" || type == "PROJECT_SET_BPM" || type == "PROJECT_SET_LENGTH" ||
           type == "PROJECT_SET_AUDIO_OUTPUT" ||
           type == "PROJECT_SET_TARGET_SAMPLE_RATE" ||
           type == "PROJECT_SET_MASTER_VOLUME" ||
           type == "PROJECT_SET_SAFETY_LIMITER" ||
           type == "PROJECT_SET_BAR_COUNTER_START" ||
           type == "PROJECT_MARKER_ADD" || type == "PROJECT_MARKER_MOVE" ||
           type == "PROJECT_MARKER_REMOVE" ||
           type == "TRANSITION_CREATE" || type == "TRANSITION_DELETE" ||
           type == "TRANSITION_SET_RECIPE";
}

namespace
{

juce::String prettyTransactionName(const juce::String& type)
{
    if (type == "CLIP_ADD") return "Add clip";
    if (type == "CLIP_MOVE") return "Move clip";
    if (type == "CLIP_TRIM") return "Trim clip";
    if (type == "CLIP_COLOR") return "Recolour clip";
    if (type == "CLIP_SET_LOCKED") return "Toggle clip lock";
    if (type == "CLIP_REMOVE") return "Delete clip";
    if (type == "CLIP_RENAME") return "Rename clip";
    if (type == "CLIP_REBIND") return "Save clip to library";
    if (type == "CLIP_SET_WARP") return "Change warp";
    if (type == "CLIP_RELINK") return "Relink clip";
    if (type == "TRACK_ADD") return "Add track";
    if (type == "TRACK_REMOVE") return "Remove track";
    if (type == "TRACK_RENAME") return "Rename track";
    if (type == "TRACK_GAIN") return "Change track gain";
    if (type == "TRACK_MUTE") return "Mute track";
    if (type == "TRACK_SOLO") return "Solo track";
    if (type == "TRACK_SET_HEIGHT") return "Resize track";
    if (type == "TRACK_SET_AUTOMATION_LANE_VIEW") return "Change automation lane view";
    if (type == "TRACK_REORDER") return "Reorder track";
    if (type == "TRACK_SET_SENDS") return "Change track reverb/delay";
    if (type == "TRACK_SET_TONE") return "Change track tone";
    if (type == "TRACK_SET_LEVELER") return "Change track leveler";
    if (type == "TRACK_SET_PUNCH") return "Change track punch";
    if (type == "TRACK_SET_SATURATION") return "Change track saturation";
    if (type == "TRACK_SET_BIT_CRUSHER") return "Change track bit crusher";
    if (type == "TRACK_SET_PAN") return "Change track pan";
    if (type == "TRACK_SET_AUTOMATION") return "Edit track automation";
    if (type == "TRACK_BEAT_REPEAT_ADD") return "Add beat repeat";
    if (type == "TRACK_BEAT_REPEAT_DELETE") return "Remove beat repeat";
    if (type == "TRACK_ADD_PLUGIN") return "Add plugin";
    if (type == "TRACK_REMOVE_PLUGIN") return "Remove plugin";
    if (type == "TRACK_REORDER_PLUGIN") return "Reorder plugins";
    if (type == "TRACK_SET_PLUGIN_BYPASS") return "Bypass plugin";
    if (type == "CLIP_SET_ENVELOPE") return "Edit clip volume envelope";
    if (type == "CLIP_SET_REVERSED") return "Reverse clip";
    if (type == "CLIP_SET_BRAKE") return "Brake clip";
    if (type == "CLIP_SET_BACKSPIN") return "Backspin clip";
    if (type == "CLIP_SET_BEAT_OFFSET") return "Align clip beat grid";
    if (type == "PROJECT_SET_REVERB") return "Change reverb";
    if (type == "PROJECT_SET_DELAY") return "Change delay";
    if (type == "PROJECT_SET_MIX_GLUE") return "Change Glue Compressor";
    if (type == "LIBRARY_ADD") return "Update library item";
    if (type == "LIBRARY_REMOVE") return "Remove library item";
    if (type == "LIBRARY_REANALYSE") return "Reanalyse library item";
    if (type == "LIBRARY_ITEM_RELINK") return "Relink library item";
    if (type == "LIBRARY_ITEM_SET_AUDIO_TYPE") return "Change library item classification";
    if (type == "LIBRARY_ITEM_SET_MANUAL_TEMPO") return "Set manual tempo";
    // Deliberately not "Change tempo": the undo list has to distinguish correcting a
    // mis-detection from changing what the arrangement runs at, because the two undo to
    // very different projects (ADR 0027).
    if (type == "LIBRARY_ITEM_CORRECT_TEMPO") return "Correct tempo";
    if (type == "PROJECT_IMPORT_ASSETS") return "Import project assets";
    if (type == "PROJECT_RENAME") return "Rename project";
    if (type == "PROJECT_SET_BPM") return "Change tempo";
    if (type == "PROJECT_SET_LENGTH") return "Change project length";
    if (type == "PROJECT_SET_AUDIO_OUTPUT") return "Change audio output";
    if (type == "PROJECT_SET_TARGET_SAMPLE_RATE") return "Change project sample rate";
    if (type == "PROJECT_SET_MASTER_VOLUME") return "Change master volume";
    if (type == "PROJECT_SET_SAFETY_LIMITER") return "Toggle safety limiter";
    if (type == "PROJECT_SET_BAR_COUNTER_START") return "Change bar counter start";
    if (type == "PROJECT_MARKER_ADD") return "Add marker";
    if (type == "PROJECT_MARKER_MOVE") return "Move marker";
    if (type == "PROJECT_MARKER_REMOVE") return "Remove marker";
    if (type == "TRANSITION_CREATE") return "Add transition";
    if (type == "TRANSITION_DELETE") return "Remove transition";
    if (type == "TRANSITION_SET_RECIPE") return "Change transition";
    return type;
}

// Dispatch runs on the JUCE message thread, so coalescing state needs no lock.
// gestureId coalesces explicit gestures; otherwise same-target events use the time window.
struct UndoCoalesceState
{
    juce::String lastKey;
    juce::int64 lastTimeMs = 0;
    bool gestureActive = false;
    // >0 while an explicit EDIT_GROUP_BEGIN/END bracket is open; suppresses per-command
    // transaction starts so a compound action is one undo step. Nestable (depth counter).
    int groupDepth = 0;
};

UndoCoalesceState& undoCoalesceState()
{
    static UndoCoalesceState state;
    return state;
}

void resetUndoCoalesceState() noexcept
{
    auto& s = undoCoalesceState();
    s.lastKey = {};
    s.lastTimeMs = 0;
    s.gestureActive = false;
    s.groupDepth = 0;
}

// 60 Hz drag streams coalesce same-target events into one undo step.
constexpr juce::int64 kUndoCoalesceWindowMs = 500;

} // namespace

void beginUndoTransactionIfNeeded(const juce::String& type, const juce::var& payload,
                                  silverdaw::ProjectState& projectState)
{
    if (!isUndoableEnvelopeType(type)) return;

    // An explicit undo group owns the transaction; individual commands fold into it.
    if (undoCoalesceState().groupDepth > 0) return;

    juce::String idPart;
    if (type == "CLIP_MOVE" || type == "CLIP_TRIM" || type == "CLIP_SET_WARP" ||
        type == "CLIP_SET_ENVELOPE")
    {
        idPart = readOptionalString(payload, "clipId").value_or(juce::String{});
    }
    else if (type == "TRACK_GAIN" || type == "TRACK_SET_AUTOMATION_LANE_VIEW" ||
             type == "TRACK_SET_SENDS" ||
             type == "TRACK_SET_TONE" || type == "TRACK_SET_LEVELER" ||
             type == "TRACK_SET_PUNCH" ||
             type == "TRACK_SET_SATURATION" || type == "TRACK_SET_BIT_CRUSHER" ||
             type == "TRACK_SET_PAN")
    {
        idPart = readOptionalString(payload, "trackId").value_or(juce::String{});
    }
    else if (type == "TRACK_SET_AUTOMATION")
    {
        // Coalesce per (track, parameter) so editing two params doesn't fold into one step.
        idPart = readOptionalString(payload, "trackId").value_or(juce::String{}) + "/" +
                 readOptionalString(payload, "paramId").value_or(juce::String{});
    }
    else if (type == "PROJECT_SET_MASTER_VOLUME" || type == "PROJECT_SET_SAFETY_LIMITER" ||
             type == "PROJECT_SET_REVERB" || type == "PROJECT_SET_DELAY" ||
             type == "PROJECT_SET_MIX_GLUE" ||
             type == "PROJECT_SET_BPM" || type == "PROJECT_SET_LENGTH" || type == "PROJECT_RENAME" ||
             type == "PROJECT_SET_BAR_COUNTER_START")
    {
        // Project-wide settings: there is only one of each, so a constant key
        // coalesces a drag or a burst of typing into a single undo step.
        idPart = "_";
    }
    else if (type == "PROJECT_MARKER_MOVE")
    {
        idPart = readOptionalString(payload, "markerId").value_or(juce::String{});
    }
    else if (type == "LIBRARY_ITEM_SET_MANUAL_TEMPO")
    {
        // Coalesce rapid grid nudges / BPM steps on one item into a single undo step.
        idPart = readOptionalString(payload, "itemId").value_or(juce::String{});
    }

    const auto gestureId = readOptionalString(payload, "gestureId").value_or(juce::String{});

    juce::String key = type;
    if (idPart.isNotEmpty()) key << ":" << idPart;
    if (gestureId.isNotEmpty()) key << "#" << gestureId;

    const auto now = juce::Time::currentTimeMillis();
    auto& s = undoCoalesceState();

    // gestureId keeps paused-mid-drag streams in one undo step.
    const bool gestureCoalesce =
        gestureId.isNotEmpty() && s.gestureActive && key == s.lastKey;

    const bool timeCoalesce =
        gestureId.isEmpty() && idPart.isNotEmpty() && key == s.lastKey &&
        (now - s.lastTimeMs) < kUndoCoalesceWindowMs;

    if (!gestureCoalesce && !timeCoalesce)
    {
        projectState.getUndoManager().beginNewTransaction(prettyTransactionName(type));
    }
    s.lastKey = key;
    s.lastTimeMs = now;
    s.gestureActive = gestureId.isNotEmpty();
}

// Clear after terminal gestureEnd so that sample still folds into the open transaction.
void endUndoTransactionIfNeeded(const juce::String& type, const juce::var& payload) noexcept
{
    if (!isUndoableEnvelopeType(type)) return;
    const auto gestureId = readOptionalString(payload, "gestureId").value_or(juce::String{});
    if (gestureId.isEmpty()) return;
    const bool gestureEnd = readOptionalBool(payload, "gestureEnd").value_or(false);
    if (!gestureEnd) return;
    auto& s = undoCoalesceState();
    s.lastKey = {};
    s.lastTimeMs = 0;
    s.gestureActive = false;
}

void beginUndoGroup(const juce::String& label, silverdaw::ProjectState& projectState)
{
    auto& s = undoCoalesceState();
    if (s.groupDepth == 0)
    {
        // Open the single transaction the whole compound action will land in. Clear any per-target
        // coalescing so the group starts clean and nothing folds in from a prior edit.
        projectState.getUndoManager().beginNewTransaction(label.isNotEmpty() ? label
                                                                             : juce::String("Edit"));
        s.lastKey = {};
        s.lastTimeMs = 0;
        s.gestureActive = false;
    }
    ++s.groupDepth;
}

void endUndoGroup() noexcept
{
    auto& s = undoCoalesceState();
    if (s.groupDepth > 0) --s.groupDepth;
    if (s.groupDepth == 0)
    {
        // Next command after the group starts its own fresh transaction.
        s.lastKey = {};
        s.lastTimeMs = 0;
        s.gestureActive = false;
    }
}

namespace
{
void capturePendingPluginEdits(AudioEngine& engine, ProjectState& project)
{
    // Undoing an add or redoing a removal can detach an edited insert's tree node.
    if (project.hasPendingPluginEdits() || engine.consumePluginEdits())
        captureTrackPluginStates(engine, project);
}

// Apply an already-performed undo/redo to the engine and broadcast the result. Uses the
// incremental clip-only fast path when the change set supports it (single-transaction, non-
// structural clip edits), falling back to the full teardown + `rebuildEngineFromProject` for
// structural / track / project-level changes. `preIds` is the engine's clip set captured BEFORE
// the tree was reverted (so the fallback removes exactly what is attached).
void applyUndoRedoToEngine(const char* label, silverdaw::AudioEngine& engine,
                           silverdaw::ProjectState& projectState, silverdaw::BridgeServer& bridge,
                           silverdaw::ProjectSession& session, juce::ThreadPool& peakPool,
                           const silverdaw::DecodedCache& decodedCache,
                           const juce::StringArray& preIds, double tStart, double tStateChange)
{
    const auto& changes = projectState.lastUndoChangeSet();
    bool incremental = !changes.needsFullRebuild && changes.clipIds.size() > 0;
    if (incremental)
        incremental = silverdaw::applyUndoClipChangesIncremental(engine, projectState, changes.clipIds);

    if (!incremental)
    {
        // Full rebuild fallback: drop every attached clip and re-add from project state. This is
        // the O(clips) path (a reader re-open per clip); the fast path above avoids it entirely.
        const double playheadMs = engine.getPositionMs();
        engine.stop();
        for (const auto& id : preIds) engine.removeClip(id);
        for (const auto& id : changes.removedTrackIds)
            if (!projectState.hasTrack(id)) engine.retireTrackFxState(id);
        silverdaw::rebuildEngineFromProject(engine, projectState, peakPool, decodedCache);
        engine.setPositionMs(playheadMs);
    }
    const double tApply = juce::Time::getMillisecondCounterHiRes();

    bridge.broadcast("PROJECT_STATE", silverdaw::buildSoftReplaceProjectStateEnvelope(session, projectState));

    // Dirty listener only fires on transitions; force current state after undo/redo.
    {
        auto* p = new juce::DynamicObject();
        p->setProperty("dirty", projectState.isDirty());
        bridge.broadcast("PROJECT_DIRTY", juce::var(p));
    }
    const double tEnd = juce::Time::getMillisecondCounterHiRes();

    silverdaw::log::info(
        "project",
        juce::String(label) + " ok path=" + (incremental ? "incremental" : "rebuild") +
            " clips=" + juce::String(preIds.size()) +
            " revert=" + juce::String(tStateChange - tStart, 1) +
            "ms apply=" + juce::String(tApply - tStateChange, 1) +
            "ms broadcast=" + juce::String(tEnd - tApply, 1) +
            "ms total=" + juce::String(tEnd - tStart, 1) + "ms");
}
} // namespace

void handleEditUndo(silverdaw::AudioEngine& engine, silverdaw::ProjectState& projectState,
                    silverdaw::BridgeServer& bridge, silverdaw::ProjectSession& session,
                    juce::ThreadPool& peakPool, const silverdaw::DecodedCache& decodedCache)
{
    auto& um = projectState.getUndoManager();
    // Flush in-flight coalescing before undo.
    um.beginNewTransaction();
    resetUndoCoalesceState();
    if (!um.canUndo())
    {
        silverdaw::log::debug("project", "EDIT_UNDO ignored (nothing to undo)");
        return;
    }

    // Capture the engine's current clip set BEFORE reverting the tree (the fallback removes these).
    const auto preIds = silverdaw::collectClipIds(projectState);

    const double tStart = juce::Time::getMillisecondCounterHiRes();
    capturePendingPluginEdits(engine, projectState);
    projectState.performUndo();
    const double tStateChange = juce::Time::getMillisecondCounterHiRes();

    applyUndoRedoToEngine("EDIT_UNDO", engine, projectState, bridge, session, peakPool, decodedCache,
                          preIds, tStart, tStateChange);
}

void handleEditRedo(silverdaw::AudioEngine& engine, silverdaw::ProjectState& projectState,
                    silverdaw::BridgeServer& bridge, silverdaw::ProjectSession& session,
                    juce::ThreadPool& peakPool, const silverdaw::DecodedCache& decodedCache)
{
    auto& um = projectState.getUndoManager();
    um.beginNewTransaction();
    resetUndoCoalesceState();
    if (!um.canRedo())
    {
        silverdaw::log::debug("project", "EDIT_REDO ignored (nothing to redo)");
        return;
    }

    const auto preIds = silverdaw::collectClipIds(projectState);

    const double tStart = juce::Time::getMillisecondCounterHiRes();
    capturePendingPluginEdits(engine, projectState);
    projectState.performRedo();
    const double tStateChange = juce::Time::getMillisecondCounterHiRes();

    applyUndoRedoToEngine("EDIT_REDO", engine, projectState, bridge, session, peakPool, decodedCache,
                          preIds, tStart, tStateChange);
}

} // namespace silverdaw
