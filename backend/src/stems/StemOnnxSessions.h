#pragma once

#include <map>
#include <memory>
#include <vector>

#include "StemGpuFallback.h"
#include "StemProgressPlan.h"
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
    double vocalChunkWeight() const { return timings.vocalWeight(usesGpu); }
    bool singleGpuModel() const noexcept { return usesGpu && (unifiedMemory || lowMemoryRetry); }
    void preload(const StemModelPass& pass, size_t tensorCount);
    void releasePreloaded(const juce::File& vocal = {}, const juce::File& rhythm = {}) noexcept;

    // Returns inference time in milliseconds, excluding model loading.
    double run(const StemModelPass& pass, int chunk, const Ort::Value* inputs,
               Ort::Value* outputs, size_t tensorCount);

private:
    struct Model
    {
        juce::File file;
        bool speculative = false;
        std::unique_ptr<Ort::Session> session;
        std::vector<Ort::AllocatedStringPtr> names;
        std::vector<const char*> inputs, outputs;
    };

    Model& load(const StemModelPass& pass, int chunk, size_t tensorCount, bool retry);

    Ort::Env env;
    Ort::SessionOptions options;
    StemGpuFallbackState fallback;
    StemChunkTimings timings;
    bool configured = false;
    bool usesGpu = false;
    bool unifiedMemory = false;
    bool lowMemoryRetry = false;
    std::map<juce::String, Model> models;
};

} // namespace silverdaw
