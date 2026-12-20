#pragma once

#include <juce_core/juce_core.h>

namespace silverdaw
{

class AudioEngine;
class ProjectState;
class DecodedCache;

// Per-process project path state; empty means the project has never been saved.
struct ProjectSession
{
    juce::String currentPath;
    struct PreparedScratch
    {
        juce::String sessionId;
        juce::var attribution;
        juce::String reopenedScratchId;
        juce::var attributionForSave(const juce::String& destinationId) const;
    };
    PreparedScratch preparedScratch;
    juce::String projectSessionId = juce::Uuid().toString();

    void adoptProject(const juce::String& path)
    {
        currentPath = path;
        projectSessionId = juce::Uuid().toString();
    }
};

juce::StringArray collectClipIds(const ProjectState& projectState);

// Root of the per-session temporary workspace for an unsaved project's generated
// artifacts (separated stems, exported samples). Everything beneath it is
// discarded when the project is saved or a new project is started.
juce::File tempArtifactsRoot();

// Base directory for a generated-artifact category (e.g. "stems", "samples"):
// <projectDir>/<subdir> once the project is saved, else the temp workspace so
// unsaved work never lands outside the disposable temp area.
juce::File projectArtifactsBaseDir(const juce::String& projectPath, const juce::String& subdir);

// First save commits the copied artifacts and live paths only once the project file is on disk.
juce::Result saveProjectWithTempArtifacts(const juce::File& projectFile, const juce::File& tempRoot,
                                          AudioEngine& engine, ProjectState& projectState,
                                          juce::ThreadPool& peakPool, const DecodedCache& decodedCache);

// `reset` tells the renderer to discard optimistic local state before applying this snapshot.
juce::var buildProjectStateEnvelope(const ProjectSession& session, const ProjectState& projectState, bool reset);

// Undo/redo uses softReplace to reconcile removed entities without resetting renderer-local state.
juce::var buildSoftReplaceProjectStateEnvelope(const ProjectSession& session, ProjectState& projectState);

// Realigns every project-scoped engine setting that does not depend on clips (master gain,
// safety limiter, mix glue, metronome, beat repeat, timeline loop, shared reverb/delay).
// Shared by load/undo/redo and by PROJECT_NEW so the two can never drift apart.
void syncEngineProjectSettings(AudioEngine& engine, ProjectState& projectState);

// Caller must drop existing engine clips before rebuilding from project state.
void rebuildEngineFromProject(AudioEngine& engine, ProjectState& projectState,
                              juce::ThreadPool& peakPool, const DecodedCache& decodedCache);

// Copies every hosted plugin's live state chunk back into the project tree, so a save writes
// what the plugins currently sound like rather than what they sounded like when loaded
// (ADR 0025). Call immediately before serialising.
void captureTrackPluginStates(AudioEngine& engine, ProjectState& projectState,
                              const juce::String& onlyTrack = {}, const juce::String& onlySlot = {});

// Incremental undo/redo fast path: reconcile only the touched clips' engine state (position,
// trim, gain, warp, envelope, reverse, brake, backspin) in place, without tearing down and
// re-adding every clip (which re-opens a reader per clip). Returns false if any touched clip is
// no longer in the project — i.e. the transaction was structural after all — so the caller must
// fall back to a full rebuild. Only valid for non-structural, clip-only changes
// (see ProjectState::UndoChangeSet).
bool applyUndoClipChangesIncremental(AudioEngine& engine, ProjectState& projectState,
                                     const juce::StringArray& clipIds);

} // namespace silverdaw
