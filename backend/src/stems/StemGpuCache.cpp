#include "StemGpuCache.h"

#include "OnnxLogging.h"
#include "StemOnnxProvider.h"
#include "StemRunCancellation.h"
#include "StemStepTimer.h"
#include "WindowsMLProviders.h"

#include <iomanip>
#include <iostream>
#include <sstream>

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
        if (file.isSymbolicLink() || file.getSize() <= 0) return {};
        entries.add(identity(file));
    }
    entries.sort(false);
    return entries.joinIntoString("\n");
}

juce::String modelDigest(const juce::File& graph)
{
    auto digest = modelFileSha256(graph);
    const auto weights = graph.getSiblingFile(graph.getFileName() + ".data");
    if (digest.isEmpty() || !weights.existsAsFile()) return digest;
    const auto external = modelFileSha256(weights);
    return external.isEmpty() ? juce::String{} : digest + ":" + external;
}

bool matchingArtifacts(const juce::File& directory, const juce::String& manifest)
{
    return manifest.isNotEmpty() && manifest == artifacts(directory);
}

std::vector<juce::File> otherRevisions(const StemGpuCache& target)
{
    std::vector<juce::File> revisions;
    const auto parent = target.directory.getParentDirectory();
    if (!parent.isDirectory() || parent.isSymbolicLink()) return revisions;
    for (const auto& dir : parent.findChildFiles(juce::File::findDirectories, false, "*",
                                                 juce::File::FollowSymlinks::no))
    {
        const auto name = dir.getFileName();
        if (dir == target.directory || dir.isSymbolicLink() || name.length() > 16 ||
            !name.containsOnly("0123456789abcdef")) continue;
        revisions.push_back(dir);
    }
    return revisions;
}

// Only newer approvals can prove that a replacement download is byte-identical.
StemGpuCache findRedownload(const StemGpuCache& target)
{
    juce::String digest;
    for (const auto& dir : otherRevisions(target))
    {
        const auto manifest = dir.getChildFile("ready").loadFileAsString();
        if (!manifest.startsWith(target.compatibility)) continue;
        if (digest.isEmpty()) digest = modelDigest(target.graph);
        if (digest.isEmpty()) break;
        if (manifest.upToFirstOccurrenceOf("\n", false, false) != target.compatibility + digest ||
            !matchingArtifacts(dir, manifest.fromFirstOccurrenceOf("\n", false, false))) continue;
        auto match = target;
        match.directory = dir;
        log::info("stem-perf", "AMD cache matched model contents: " + target.graph.getFileName());
        return match;
    }

    return target;
}

StemGpuCache cacheEntry(const juce::File& root, const juce::File& graph, const juce::String& device,
                        RoformerGpu rewrite = RoformerGpu::AMD)
{
    const auto pack = roformerPackCandidate(graph);
    const auto* version = pack == RoformerPack::Vocals ? "roformer-amd-vocals-v2:" :
                          pack != RoformerPack::Rhythm ? "v1:" :
                          rewrite == RoformerGpu::AmdLegacyRhythm ? "roformer-standard-v1:" : "roformer-amd-rhythm-v2:";
    const auto config = version + juce::String(Ort::GetVersionString()) + ":" + device + ":";
    const auto weights = graph.getSiblingFile(graph.getFileName() + ".data");
    const auto files = identity(graph) + (weights.existsAsFile() ? ":" + identity(weights) : juce::String{});
    const auto key = juce::String::toHexString((config + files).hashCode64());
    return {root.getChildFile(graph.getFileName()).getChildFile(key), graph, pack, rewrite,
            "v2:" + juce::String::toHexString(config.hashCode64()) + ":"};
}

// Compilation, fresh-process verification and inference must present the same graph to AMD.
std::unique_ptr<Ort::Session> loadAmdSession(const StemGpuCache& cache, Ort::Env& env,
                                             const Ort::SessionOptions& options, const StemCancelFn& shouldCancel,
                                             const juce::String& jobId, GpuGraphCache* graphs = nullptr)
{
    auto local = options.Clone();
    local.AddConfigEntry("ep.amdgpuexecutionprovider.cache_dir", cache.providerDirectory().c_str());
    if (cache.pack)
        return tryGpuRoformerSession(env, local, cache.graph, *cache.pack, cache.rewrite, shouldCancel, jobId, graphs);
    return loadCancellable(env, local, shouldCancel, cache.graph.getFullPathName().toWideCharPointer());
}
} // namespace

std::string StemGpuCache::providerDirectory() const
{
    // AMD reads cache_dir with operator>> on std::filesystem::path, not as a raw string.
    const auto path = directory.getFullPathName().toStdString();
    if (path.find_first_of(" \t\r\n") == std::string::npos) return path;
    std::ostringstream encoded;
    encoded << std::quoted(path);
    return encoded.str();
}

StemGpuCache configuredStemGpuCache(const juce::File& graph, const juce::String& device)
{
    const auto root = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_CACHE_" + graph.getFileName(), {});
    if (!juce::File::isAbsolutePath(root)) return {};
    auto cache = stemGpuCache(juce::File(root), graph, device);
    if (cache.directory == juce::File() || cache.ready()) return cache;
    // Legacy approvals include absolute file paths. Reuse them in place rather than forcing a rebuild.
    const auto legacy = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_CACHE", {});
    if (juce::File::isAbsolutePath(legacy))
    {
        auto previous = stemGpuCache(juce::File(legacy), graph, device);
        if (previous.ready()) return previous;
    }
    return cache;
}

StemGpuCache stemGpuCache(const juce::File& root, const juce::File& graph, const juce::String& device)
{
    if (root == juce::File() || device.isEmpty() || !graph.existsAsFile()) return {};
    const auto current = cacheEntry(root, graph, device);
    if (current.ready()) return current;
    if (current.pack == RoformerPack::Rhythm)
    {
        const auto previous = cacheEntry(root, graph, device, RoformerGpu::AmdLegacyRhythm);
        if (previous.ready()) return previous;
        const auto restored = findRedownload(previous);
        if (restored.ready()) return restored;
    }
    return findRedownload(current);
}

bool detail::recoverStemGpuCache(const StemGpuCache& target, const juce::File& scratch,
                                 const juce::String& expectedDigest,
                                 const std::function<void(const StemGpuCache&)>& verify)
{
    if (expectedDigest.isEmpty() || !scratch.isDirectory() || scratch.isSymbolicLink() ||
        scratch.getNumberOfChildFiles(juce::File::findFilesAndDirectories) != 0) return false;
    for (const auto& dir : otherRevisions(target))
    {
        const auto marker = dir.getChildFile("ready");
        const auto original = marker.loadFileAsString();
        if (marker.isSymbolicLink() || original.startsWith("v2:") || !matchingArtifacts(dir, original)) continue;
        if (modelDigest(target.graph) != expectedDigest) return false;
        // A provider cache miss can start a new compilation. Never let that alter the original.
        for (const auto& file : dir.findChildFiles(juce::File::findFiles, false, "*.mxr"))
            if (!file.copyFileTo(scratch.getChildFile(file.getFileName()))) return false;
        auto probe = target;
        probe.directory = scratch;
        const auto before = artifacts(scratch);
        if (before.isEmpty()) return false;
        verify(probe);
        if (!matchingArtifacts(scratch, before) || !matchingArtifacts(dir, original) ||
            marker.loadFileAsString() != original || modelDigest(target.graph) != expectedDigest) return false;
        return marker.replaceWithText(target.compatibility + expectedDigest + "\n" + original, false, false, "\n");
    }
    return false;
}

bool StemGpuCache::ready() const
{
    if (directory == juce::File()) return false;
    const auto manifest = directory.getChildFile("ready").loadFileAsString();
    if (!manifest.startsWith("v2:")) return matchingArtifacts(directory, manifest);
    return manifest.startsWith(compatibility) &&
           matchingArtifacts(directory, manifest.fromFirstOccurrenceOf("\n", false, false));
}

bool StemGpuCache::approve() const
{
    if (directory == juce::File()) return false;
    const auto files = artifacts(directory);
    if (files.isEmpty()) return false;
    const auto digest = modelDigest(graph);
    return digest.isNotEmpty() &&
           directory.getChildFile("ready").replaceWithText(compatibility + digest + "\n" + files, false, false, "\n");
}

std::unique_ptr<Ort::Session> StemGpuCache::loadReady(Ort::Env& env, const Ort::SessionOptions& options,
                                                     const StemCancelFn& shouldCancel, const juce::String& jobId,
                                                     GpuGraphCache* graphs) const
{
    if (!ready())
        throw StemSeparationError(StemFailureCode::Model,
                                  "The AMD GPU model is not ready. Check preparation in Preferences > Stems.");
    return loadAmdSession(*this, env, options, shouldCancel, jobId, graphs);
}

int runStemModelPreparation(StemPreparationMode mode)
{
    const auto logDir = juce::SystemStats::getEnvironmentVariable("SILVERDAW_LOG_DIR", {});
    if (juce::File::isAbsolutePath(logDir)) log::initialise(logDir);
    const auto path = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_GRAPH", {});
    if (!juce::File::isAbsolutePath(path) || !juce::File(path).hasFileExtension("onnx")) return 1;
    const auto requested = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_PROVIDER", {});
    if (requested != "auto" && !windowsMLGpuSpec(requested)) return 1;
    const auto providers = findWindowsMLProviders();
    if (!providers) return 1;
    const auto selected = providers->select(requested);
    if (!selected || !selected->installed) return requested == "auto" ? 0 : 1;
    if (selected->name != amdProvider) return 0;

    auto env = makeOrtEnv("stem-install");
    Ort::SessionOptions options;
    juce::String registered;
    const auto provider = configureWindowsMLGpu(env, options, registered, amdProvider);
    const auto cache = configuredStemGpuCache(juce::File(path), provider.cacheDevice);
    if (cache.directory == juce::File()) return 1;
    if (cache.ready()) return 0;
    if (mode == StemPreparationMode::Check) return 11; // SETUP_REQUIRED in stemModelPreparation.ts
    if (mode == StemPreparationMode::Recover)
    {
        const auto legacy = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_CACHE", {});
        const auto digest = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_MODEL_DIGEST", {});
        if (!cache.pack || !juce::File::isAbsolutePath(legacy)) return 1;
        const auto rewrite = cache.pack == RoformerPack::Rhythm ? RoformerGpu::AmdLegacyRhythm : RoformerGpu::AMD;
        const auto target = cacheEntry(juce::File(legacy), cache.graph, provider.cacheDevice, rewrite);
        const auto recovered = detail::recoverStemGpuCache(target, juce::File::getCurrentWorkingDirectory(), digest,
            [&](const StemGpuCache& probe)
            {
                const auto session = loadAmdSession(probe, env, options, {}, "recover");
                checkWindowsMLAssignment(*session, cache.graph.getFileName(), amdProvider);
            });
        return recovered ? 0 : 11;
    }
    const bool verify = mode == StemPreparationMode::Verify;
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
