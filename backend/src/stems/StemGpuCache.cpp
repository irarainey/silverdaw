#include "StemGpuCache.h"

#include "OnnxLogging.h"
#include "StemSeparator.h"
#include "WindowsMLProviders.h"

#include <iostream>

namespace silverdaw::stems
{
namespace
{
juce::String identity(const juce::File& file)
{
    return file.getFullPathName() + ":" + juce::String(file.getFileIdentifier()) + ":" +
           juce::String(file.getSize()) + ":" + juce::String(file.getLastModificationTime().toMilliseconds());
}

juce::String artifacts(const juce::File& directory)
{
    juce::StringArray entries;
    for (const auto& file : directory.findChildFiles(juce::File::findFiles, false, "*.mxr"))
    {
        if (file.getSize() <= 0) return {};
        entries.add(identity(file));
    }
    entries.sort(false);
    return entries.joinIntoString("\n");
}
} // namespace

juce::File stemGpuCacheRoot()
{
    const auto root = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_CACHE", {});
    return juce::File::isAbsolutePath(root) ? juce::File(root) : juce::File{};
}

StemGpuCache stemGpuCache(const juce::File& root, const juce::File& graph, const juce::String& device)
{
    if (root == juce::File() || device.isEmpty() || !graph.existsAsFile()) return {};
    const auto weights = graph.getSiblingFile(graph.getFileName() + ".data");
    const auto key = "v1:" + juce::String(Ort::GetVersionString()) + ":" + device + ":" + identity(graph) +
                     (weights.existsAsFile() ? ":" + identity(weights) : juce::String{});
    return {root.getChildFile(graph.getFileName()).getChildFile(juce::String::toHexString(key.hashCode64()))};
}

bool StemGpuCache::ready() const
{
    if (directory == juce::File()) return false;
    const auto manifest = directory.getChildFile("ready").loadFileAsString();
    return manifest.isNotEmpty() && manifest == artifacts(directory);
}

bool StemGpuCache::approve() const
{
    if (directory == juce::File()) return false;
    const auto manifest = artifacts(directory);
    return manifest.isNotEmpty() && directory.getChildFile("ready").replaceWithText(manifest, false, false, "\n");
}

void StemGpuCache::apply(Ort::SessionOptions& options) const
{
    options.AddConfigEntry("ep.amdgpuexecutionprovider.cache_dir", directory.getFullPathName().toRawUTF8());
}

void StemGpuCache::requireReady(Ort::SessionOptions& options) const
{
    if (!ready())
        throw StemSeparationError(StemFailureCode::Model,
                                  "The AMD GPU model is not ready. Check preparation in Preferences > Stems.");
    apply(options);
}

int runStemModelPreparation(bool verify)
{
    const auto path = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_GRAPH", {});
    if (!juce::File::isAbsolutePath(path) || !juce::File(path).hasFileExtension("onnx")) return 1;
    const auto requested = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_PROVIDER", {});
    if (requested != "auto" && !windowsMLGpuSpec(requested)) return 1;
    const auto providers = findWindowsMLProviders();
    if (!providers) return 1;
    const auto selected = selectWindowsMLProvider(*providers, requested);
    if (!selected || !selected->installed) return requested == "auto" ? 0 : 1;
    if (selected->name != amdProvider) return 0;

    auto env = makeOrtEnv("stem-install");
    Ort::SessionOptions options;
    juce::String registered;
    const auto provider = configureWindowsMLGpu(env, options, registered, amdProvider);
    const auto cache = stemGpuCache(stemGpuCacheRoot(), juce::File(path), provider.cacheDevice);
    if (cache.directory == juce::File()) return 1;
    if (cache.ready()) return 0;
    // A killed compiler can leave a partial file that the provider would try to load on retry.
    if (!verify)
    {
        if (!cache.directory.getChildFile("ready").deleteFile()) return 1;
        for (const auto& file : cache.directory.findChildFiles(juce::File::findFiles, false, "*.mxr"))
            if (!file.deleteFile()) return 1;
    }
    if (cache.directory.createDirectory().failed()) return 1;
    cache.apply(options);
    const auto before = artifacts(cache.directory);
    if (verify && before.isEmpty()) return 1;
    if (!verify) std::cout << "compiling\n" << std::flush;
    Ort::Session session(env, path.toWideCharPointer(), options);
    checkWindowsMLAssignment(session, "install", amdProvider);
    // Verify in a fresh process: an in-memory hit does not help the next launch.
    if (!verify) return artifacts(cache.directory).isEmpty() ? 1 : 10;
    if (before != artifacts(cache.directory)) return 1;
    return cache.approve() ? 0 : 1;
}

} // namespace silverdaw::stems
