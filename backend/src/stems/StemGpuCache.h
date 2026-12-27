#pragma once

#include "GpuRoformerGraph.h"

namespace silverdaw::stems
{

// Only the installation worker may build or approve a new cache.
struct StemGpuCache
{
    juce::File directory;
    juce::File graph;
    std::optional<RoformerPack> pack;
    RoformerGpu rewrite = RoformerGpu::AMD;
    juce::String compatibility;
    std::string providerDirectory() const;
    bool ready() const;
    bool approve() const;
    std::unique_ptr<Ort::Session> loadReady(Ort::Env& env, const Ort::SessionOptions& options,
                                            const std::function<bool()>& shouldCancel, const juce::String& jobId,
                                            GpuGraphCache* graphs = nullptr) const;
};

StemGpuCache stemGpuCache(const juce::File& root, const juce::File& graph, const juce::String& device);
StemGpuCache configuredStemGpuCache(const juce::File& graph, const juce::String& device);
enum class StemPreparationMode { Check, Compile, Verify, Recover };
int runStemModelPreparation(StemPreparationMode mode);

namespace detail
{
bool recoverStemGpuCache(const StemGpuCache& target, const juce::File& scratch, const juce::String& expectedDigest,
                         const std::function<void(const StemGpuCache&)>& verify);
}

} // namespace silverdaw::stems
