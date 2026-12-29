#pragma once

#include "Log.h"
#include "StemGpuFallback.h"
#include "StemSeparator.h"

#include <chrono>
#include <functional>
#include <onnxruntime_cxx_api.h>
#include <onnxruntime_run_options_config_keys.h>
#include <optional>
#include <thread>
#include <utility>

namespace silverdaw::stems
{

struct InferenceChunk
{
    const juce::String& jobId;
    juce::String model;
    bool usesGpu;
    int number;
    int total;
    juce::String provider = usesGpu ? "directml" : "cpu";
};

struct InferenceTensors
{
    const Ort::Value* inputs;
    const Ort::Value* outputs;
    size_t inputCount;
    size_t outputCount = inputCount;
};

std::optional<size_t> inspectStemTensors(const Ort::Value* tensors, size_t count,
                                         const juce::String& fields, bool isInput);

struct InvalidStemOutput final : StemSeparationError
{
    InvalidStemOutput(const InferenceChunk& chunk, size_t tensor)
        : StemSeparationError(StemFailureCode::Inference,
              "The " + chunk.model + " model returned non-finite values in output " +
                  juce::String(static_cast<int>(tensor + 1)) + " of chunk " + juce::String(chunk.number) + ".")
    {
    }
};

class StemCancellationWatcher
{
public:
    StemCancellationWatcher(const StemCancelFn& shouldCancel, std::function<void()> cancel,
                            std::function<void()> sample = {})
    {
        if (!shouldCancel) return;
        worker = std::thread([this, shouldCancel, cancel = std::move(cancel), sample = std::move(sample)]
        {
            using Clock = std::chrono::steady_clock;
            constexpr auto interval = std::chrono::milliseconds(500);
            auto next = Clock::now() + interval;
            do
            {
                if (shouldCancel())
                {
                    try { cancel(); }
                    catch (const Ort::Exception& error)
                    {
                        log::warn("stems", "ONNX cancellation failed: " + juce::String(error.what()));
                    }
                    return;
                }
                if (sample && Clock::now() >= next)
                {
                    sample();
                    next = Clock::now() + interval;
                }
            } while (!finished.wait(50));
        });
    }

    ~StemCancellationWatcher()
    {
        finished.signal();
        if (worker.joinable()) worker.join();
    }

private:
    juce::WaitableEvent finished;
    std::thread worker;
};

template <typename... ModelArgs>
std::unique_ptr<Ort::Session> loadCancellable(Ort::Env& env, Ort::SessionOptions& options,
                                             const StemCancelFn& shouldCancel, ModelArgs... model)
{
    throwIfStemCancelled(shouldCancel);
    // ORT clones share the flag. Clear the previous load's cancellation before starting this load's watcher.
    options.SetLoadCancellationFlag(false);
    const StemCancellationWatcher watcher(shouldCancel, [&] { options.SetLoadCancellationFlag(true); });
    try
    {
        auto session = std::make_unique<Ort::Session>(env, model..., options);
        throwIfStemCancelled(shouldCancel);
        return session;
    }
    catch (const Ort::Exception& error)
    {
        // Closing the picker must not hide a lost device from the session cache.
        if (classifyStemGpuFault(error.what()) != StemGpuFault::DeviceLost)
            throwIfStemCancelled(shouldCancel);
        throw;
    }
}

template <typename RunFn>
void runCancellable(const InferenceChunk& chunk, const std::function<bool()>& shouldCancel,
                    const InferenceTensors& tensors,
                    RunFn&& runFn, const std::function<juce::String()>& memorySample = {})
{
    Ort::RunOptions runOptions;
    // Cached sessions otherwise retain a full pass's scratch space while the next model runs.
    if (!chunk.usesGpu && chunk.number == chunk.total)
        runOptions.AddConfigEntry(kOrtRunOptionsConfigEnableMemoryArenaShrinkage, "cpu:0");
    const auto fields = " job=" + chunk.jobId + " model=" + chunk.model +
                        " provider=" + chunk.provider +
                        " chunk=" + juce::String(chunk.number) + "/" + juce::String(chunk.total);
    const auto sample = [&](const char* phase)
    {
        log::debug("stem-perf", "gpu-sample" + fields + " phase=" + phase + memorySample());
    };

    // Flush the start before entering ONNX so a stalled call leaves a trace.
    if (inspectStemTensors(tensors.inputs, tensors.inputCount, fields, true))
        throw StemSeparationError(StemFailureCode::Inference, "The input audio contains invalid values.");
    log::info("stem-perf", "inference-start" + fields);
    if (memorySample) sample("before");
    const auto started = std::chrono::steady_clock::now();
    const auto finish = [&](const char* outcome)
    {
        const auto elapsed = std::chrono::steady_clock::now() - started;
        log::info("stem-perf", "inference-end" + fields + " outcome=" + outcome +
                      " durationMs=" + juce::String(std::chrono::duration<double, std::milli>(elapsed).count(), 1));
    };
    try
    {
        const StemCancellationWatcher watcher(shouldCancel, [&] { runOptions.SetTerminate(); },
                                               [&] { if (memorySample) sample("running"); });
        runFn(runOptions);
        if (memorySample) sample("after");
    }
    catch (const Ort::Exception& error)
    {
        const bool cancelled = shouldCancel && shouldCancel();
        finish(cancelled ? "cancelled" : "failed");
        if (cancelled && classifyStemGpuFault(error.what()) != StemGpuFault::DeviceLost)
            throw StemSeparationError(StemFailureCode::Cancelled, "Cancelled");
        throw;
    }
    // DirectML can report success with NaNs that would poison the residual and later passes.
    if (const auto invalid = inspectStemTensors(tensors.outputs, tensors.outputCount, fields, false))
    {
        finish("invalid-output");
        throwIfStemCancelled(shouldCancel);
        throw InvalidStemOutput(chunk, *invalid);
    }
    finish("complete");
}

} // namespace silverdaw::stems
