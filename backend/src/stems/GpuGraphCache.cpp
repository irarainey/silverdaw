#include "GpuGraphCache.h"

#include "Log.h"
#include "StemSeparator.h"

#include <windows.h>

namespace silverdaw::stems
{
namespace
{
bool hasGraphMemory()
{
    MEMORYSTATUSEX memory{};
    memory.dwLength = sizeof(memory);
    // The rhythm conversion holds both the source and the rewritten graph.
    constexpr auto reserve = 2ULL * 1024 * 1024 * 1024;
    return GlobalMemoryStatusEx(&memory) && memory.ullAvailPhys >= reserve && memory.ullAvailPageFile >= reserve;
}
} // namespace

GpuGraphCache::~GpuGraphCache()
{
    cancelStage();
}

void GpuGraphCache::cancelStage() noexcept
{
    if (!staging.valid()) return;
    stop.store(true);
    staging = {};
}

void GpuGraphCache::invalidate(RoformerPack pack) noexcept
{
    if (pack == RoformerPack::Vocals) vocal = {};
    else
    {
        cancelStage();
        rhythm = {};
    }
}

void GpuGraphCache::stageRhythm(const juce::File& file, RoformerGpu gpu, const juce::String& jobId)
{
    const StemModelStamp stamp(file, false);
    if (rhythm.gpu == gpu && rhythm.stamp == stamp && (rhythm.graph || staging.valid())) return;
    invalidate(RoformerPack::Rhythm);
    if (!hasGraphMemory() || roformerPackCandidate(file) != RoformerPack::Rhythm) return;
    rhythm = {stamp, gpu, {}};
    stop.store(false);
    try
    {
        staging = std::async(std::launch::async, [this, file, gpu, jobId]
        {
            return prepareGpuGraph(file, RoformerPack::Rhythm, gpu, [this] { return stop.load(); }, jobId);
        });
    }
    catch (const std::exception& error)
    {
        log::warn("stems", "Deferring rhythm preparation: " + juce::String(error.what()));
    }
}

GpuGraphCache::Graph GpuGraphCache::get(const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                                       const StemCancelFn& shouldCancel, const juce::String& jobId)
{
    throwIfStemCancelled(shouldCancel);
    const StemModelStamp stamp(file, pack == RoformerPack::Vocals);
    auto& entry = pack == RoformerPack::Vocals ? vocal : rhythm;
    if (entry.gpu != gpu || !(entry.stamp == stamp)) invalidate(pack);
    if (entry.graph)
    {
        log::info("stem-perf", "gpu-graph job=" + jobId + " cache=hit model=" + file.getFileName());
        return entry.graph;
    }
    std::string bytes;
    if (pack == RoformerPack::Rhythm && staging.valid())
    {
        try
        {
            while (staging.wait_for(std::chrono::milliseconds(50)) != std::future_status::ready)
                throwIfStemCancelled(shouldCancel);
            bytes = staging.get();
        }
        catch (const StemSeparationError&) { throw; }
        catch (const std::exception& error)
        {
            log::warn("stems", "Retrying rhythm preparation: " + juce::String(error.what()));
        }
    }
    if (bytes.empty()) bytes = prepareGpuGraph(file, pack, gpu, shouldCancel, jobId);
    throwIfStemCancelled(shouldCancel);
    auto graph = std::make_shared<const std::string>(std::move(bytes));
    constexpr size_t limit = 320ULL * 1024 * 1024;
    if (!graph->empty() && graph->capacity() <= limit && hasGraphMemory())
        entry = {stamp, gpu, graph};
    return graph;
}
} // namespace silverdaw::stems
