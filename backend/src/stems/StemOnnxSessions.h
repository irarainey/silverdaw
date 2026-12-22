#pragma once

#include <map>
#include <memory>
#include <vector>

#include "StemGpuFallback.h"
#include "StemRunCancellation.h"

namespace silverdaw
{

struct StemModelPass
{
    const juce::String& jobId;
    juce::String model;
    juce::File file;
    int totalChunks;
    const StemCancelFn& shouldCancel;
    const StemModelStateFn& onModelState;
    bool roformer;
};

void runWithStemRetry(bool usingGpu, const StemCancelFn& shouldCancel,
                      const std::function<void()>& attempt,
                      const std::function<bool(bool, const juce::String&)>& reconfigure);

// Only one inference runs at a time, including when rhythm overlaps vocal cleanup.
class StemOnnxSessions
{
public:
    StemOnnxSessions();
    bool configure(bool requestGpu);
    void clear() noexcept;

    // Returns inference time in milliseconds, excluding model loading.
    double run(const StemModelPass& pass, int chunk, const Ort::Value* inputs,
               Ort::Value* outputs, size_t tensorCount);

private:
    struct Model
    {
        juce::File file;
        std::unique_ptr<Ort::Session> session;
        std::vector<Ort::AllocatedStringPtr> names;
        std::vector<const char*> inputs, outputs;
    };

    Model& load(const StemModelPass& pass, int chunk, size_t tensorCount, bool retry);

    Ort::Env env;
    Ort::SessionOptions options;
    StemGpuFallbackState fallback;
    bool configured = false;
    bool usesGpu = false;
    bool unifiedMemory = false;
    bool lowMemoryRetry = false;
    std::map<juce::String, Model> models;
};

} // namespace silverdaw
