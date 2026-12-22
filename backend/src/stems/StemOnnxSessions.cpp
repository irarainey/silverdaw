#include "StemOnnxSessions.h"

#include <algorithm>
#include <cmath>

#include "OnnxLogging.h"
#include "StemOnnxProvider.h"
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
#include "DirectMLVocalGraph.h"
#endif

namespace silverdaw
{
namespace
{
using Clock = std::chrono::steady_clock;

double elapsedMs(Clock::time_point start)
{
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

std::unique_ptr<Ort::Session> createStemSession(Ort::Env& env, const Ort::SessionOptions& options,
                                                const StemModelPass& pass, bool usesGpu)
{
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    if (usesGpu && pass.model == "vocals")
    {
        if (auto session = stems::tryDirectMLVocalSession(env, options, pass.file))
            return session;
    }
#endif
    const auto path = pass.file.getFullPathName();
    if (!usesGpu && pass.roformer)
    {
        // RoFormer memory patterns can allocate a second multi-GiB workspace on chunk two.
        auto cpuOptions = options.Clone();
        cpuOptions.DisableMemPattern();
        return std::make_unique<Ort::Session>(env, path.toWideCharPointer(), cpuOptions);
    }
    return std::make_unique<Ort::Session>(env, path.toWideCharPointer(), options);
}
} // namespace

std::optional<size_t> stems::inspectStemTensors(const Ort::Value* tensors, size_t count,
                                                const juce::String& fields, bool isInput)
{
    const bool trace = log::isEnabled(log::Level::Debug);
    std::optional<size_t> invalid;
    for (size_t i = 0; i < count; ++i)
    {
        const auto* values = tensors[i].GetTensorData<float>();
        const auto size = tensors[i].GetTensorTypeAndShapeInfo().GetElementCount();
        size_t zeros = 0, nanCount = 0, infinityCount = 0, firstInvalid = size;
        float peak = 0.0f;
        double energy = 0.0;
        for (size_t j = 0; j < size; ++j)
        {
            const auto value = values[j];
            if (!std::isfinite(value))
            {
                if (!trace) return i;
                if (!invalid) invalid = i;
                if (firstInvalid == size) firstInvalid = j;
                if (std::isnan(value)) ++nanCount;
                else ++infinityCount;
            }
            else if (trace)
            {
                if (value == 0.0f) ++zeros;
                peak = std::max(peak, std::abs(value));
                energy += static_cast<double>(value) * value;
            }
        }
        if (!trace) continue;
        const auto finite = size - nanCount - infinityCount;
        const auto rms = finite ? std::sqrt(energy / static_cast<double>(finite)) : 0.0;
        juce::String summary;
        summary << "tensor" << fields << (isInput ? " input=" : " output=") << (i + 1)
                << " values=" << size << " zeros=" << zeros << " nan=" << nanCount
                << " inf=" << infinityCount << " finitePeak=" << peak << " finiteRms=" << rms;
        if (firstInvalid != size) summary << " firstInvalidIndex=" << firstInvalid;
        log::debug("stem-perf", summary);
    }
    return invalid;
}

void runWithStemRetry(bool usingGpu, const StemCancelFn& shouldCancel,
                      const std::function<void()>& attempt,
                      const std::function<bool(bool, const juce::String&)>& reconfigure)
{
    bool retriedGpu = false;
    while (usingGpu)
    {
        throwIfStemCancelled(shouldCancel);
        try
        {
            attempt();
            return;
        }
        catch (const stems::InvalidStemOutput& error)
        {
            throwIfStemCancelled(shouldCancel);
            reconfigure(false, error.what());
            break;
        }
        catch (const Ort::Exception& error)
        {
            const auto fault = classifyStemGpuFault(error.what());
            if (fault == StemGpuFault::Other) throw;
            throwIfStemCancelled(shouldCancel);
            const bool retryGpu = !retriedGpu && fault == StemGpuFault::OutOfMemory;
            usingGpu = reconfigure(retryGpu, error.what()) && retryGpu;
            retriedGpu = true;
        }
    }
    throwIfStemCancelled(shouldCancel);
    attempt();
}

StemOnnxSessions::StemOnnxSessions() : env(makeOrtEnv("silverdaw-stems")) {}

void StemOnnxSessions::clear() noexcept
{
    models.clear();
    options = Ort::SessionOptions{nullptr};
    configured = false;
}

bool StemOnnxSessions::configure(bool requestGpu)
{
    const bool useGpu = fallback.shouldUseGpu(requestGpu);
    if (configured && usesGpu == useGpu) return usesGpu;
    clear();
    const auto provider = configureStemOnnxProvider(options, useGpu);
    usesGpu = provider.usesGpu;
    unifiedMemory = provider.unifiedMemory;
    // DirectML also runs some operators on CPU. Avoid retaining their arena after memory pressure.
    if (usesGpu && lowMemoryRetry) options.DisableCpuMemArena();
    log::info("stem-perf", "runtime version=" + juce::String(Ort::GetVersionString()) +
                  " provider=" + (usesGpu ? "directml" : "cpu") +
                  " cpuArena=" + (usesGpu && lowMemoryRetry ? "off" : "on"));
    configured = true;
    if (useGpu && !usesGpu) fallback.quarantine();
    return usesGpu;
}

void StemOnnxSessions::preload(const StemModelPass& pass, size_t tensorCount)
{
    const auto it = models.find(pass.model);
    if (it != models.end() && it->second.session && it->second.file == pass.file) return;
    load(pass, 0, tensorCount, false).speculative = true;
}

void StemOnnxSessions::releasePreloaded(const juce::File& vocal, const juce::File& rhythm) noexcept
{
    for (auto it = models.begin(); it != models.end();)
    {
        const auto& model = it->second;
        if (!model.session || (model.speculative && model.file != vocal && model.file != rhythm))
            it = models.erase(it);
        else
            ++it;
    }
}

StemOnnxSessions::Model& StemOnnxSessions::load(const StemModelPass& pass, int chunk,
                                                size_t tensorCount, bool retry)
{
    const auto started = Clock::now();
    auto& model = models[pass.model];
    const bool cached = model.session && model.file == pass.file;
    if (!cached)
    {
        if (!retry && pass.onModelState) pass.onModelState(StemModelState::Loading);
        model = {};
        Model loaded;
        loaded.file = pass.file;
        loaded.session = createStemSession(env, options, pass, usesGpu);

        Ort::AllocatorWithDefaultOptions allocator;
        for (size_t i = 0; i < tensorCount; ++i)
        {
            loaded.names.push_back(loaded.session->GetInputNameAllocated(i, allocator));
            loaded.inputs.push_back(loaded.names.back().get());
            loaded.names.push_back(loaded.session->GetOutputNameAllocated(i, allocator));
            loaded.outputs.push_back(loaded.names.back().get());
        }
        model = std::move(loaded);
        if (pass.onModelState) pass.onModelState(StemModelState::Ready);
    }
    if (!cached || chunk == 1)
        log::info("stem-perf", "session job=" + pass.jobId + " model=" + pass.file.getFileNameWithoutExtension() +
                      " configuredProvider=" + (usesGpu ? "directml" : "cpu") +
                      " cache=" + (cached ? "hit" : "miss") + " durationMs=" + juce::String(elapsedMs(started), 1));
    return model;
}

double StemOnnxSessions::run(const StemModelPass& pass, int chunk, const Ort::Value* inputs,
                             Ort::Value* outputs, size_t tensorCount)
{
    bool retry = false;
    double inferenceMs = 0.0;
    const auto attempt = [&]
    {
        auto& model = load(pass, chunk, tensorCount, retry);
        model.speculative = false;
        throwIfStemCancelled(pass.shouldCancel);
        const auto started = Clock::now();
        const juce::ScopeGuard recordTime{[&] { inferenceMs += elapsedMs(started); }};
        stems::runCancellable({pass.jobId, pass.model, usesGpu, chunk, pass.totalChunks}, pass.shouldCancel,
            {inputs, outputs, tensorCount},
            [&](Ort::RunOptions& runOptions)
            {
                model.session->Run(runOptions, model.inputs.data(), inputs, tensorCount,
                                   model.outputs.data(), outputs, tensorCount);
            });
    };
    runWithStemRetry(usesGpu, pass.shouldCancel, attempt, [&](bool retryGpu, const juce::String& error)
    {
        log::warn("stems", "DirectML failure job=" + pass.jobId + " model=" + pass.model +
                      " chunk=" + juce::String(chunk) + "/" + juce::String(pass.totalChunks) +
                      " cachedModels=" + juce::String(static_cast<int>(models.size())) +
                      (retryGpu ? "; retrying with one GPU model: " : "; retrying on CPU: ") + error);
        retry = true;
        if (retryGpu)
        {
            if (pass.onModelState) pass.onModelState(StemModelState::GpuRetry);
            // Drop the failed device's allocator and all idle weights before reloading.
            lowMemoryRetry = true;
            configured = false;
            if (configure(true)) return true;
        }
        fallback.quarantine();
        if (pass.onModelState) pass.onModelState(StemModelState::CpuFallback);
        return configure(false);
    });
    if (pass.roformer && !retry) timings.record(usesGpu, pass.model, inferenceMs);
    if (singleGpuModel() && chunk == pass.totalChunks)
    {
        const auto started = Clock::now();
        models.erase(pass.model);
        log::info("stem-perf", "session-release job=" + pass.jobId + " model=" + pass.model +
                      " chunks=" + juce::String(chunk) + " durationMs=" + juce::String(elapsedMs(started), 1));
    }
    return inferenceMs;
}

} // namespace silverdaw
