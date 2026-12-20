#pragma once

#include "ProjectState.h"

#include <juce_core/juce_core.h>

namespace silverdaw::ProjectFile
{

// Bump when older loaders cannot safely read the format; newer schemas are refused.
constexpr int kCurrentSchemaVersion = 1;

struct LoadResult
{
    bool ok{false};
    juce::String error;
    int schemaVersion{0};
};

// Saves an atomic wrapper around the ValueTree JSON so root-level metadata can evolve independently.
// On first save, files copied from artifactRoot are already relative to the new project.
juce::Result save(const juce::File& file, const ProjectState& project, const juce::File& artifactRoot = {});

enum class ViewStateScope { All, ExportPreferencesOnly };

// An export-only write must also preserve the modification time used by crash recovery.
juce::Result saveViewState(const juce::File& file, const ProjectState& project,
                           ViewStateScope scope = ViewStateScope::All);

// Removes the given library items from an ALREADY-SAVED project file in place, leaving
// every other saved field (and the user's other unsaved in-memory edits) untouched. Used
// by a "clean up project files" removal: the item's generated file has just been deleted
// from disk, so pruning only that item from the saved project keeps the file consistent
// without committing anything else. A no-op success when the file does not exist yet (an
// unsaved project has nothing persisted to prune) or the items are already absent.
juce::Result removeLibraryItems(const juce::File& file, const juce::StringArray& itemIds);

// Leaves `project` untouched on failure; unknown compatible keys are ignored.
LoadResult load(const juce::File& file, ProjectState& project);

// Decodes a project file without constructing or mutating ProjectState. Callers
// that only need persisted records should use this to avoid load migrations.
LoadResult loadTree(const juce::File& file, juce::ValueTree& projectTree);

} // namespace silverdaw::ProjectFile
