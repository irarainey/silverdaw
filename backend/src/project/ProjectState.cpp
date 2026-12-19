#include "ProjectState.h"

#include <cmath>
#include <vector>

namespace silverdaw
{

const juce::Identifier ProjectState::kProject{"PROJECT"};
const juce::Identifier ProjectState::kTrack{"TRACK"};
const juce::Identifier ProjectState::kClip{"CLIP"};
const juce::Identifier ProjectState::kId{"id"};
const juce::Identifier ProjectState::kName{"name"};
const juce::Identifier ProjectState::kGain{"gain"};
const juce::Identifier ProjectState::kMuted{"muted"};
const juce::Identifier ProjectState::kSoloed{"soloed"};
const juce::Identifier ProjectState::kHeightPx{"heightPx"};
const juce::Identifier ProjectState::kFilePath{"filePath"};
const juce::Identifier ProjectState::kOffsetMs{"offsetMs"};
const juce::Identifier ProjectState::kInMs{"inMs"};
const juce::Identifier ProjectState::kDurationMs{"durationMs"};
const juce::Identifier ProjectState::kSampleRate{"sampleRate"};
const juce::Identifier ProjectState::kChannelCount{"channelCount"};
const juce::Identifier ProjectState::kColorIndex{"colorIndex"};
const juce::Identifier ProjectState::kLocked{"locked"};
const juce::Identifier ProjectState::kReversed{"reversed"};
const juce::Identifier ProjectState::kBeatOffsetMs{"beatOffsetMs"};
const juce::Identifier ProjectState::kBrake{"brake"};
const juce::Identifier ProjectState::kBackspin{"backspin"};
const juce::Identifier ProjectState::kScratchPatternId{"scratchPatternId"};
const juce::Identifier ProjectState::kViewPxPerSecond{"viewPxPerSecond"};
const juce::Identifier ProjectState::kViewScrollX{"viewScrollX"};
const juce::Identifier ProjectState::kViewSelectedTrack{"viewSelectedTrack"};
const juce::Identifier ProjectState::kViewFxPanelOpen{"viewFxPanelOpen"};
const juce::Identifier ProjectState::kViewFxTab{"viewFxTab"};
const juce::Identifier ProjectState::kViewSnapGrid{"viewSnapGrid"};
const juce::Identifier ProjectState::kViewTimelineSelectionStartMs{"viewTimelineSelectionStartMs"};
const juce::Identifier ProjectState::kViewTimelineSelectionEndMs{"viewTimelineSelectionEndMs"};
const juce::Identifier ProjectState::kViewTimelineSelectionLoop{"viewTimelineSelectionLoop"};
const juce::Identifier ProjectState::kPlayheadMs{"playheadMs"};
const juce::Identifier ProjectState::kBpm{"bpm"};
const juce::Identifier ProjectState::kBpmSeeded{"bpmSeeded"};
const juce::Identifier ProjectState::kProjectLengthMs{"projectLengthMs"};
const juce::Identifier ProjectState::kAudioOutputTypeName{"audioOutputTypeName"};
const juce::Identifier ProjectState::kAudioOutputDeviceName{"audioOutputDeviceName"};
const juce::Identifier ProjectState::kTargetSampleRate{"targetSampleRate"};
const juce::Identifier ProjectState::kExportSettingsJson{"exportSettingsJson"};
const juce::Identifier ProjectState::kMasterVolume{"masterVolume"};
const juce::Identifier ProjectState::kSafetyLimiterEnabled{"safetyLimiterEnabled"};
const juce::Identifier ProjectState::kMixGlueAmount{"mixGlueAmount"};
const juce::Identifier ProjectState::kBarCounterStart{"barCounterStart"};
const juce::Identifier ProjectState::kMixdownStartBar{"mixdownStartBar"};
const juce::Identifier ProjectState::kMetronomeEnabled{"metronomeEnabled"};
const juce::Identifier ProjectState::kClipEditorMetronomeEnabled{"clipEditorMetronomeEnabled"};
const juce::Identifier ProjectState::kLibrary{"LIBRARY"};
const juce::Identifier ProjectState::kLibraryItem{"ITEM"};
const juce::Identifier ProjectState::kMarkers{"MARKERS"};
const juce::Identifier ProjectState::kMarker{"MARKER"};
const juce::Identifier ProjectState::kPositionMs{"positionMs"};
const juce::Identifier ProjectState::kBeats{"beats"};
const juce::Identifier ProjectState::kBeatAnchorSec{"beatAnchorSec"};
const juce::Identifier ProjectState::kMusicalBeats{"musicalBeats"};
const juce::Identifier ProjectState::kPlaybackFilePath{"playbackFilePath"};
const juce::Identifier ProjectState::kVariableTempo{"variableTempo"};
const juce::Identifier ProjectState::kLowConfidence{"lowConfidence"};
const juce::Identifier ProjectState::kAudioType{"audioType"};
const juce::Identifier ProjectState::kKey{"key"};
const juce::Identifier ProjectState::kKind{"kind"};
const juce::Identifier ProjectState::kSourceItemId{"sourceItemId"};
const juce::Identifier ProjectState::kScratchSourcePath{"scratchSourcePath"};
const juce::Identifier ProjectState::kRecordingOrigin{"recordingOrigin"};
const juce::Identifier ProjectState::kSourceClipId{"sourceClipId"};
const juce::Identifier ProjectState::kSourceInMs{"sourceInMs"};
const juce::Identifier ProjectState::kSourceDurationMs{"sourceDurationMs"};
const juce::Identifier ProjectState::kMediaId{"mediaId"};
const juce::Identifier ProjectState::kDisplayName{"displayName"};
const juce::Identifier ProjectState::kClipName{"clipName"};
const juce::Identifier ProjectState::kCollapsed{"collapsed"};
const juce::Identifier ProjectState::kCoverArtHidden{"coverArtHidden"};
const juce::Identifier ProjectState::kCoverArtOverride{"coverArtOverride"};
const juce::Identifier ProjectState::kLibraryItemId{"libraryItemId"};
const juce::Identifier ProjectState::kWarpEnabled{"warpEnabled"};
const juce::Identifier ProjectState::kWarpMode{"warpMode"};
const juce::Identifier ProjectState::kTempoRatio{"tempoRatio"};
const juce::Identifier ProjectState::kSemitones{"semitones"};
const juce::Identifier ProjectState::kCents{"cents"};
const juce::Identifier ProjectState::kPendingAutoWarp{"pendingAutoWarp"};
const juce::Identifier ProjectState::kSendReverb{"sendReverb"};
const juce::Identifier ProjectState::kSendDelay{"sendDelay"};
const juce::Identifier ProjectState::kPan{"pan"};
const juce::Identifier ProjectState::kToneBassDb{"toneBassDb"};
const juce::Identifier ProjectState::kToneMidDb{"toneMidDb"};
const juce::Identifier ProjectState::kToneTrebleDb{"toneTrebleDb"};
const juce::Identifier ProjectState::kToneFilter{"toneFilter"};
const juce::Identifier ProjectState::kLevelerAmount{"levelerAmount"};
const juce::Identifier ProjectState::kPunchAmount{"punchAmount"};
const juce::Identifier ProjectState::kSaturationDrive{"saturationDrive"};
const juce::Identifier ProjectState::kSaturationMix{"saturationMix"};
const juce::Identifier ProjectState::kBitCrusherRate{"bitCrusherRate"};
const juce::Identifier ProjectState::kBitCrusherBits{"bitCrusherBits"};
const juce::Identifier ProjectState::kBitCrusherBoost{"bitCrusherBoost"};
const juce::Identifier ProjectState::kBitCrusherMix{"bitCrusherMix"};
const juce::Identifier ProjectState::kEnvelopePoints{"envelopePoints"};
const juce::Identifier ProjectState::kEnvelopeTimeMs{"timeMs"};
const juce::Identifier ProjectState::kEnvelopeGain{"gain"};
const juce::Identifier ProjectState::kAutomation{"automation"};
const juce::Identifier ProjectState::kAutomationParamId{"paramId"};
const juce::Identifier ProjectState::kAutomationPoints{"points"};
const juce::Identifier ProjectState::kAutomationTimeMs{"timeMs"};
const juce::Identifier ProjectState::kAutomationValue{"value"};
const juce::Identifier ProjectState::kAutomationLaneView{"automationLaneView"};
const juce::Identifier ProjectState::kAutomationLaneHeightPx{"heightPx"};
const juce::Identifier ProjectState::kReverbSize{"reverbSize"};
const juce::Identifier ProjectState::kReverbDecay{"reverbDecay"};
const juce::Identifier ProjectState::kReverbTone{"reverbTone"};
const juce::Identifier ProjectState::kReverbMix{"reverbMix"};
const juce::Identifier ProjectState::kDelayNoteValue{"delayNoteValue"};
const juce::Identifier ProjectState::kDelayFeedback{"delayFeedback"};
const juce::Identifier ProjectState::kDelayTone{"delayTone"};
const juce::Identifier ProjectState::kDelayMix{"delayMix"};

const juce::String ProjectState::kDefaultName{"Untitled"};

juce::ValueTree ProjectState::newProjectTree()
{
    juce::ValueTree tree(kProject);
    tree.setProperty(kName, kDefaultName, nullptr);
    tree.setProperty("postFxTrackGain", true, nullptr);
    tree.appendChild(juce::ValueTree(kLibrary), nullptr);
    tree.appendChild(juce::ValueTree(kMarkers), nullptr);
    return tree;
}

bool ProjectState::usesPostFxTrackGain() const
{
    // Projects predating this flag drove the effects with the track fader.
    const auto value = root.getProperty("postFxTrackGain", false);
    return value.isBool() && static_cast<bool>(value);
}

ProjectState::ProjectState() : root(newProjectTree())
{
    cleanSnapshot = root.createCopy();
    root.addListener(this);
}

ProjectState::~ProjectState()
{
    root.removeListener(this);
}

void ProjectState::markClean()
{
    pluginEdited = false;
    // Snapshot the new baseline so later net-zero edits can return to clean.
    cleanSnapshot = root.createCopy();
    if (dirty) setDirty(false);
}

namespace
{
// Recursively rewrite filePath/playbackFilePath properties that live under
// `oldRoot` to the matching relative location under `newRoot`. Operates on the
// shared ValueTree data in place; `node` is taken by value (a reference handle).
int rebasePathProperties(juce::ValueTree node, const juce::File& oldRoot, const juce::File& newRoot)
{
    static const juce::Identifier pathKeys[] = {juce::Identifier{"filePath"},
                                                juce::Identifier{"playbackFilePath"}};
    int rewritten = 0;
    for (const auto& key : pathKeys)
    {
        if (! node.hasProperty(key)) continue;
        const juce::String stored = node.getProperty(key).toString();
        if (stored.isEmpty() || ! juce::File::isAbsolutePath(stored)) continue;
        const juce::File current(stored);
        if (! current.isAChildOf(oldRoot)) continue;
        const auto rel = current.getRelativePathFrom(oldRoot);
        node.setProperty(key, newRoot.getChildFile(rel).getFullPathName(), nullptr);
        ++rewritten;
    }
    for (int i = 0; i < node.getNumChildren(); ++i)
        rewritten += rebasePathProperties(node.getChild(i), oldRoot, newRoot);
    return rewritten;
}
} // namespace

int ProjectState::rebaseArtifactPaths(const juce::File& oldRoot, const juce::File& newRoot)
{
    if (oldRoot.getFullPathName().isEmpty() || newRoot.getFullPathName().isEmpty())
        return 0;
    const SuppressDirtyScope suppress(*this);
    return rebasePathProperties(root, oldRoot, newRoot);
}

void ProjectState::markDirty()
{
    if (!dirty) setDirty(true);
}

void ProjectState::markPluginEdited()
{
    // Until save, the live plugin state isn't part of the tree compared on undo.
    pluginEdited = true;
    markDirty();
}

void ProjectState::setDirtyChangedCallback(DirtyChangedCallback callback)
{
    onDirtyChanged = std::move(callback);
}

void ProjectState::setDirty(bool d)
{
    if (dirty == d) return;
    dirty = d;
    if (onDirtyChanged)
    {
        onDirtyChanged(d, backgroundDirtyDepth > 0 ? DirtyReason::BackgroundAnalysis
                                                   : DirtyReason::UserEdit);
    }
}

void ProjectState::recomputeDirty()
{
    // Equivalence against the clean snapshot lets net-zero edits clear dirty.
    if (!cleanSnapshot.isValid())
    {
        setDirty(true);
        return;
    }
    const bool actuallyDirty = pluginEdited || !root.isEquivalentTo(cleanSnapshot);
    setDirty(actuallyDirty);
}

bool ProjectState::performUndo()
{
    lastUndoChangeSet_ = {};
    bool ok = false;
    {
        // Suppress the per-action dirty listener; a single transaction can unwind dozens of
        // raw property writes, each of which would otherwise trigger a full-tree equivalence
        // scan we immediately discard. Record touched entities so the caller can update the
        // engine incrementally instead of rebuilding it from scratch.
        const SuppressDirtyScope suppress(*this);
        const RecordingChangeSetScope recording(*this, lastUndoChangeSet_);
        ok = undoManager.undo();
    }
    recomputeDirty();
    return ok;
}

bool ProjectState::performRedo()
{
    lastUndoChangeSet_ = {};
    bool ok = false;
    {
        const SuppressDirtyScope suppress(*this);
        const RecordingChangeSetScope recording(*this, lastUndoChangeSet_);
        ok = undoManager.redo();
    }
    recomputeDirty();
    return ok;
}

void ProjectState::recordUndoChange(const juce::ValueTree& tree, const juce::Identifier* property)
{
    auto& cs = *recordingChangeSet_;
    if (cs.needsFullRebuild) return;
    if (tree.hasType(kClip))
    {
        // A relink/rebind swaps the clip's audio source, which needs a reader re-open the
        // incremental path can't do — force a full rebuild. `filePath` is defensive: it is not
        // currently written per-clip, but if it ever is it must take the same source-change path.
        static const juce::Identifier kClipFilePath{"filePath"};
        if (property != nullptr && (*property == kLibraryItemId || *property == kClipFilePath))
        {
            cs.needsFullRebuild = true;
            return;
        }
        const juce::String id = tree.getProperty(kId).toString();
        if (id.isNotEmpty())
            cs.clipIds.addIfNotAlreadyThere(id);
        else
            cs.needsFullRebuild = true; // defensive: an unidentifiable clip node can't be fast-pathed
    }
    else
    {
        // Track / project / marker / transition edits aren't handled by the clip-only fast
        // path; fall back to a full rebuild.
        cs.needsFullRebuild = true;
    }
}

void ProjectState::valueTreePropertyChanged(juce::ValueTree& tree,
                                            const juce::Identifier& property)
{
    if (recordingChangeSet_ != nullptr) recordUndoChange(tree, &property);
    if (suppressDirtyDepth > 0) return;
    recomputeDirty();
}

void ProjectState::valueTreeChildAdded(juce::ValueTree& /*parent*/, juce::ValueTree& /*child*/)
{
    // A child add/remove/reorder is structural (clip/track/marker/transition topology changed);
    // the clip-only incremental path can't reconcile it, so force a full rebuild.
    if (recordingChangeSet_ != nullptr) recordingChangeSet_->needsFullRebuild = true;
    if (suppressDirtyDepth > 0) return;
    recomputeDirty();
}

void ProjectState::valueTreeChildRemoved(juce::ValueTree& /*parent*/, juce::ValueTree& child,
                                         int /*index*/)
{
    if (recordingChangeSet_ != nullptr)
    {
        recordingChangeSet_->needsFullRebuild = true;
        if (child.hasType(kTrack))
            recordingChangeSet_->removedTrackIds.addIfNotAlreadyThere(child.getProperty(kId).toString());
    }
    if (suppressDirtyDepth > 0) return;
    recomputeDirty();
}

void ProjectState::valueTreeChildOrderChanged(juce::ValueTree& /*parent*/, int /*oldIndex*/,
                                              int /*newIndex*/)
{
    if (recordingChangeSet_ != nullptr) recordingChangeSet_->needsFullRebuild = true;
    if (suppressDirtyDepth > 0) return;
    recomputeDirty();
}

void ProjectState::setNonDirtyRootProperty(const juce::Identifier& id, const juce::var& value)
{
    // Mirror into cleanSnapshot so non-edit state cannot create phantom dirty deltas.
    const SuppressDirtyScope suppress(*this);
    if (value.isVoid())
        root.removeProperty(id, nullptr);
    else
        root.setProperty(id, value, nullptr);
    if (cleanSnapshot.isValid())
    {
        if (value.isVoid())
            cleanSnapshot.removeProperty(id, nullptr);
        else
            cleanSnapshot.setProperty(id, value, nullptr);
    }
}

bool ProjectState::mutateDerivedLibraryItem(
    const juce::String& itemId,
    const std::function<void(juce::ValueTree&)>& mutator)
{
    auto library = root.getChildWithName(kLibrary);
    if (!library.isValid()) return false;

    juce::ValueTree liveItem;
    for (int i = 0; i < library.getNumChildren(); ++i)
    {
        auto item = library.getChild(i);
        if (item.getProperty(kId).toString() == itemId)
        {
            liveItem = item;
            break;
        }
    }
    if (!liveItem.isValid()) return false;

    // Suppress both live and mirror writes because descendant listeners mark dirty.
    const SuppressDirtyScope suppress(*this);
    mutator(liveItem);

    if (cleanSnapshot.isValid())
    {
        auto snapLibrary = cleanSnapshot.getChildWithName(kLibrary);
        if (snapLibrary.isValid())
        {
            for (int i = 0; i < snapLibrary.getNumChildren(); ++i)
            {
                auto snapItem = snapLibrary.getChild(i);
                if (snapItem.getProperty(kId).toString() == itemId)
                {
                    mutator(snapItem);
                    break;
                }
            }
        }
    }
    return true;
}

juce::ValueTree ProjectState::findTrack(const juce::String& trackId) const
{
    for (int i = 0; i < root.getNumChildren(); ++i)
    {
        const auto child = root.getChild(i);
        if (child.hasType(kTrack) && child.getProperty(kId).toString() == trackId)
        {
            return child;
        }
    }
    return {};
}

juce::ValueTree ProjectState::findClip(const juce::String& clipId) const
{
    for (int t = 0; t < root.getNumChildren(); ++t)
    {
        const auto track = root.getChild(t);
        for (int c = 0; c < track.getNumChildren(); ++c)
        {
            const auto clip = track.getChild(c);
            if (clip.hasType(kClip) && clip.getProperty(kId).toString() == clipId)
            {
                return clip;
            }
        }
    }
    return {};
}

} // namespace silverdaw
