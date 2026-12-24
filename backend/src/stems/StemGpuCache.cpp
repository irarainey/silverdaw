#include "StemGpuCache.h"

#include "OnnxLogging.h"
#include "StemOnnxProvider.h"
#include "StemRunCancellation.h"
#include "StemStepTimer.h"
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

// Compilation, fresh-process verification and inference must present the same graph to AMD.
std::unique_ptr<Ort::Session> loadAmdSession(const StemGpuCache& cache, Ort::Env& env,
                                             const Ort::SessionOptions& options, const StemCancelFn& shouldCancel,
                                             const juce::String& jobId)
{
    auto local = options.Clone();
    local.AddConfigEntry("ep.amdgpuexecutionprovider.cache_dir", cache.directory.getFullPathName().toRawUTF8());
    if (cache.pack)
        return tryGpuRoformerSession(env, local, cache.graph, *cache.pack, RoformerGpu::AMD, shouldCancel, jobId);
    return loadCancellable(env, local, shouldCancel, cache.graph.getFullPathName().toWideCharPointer());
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
    const auto pack = roformerPackCandidate(graph);
    // Rewritten graphs cannot consume a cache compiled from the original export.
    const auto* version = pack == RoformerPack::Vocals ? "roformer-amd-vocals-v2:" :
                          pack == RoformerPack::Rhythm ? "roformer-standard-v1:" : "v1:";
    const auto key = version + juce::String(Ort::GetVersionString()) +
                     ":" + device + ":" + identity(graph) +
                     (weights.existsAsFile() ? ":" + identity(weights) : juce::String{});
    return {root.getChildFile(graph.getFileName()).getChildFile(juce::String::toHexString(key.hashCode64())), graph, pack};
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

std::unique_ptr<Ort::Session> StemGpuCache::loadReady(Ort::Env& env, const Ort::SessionOptions& options,
                                                     const StemCancelFn& shouldCancel, const juce::String& jobId) const
{
    if (!ready())
        throw StemSeparationError(StemFailureCode::Model,
                                  "The AMD GPU model is not ready. Check preparation in Preferences > Stems.");
    return loadAmdSession(*this, env, options, shouldCancel, jobId);
}

int runStemModelPreparation(bool verify)
{
    const auto logDir = juce::SystemStats::getEnvironmentVariable("SILVERDAW_LOG_DIR", {});
    if (juce::File::isAbsolutePath(logDir)) log::initialise(logDir);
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
    const auto before = artifacts(cache.directory);
    if (verify && before.isEmpty()) return 1;
    if (!verify) std::cout << "compiling\n" << std::flush;
    const auto* phase = verify ? "verify" : "compile";
    const auto model = cache.graph.getFileName();
    const StemStepTimer timer(phase, "amd-session", "model=" + model);
    try
    {
        const auto session = loadAmdSession(cache, env, options, {}, phase);
        timer.finish();
        checkWindowsMLAssignment(*session, model, amdProvider);
    }
    catch (const Ort::Exception& error)
    {
        log::warn("stem-perf", "AMD " + juce::String(phase) + " failed: " + error.what());
        throw;
    }
    // Verify in a fresh process: an in-memory hit does not help the next launch.
    if (!verify) return artifacts(cache.directory).isEmpty() ? 1 : 10;
    if (before != artifacts(cache.directory)) return 1;
    return cache.approve() ? 0 : 1;
}

} // namespace silverdaw::stems
