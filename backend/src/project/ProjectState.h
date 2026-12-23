#pragma once

#include <atomic>
#include <functional>
#include <optional>
#include <unordered_map>
#include <vector>
#include <juce_core/juce_core.h>
#include <juce_data_structures/juce_data_structures.h>

#include "EdgeFadeSnapshot.h"
#include "ProjectStateTypes.h"

namespace silverdaw
{

// Backend-authoritative ValueTree model; message-thread owned, undoable, and persisted as a unit.
// Dirty tracking compares against a clean snapshot so net-zero edits can return to clean.

class ProjectState : public juce::ValueTree::Listener
{
  public:
    /** Default name applied to a freshly-constructed project. */
    static const juce::String kDefaultName;
    static juce::ValueTree newProjectTree();
    bool usesPostFxTrackGain() const;

    /** Master volume applied to a brand-new empty project: -10 dB
        (10^(-10/20)). Opened / loaded projects keep their own stored value
        (absent == unity for legacy files). */
    static constexpr float kDefaultMasterVolume = 0.31622776601683794F;

    /** Why the dirty flag moved. Lets the renderer explain an unsaved-changes marker
        that appeared without the user touching anything. */
    enum class DirtyReason
    {
        /** Something the user did — the ordinary case, needing no explanation. */
        UserEdit,
        /** Background analysis landing after the fact: the project-tempo seed and the
            late auto-warp of clips dropped before detection finished. Both are real,
            persisted edits, so they must still dirty (mirroring them into the clean
            snapshot would report "saved" for content that is not on disk yet) — but
            they arrive with no user action to explain them. */
        BackgroundAnalysis
    };

    /** Fired when the dirty flag transitions. Set by `Main.cpp` after the bridge exists. */
    using DirtyChangedCallback = std::function<void(bool dirty, DirtyReason reason)>;

    /** RAII: attributes every dirty transition inside the scope to background analysis
        rather than a user edit. Nest-safe and exception-safe, like `SuppressDirtyScope`.
        Wrap the automatic analysis path in this; never the manual tempo path, which is a
        genuine user edit. */
    class BackgroundDirtyScope
    {
    public:
        explicit BackgroundDirtyScope(ProjectState& owner) noexcept : state(owner)
        {
            ++state.backgroundDirtyDepth;
        }
        ~BackgroundDirtyScope() noexcept { --state.backgroundDirtyDepth; }
        BackgroundDirtyScope(const BackgroundDirtyScope&) = delete;
        BackgroundDirtyScope& operator=(const BackgroundDirtyScope&) = delete;

    private:
        ProjectState& state;
    };

    ProjectState();
    ~ProjectState() override;

    ProjectState(const ProjectState&) = delete;
    ProjectState& operator=(const ProjectState&) = delete;
    ProjectState(ProjectState&&) = delete;
    ProjectState& operator=(ProjectState&&) = delete;

    bool isDirty() const noexcept
    {
        return dirty;
    }

    // Called after load/save/new when memory matches disk or the blank canvas.
    void markClean();

    // Crash recovery marks dirty because autosave is not a real save target.
    void markDirty();
    void markPluginEdited();
    bool hasPendingPluginEdits() const noexcept { return pluginEdited; }
    void pluginStatesCaptured() noexcept { pluginEdited = false; }

    /** Register a callback fired on every dirty-flag transition. */
    void setDirtyChangedCallback(DirtyChangedCallback callback);

    /** User-facing project name; "Untitled" until renamed or loaded. */
    juce::String getName() const;

    /** Update the project's name. Empty / blank inputs are coerced to `kDefaultName`. */
    void setName(const juce::String& name);

    /** Add an empty track. Idempotent: returns true if `trackId` already exists. */
    // `colorIndex >= 0` persists the track's palette colour so inherited clip
    // colours stay stable across reloads; `-1` leaves it unset (renderer default).
    bool addTrack(const juce::String& trackId, int colorIndex = -1);

    // Returns removed clip ids so the engine can drop playable sources in lockstep.
    juce::StringArray removeTrack(const juce::String& trackId);

    /** Returns true if `trackId` exists in the tree. */
    bool hasTrack(const juce::String& trackId) const;

    /** Number of tracks in the tree, ignoring sibling LIBRARY/MARKERS nodes. */
    int getTrackCount() const noexcept;

    /** Track ids in arrangement order, ignoring sibling LIBRARY/MARKERS nodes. */
    juce::StringArray getTrackIds() const;

    // `newIndex` is track-ordinal; moveChild keeps ordering undoable.
    bool moveTrack(const juce::String& trackId, int newIndex);

    // Stores user volume; mute/solo effective gain is derived so volume survives toggles.
    float getTrackGain(const juce::String& trackId) const;

    // Mute/solo persist; effective gain is derived from volume and solo context.
    bool getTrackMuted(const juce::String& trackId) const;
    bool getTrackSoloed(const juce::String& trackId) const;
    bool anyTrackSoloed() const;

    float getEffectiveTrackGain(const juce::String& trackId) const;

    /** Set a track's user-facing name. Blank names are rejected. */
    bool setTrackName(const juce::String& trackId, const juce::String& name);

    // Sets user volume without clearing mute/solo.
    bool setTrackGain(const juce::String& trackId, float gain);

    bool setTrackMuted(const juce::String& trackId, bool muted);
    bool setTrackSoloed(const juce::String& trackId, bool soloed);

    // Defaults are suppressed so no-op drag echoes can skip broadcasts and undo entries.
    bool setTrackSends(const juce::String& trackId, float reverbSend, float delaySend);

    float getTrackReverbSend(const juce::String& trackId) const;
    float getTrackDelaySend(const juce::String& trackId) const;

    // Centred pan is suppressed so legacy projects round-trip byte-equivalent.
    bool setTrackPan(const juce::String& trackId, float pan);
    float getTrackPan(const juce::String& trackId) const;

    // Tone defaults are suppressed so flat tracks preserve legacy file shape.
    // `filter` is the bipolar DJ-style sweep in `[-1, +1]` (0 = off/centre).
    bool setTrackTone(const juce::String& trackId, float bassDb, float midDb, float trebleDb,
                      float filter);
    float getTrackToneBassDb(const juce::String& trackId) const;
    float getTrackToneMidDb(const juce::String& trackId) const;
    float getTrackToneTrebleDb(const juce::String& trackId) const;
    float getTrackToneFilter(const juce::String& trackId) const;

    // Zero amount is suppressed until Leveler DSP makes this more than persistence.
    bool setTrackLevelerAmount(const juce::String& trackId, float amount);
    float getTrackLevelerAmount(const juce::String& trackId) const;

    bool setTrackPunchAmount(const juce::String& trackId, float amount);
    float getTrackPunchAmount(const juce::String& trackId) const;

    // Drive defaults to off; Mix defaults to fully wet once Drive is raised.
    bool setTrackSaturation(const juce::String& trackId, float drive, float mix);
    float getTrackSaturationDrive(const juce::String& trackId) const;
    float getTrackSaturationMix(const juce::String& trackId) const;

    bool setTrackBitCrusher(const juce::String& trackId, float rate, int bits,
                            float boost, float mix);
    float getTrackBitCrusherRate(const juce::String& trackId) const;
    int getTrackBitCrusherBits(const juce::String& trackId) const;
    float getTrackBitCrusherBoost(const juce::String& trackId) const;
    float getTrackBitCrusherMix(const juce::String& trackId) const;

    // Non-destructive beat-space regions. The frontend chooses the placement;
    // this model owns validation, overlap prevention, persistence, and undo.
    bool addBeatRepeatRegion(const juce::String& trackId, const juce::String& regionId,
                             double startBeat, double lengthBeats,
                             const juce::String& division = "1/8");
    bool removeBeatRepeatRegion(const juce::String& trackId, const juce::String& regionId);
    std::vector<BeatRepeatRegion> getBeatRepeatRegions(const juce::String& trackId) const;

    // Per-track VST3 inserts, held in chain order (ADR 0025). A slot whose plugin is missing
    // on this machine is still stored and written back out, so a reload never drops it.
    bool addTrackPlugin(const juce::String& trackId, const TrackPluginSlot& slot);
    bool removeTrackPlugin(const juce::String& trackId, const juce::String& slotId);
    bool moveTrackPlugin(const juce::String& trackId, const juce::String& slotId, int newIndex);
    bool setTrackPluginBypassed(const juce::String& trackId, const juce::String& slotId,
                                bool bypassed);
    bool setTrackPluginState(const juce::String& trackId, const juce::String& slotId,
                             const juce::String& base64State);
    std::vector<TrackPluginSlot> getTrackPlugins(const juce::String& trackId) const;

    /** Tells the serialiser whether a plugin identifier is installed on this machine, so an
     *  unresolved slot can be flagged to the renderer without that (machine-specific) fact
     *  ever being stored in the project file. Unset means "assume every slot resolves". */
    void setPluginAvailabilityProbe(std::function<bool(const juce::String& identifier)> probe);

    // One array property keeps envelope drags atomic and default suppression simple.
    bool setClipEnvelope(const juce::String& clipId, const juce::Array<juce::var>& points);
    juce::Array<juce::var> getClipEnvelope(const juce::String& clipId) const;

    // Per-track effect automation: one `automation` array property holds a lane
    // per automated parameter (`{ paramId, points: [{ timeMs, value }] }`). A lane
    // with fewer than two points is dropped (no curve). `paramId` is the bridge
    // string id ("filter", "pan", "toneBass", …). Returns true iff the tree changed.
    bool setTrackAutomation(const juce::String& trackId, const juce::String& paramId,
                            const juce::Array<juce::var>& points);
    /** Points for one automated parameter, or empty when the lane is absent. */
    juce::Array<juce::var> getTrackAutomation(const juce::String& trackId,
                                              const juce::String& paramId) const;
    /** The whole lanes array for a track (for snapshot/serialisation), or empty. */
    juce::Array<juce::var> getTrackAutomationLanes(const juce::String& trackId) const;

    // Visible lane order and heights are persisted separately from automation curves.
    bool setTrackAutomationLaneView(const juce::String& trackId, const juce::Array<juce::var>& lanes);
    juce::Array<juce::var> getTrackAutomationLaneView(const juce::String& trackId) const;

    /**
     * Scale every automation breakpoint by `previousBpm / newBpm`.
     *
     * Automation is on the timeline axis, like clip offsets and markers, so a curve
     * drawn over bar 9 must still be over bar 9 after a tempo edit. `visitor` is
     * called per changed lane so the caller can republish the engine snapshot.
     * Returns the number of lanes retimed.
     */
    int retimeTrackAutomationForTempoChange(
        double previousBpm, double newBpm,
        const std::function<void(const juce::String& trackId, const juce::String& paramId,
                                 const juce::Array<juce::var>& points)>& visitor);

    // Transitions store partners only; overlap is derived from live clip geometry.

    // Derived edge fades are ready for AudioEngine::setClipEdgeFade.
    using ClipEdgeFade = silverdaw::ClipEdgeFade;

    // Rejects invalid overlaps or reused edges so each clip edge has one crossfade owner.
    bool addTransition(const juce::String& trackId, const juce::String& transitionId,
                       const juce::String& leftClipId, const juce::String& rightClipId,
                       const juce::var& recipe);

    /** Remove a transition by id from `trackId`. Returns true if it existed. */
    bool removeTransition(const juce::String& trackId, const juce::String& transitionId);

    /** Replace a transition's recipe. Returns true if it existed and changed. */
    bool setTransitionRecipe(const juce::String& trackId, const juce::String& transitionId,
                             const juce::var& recipe);

    ClipEdgeFade getClipEdgeFade(const juce::String& clipId) const;

    // `useUndo=false` keeps load-time transition cleanup out of undo history.
    bool reconcileTransitions(bool useUndo);

    // Cheap guard for skipping transition reconcile/sync on transition-free projects.
    bool hasAnyTransition() const;

    /** How many transitions the project holds. Taken either side of a reconcile so an
     *  operation can report how many it invalidated. */
    int countTransitions() const;

    // Reverb defaults are suppressed so untouched projects stay byte-clean.
    bool setProjectReverb(float size, float decay, float tone, float mix);
    float getProjectReverbSize() const;
    float getProjectReverbDecay() const;
    float getProjectReverbTone() const;
    float getProjectReverbMix() const;

    // Unknown delay note values are rejected rather than persisted.
    bool setProjectDelay(const juce::String& noteValue, float feedback, float tone, float mix);
    juce::String getProjectDelayNoteValue() const;
    float getProjectDelayFeedback() const;
    float getProjectDelayTone() const;
    float getProjectDelayMix() const;

    // Height is clamped so bridge payloads cannot make rows invisible.
    double getTrackHeightPx(const juce::String& trackId) const;

    // Mirrors renderer clamps to keep persisted heights inside resize-handle range.
    bool setTrackHeightPx(const juce::String& trackId, double heightPx);

    /** Ordered ids of all clips on `trackId` (empty if the track is missing). */
    juce::StringArray getTrackClipIds(const juce::String& trackId) const;

    /** Ids of every clip in the project, across all tracks. */
    juce::StringArray getAllClipIds() const;

    bool addClip(const juce::String& trackId, const juce::String& clipId, const juce::String& libraryItemId,
                 double offsetMs, double durationMs, double inMs = 0.0, int colorIndex = -1);

    /** Remove a clip. Returns true if it existed. */
    bool removeClip(const juce::String& clipId);

    /** Update a clip's timeline offset. Returns true if the clip existed. */
    bool setClipOffsetMs(const juce::String& clipId, double offsetMs);

    // ValueTree re-parenting preserves clip properties.
    bool setClipTrack(const juce::String& clipId, const juce::String& newTrackId);

    // Keeps trim window writes together so dirty/undo semantics stay coherent.
    bool setClipTrim(const juce::String& clipId, double offsetMs, double inMs, double durationMs);

    // `-1` restores host-track colour inheritance.
    bool setClipColorIndex(const juce::String& clipId, int colorIndex);

    // Clip lock is UI-only and per-instance; false is suppressed on disk/wire.
    bool setClipLocked(const juce::String& clipId, bool locked);

    /** Read a clip's lock flag. Defaults to false. */
    bool isClipLocked(const juce::String& clipId) const;

    // Clip reverse is a non-destructive per-instance flag; false is suppressed on disk/wire.
    bool setClipReversed(const juce::String& clipId, bool reversed);

    /** Read a clip's reverse flag. Defaults to false. */
    bool isClipReversed(const juce::String& clipId) const;

    // Per-clip beat-grid phase in SOURCE ms, added to the library item's grid anchor for
    // this clip alone. Zero is suppressed on disk/wire, so projects saved before this
    // existed load as the unshifted source grid. Renderer-only: the engine never reads it.
    bool setClipBeatOffset(const juce::String& clipId, double beatOffsetMs);

    /** Read a clip's beat-grid phase offset in source ms. Defaults to 0. */
    double getClipBeatOffset(const juce::String& clipId) const;

    // Clip brake (turntable record-stop): a non-destructive on/off flag. When set, the
    // clip decelerates to a stop over a fixed platter-stop time at its end. Absent = off,
    // suppressed on disk/wire (mirrors `reversed`).
    bool setClipBrake(const juce::String& clipId, bool brake);

    /** Read a clip's brake flag. Defaults to false. */
    bool isClipBrake(const juce::String& clipId) const;

    bool setClipBackspin(const juce::String& clipId, bool backspin);

    /** Read a clip's backspin flag. Defaults to false. */
    bool isClipBackspin(const juce::String& clipId) const;

    /** Apply a saved scratch pattern non-destructively to a clip.
     *  Empty patternId clears the reference. Returns false if the clip is unknown. */
    bool setClipScratchPatternId(const juce::String& clipId, const juce::String& patternId);

    /** Read the scratch pattern id applied to a clip, or empty if none. */
    juce::String getClipScratchPatternId(const juce::String& clipId) const;

    /** Read the clip's `inMs` (where in the source file it starts reading). 0 if unknown. */
    double getClipInMs(const juce::String& clipId) const;

    /** Read the clip's `durationMs`. 0 if unknown. */
    double getClipDurationMs(const juce::String& clipId) const;

    // Relink writes the replacement path so the engine can recreate the source.
    bool setClipFilePath(const juce::String& clipId, const juce::String& filePath);

    juce::String getClipLibraryItemId(const juce::String& clipId) const;

    bool setClipLibraryItemId(const juce::String& clipId, const juce::String& libraryItemId);

    // Empty clip names clear the display-name override.
    bool setClipName(const juce::String& clipId, const juce::String& name);

    /** Read a clip's user-facing display name override, or empty if unset. */
    juce::String getClipName(const juce::String& clipId) const;

    /** Per-warp-clip snapshot returned by `forEachWarpClip`. */
    using WarpClipInfo = silverdaw::WarpClipInfo;

    // Used to re-stretch unpinned warped clips after project tempo changes.
    void forEachWarpClip(const std::function<void(const WarpClipInfo&)>& visitor) const;

    /**
     * Rescale every clip's timeline position so the project keeps its musical shape
     * when the tempo changes: a clip on bar 9 stays on bar 9. Without this, warped
     * clips re-stretch in place while their start times stay in milliseconds, so the
     * arrangement drifts apart the moment the tempo is edited.
     *
     * Scales by `previousBpm / newBpm` and reports every clip it moved as
     * (clipId, newOffsetMs) so the caller can sync the engine. Returns the number of
     * clips moved; a no-op (either BPM unusable, or unchanged) returns 0.
     */
    int retimeClipsForTempoChange(double previousBpm, double newBpm,
                                  const std::function<void(const juce::String&, double)>& moved);

    using EffectiveClipTiming = silverdaw::EffectiveClipTiming;

    /**
     * Every clip's current timeline footprint, keyed by clip id.
     *
     * Captured before a tempo edit so {@link retimeClipEnvelopesForFootprintChange}
     * can tell how far each clip actually re-stretched. The scale is per clip, not
     * global: a pinned tempo ratio, an unwarped clip, and a clip the same edit has
     * only just auto-warped all move by different amounts (or not at all).
     */
    std::unordered_map<juce::String, double> snapshotClipFootprints() const;

    /** How many clips end past `lengthMs`, measured from their effective (warp-scaled)
     *  length. Returns 0 for a non-positive length. */
    int countClipsEndingAfter(double lengthMs) const;

    /**
     * Rescale clip volume envelopes onto their new timeline footprints.
     *
     * Breakpoints are measured in post-warp clip-local ms (OffsetSource applies them
     * downstream of the stretcher), so a clip that re-stretches drags the audio out
     * from under a shape left in milliseconds — a fade written across the last bar
     * ends up somewhere in the middle. Keeps each breakpoint at the same relative
     * position instead.
     *
     * `previousFootprints` comes from {@link snapshotClipFootprints}, taken before
     * the edit. `visitor` is called per changed clip so the caller can republish the
     * engine snapshot. Returns the number of envelopes retimed.
     */
    int retimeClipEnvelopesForFootprintChange(
        const std::unordered_map<juce::String, double>& previousFootprints,
        const std::function<void(const juce::String&, const juce::Array<juce::var>&)>& visitor);

    // Effective duration is timeline/output time; stored duration remains source time.
    EffectiveClipTiming getClipEffectiveTiming(const juce::String& clipId) const;

    /** How an item's resolved tempo was arrived at. Mirrors the renderer's
     *  `TempoResolutionReason` in `libraryItemHelpers.ts`. */
    enum class TempoReason
    {
        none,         ///< No tempo at all — nothing to correct.
        oneShot,      ///< A one-shot holds no tempo, inherited or otherwise (ADR 0024 rule 1).
        musicalLength,///< Calculated from the item's own `musicalBeats` (rule 2).
        ownBpm,       ///< The item's own `bpm` property (rule 3).
        inheritedBpm  ///< Owned by an ancestor the item was derived from (rule 4).
    };

    /** Who owns an item's tempo, how it was resolved, and what it resolves to. */
    struct TempoOwner
    {
        juce::String ownerItemId; ///< Empty for `none`/`oneShot`; the item itself for `musicalLength`/`ownBpm`.
        TempoReason reason{TempoReason::none};
        double bpm{0.0};
    };

    /**
     * Resolve an item's tempo AND who owns it, walking the `sourceItemId` chain.
     *
     * {@link getLibraryItemBpm} answers only "what tempo?", which is all playback and
     * drawing need. Correcting a mis-detected tempo needs "whose tempo?" as well: a stem
     * or saved clip usually shows a tempo it inherits rather than owns, and writing the
     * correction onto the child would split it away from its parent while leaving every
     * sibling on the wrong number (ADR 0027). The reason matters too — a
     * `musicalLength` tempo is a measurement that a correction would discard, which the
     * user has to be told before it happens.
     *
     * Unlike the single-hop lookup this replaces, the walk follows the chain to its end
     * and is cycle-safe, so an item derived from a saved clip that was itself cut from an
     * import resolves to the import. Rules and their order are ADR 0024's, unchanged.
     */
    TempoOwner resolveTempoOwner(const juce::String& itemId) const;

    double getLibraryItemBpm(const juce::String& itemId) const;

    // Optional fields allow partial warp edits; `tempoRatioClear` reverts to project-BPM tracking.
    bool setClipWarp(const juce::String& clipId,
                     std::optional<bool> warpEnabled,
                     std::optional<juce::String> warpMode,
                     std::optional<double> tempoRatio,
                     bool tempoRatioClear,
                     std::optional<double> semitones,
                     std::optional<double> cents,
                     std::optional<bool> pendingAutoWarp);

    /** Returns the trackId owning `clipId`, or empty string if not found. */
    juce::String getClipTrackId(const juce::String& clipId) const;

    /** Returns the backend-stored file path for `clipId`, or empty if unknown. */
    juce::String getClipFilePath(const juce::String& clipId) const;

    using ClipPreparationInfo = silverdaw::ClipPreparationInfo;

    /** Immutable message-thread snapshot for preparing clip audio off-thread. */
    std::optional<ClipPreparationInfo> getClipPreparationInfo(const juce::String& clipId) const;

    /**
     * Preparation snapshot for scratching a whole library item directly (no
     * timeline clip). Uses the item's full playable audio with no crop, warp, or
     * pitch shift; the returned `clipId` is the library item id (session identity).
     */
    std::optional<ClipPreparationInfo>
    getLibraryItemPreparationInfo(const juce::String& libraryItemId) const;

    // View state persists but is mirrored into cleanSnapshot so it never marks dirty.

    /** Horizontal zoom (pixels per second). Defaults to 60. */
    double getViewPxPerSecond() const;

    /** Update the persisted zoom level. Does NOT mark the project dirty. */
    void setViewPxPerSecond(double pxPerSecond);

    /** Horizontal scroll position in pixels (renderer-space). Defaults to 0. */
    double getViewScrollX() const;

    /** Update the persisted scroll position. Does NOT mark the project dirty. */
    void setViewScrollX(double scrollX);

    juce::String getViewSelectedTrack() const;

    // Selection is navigation, not a content edit.
    void setViewSelectedTrack(const juce::String& trackId);

    bool getViewFxPanelOpen() const;

    void setViewFxPanelOpen(bool open);

    /** Which lower-panel FX tab was showing (e.g. "plugins"); empty when never set.
     *  Stored opaquely — the renderer owns the vocabulary and its fallback. */
    juce::String getViewFxTab() const;

    void setViewFxTab(const juce::String& tab);

    /** Timeline snap grid identifier (e.g. "quarter"); empty when never set.
     *  Stored opaquely — the renderer owns the vocabulary and its fallback. */
    juce::String getViewSnapGrid() const;

    void setViewSnapGrid(const juce::String& snapGrid);

    struct TimelineSelectionView
    {
        double startMs{0.0};
        double endMs{0.0};
        bool loop{false};
    };

    std::optional<TimelineSelectionView> getViewTimelineSelection() const;

    /** Stores the range and loop mode as non-dirty project view state. */
    void setViewTimelineSelection(std::optional<TimelineSelectionView> selection);

    /** Persisted playhead position in ms. Defaults to 0. */
    double getPlayheadMs() const;

    /** Update the persisted playhead position. Does NOT mark the project dirty. */
    void setPlayheadMs(double playheadMs);

    /** Project tempo in BPM. Defaults to 100. */
    double getBpm() const;

    /** Update the tempo. Marks the project dirty as a normal property edit. */
    void setBpm(double bpm);

    /** True once the project tempo has been auto-seeded from the first musical
     *  clip placed on a track. Prevents later clips (or derived stems) from
     *  overriding an already-established project tempo. */
    bool isBpmSeeded() const;

    /** Record whether the project tempo has been auto-seeded. Does NOT mark dirty. */
    void setBpmSeeded(bool seeded);

    /** App-level preference (default on): whether the first clip on a track seeds
     *  the project tempo. Runtime-only (not persisted with the project) — the
     *  renderer re-pushes it on every bridge (re)connect and when it changes. */
    bool seedProjectTempoFromFirstClip() const { return seedProjectTempoFromFirstClip_; }
    void setSeedProjectTempoFromFirstClip(bool enabled) { seedProjectTempoFromFirstClip_ = enabled; }

    double getProjectLengthMs() const;

    /** Update the persisted project length. Marks dirty. */
    void setProjectLengthMs(double lengthMs);

    // Empty audio-output fields mean no project-level override.
    juce::String getAudioOutputTypeName() const;
    juce::String getAudioOutputDeviceName() const;

    // Empty strings clear the project override so user-scope preferences apply.
    void setAudioOutput(const juce::String& typeName, const juce::String& deviceName);

    // Zero means no project override; renderer falls back to user/default sample rate.
    int getTargetSampleRate() const;

    // Passing 0 clears the project sample-rate override.
    void setTargetSampleRate(int sampleRate);

    // Renderer-owned export settings are round-tripped verbatim.
    juce::String getExportSettingsJson() const;

    // Export choices persist without affecting dirty state or undo.
    void setExportSettingsJson(const juce::String& json);

    // Shared by live playback and export so rendered output matches monitoring.
    float getMasterVolume() const;

    // Unity is suppressed so legacy projects round-trip without an extra property.
    void setMasterVolume(float volume);

    // New projects opt in explicitly; absent remains off for older project files.
    bool getSafetyLimiterEnabled() const;
    void setSafetyLimiterEnabled(bool enabled);

    // Project-bus compression amount. Zero is an exact bypass and remains absent on disk.
    float getProjectMixGlueAmount() const;
    bool setProjectMixGlueAmount(float amount);

    // Bar-label offset for the timeline ruler. 0 (default) labels the first bar "1";
    // -1 labels it "0" so a lead-in bar can sit before bar one. Marks dirty.
    int getBarCounterStart() const;
    void setBarCounterStart(int barCounterStart);

    // Displayed bar a mixdown begins from (default 1). An export preference, not an edit.
    int getMixdownStartBar() const;
    void setMixdownStartBar(int mixdownStartBar);

    // Monitoring metronome click toggle. Default off. Persisted with the project but applied
    // SILENTLY — toggling it neither marks the project dirty nor enters the undo stack (mirrored
    // into the clean snapshot, like view state).
    bool getMetronomeEnabled() const;
    void setMetronomeEnabled(bool enabled);

    // Clip Editor metronome enabled flag. Independent of the main metronome; persisted the same
    // way — SILENTLY (never dirty, never undoable, mirrored into the clean snapshot).
    bool getClipEditorMetronomeEnabled() const;
    void setClipEditorMetronomeEnabled(bool enabled);

    // Library items persist imported sources; rich metadata is re-read by the renderer.

    /** Add (or update the file path of) a library item. Marks dirty. */
    bool addLibraryItem(const juce::String& itemId, const juce::String& filePath, const juce::String& fileName = {},
                        double durationMs = 0.0, int sampleRate = 0, int channelCount = 0,
                        const juce::String& playbackPath = {}, const juce::String& key = {},
                        const juce::String& kind = {}, const juce::String& displayName = {},
                        const juce::String& sourceItemId = {}, const juce::String& sourceClipId = {},
                        std::optional<double> sourceInMs = std::nullopt, double sourceDurationMs = -1.0,
                        int collapsedFlag = -1, const juce::String& mediaId = {});

    /** Remove a library item by id. Returns true if it existed. Marks dirty. */
    bool removeLibraryItem(const juce::String& itemId);

    // Remove a library item WITHOUT marking the project dirty or recording an undo step.
    // Used for a "clean up project files" removal, where the item's generated file is
    // deleted from disk: the change is irreversible (it cannot be put back), so it must
    // not appear as an unsaved, undoable edit. The removal is mirrored into the clean
    // snapshot so it never registers as a pending change.
    bool removeLibraryItemNonDirty(const juce::String& itemId);

    // Derived BPM metadata is regenerated from source and does not mark dirty.
    bool setLibraryItemBpm(const juce::String& itemId, double bpm);

    // Derived beat metadata is regenerated from source and does not mark dirty.
    bool setLibraryItemBeats(const juce::String& itemId, const std::vector<double>& beatTimesSec);

    // Derived beat anchor supports renderer beat-grid layout without marking dirty.
    bool setLibraryItemBeatAnchor(const juce::String& itemId, double anchorSec);

    /** Record/clear how many whole beats of music a derived item's file contains.
     *  Pass 0 to clear. See {@link musicalLengthBpm} for why this outranks detection. */
    bool setLibraryItemMusicalBeats(const juce::String& itemId, int beats);
    int getLibraryItemMusicalBeats(const juce::String& itemId) const;

    /** The item's current beat-grid phase, or 0 when it has none. Returns 0 for a stored
     *  value that is not a usable time, so a corrupt project cannot poison a caller that
     *  is only trying to leave the phase where it already was. */
    double getLibraryItemBeatAnchorSec(const juce::String& itemId) const;

    // A hand-set tempo/beat grid is a deliberate user edit (unlike automatic
    // analysis): it writes bpm/beats/anchor through the UndoManager and marks the
    // project dirty, so it is undoable via EDIT_UNDO. Clears the variable-tempo and
    // low-confidence flags (a manual grid is treated as confident, fixed music).
    bool setLibraryItemManualTempo(const juce::String& itemId, double bpm,
                                   const std::vector<double>& beatTimesSec, double beatAnchorSec);

    // Decoded-WAV cache paths are derived metadata and do not mark dirty.
    bool setLibraryItemPlaybackPath(const juce::String& itemId, const juce::String& playbackPath);

    // Relinking the library item updates all clips that reference it.
    bool setLibraryItemFilePath(const juce::String& itemId, const juce::String& filePath);

    /** Read a library item's source file path. */
    juce::String getLibraryItemFilePath(const juce::String& itemId) const;

    /** Read a library item's media GUID (the key into the project's metadata/covers store). */
    juce::String getLibraryItemMediaId(const juce::String& itemId) const;
    juce::var getLibraryItemAttribution(const juce::String& itemId) const;
    struct LegacyRecordingIds
    {
        juce::File projectDirectory;
        mutable std::unordered_map<juce::String, juce::String> byPath;
        juce::String forPath(const juce::String& path) const;
    };
    static juce::var resolveAttribution(const juce::ValueTree& library, const juce::String& itemId,
                                        const LegacyRecordingIds& legacyIds);
    juce::var deriveAttribution(const juce::String& parentId, double parentInMs, double parentDurationMs,
                                double ratio, bool sameFile = false) const;
    bool setLibraryItemAttribution(const juce::String& itemId, const juce::var& attribution);

    /** Read the id of the item this one was derived from, or an empty string if it is an original. */
    juce::String getLibraryItemSourceItemId(const juce::String& itemId) const;

    /**
        The id this item should inherit its tempo from, or an empty string when it must be
        analysed on its own audio.

        A derived item's original tempo belongs to the item it was cut from (ADR 0024), which
        was analysed over its whole length; a saved sample or clip is often only a few seconds
        long, far too short to detect a trustworthy tempo from. Returns empty for an original,
        for a one-shot (which holds no tempo at all), and when the source has no tempo to give.
    */
    juce::String getTempoInheritanceSourceId(const juce::String& itemId) const;

    juce::String getLibraryItemPlaybackPath(const juce::String& itemId) const;

    // Empty key clears the detected-key override.
    bool setLibraryItemKey(const juce::String& itemId, const juce::String& key);

    // Saved-clip warp defaults mirror clip warp fields for copy-on-drop consistency.
    bool setLibraryItemWarp(const juce::String& itemId,
                            std::optional<bool> warpEnabled,
                            std::optional<juce::String> warpMode,
                            std::optional<double> tempoRatio,
                            bool tempoRatioClear,
                            std::optional<double> semitones,
                            std::optional<double> cents);

    // Re-analysis clears derived metadata without marking the project dirty.
    bool clearLibraryItemAnalysis(const juce::String& itemId);

    // Clip ingest prefers cached WAVs when available.
    juce::String getLibraryItemPlaybackPathForSource(const juce::String& sourceFilePath) const;

    // Variable-tempo analysis suppresses project-BPM seeding without marking dirty.
    bool setLibraryItemVariableTempo(const juce::String& itemId, bool variable);

    // Low-confidence analysis feeds auto-classification without marking dirty.
    bool setLibraryItemLowConfidence(const juce::String& itemId, bool lowConfidence);

    // Classification override beats low-confidence auto-classification.
    bool setLibraryItemAudioType(const juce::String& itemId, const juce::String& audioType);

    // Marks a baked sample library item as scratch-origin: links it to the notation
    // pattern (scratchPatternId) for re-editing and to the self-contained source
    // snapshot WAV (scratchSourcePath) used to re-prepare the editor session. Additive
    // metadata on a kind="sample" item; older builds ignore the unknown properties.
    bool setLibraryItemScratchMeta(const juce::String& itemId,
                                   const juce::String& scratchPatternId,
                                   const juce::String& scratchSourcePath,
                                   bool undoable = false);

    // Marks a kind="sample" item as having come from a recording (ADR 0030).
    // Additive metadata in the same shape as the scratch markers above; older
    // builds ignore the unknown property.
    bool setLibraryItemRecordingOrigin(const juce::String& itemId, bool undoable = false);

    // Empty when the item is not a scratch-origin sample.
    juce::String getLibraryItemScratchPatternId(const juce::String& itemId) const;
    juce::String getLibraryItemScratchSourcePath(const juce::String& itemId) const;

    // User override to hide a library tile's cover art without deleting the shared media
    // store image (a per-item display flag persisted in the project; marks dirty).
    bool setLibraryItemCoverArtHidden(const juce::String& itemId, bool hidden);

    // Per-item custom cover: the basename of an override image copied into the project's
    // covers dir, shown instead of the shared media-store cover. Empty clears it. Persisted
    // in the project; marks dirty.
    bool setLibraryItemCoverArtOverride(const juce::String& itemId, const juce::String& coverFile);

    bool hasLibraryItemForPath(const juce::String& filePath) const;

    /** Restore `kind` on library items that older projects persisted wrongly (a saved
     *  sample demoted to a plain source, or a stem demoted by a reanalyse). Returns how
     *  many items were repaired. Applied wherever a project tree is read; see the
     *  definition. The static overload works on a bare LIBRARY tree so the cross-project
     *  import — which reads a tree without building a ProjectState — repairs it too.
     *
     *  `projectDir` is the folder the tree was read from. Generated artifacts are
     *  identified by living under it, so without it only the id-prefix rule can run. */
    int repairLegacyLibraryItemKinds(const juce::File& projectDir = {});
    static int repairLibraryItemKinds(juce::ValueTree& library, const juce::File& projectDir);

    // Duration in ms for a library item by id, or 0 when unknown. Used to build
    // a rigid manual beat grid spanning the source.
    double getLibraryItemDurationMs(const juce::String& itemId) const;

    double getLibraryItemBpmForPath(const juce::String& filePath) const;

    juce::var libraryAsJson() const;

    /** Add a timeline marker at an absolute project position in ms. Marks dirty. */
    bool addMarker(const juce::String& markerId, double positionMs);

    /** Move an existing timeline marker. Returns false when no marker matches. */
    bool moveMarker(const juce::String& markerId, double positionMs);

    /** Remove an existing timeline marker. Returns false when no marker matches. */
    bool removeMarker(const juce::String& markerId);

    /**
     * Remove every timeline marker, returning how many went.
     *
     * Used when the last track goes: a marker names a place on a timeline, and with no
     * tracks there is no timeline and no ruler time to name. Undoable in whatever
     * transaction the caller is already in, so the markers come back with the track.
     */
    int clearMarkers();

    /**
     * Keep every timeline marker on the same bar when the project tempo changes.
     *
     * A marker names a musical place — the drop, the last bar of the intro — not a
     * wall-clock instant, so it is scaled by `previousBpm / newBpm` exactly as clip
     * starts are. Left in milliseconds, markers slide off the material they were
     * dropped against the moment the tempo is edited.
     *
     * Returns the number of markers moved; a no-op (either BPM unusable, or unchanged)
     * returns 0.
     */
    int retimeMarkersForTempoChange(double previousBpm, double newBpm);

    /** Snapshot persisted timeline markers for PROJECT_STATE. */
    juce::var markersAsJson() const;
    int getMarkerCount() const noexcept;
    bool hasMarkerNear(double positionMs, double toleranceMs = 1.0) const noexcept;

    /** Persist a scratch pattern. Updates in place when the id already exists (idempotent).
     *  Validates via `scratch::parsePattern()` before touching the tree. */
    bool addScratchPattern(const juce::var& patternData);

    /** Update an existing scratch pattern's data. Returns false when the id is unknown.
     *  Validates via `scratch::parsePattern()` before mutating. */
    bool updateScratchPattern(const juce::String& patternId, const juce::var& patternData);

    /** Remove a saved scratch pattern by id. Returns true if it existed. */
    bool removeScratchPattern(const juce::String& patternId);

    /** Rename a saved scratch pattern. Returns false when the id is unknown. */
    bool renameScratchPattern(const juce::String& patternId, const juce::String& newName);

    /** True when the given pattern id already exists in the tree. */
    bool hasScratchPattern(const juce::String& patternId) const noexcept;

    /** Snapshot persisted scratch patterns for PROJECT_STATE. */
    juce::var scratchPatternsAsJson() const;

    juce::var tracksAsJson() const;

    const juce::ValueTree& getTree() const noexcept
    {
        return root;
    }

    // Preserves root node identity for listeners; clears undo because loads are a new baseline.
    juce::Result replaceTree(const juce::ValueTree& newTree, const juce::File& projectDir = {});

    // Rewrite every absolute filePath/playbackFilePath that lives under `oldRoot`
    // so it points at the same relative location under `newRoot`. Used when a
    // project's temporary generated artifacts are relocated into its saved folder.
    // Returns the number of paths rewritten. Does not touch the undo history.
    int rebaseArtifactPaths(const juce::File& oldRoot, const juce::File& newRoot);

    /** Access the shared undo manager (Phase 7 will surface this in the UI). */
    juce::UndoManager& getUndoManager() noexcept
    {
        return undoManager;
    }

    // Undo / redo the last transaction, suppressing per-action dirty recomputation and
    // running a single equivalence check afterwards. The dirty listener otherwise fires a
    // full-tree `isEquivalentTo` scan for every raw action a transaction unwinds (then
    // discards all but the last), which dominates undo cost on large projects. Returns the
    // UndoManager result. Callers still drive the engine rebuild / broadcast themselves.
    bool performUndo();
    bool performRedo();

    // Entities touched by the most recent performUndo/performRedo. Lets the caller apply an
    // incremental engine update (only the touched clips) instead of a full rebuild that
    // re-opens a reader for every clip. `needsFullRebuild` is set for any change the fast path
    // can't safely handle — structural child edits (add/remove/reorder/reparent), a clip
    // relink/rebind, or a change to a non-clip/track node (project settings, markers, tracks) —
    // telling the caller to fall back to a complete rebuild.
    struct UndoChangeSet
    {
        juce::StringArray clipIds;
        juce::StringArray removedTrackIds;
        bool needsFullRebuild = false;
    };
    const UndoChangeSet& lastUndoChangeSet() const noexcept { return lastUndoChangeSet_; }

  private:
    juce::ValueTree findTrack(const juce::String& trackId) const;
    juce::ValueTree findClip(const juce::String& clipId) const;
    EffectiveClipTiming resolveClipEffectiveTiming(const juce::ValueTree& clip) const;

    static juce::var buildTransitionsJson(const juce::ValueTree& track);

    // Transition math uses warp-scaled timeline footprints.
    bool clipTimelineSpanMs(const juce::String& clipId, double& startMs, double& endMs) const;

    // Valid transitions require a proper tail/head overlap with no third-clip intrusion.
    bool transitionOverlapMs(const juce::ValueTree& track,
                             const juce::String& leftClipId, const juce::String& rightClipId,
                             double& overlapStartMs, double& overlapEndMs) const;

    void valueTreePropertyChanged(juce::ValueTree& /*tree*/,
                                  const juce::Identifier& /*property*/) override;
    void valueTreeChildAdded(juce::ValueTree& /*parent*/, juce::ValueTree& /*child*/) override;
    void valueTreeChildRemoved(juce::ValueTree& /*parent*/, juce::ValueTree& /*child*/,
                               int /*index*/) override;
    void valueTreeChildOrderChanged(juce::ValueTree& /*parent*/, int /*oldIndex*/,
                                    int /*newIndex*/) override;

    void setDirty(bool d);
    void recomputeDirty();

    // While a performUndo/performRedo is running, `recordingChangeSet_` points at the change
    // set the listener callbacks classify each reverted edit into (touched clip ids, or
    // needs-full-rebuild for anything the incremental path can't handle).
    void recordUndoChange(const juce::ValueTree& tree, const juce::Identifier* property);

    // Mirrors non-edit state into cleanSnapshot so undo cannot leave phantom dirty deltas.
    void setNonDirtyRootProperty(const juce::Identifier& id, const juce::var& value);

    // Derived library metadata mirrors into cleanSnapshot so background analysis stays non-dirty.
    bool mutateDerivedLibraryItem(const juce::String& itemId,
                                  const std::function<void(juce::ValueTree&)>& mutator);

    juce::ValueTree root;
    juce::ValueTree cleanSnapshot;
    LegacyRecordingIds legacyRecordingIds;
    static juce::var readItemAttribution(const juce::ValueTree& item, const LegacyRecordingIds& legacyIds);
    juce::UndoManager undoManager;
    bool dirty{false};
    bool pluginEdited{false};
    // Runtime-only: resolves a plugin identifier against the installed catalogue. Never
    // serialised, because which plugins exist is a property of the machine, not the project.
    std::function<bool(const juce::String&)> pluginAvailabilityProbe;
    // App-level preference (default on): whether the first clip seeds project tempo.
    // Runtime-only; re-pushed by the renderer on connect and on change.
    bool seedProjectTempoFromFirstClip_{true};
    // Counter, not bool, so nested dirty-suppression scopes cannot unsuppress an outer scope.
    int suppressDirtyDepth{0};
    // Counter, for the same reason: attributes dirty transitions to background analysis.
    int backgroundDirtyDepth{0};
    DirtyChangedCallback onDirtyChanged;

    // Populated by performUndo/performRedo (see lastUndoChangeSet); `recordingChangeSet_` is
    // non-null only for the duration of the undo/redo so the listener can classify each edit.
    UndoChangeSet lastUndoChangeSet_;
    UndoChangeSet* recordingChangeSet_{nullptr};

    // RAII keeps dirty-suppression exception-safe and nest-safe.
    class SuppressDirtyScope
    {
    public:
        explicit SuppressDirtyScope(ProjectState& owner) noexcept : state(owner)
        {
            ++state.suppressDirtyDepth;
        }
        ~SuppressDirtyScope() noexcept { --state.suppressDirtyDepth; }
        SuppressDirtyScope(const SuppressDirtyScope&) = delete;
        SuppressDirtyScope& operator=(const SuppressDirtyScope&) = delete;

    private:
        ProjectState& state;
    };

    // RAII points the change-set recorder at a target for the duration of an undo/redo and always
    // clears it — even if the UndoManager or a listener throws — so a stray later edit can never be
    // misclassified into a stale change set.
    class RecordingChangeSetScope
    {
    public:
        RecordingChangeSetScope(ProjectState& owner, UndoChangeSet& target) noexcept : state(owner)
        {
            state.recordingChangeSet_ = &target;
        }
        ~RecordingChangeSetScope() noexcept { state.recordingChangeSet_ = nullptr; }
        RecordingChangeSetScope(const RecordingChangeSetScope&) = delete;
        RecordingChangeSetScope& operator=(const RecordingChangeSetScope&) = delete;

    private:
        ProjectState& state;
    };

    /**
     * Whether a library item is classified as a one-shot ("simple"). Such an item
     * has no pulse, so every tempo-grid writer refuses it — see
     * `ProjectStateLibraryAnalysis.cpp`.
     */
    static bool isOneShotItem(const juce::ValueTree& item);

    /** As {@link isOneShotItem}, but inheriting the classification through
     *  `sourceItemId` the way the renderer's `libraryItemIsSimple` does. Use this
     *  wherever a tempo is about to be resolved (ADR 0024). */
    static bool isOneShotItemInherited(const juce::ValueTree& item, const juce::ValueTree& library);

    /** Strip the grid from one-shot items an older project saved with one, pinning the
     *  ratio it implied onto any clip that was warping against it so the audio is
     *  unchanged. Runs inside the load migration; see the definition. */
    static void migrateOneShotTempo(juce::ValueTree& root);

    /**
     * The tempo implied by an item's recorded musical length, or 0 when it has none.
     *
     * A sample cut from a gridded source records how many whole beats of music the
     * file contains (`musicalBeats`). That is a measurement of the audio, not an
     * opinion about it, so it is the most reliable tempo the item can have:
     * `beats * 60000 / durationMs`. Detection on a two-bar excerpt is not — it sees
     * about eight beats and lands a few percent out, which is directly visible as a
     * clip that no longer warps to a whole number of bars. See ADR 0024.
     */
    static double musicalLengthBpm(const juce::ValueTree& item);

    // Central identifiers make property typos link-time failures.
    static const juce::Identifier kProject;
    static const juce::Identifier kTrack;
    static const juce::Identifier kClip;
    static const juce::Identifier kId;
    static const juce::Identifier kName;
    static const juce::Identifier kGain;
    static const juce::Identifier kMuted;
    static const juce::Identifier kSoloed;
    static const juce::Identifier kHeightPx;
    static const juce::Identifier kFilePath;
    static const juce::Identifier kOffsetMs;
    static const juce::Identifier kInMs;
    static const juce::Identifier kDurationMs;
    static const juce::Identifier kSampleRate;
    static const juce::Identifier kChannelCount;
    static const juce::Identifier kColorIndex;
    static const juce::Identifier kLocked;
    static const juce::Identifier kReversed;
    static const juce::Identifier kBeatOffsetMs;
    static const juce::Identifier kBrake;
    static const juce::Identifier kBackspin;
    static const juce::Identifier kScratchPatternId;
    static const juce::Identifier kViewPxPerSecond;
    static const juce::Identifier kViewScrollX;
    static const juce::Identifier kViewSelectedTrack;
    static const juce::Identifier kViewFxPanelOpen;
    static const juce::Identifier kViewFxTab;
    static const juce::Identifier kViewSnapGrid;
    static const juce::Identifier kViewTimelineSelectionStartMs;
    static const juce::Identifier kViewTimelineSelectionEndMs;
    static const juce::Identifier kViewTimelineSelectionLoop;
    static const juce::Identifier kPlayheadMs;
    static const juce::Identifier kBpm;
    static const juce::Identifier kBpmSeeded;
    static const juce::Identifier kProjectLengthMs;
    static const juce::Identifier kAudioOutputTypeName;
    static const juce::Identifier kAudioOutputDeviceName;
    static const juce::Identifier kTargetSampleRate;
    static const juce::Identifier kExportSettingsJson;
    static const juce::Identifier kMasterVolume;
    static const juce::Identifier kSafetyLimiterEnabled;
    static const juce::Identifier kMixGlueAmount;
    static const juce::Identifier kBarCounterStart;
    static const juce::Identifier kMixdownStartBar;
    static const juce::Identifier kMetronomeEnabled;
    static const juce::Identifier kClipEditorMetronomeEnabled;
    static const juce::Identifier kLibrary;
    static const juce::Identifier kLibraryItem;
    static const juce::Identifier kMarkers;
    static const juce::Identifier kMarker;
    static const juce::Identifier kPositionMs;
    static const juce::Identifier kBeats;
    static const juce::Identifier kBeatAnchorSec;
    static const juce::Identifier kMusicalBeats;
    static const juce::Identifier kPlaybackFilePath;
    static const juce::Identifier kVariableTempo;
    static const juce::Identifier kLowConfidence;
    static const juce::Identifier kAudioType;
    static const juce::Identifier kKey;
    static const juce::Identifier kKind;
    static const juce::Identifier kSourceItemId;
    static const juce::Identifier kScratchSourcePath;
    static const juce::Identifier kRecordingOrigin;
    static const juce::Identifier kSourceClipId;
    static const juce::Identifier kSourceInMs;
    static const juce::Identifier kSourceDurationMs;
    static const juce::Identifier kMediaId;
    static const juce::Identifier kDisplayName;
    static const juce::Identifier kClipName;
    static const juce::Identifier kCollapsed;
    static const juce::Identifier kCoverArtHidden;
    static const juce::Identifier kCoverArtOverride;
    static const juce::Identifier kLibraryItemId;

    // Reused on clip library items as copy-on-drop defaults.
    static const juce::Identifier kWarpEnabled;
    static const juce::Identifier kWarpMode;
    static const juce::Identifier kTempoRatio;
    static const juce::Identifier kSemitones;
    static const juce::Identifier kCents;
    static const juce::Identifier kPendingAutoWarp;

    // Sends persist only when non-zero.
    static const juce::Identifier kSendReverb;
    static const juce::Identifier kSendDelay;
    static const juce::Identifier kPan;

    // Tone defaults are suppressed for byte-equivalent legacy round-trips.
    static const juce::Identifier kToneBassDb;
    static const juce::Identifier kToneMidDb;
    static const juce::Identifier kToneTrebleDb;
    static const juce::Identifier kToneFilter;

    // Leveler is currently persisted as the user-facing amount knob.
    static const juce::Identifier kLevelerAmount;
    static const juce::Identifier kPunchAmount;
    static const juce::Identifier kSaturationDrive;
    static const juce::Identifier kSaturationMix;
    static const juce::Identifier kBitCrusherRate;
    static const juce::Identifier kBitCrusherBits;
    static const juce::Identifier kBitCrusherBoost;
    static const juce::Identifier kBitCrusherMix;

    // Envelope stays one array property for atomic edits.
    static const juce::Identifier kEnvelopePoints;
    static const juce::Identifier kEnvelopeTimeMs;
    static const juce::Identifier kEnvelopeGain;

    // Per-track effect automation: one `automation` array of `{ paramId, points }`
    // lanes; each point is `{ timeMs, value }`.
    static const juce::Identifier kAutomation;
    static const juce::Identifier kAutomationParamId;
    static const juce::Identifier kAutomationPoints;
    static const juce::Identifier kAutomationTimeMs;
    static const juce::Identifier kAutomationValue;
    static const juce::Identifier kAutomationLaneView;
    static const juce::Identifier kAutomationLaneHeightPx;

    // Transition overlap is derived, never stored.
    static const juce::Identifier kTransition;
    static const juce::Identifier kLeftClipId;
    static const juce::Identifier kRightClipId;
    static const juce::Identifier kRecipe;
    static const juce::Identifier kRecipeKind;

    // Phase 5 — project-shared Reverb bus. Scalars are 0..1 linear.
    static const juce::Identifier kReverbSize;
    static const juce::Identifier kReverbDecay;
    static const juce::Identifier kReverbTone;
    static const juce::Identifier kReverbMix;

    // Delay noteValue is a tempo-locked beat division; other values are 0..1.
    static const juce::Identifier kDelayNoteValue;
    static const juce::Identifier kDelayFeedback;
    static const juce::Identifier kDelayTone;
    static const juce::Identifier kDelayMix;

    // Scratch pattern persistence identifiers live in ScratchPatternState.h (scratch_ids namespace).
};

class AudioEngine;

// Clears clips with no transition so they stay on the null fast path.
void syncClipEdgeFades(AudioEngine& engine, const ProjectState& project);

} // namespace silverdaw
