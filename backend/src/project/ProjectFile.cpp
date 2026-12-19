#include "ProjectFile.h"

#include "ProjectPerformanceTrace.h"
#include "ValueTreeJson.h"
#include "Version.h"

#include <optional>

#if JUCE_WINDOWS
#include <windows.h>
#endif

namespace silverdaw::ProjectFile
{

namespace
{

constexpr const char* kSchemaVersionKey = "schemaVersion";
constexpr const char* kAppVersionKey = "appVersion";
constexpr const char* kSavedAtKey = "savedAt";
constexpr const char* kProjectKey = "project";
constexpr const char* kAppVersionValue = silverdaw::kBackendVersion;

/** ISO-8601 (millisecond precision, UTC) timestamp for `savedAt`. */
juce::String isoTimestampNowUtc()
{
    return juce::Time::getCurrentTime().toISO8601(true);
}

// Properties whose string value is a filesystem path that should travel with the
// project. The rewrite is location-based: a path inside the project folder is
// stored relative to it (so the folder is portable across machines / sync roots);
// anything outside — original source files and machine-local caches — stays
// absolute. Applied only at the on-disk JSON boundary; the in-memory tree and the
// bridge snapshot always hold absolute paths.
const juce::StringArray kPortablePathKeys{"filePath", "playbackFilePath"};

juce::String toPortablePath(const juce::String& stored, const juce::File& projectDir,
                            const juce::File& artifactRoot)
{
    if (stored.isEmpty() || !juce::File::isAbsolutePath(stored))
    {
        return stored;
    }
    const juce::File source(stored);
    if (artifactRoot != juce::File{} && source.isAChildOf(artifactRoot))
        return source.getRelativePathFrom(artifactRoot);
    const juce::String rel = source.getRelativePathFrom(projectDir);
    // Cross-drive targets come back absolute; targets that escape the project
    // folder start with ".." — both keep their absolute path.
    if (juce::File::isAbsolutePath(rel) || rel.startsWith(".."))
    {
        return stored;
    }
    return rel;
}

juce::String fromPortablePath(const juce::String& stored, const juce::File& projectDir)
{
    if (stored.isEmpty() || juce::File::isAbsolutePath(stored))
    {
        return stored;
    }
    return projectDir.getChildFile(stored).getFullPathName();
}

bool replaceFileAtomically(const juce::File& tempFile, const juce::File& targetFile)
{
#if JUCE_WINDOWS
    const auto& tempPath = tempFile.getFullPathName();
    const auto& targetPath = targetFile.getFullPathName();
    return ::MoveFileExW(tempPath.toWideCharPointer(), targetPath.toWideCharPointer(),
                         MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
#else
    return tempFile.moveFileTo(targetFile);
#endif
}

// Recursively rewrite portable path properties throughout the serialised project
// var. `forSave` chooses the direction (absolute→relative vs relative→absolute).
void rewritePortablePaths(juce::var& node, const juce::File& projectDir, bool forSave,
                          const juce::File& artifactRoot = {})
{
    if (auto* arr = node.getArray())
    {
        for (auto& element : *arr)
        {
            rewritePortablePaths(element, projectDir, forSave, artifactRoot);
        }
        return;
    }

    auto* obj = node.getDynamicObject();
    if (obj == nullptr)
    {
        return;
    }

    auto& props = obj->getProperties();
    for (int i = 0; i < props.size(); ++i)
    {
        const auto name = props.getName(i);
        if (kPortablePathKeys.contains(name.toString()))
        {
            const juce::String stored = props.getValueAt(i).toString();
            const juce::String converted =
                forSave ? toPortablePath(stored, projectDir, artifactRoot) : fromPortablePath(stored, projectDir);
            if (converted != stored)
            {
                obj->setProperty(name, converted);
            }
        }
        else
        {
            // Child objects/arrays are reference-counted, so mutating through this
            // copy updates the shared underlying node in place.
            juce::var child = props.getValueAt(i);
            rewritePortablePaths(child, projectDir, forSave, artifactRoot);
        }
    }
}

juce::Result writeProjectJsonAtomically(const juce::File& file, const juce::var& rootVar,
                                        std::optional<juce::Time> modificationTime = std::nullopt)
{
    const auto& target = file.getFullPathName();
    if (target.isEmpty())
    {
        return juce::Result::fail("Save target path is empty");
    }

    const juce::File tempFile = file.getSiblingFile(file.getFileName() + ".tmp");
    if (tempFile.existsAsFile())
    {
        tempFile.deleteFile();
    }

    if (!tempFile.create().wasOk())
    {
        return juce::Result::fail("Cannot create temp file " + tempFile.getFullPathName());
    }

    juce::String jsonString;
    {
        const ProjectPerformanceSpan formatting(ProjectPerformancePhase::JsonFormatting);
        jsonString = juce::JSON::toString(rootVar);
    }
    bool written = false;
    {
        const ProjectPerformanceSpan writing(ProjectPerformancePhase::FileWrite);
        written = tempFile.replaceWithText(jsonString);
    }
    if (!written)
    {
        tempFile.deleteFile();
        return juce::Result::fail("Failed to write project JSON to " + tempFile.getFullPathName());
    }

    // Stamp the staged file: recovery must never see a newer timestamp, even briefly.
    if (modificationTime && !tempFile.setLastModificationTime(*modificationTime))
    {
        tempFile.deleteFile();
        return juce::Result::fail("Could not preserve project modification time: " + target);
    }

    bool replaced = false;
    {
        const ProjectPerformanceSpan replacing(ProjectPerformancePhase::AtomicReplace);
        replaced = replaceFileAtomically(tempFile, file);
    }
    if (!replaced)
    {
        tempFile.deleteFile();
        return juce::Result::fail("Failed to replace project file " + file.getFullPathName());
    }

    return juce::Result::ok();
}

} // namespace

juce::Result save(const juce::File& file, const ProjectState& project, const juce::File& artifactRoot)
{
    const auto& projectTree = project.getTree();
    if (!projectTree.isValid())
    {
        return juce::Result::fail("Project state has no valid root");
    }

    auto* rootObj = new juce::DynamicObject();
    rootObj->setProperty(kSchemaVersionKey, kCurrentSchemaVersion);
    rootObj->setProperty(kAppVersionKey, kAppVersionValue);
    rootObj->setProperty(kSavedAtKey, isoTimestampNowUtc());

    juce::var projectVar;
    {
        const ProjectPerformanceSpan serialization(ProjectPerformancePhase::TreeSerialization);
        projectVar = ValueTreeJson::toVar(projectTree);
    }
    if (projectVar.isVoid())
    {
        return juce::Result::fail("Failed to serialise project tree to JSON");
    }
    // Store project-internal artifact paths relative to the project folder so the
    // whole folder is portable; sources and machine-local caches stay absolute.
    juce::var portableVar = projectVar;
    {
        const ProjectPerformanceSpan paths(ProjectPerformancePhase::PortablePaths);
        rewritePortablePaths(portableVar, file.getParentDirectory(), /*forSave=*/true, artifactRoot);
    }
    rootObj->setProperty(kProjectKey, portableVar);

    return writeProjectJsonAtomically(file, juce::var(rootObj));
}

juce::Result saveViewState(const juce::File& file, const ProjectState& project, ViewStateScope scope)
{
    if (!file.existsAsFile())
    {
        return juce::Result::fail("File does not exist: " + file.getFullPathName());
    }

    juce::var rootVar;
    const auto parseResult = juce::JSON::parse(file.loadFileAsString(), rootVar);
    if (parseResult.failed())
    {
        return juce::Result::fail("Malformed project file: " + parseResult.getErrorMessage());
    }

    auto* rootObj = rootVar.getDynamicObject();
    if (rootObj == nullptr)
    {
        return juce::Result::fail("Project file is not a JSON object");
    }

    auto projectVar = rootObj->getProperty(kProjectKey);
    auto* projectObj = projectVar.getDynamicObject();
    if (projectObj == nullptr)
    {
        return juce::Result::fail("Project file has no \"project\" object");
    }

    if (const auto settings = project.getExportSettingsJson(); settings.isNotEmpty())
        projectObj->setProperty("exportSettingsJson", settings);
    else
        projectObj->removeProperty("exportSettingsJson");
    if (const auto bar = project.getMixdownStartBar(); bar != 1)
        projectObj->setProperty("mixdownStartBar", bar);
    else
        projectObj->removeProperty("mixdownStartBar");

    if (scope == ViewStateScope::ExportPreferencesOnly)
        return writeProjectJsonAtomically(file, rootVar, file.getLastModificationTime());

    rootObj->setProperty(kSavedAtKey, isoTimestampNowUtc());
    projectObj->setProperty("viewScrollX", juce::jmax(0.0, project.getViewScrollX()));
    // Floor matches the renderer's MIN_PX_PER_SECOND (timeline constants) and
    // ProjectState::setViewPxPerSecond's clamp, so a zoom-to-fit level for a
    // long project survives save/load.
    projectObj->setProperty("viewPxPerSecond", juce::jmax(0.1, project.getViewPxPerSecond()));
    projectObj->setProperty("playheadMs", juce::jmax(0.0, project.getPlayheadMs()));
    projectObj->setProperty("viewSelectedTrack", project.getViewSelectedTrack());
    projectObj->setProperty("viewFxPanelOpen", project.getViewFxPanelOpen());
    // An empty grid means "never set"; leave the key out so a load falls back
    // to the renderer's default rather than persisting a meaningless value.
    if (const auto snapGrid = project.getViewSnapGrid(); snapGrid.isNotEmpty())
    {
        projectObj->setProperty("viewSnapGrid", snapGrid);
    }
    // Same reasoning as the grid above.
    if (const auto fxTab = project.getViewFxTab(); fxTab.isNotEmpty())
    {
        projectObj->setProperty("viewFxTab", fxTab);
    }
    if (const auto timelineSelection = project.getViewTimelineSelection())
    {
        projectObj->setProperty("viewTimelineSelectionStartMs", timelineSelection->startMs);
        projectObj->setProperty("viewTimelineSelectionEndMs", timelineSelection->endMs);
        projectObj->setProperty("viewTimelineSelectionLoop", timelineSelection->loop);
    }
    else
    {
        projectObj->removeProperty("viewTimelineSelectionStartMs");
        projectObj->removeProperty("viewTimelineSelectionEndMs");
        projectObj->removeProperty("viewTimelineSelectionLoop");
    }
    // Persist the monitoring metronome toggle alongside view state (it's silent — never dirty —
    // so this targeted write is what keeps it consistent across open/close). Default-off omits the
    // field to match the project round-trip convention.
    if (project.getMetronomeEnabled())
        projectObj->setProperty("metronomeEnabled", true);
    else if (projectObj->hasProperty("metronomeEnabled"))
        projectObj->removeProperty("metronomeEnabled");
    if (project.getClipEditorMetronomeEnabled())
        projectObj->setProperty("clipEditorMetronomeEnabled", true);
    else if (projectObj->hasProperty("clipEditorMetronomeEnabled"))
        projectObj->removeProperty("clipEditorMetronomeEnabled");
    rootObj->setProperty(kProjectKey, projectVar);

    return writeProjectJsonAtomically(file, rootVar);
}

juce::Result removeLibraryItems(const juce::File& file, const juce::StringArray& itemIds)
{
    if (itemIds.isEmpty()) return juce::Result::ok();
    // An unsaved project has nothing persisted yet — the item was never written to disk.
    if (!file.existsAsFile()) return juce::Result::ok();

    juce::var rootVar;
    const auto parseResult = juce::JSON::parse(file.loadFileAsString(), rootVar);
    if (parseResult.failed())
    {
        return juce::Result::fail("Malformed project file: " + parseResult.getErrorMessage());
    }

    auto* rootObj = rootVar.getDynamicObject();
    if (rootObj == nullptr)
    {
        return juce::Result::fail("Project file is not a JSON object");
    }

    auto projectVar = rootObj->getProperty(kProjectKey);
    auto* projectObj = projectVar.getDynamicObject();
    if (projectObj == nullptr)
    {
        return juce::Result::fail("Project file has no \"project\" object");
    }

    auto* projectChildren = projectObj->getProperty(ValueTreeJson::kChildrenKey).getArray();
    if (projectChildren == nullptr) return juce::Result::ok(); // no children => no library

    // Locate the LIBRARY child node.
    juce::DynamicObject* libraryObj = nullptr;
    for (auto& childVar : *projectChildren)
    {
        auto* childObj = childVar.getDynamicObject();
        if (childObj != nullptr
            && childObj->getProperty(ValueTreeJson::kTypeKey).toString() == "LIBRARY")
        {
            libraryObj = childObj;
            break;
        }
    }
    if (libraryObj == nullptr) return juce::Result::ok();

    auto* items = libraryObj->getProperty(ValueTreeJson::kChildrenKey).getArray();
    if (items == nullptr) return juce::Result::ok();

    bool removedAny = false;
    for (int i = items->size(); --i >= 0;)
    {
        auto* itemObj = items->getReference(i).getDynamicObject();
        if (itemObj == nullptr) continue;
        if (itemIds.contains(itemObj->getProperty("id").toString()))
        {
            items->remove(i);
            removedAny = true;
        }
    }
    if (!removedAny) return juce::Result::ok(); // already gone — leave the file untouched

    rootObj->setProperty(kSavedAtKey, isoTimestampNowUtc());
    return writeProjectJsonAtomically(file, rootVar);
}

LoadResult loadTree(const juce::File& file, juce::ValueTree& projectTree)
{
    LoadResult result;

    if (!file.existsAsFile())
    {
        result.error = "File does not exist: " + file.getFullPathName();
        return result;
    }

    const auto jsonText = file.loadFileAsString();
    if (jsonText.isEmpty())
    {
        result.error = "Project file is empty: " + file.getFullPathName();
        return result;
    }

    juce::var rootVar;
    const auto parseResult = juce::JSON::parse(jsonText, rootVar);
    if (parseResult.failed())
    {
        result.error = "Malformed project file: " + parseResult.getErrorMessage();
        return result;
    }

    auto* rootObj = rootVar.getDynamicObject();
    if (rootObj == nullptr)
    {
        result.error = "Project file is not a JSON object";
        return result;
    }

    // Refuse newer schemas so incompatible fields are not silently dropped.
    const auto schemaVar = rootObj->getProperty(kSchemaVersionKey);
    result.schemaVersion = static_cast<int>(schemaVar);
    if (result.schemaVersion <= 0)
    {
        result.error = "Project file is missing a valid schemaVersion";
        return result;
    }
    if (result.schemaVersion > kCurrentSchemaVersion)
    {
        result.error = juce::String("Project was saved by a newer Silverdaw (schemaVersion ")
                       + juce::String(result.schemaVersion) + " > " + juce::String(kCurrentSchemaVersion)
                       + "). Upgrade Silverdaw to open this file.";
        return result;
    }

    // Unknown compatible sibling keys are ignored for forward compatibility.
    const auto projectVar = rootObj->getProperty(kProjectKey);
    if (!projectVar.isObject())
    {
        result.error = "Project file has no \"project\" object";
        return result;
    }

    // Resolve project-internal artifact paths (stored relative to the folder) back
    // to absolute against this file's location before decoding the tree.
    juce::var resolvedVar = projectVar;
    rewritePortablePaths(resolvedVar, file.getParentDirectory(), /*forSave=*/false);

    auto decodedTree = ValueTreeJson::fromVar(resolvedVar);
    if (!decodedTree.isValid())
    {
        result.error = "Failed to decode \"project\" object as a ValueTree";
        return result;
    }

    projectTree = decodedTree;
    result.ok = true;
    return result;
}

LoadResult load(const juce::File& file, ProjectState& project)
{
    juce::ValueTree projectTree;
    auto result = loadTree(file, projectTree);
    if (!result.ok)
    {
        return result;
    }

    auto replaceResult = project.replaceTree(projectTree, file.getParentDirectory());
    if (!replaceResult.wasOk())
    {
        result.error = replaceResult.getErrorMessage();
        result.ok = false;
        return result;
    }

    return result;
}

} // namespace silverdaw::ProjectFile
