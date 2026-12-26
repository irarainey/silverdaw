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
    bool ready() const;
    bool approve() const;
    std::unique_ptr<Ort::Session> loadReady(Ort::Env& env, const Ort::SessionOptions& options,
                                            const std::function<bool()>& shouldCancel, const juce::String& jobId) const;
};

StemGpuCache stemGpuCache(const juce::File& root, const juce::File& graph, const juce::String& device);
juce::File stemGpuCacheRoot();
int runStemModelPreparation(bool verify);

} // namespace silverdaw::stems
