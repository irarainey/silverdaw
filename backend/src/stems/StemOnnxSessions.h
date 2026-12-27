#pragma once

#include <map>
#include <memory>
#include <vector>

#include "StemGpuFallback.h"
#include "StemGpuScheduling.h"
#include "StemModelStamp.h"
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
#include "GpuGraphCache.h"
#endif
#include "RoformerPerformance.h"
#include "StemOnnxProvider.h"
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

struct StemOutputSlice
{
    Ort::Value* tensors = nullptr;
    size_t first = 0;
    size_t count = 0;
};

void runWithStemRetry(bool usingGpu, StemGpuFallbackState& fallback, const StemCancelFn& shouldCancel,
                      const std::function<void()>& attempt,
                      const std::function<bool(bool, const juce::String&)>& reconfigure);

// Only one inference runs at a time, including when rhythm overlaps vocal cleanup.
class StemOnnxSessions
{
public:
  using ProviderSetup = decltype(&configureStemOnnxProvider);
  explicit StemOnnxSessions(ProviderSetup setup = configureStemOnnxProvider);
  [[nodiscard]] auto monitorJob(StemJobWatchdog* job)
  {
      return juce::ScopedValueSetter<StemJobWatchdog*>(watchdog, job);
  }
    bool configure(const StemSeparationRequest& request);
    juce::String gpuProvider() const { return provider.usesGpu ? provider.name() : juce::String{}; }
    void clear() noexcept;
    StemChunkTimings& progressTimings() noexcept { return timings; }
    void finishPass(const StemModelPass& pass, const RoformerPerformance& performance);
    bool preload(const StemModelPass& pass, size_t tensorCount);
    void preloadRhythm(const juce::String& jobId, const juce::File& file, const StemCancelFn& cancel);
    void stageRhythm(const juce::String& jobId, const juce::File& file);
    bool canOverlapSpectralWork() const
    {
        return !fallback.lowMemoryMode() && stems::canOverlapSpectralWork(provider, pace);
    }
    void keepWarm();
    void prepareFirst(const StemModelPass& pass, size_t tensorCount);
    void releasePreloaded(const juce::File& vocal = {}, const juce::File& rhythm = {}) noexcept;
    void invalidate(const juce::String& kind) noexcept;

    // Returns inference time in milliseconds, excluding model loading.
    double run(const StemModelPass& pass, int chunk, const Ort::Value* inputs, Ort::Value* outputs, size_t tensorCount,
               StemOutputSlice selected = {});

  private:
    struct Model
    {
        StemModelStamp stamp;
        bool matches(const StemModelPass& pass) const;
        bool speculative = false;
        bool splitRhythm = false;
        std::unique_ptr<Ort::Session> session;
        std::vector<Ort::AllocatedStringPtr> names;
        std::vector<const char*> inputs, outputs;
    };

    std::unique_ptr<Ort::Session> createStemSession(const StemModelPass& pass, Model& model);
    Model& load(const StemModelPass& pass, int chunk, size_t tensorCount, bool retry);
    void trimInactiveModels(const StemModelPass& pass);
    bool configure(bool requestGpu);
    bool tryWindowsML(const StemModelPass& pass, const std::function<void()>& attempt);
    bool withRecovery(const StemModelPass& pass, int chunk, const std::function<void(bool)>& attempt);

    const ProviderSetup setupProvider;
    Ort::Env env;
    Ort::SessionOptions options;
    StemGpuFallbackState fallback;
    StemJobWatchdog* watchdog = nullptr;
    StemChunkTimings timings;
    bool passRetried = false;
    bool configured = false;
    StemOnnxProvider provider;
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    stems::GpuGraphCache graphs;
#endif
#ifdef SILVERDAW_WINDOWS_ML
    juce::String registeredProvider;
    juce::String requestedProvider;
    unsigned providerGeneration = 0;
    bool skipWindowsML = false;
#endif
    std::map<juce::String, Model> models;
    stems::IdleStemSessions<decltype(models)> idle;
    StemGpuPace pace = StemGpuPace::Full;
};

} // namespace silverdaw
