#pragma once

#include <functional>
#include <juce_core/juce_core.h>
#include <onnxruntime_cxx_api.h>

namespace silverdaw
{

struct StemOnnxProvider
{
    bool usesGpu = false;
    bool unifiedMemory = false;
    std::function<juce::String()> memorySample;
    juce::String windowsML;

    bool isOpenVino() const { return windowsML == "OpenVINOExecutionProvider"; }
    bool isDirectML() const noexcept { return usesGpu && windowsML.isEmpty(); }
    bool singleGpuModel(bool directMLMemoryRetry) const noexcept
    {
        return (usesGpu && unifiedMemory) || (isDirectML() && directMLMemoryRetry);
    }
    juce::String name() const { return windowsML.isNotEmpty() ? windowsML : juce::String(usesGpu ? "directml" : "cpu"); }
};

StemOnnxProvider configureStemOnnxProvider(Ort::SessionOptions& options, bool useGpu);
#ifdef SILVERDAW_WINDOWS_ML
StemOnnxProvider configureWindowsMLGpu(Ort::Env& env, Ort::SessionOptions& options, juce::String& registered,
                                       const juce::String& requested);
void checkWindowsMLAssignment(const Ort::Session& session, const juce::String& model, const juce::String& provider);
#endif

} // namespace silverdaw
