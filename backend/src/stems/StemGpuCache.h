#pragma once

#include "StemOnnxProvider.h"

namespace silverdaw::stems
{

// Only the installation worker may build or approve a new cache.
struct StemGpuCache
{
    juce::File directory;
    bool ready() const;
    bool approve() const;
    void requireReady(Ort::SessionOptions& options) const;
    void apply(Ort::SessionOptions& options) const;
};

StemGpuCache stemGpuCache(const juce::File& root, const juce::File& graph, const juce::String& device);
juce::File stemGpuCacheRoot();
int runStemModelPreparation(bool verify);

} // namespace silverdaw::stems
