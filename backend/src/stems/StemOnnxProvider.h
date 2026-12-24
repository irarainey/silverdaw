#pragma once

#include <functional>
#include <juce_core/juce_core.h>
#include <onnxruntime_cxx_api.h>
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
#include "GpuRoformerGraph.h"
#endif

namespace silverdaw
{

struct StemGpuHeadroom
{
    juce::uint64 physicalMiB = 0;
    juce::uint64 commitMiB = 0;
    juce::uint64 localMiB = 0;
};

struct StemOnnxProvider
{
    bool usesGpu = false;
    bool unifiedMemory = false;
    std::function<juce::String()> memorySample;
    juce::String windowsML;
    juce::String cacheDevice;
    std::function<StemGpuHeadroom()> sharedHeadroom;

#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    std::optional<stems::RoformerGpu> roformerRewrite(stems::RoformerPack pack) const;
#endif
    bool isDirectML() const noexcept { return usesGpu && windowsML.isEmpty(); }
    bool singleGpuModel(bool directMLMemoryRetry) const noexcept
    {
        return (usesGpu && unifiedMemory) || (isDirectML() && directMLMemoryRetry);
    }
    bool canPreloadRhythm(bool directMLMemoryRetry) const;
    juce::String name() const { return windowsML.isNotEmpty() ? windowsML : juce::String(usesGpu ? "directml" : "cpu"); }
};

StemOnnxProvider configureStemOnnxProvider(Ort::SessionOptions& options, bool useGpu);
#ifdef SILVERDAW_WINDOWS_ML
StemOnnxProvider configureWindowsMLGpu(Ort::Env& env, Ort::SessionOptions& options, juce::String& registered,
                                       const juce::String& requested);
void checkWindowsMLAssignment(const Ort::Session& session, const juce::String& model, const juce::String& provider);
#endif

} // namespace silverdaw
