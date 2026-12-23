#pragma once

#include <atomic>
#include <chrono>
#include <functional>
#include <optional>
#include <thread>

#include <onnxruntime_cxx_api.h>
#include <onnxruntime_run_options_config_keys.h>

#include "Log.h"
#include "StemSeparator.h"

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
    size_t count;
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

// Runs one ONNX inference with prompt, mid-run cancellation.
//
// `runFn(runOptions)` performs the actual `Ort::Session::Run(...)` using the
// supplied RunOptions. While it executes, a lightweight watcher thread polls
// `shouldCancel()` and, the moment it returns true, calls
// `RunOptions::SetTerminate()` — ONNX Runtime then aborts the in-flight run at
// the next op boundary (typically well under a second) instead of the caller
// having to wait for the whole ~8-11 s chunk to finish. The watcher is always
// joined before `runOptions` is destroyed.
//
// A terminate surfaces as an `Ort::Exception`; when a cancel is in effect this
// is translated to `StemSeparationError(Cancelled)` so it flows through the
// normal cancellation path rather than being reported as an inference failure.
// Any genuine ONNX error is rethrown unchanged.
template <typename RunFn>
void runCancellable(const InferenceChunk& chunk, const std::function<bool()>& shouldCancel,
                    const InferenceTensors& tensors,
                    RunFn&& runFn, const std::function<juce::String()>& memorySample = {})
{
    Ort::RunOptions runOptions;
    // Cached sessions otherwise retain a full pass's scratch space while the next model runs.
    if (!chunk.usesGpu && chunk.number == chunk.total)
        runOptions.AddConfigEntry(kOrtRunOptionsConfigEnableMemoryArenaShrinkage, "cpu:0");
    std::atomic<bool> stopWatcher{false};
    std::thread watcher;
    const auto fields = " job=" + chunk.jobId + " model=" + chunk.model +
                        " provider=" + chunk.provider +
                        " chunk=" + juce::String(chunk.number) + "/" + juce::String(chunk.total);
    const auto sample = [&](const char* phase)
    {
        log::debug("stem-perf", "gpu-sample" + fields + " phase=" + phase + memorySample());
    };

    if (shouldCancel)
    {
        watcher = std::thread(
            [&runOptions, &stopWatcher, &shouldCancel, &memorySample, &sample]()
            {
                using Clock = std::chrono::steady_clock;
                constexpr auto sampleInterval = std::chrono::milliseconds(500);
                auto nextSample = Clock::now() + sampleInterval;
                while (! stopWatcher.load(std::memory_order_relaxed))
                {
                    if (shouldCancel())
                    {
                        runOptions.SetTerminate();
                        return;
                    }
                    if (memorySample && Clock::now() >= nextSample)
                    {
                        sample("running");
                        nextSample = Clock::now() + sampleInterval;
                    }
                    std::this_thread::sleep_for(std::chrono::milliseconds(50));
                }
            });
    }

    // Joins the watcher on every exit path (normal return or exception) before
    // `runOptions` goes out of scope. Declared before the try so it unwinds last.
    struct WatcherJoin
    {
        std::atomic<bool>& stop;
        std::thread& thread;
        ~WatcherJoin()
        {
            stop.store(true, std::memory_order_relaxed);
            if (thread.joinable()) thread.join();
        }
    } join{stopWatcher, watcher};

    // Flush the start before entering ONNX so a stalled call leaves a trace.
    if (inspectStemTensors(tensors.inputs, tensors.count, fields, true))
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
        runFn(runOptions);
        if (memorySample) sample("after");
    }
    catch (const Ort::Exception&)
    {
        const bool cancelled = shouldCancel && shouldCancel();
        finish(cancelled ? "cancelled" : "failed");
        if (cancelled)
            throw StemSeparationError(StemFailureCode::Cancelled, "Cancelled");
        throw;
    }
    // DirectML can report success with NaNs that would poison the residual and later passes.
    if (const auto invalid = inspectStemTensors(tensors.outputs, tensors.count, fields, false))
    {
        finish("invalid-output");
        throwIfStemCancelled(shouldCancel);
        throw InvalidStemOutput(chunk, *invalid);
    }
    finish("complete");
}

} // namespace silverdaw::stems
