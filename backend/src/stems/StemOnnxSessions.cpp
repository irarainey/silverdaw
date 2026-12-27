#include "StemOnnxSessions.h"

#include "OnnxLogging.h"
#include "StemJobWatchdog.h"
#include "StemStepTimer.h"

#include <algorithm>
#include <cmath>
#ifdef SILVERDAW_WINDOWS_ML
#include "WindowsMLProviders.h"
#include <onnxruntime_session_options_config_keys.h>
#endif
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
#include "GpuRoformerGraph.h"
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

} // namespace

std::unique_ptr<Ort::Session> StemOnnxSessions::createStemSession(const StemModelPass& pass)
{
    throwIfStemCancelled(pass.shouldCancel);
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    if (provider.usesGpu && pass.roformer)
    {
        const auto pack = pass.isVocalPack() ? stems::RoformerPack::Vocals : stems::RoformerPack::Rhythm;
        if (const auto gpu = provider.roformerRewrite(pack))
        {
            auto session = stems::tryGpuRoformerSession(env, options, pass.file, pack, *gpu, pass.shouldCancel,
                                                       pass.jobId, &graphs);
            if (session) return session;
        }
    }
#endif
    const auto path = pass.file.getFullPathName();
    auto local = options.Clone();
    if (!provider.usesGpu && pass.roformer)
    {
        // RoFormer memory patterns can allocate a second multi-GiB workspace on chunk two.
        local.DisableMemPattern();
    }
    return stems::loadCancellable(env, local, pass.shouldCancel, path.toWideCharPointer());
}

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

void runWithStemRetry(bool usingGpu, StemGpuFallbackState& fallback, const StemCancelFn& shouldCancel,
                      const std::function<void()>& attempt,
                      const std::function<bool(bool, const juce::String&)>& reconfigure)
{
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
            fallback.quarantine();
            reconfigure(false, error.what());
            break;
        }
        catch (const Ort::Exception& error)
        {
            const auto fault = classifyStemGpuFault(error.what());
            if (fault == StemGpuFault::Other) throw;
            fallback.recordFault(fault);
            throwIfStemCancelled(shouldCancel);
            const bool retryGpu = !fallback.isQuarantined();
            usingGpu = reconfigure(retryGpu, error.what()) && retryGpu;
        }
    }
    throwIfStemCancelled(shouldCancel);
    attempt();
}

StemOnnxSessions::StemOnnxSessions(ProviderSetup setup) : setupProvider(setup), env(makeOrtEnv("silverdaw-stems")) {}

void StemOnnxSessions::clear() noexcept
{
    resetSessions();
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    graphs.invalidate(stems::RoformerPack::Vocals);
    graphs.invalidate(stems::RoformerPack::Rhythm);
#endif
}

void StemOnnxSessions::resetSessions() noexcept
{
    idle.take();
    models.clear();
    options = Ort::SessionOptions{nullptr};
    provider = {};
    configured = false;
}

bool StemOnnxSessions::configure(const StemSeparationRequest& request)
{
    if (pace != request.gpuPace && provider.usesGpu) clear();
    pace = request.gpuPace;
#ifdef SILVERDAW_WINDOWS_ML
    const auto generation = stems::windowsMLGeneration();
    const bool directOnly = request.gpuProvider == stems::amdHybrid && !request.requestsVocalPack();
    if (request.useGpu && (generation != providerGeneration || requestedProvider != request.gpuProvider ||
                           skipWindowsML != directOnly))
    {
        requestedProvider = request.gpuProvider;
        providerGeneration = generation;
        configured = false;
        skipWindowsML = directOnly;
    }
#endif
    const StemStepTimer setup(request.jobId, "provider-setup", "requested=" +
                              (request.useGpu ? request.gpuProvider : juce::String("cpu")));
    const bool gpu = configure(request.useGpu);
    auto parked = idle.take();
    if (!parked.empty() && stems::canKeepWarm(provider, pace)) models.merge(parked);
    setup.finish("provider=" + provider.name() + " pace=" +
                 (pace == StemGpuPace::Full ? "full" : pace == StemGpuPace::Moderate ? "moderate" : "gentle"));
    return gpu;
}

bool StemOnnxSessions::configure(bool requestGpu)
{
    bool tryWindowsProvider = false;
#ifdef SILVERDAW_WINDOWS_ML
    tryWindowsProvider = !skipWindowsML && requestedProvider != "directml";
#endif
    const bool useGpu = fallback.shouldUseGpu(requestGpu, tryWindowsProvider);
    if (configured && provider.usesGpu == useGpu) return provider.usesGpu;
    // Preserve the staged DirectML rhythm graph across the HIP handoff.
    if (provider.isAmdHybrid() && useGpu && !tryWindowsProvider)
        resetSessions();
    else
        clear();
#ifdef SILVERDAW_WINDOWS_ML
    if (useGpu && tryWindowsProvider)
    {
        try
        {
            provider = configureWindowsMLGpu(env, options, registeredProvider, requestedProvider);
        }
        catch (const Ort::Exception& error)
        {
            if (classifyStemGpuFault(error.what()) == StemGpuFault::DeviceLost)
                fallback.quarantineDevice();
            log::warn("stems", "Windows ML initialisation failed: " + juce::String(error.what()));
        }
        if (!provider.usesGpu && fallback.shouldUseGpu(requestGpu, true))
            throw StemSeparationError(StemFailureCode::Model,
                                      "The selected GPU provider is not ready. Check Preferences > Stems.");
        if (!provider.usesGpu) skipWindowsML = true;
    }
#endif
    const bool allowDirectML = fallback.shouldUseGpu(requestGpu);
    if (!provider.usesGpu)
        provider = setupProvider(options, allowDirectML);
#ifdef SILVERDAW_WINDOWS_ML
    if (provider.isDirectML() && requestedProvider == stems::amdHybrid)
        options.AddConfigEntry(kOrtSessionOptionsRecordEpGraphAssignmentInfo, "1");
#endif
    const bool usesGpu = provider.usesGpu;
    // DirectML also runs some operators on CPU. Avoid retaining their arena after memory pressure.
    const bool disableArena = provider.isDirectML() && fallback.lowMemoryMode();
    if (disableArena) options.DisableCpuMemArena();
    log::info("stem-perf", "runtime version=" + juce::String(Ort::GetVersionString()) +
                  " provider=" + provider.name() +
                  " cpuArena=" + (disableArena ? "off" : "on"));
    configured = true;
    if (allowDirectML && !usesGpu) fallback.quarantine();
    return usesGpu;
}

bool StemOnnxSessions::Model::matches(const StemModelPass& pass) const
{
    return session && stamp == StemModelStamp(pass.file, pass.isVocalPack());
}

void StemOnnxSessions::invalidate(const juce::String& kind) noexcept
{
    idle.take();
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    if (kind == "vocalPack") graphs.invalidate(stems::RoformerPack::Vocals);
    if (kind == "rhythmPack") graphs.invalidate(stems::RoformerPack::Rhythm);
#endif
    for (auto it = models.begin(); it != models.end();)
    {
        const auto& name = it->first;
        if ((kind == "vocalPack" && name == "vocals") || (kind == "rhythmPack" && name == "rhythm") ||
            (kind == "htdemucs" && name.startsWith("htdemucs-")))
            it = models.erase(it);
        else
            ++it;
    }
}

bool StemOnnxSessions::tryWindowsML(const StemModelPass& pass, const std::function<void()>& attempt)
{
#ifdef SILVERDAW_WINDOWS_ML
    if (provider.windowsML.isEmpty()) return false;
    const auto recover = [&](const char* error, bool deviceLost)
    {
        if (deviceLost)
            fallback.quarantineDevice();
        throwIfStemCancelled(pass.shouldCancel);
        // Ordinary model errors must not silently change the selected provider.
        const auto model = models.find(pass.model);
        if (!deviceLost && (model == models.end() || !model->second.session))
        {
            log::warn("stems", provider.name() + " could not load " + pass.model + ": " + error);
            throw StemSeparationError(StemFailureCode::Model,
                                      "Windows ML could not load the model. Check Preferences > Stems.");
        }
        log::warn("stems", "Windows ML " + provider.name() + " failed for " + pass.model +
                               (fallback.isQuarantined() ? "; using CPU: " : "; trying DirectML: ") + error);
        skipWindowsML = true;
        configured = false;
        const bool retryGpu = configure(true);
        if (pass.onModelState)
            pass.onModelState(retryGpu ? StemModelState::GpuRetry : StemModelState::CpuFallback, gpuProvider());
    };
    try
    {
        attempt();
        return true;
    }
    catch (const Ort::Exception& error)
    {
        const bool deviceLost = classifyStemGpuFault(error.what()) == StemGpuFault::DeviceLost;
        const auto code = error.GetOrtErrorCode();
        if (!deviceLost && (code == ORT_NO_SUCHFILE || code == ORT_INVALID_PROTOBUF || code == ORT_NO_MODEL ||
                            code == ORT_INVALID_GRAPH || code == ORT_INVALID_ARGUMENT))
            throw;
        recover(error.what(), deviceLost);
    }
    catch (const stems::InvalidStemOutput& error)
    {
        recover(error.what(), false);
    }
#else
    juce::ignoreUnused(pass, attempt);
#endif
    return false;
}

void StemOnnxSessions::releasePreloaded(const juce::File& vocal, const juce::File& rhythm) noexcept
{
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    if (rhythm == juce::File()) graphs.cancelStage();
#endif
    for (auto it = models.begin(); it != models.end();)
    {
        const auto& model = it->second;
        if (!model.session || (model.speculative && model.stamp.file != vocal && model.stamp.file != rhythm))
            it = models.erase(it);
        else
            ++it;
    }
}

StemOnnxSessions::Model& StemOnnxSessions::load(const StemModelPass& pass, int chunk,
                                                size_t tensorCount, bool retry)
{
    const auto started = Clock::now();
    // A backup specialist can run before the model warmed by the picker.
    if (chunk > 0 && provider.isDirectML() && !models.count(pass.model))
        models.clear();
    auto& model = models[pass.model];
    // Pin the same weights across a pass; only probe files at handoff or first use.
    const bool cached = chunk > 1 ? model.session && model.stamp.file == pass.file : model.matches(pass);
    if (!cached)
    {
        if (!retry && pass.onModelState) pass.onModelState(StemModelState::Loading, gpuProvider());
        model = {};
        Model loaded;
        loaded.stamp = StemModelStamp(pass.file, pass.isVocalPack());
        log::info("stem-perf", "session-start job=" + pass.jobId + " model=" + pass.model +
                      " configuredProvider=" + provider.name());
        loaded.session = createStemSession(pass);
        throwIfStemCancelled(pass.shouldCancel);
#ifdef SILVERDAW_WINDOWS_ML
        if (provider.windowsML.isNotEmpty() || (provider.isDirectML() && requestedProvider == stems::amdHybrid))
            checkStemGpuAssignment(*loaded.session, pass.model, provider.name());
#endif

        Ort::AllocatorWithDefaultOptions allocator;
        for (size_t i = 0; i < tensorCount; ++i)
        {
            loaded.names.push_back(loaded.session->GetInputNameAllocated(i, allocator));
            loaded.inputs.push_back(loaded.names.back().get());
        }
        for (size_t i = 0; i < tensorCount; ++i)
        {
            loaded.names.push_back(loaded.session->GetOutputNameAllocated(i, allocator));
            loaded.outputs.push_back(loaded.names.back().get());
        }
        model = std::move(loaded);
        if (pass.onModelState) pass.onModelState(StemModelState::Ready, gpuProvider());
    }
    if (!cached || chunk == 1)
        log::info("stem-perf", "session job=" + pass.jobId + " model=" + pass.file.getFileNameWithoutExtension() +
                      " configuredProvider=" + provider.name() +
                      " cache=" + (cached ? "hit" : "miss") + " durationMs=" + juce::String(elapsedMs(started), 1));
    return model;
}

void StemOnnxSessions::stageRhythm(const juce::String& jobId, const juce::File& file)
{
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    if (!provider.usesGpu || pace != StemGpuPace::Full || models.count("rhythm")) return;
    const auto gpu = provider.roformerRewrite(stems::RoformerPack::Rhythm);
    if (gpu) graphs.stageRhythm(file, *gpu, jobId);
#else
    juce::ignoreUnused(jobId, file);
#endif
}

void StemOnnxSessions::prepareFirst(const StemModelPass& pass, size_t tensorCount)
{
    trimInactiveModels(pass);
    const auto it = models.find(pass.model);
    if (it != models.end() && it->second.matches(pass)) return;
    withRecovery(pass, 1, [&](bool retry) { load(pass, 1, tensorCount, retry); });
}

std::vector<int64_t> StemOnnxSessions::outputShape(const StemModelPass& pass, size_t tensorCount)
{
    prepareFirst(pass, tensorCount);
    const auto& session = *models.at(pass.model).session;
    const auto shape = session.GetOutputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape();
    for (size_t i = 1; i < tensorCount; ++i)
        if (session.GetOutputTypeInfo(i).GetTensorTypeAndShapeInfo().GetShape() != shape)
            throw StemSeparationError(StemFailureCode::Inference, "Mismatched stem model output shapes.");
    return shape;
}

double StemOnnxSessions::run(const StemModelPass& pass, int chunk, const Ort::Value* inputs, Ort::Value* outputs,
                             size_t tensorCount)
{
    trimInactiveModels(pass);
    double inferenceMs = 0.0;
    const bool retried = withRecovery(pass, chunk, [&](bool retry)
    {
        auto& model = load(pass, chunk, tensorCount, retry);
        model.speculative = false;
        if (!outputs || !tensorCount || tensorCount != model.outputs.size())
            throw StemSeparationError(StemFailureCode::Inference, "Invalid stem output selection.");
        throwIfStemCancelled(pass.shouldCancel);
        stems::runCancellable(
            {pass.jobId, pass.model, provider.usesGpu, chunk, pass.totalChunks, provider.name()}, pass.shouldCancel,
            {inputs, outputs, tensorCount},
            [&](Ort::RunOptions& runOptions)
            {
                const auto started = Clock::now();
                const juce::ScopeGuard recordTime{[&] { inferenceMs += elapsedMs(started); }};
                auto* monitor = provider.isDirectML() ? watchdog : nullptr;
                if (monitor) monitor->beginGpuRun("DirectML");
                const juce::ScopeGuard disarm{[&]
                {
                    if (monitor && !monitor->endGpuRun()) fallback.quarantine();
                }};
                model.session->Run(runOptions, model.inputs.data(), inputs, tensorCount,
                                   model.outputs.data(), outputs, tensorCount);
            },
            provider.memorySample);
        throwIfStemCancelled(pass.shouldCancel);
    });
    passRetried = retried || (chunk > 1 && passRetried);
    if (provider.usesGpu && chunk < pass.totalChunks && pace != StemGpuPace::Full)
    {
        const int pause = stems::gpuPauseMs(pace, inferenceMs);
        log::debug("stem-perf", "gpu-pause job=" + pass.jobId + " model=" + pass.model +
                               " chunk=" + juce::String(chunk) + " delayMs=" + juce::String(pause));
        stems::pauseBetweenChunks(pause, pass.shouldCancel);
    }
    if (chunk == pass.totalChunks && (provider.releaseAfterPass() || (provider.usesGpu && pace != StemGpuPace::Full)) &&
        !(pass.roformer && stems::canKeepWarm(provider, pace)))
    {
        const auto started = Clock::now();
        models.erase(pass.model);
        log::info("stem-perf", "session-release job=" + pass.jobId + " model=" + pass.model +
                      " chunks=" + juce::String(chunk) + " durationMs=" + juce::String(elapsedMs(started), 1));
    }
    return inferenceMs;
}

bool StemOnnxSessions::withRecovery(const StemModelPass& pass, int chunk,
                                    const std::function<void(bool)>& operation)
{
#ifdef SILVERDAW_WINDOWS_ML
    // The vocal pass always runs first. Never submit rhythm or backup graphs to HIP.
    if (provider.isAmdHybrid() && !pass.isVocalPack())
    {
        throwIfStemCancelled(pass.shouldCancel);
        skipWindowsML = true;
        configured = false;
        if (!configure(true) && pass.onModelState)
            pass.onModelState(StemModelState::CpuFallback, {});
    }
#endif
    bool retry = false;
    const auto attempt = [&] { operation(retry); };
    const auto reconfigure = [&](bool retryGpu, const juce::String& error)
    {
        log::warn("stems", "DirectML failure job=" + pass.jobId + " model=" + pass.model +
                               " chunk=" + juce::String(chunk) + "/" + juce::String(pass.totalChunks) +
                               " cachedModels=" + juce::String(static_cast<int>(models.size())) +
                               (retryGpu ? "; retrying with reduced memory: " : "; retrying on CPU: ") + error);
        retry = true;
        if (retryGpu)
        {
            if (pass.onModelState)
                pass.onModelState(StemModelState::GpuRetry, gpuProvider());
            // Drop the failed device's allocator and all idle weights before reloading.
            configured = false;
            if (configure(true))
                return true;
        }
        configure(false);
        if (pass.onModelState)
            pass.onModelState(StemModelState::CpuFallback, gpuProvider());
        return false;
    };
    throwIfStemCancelled(pass.shouldCancel);
    const bool startedOnWindowsML = provider.windowsML.isNotEmpty();
    if (!tryWindowsML(pass, attempt))
    {
        retry = startedOnWindowsML;
        runWithStemRetry(provider.usesGpu, fallback, pass.shouldCancel, attempt, reconfigure);
    }
    return retry;
}

void StemOnnxSessions::finishPass(const StemModelPass& pass, const RoformerPerformance& performance)
{
    logRoformerPerformance(pass.jobId, pass.model, performance);
    if (passRetried) return;
    const double workMs = performance.hostMs() + performance.inferenceMs - performance.overlappedMs;
    timings.record(provider.usesGpu, pass.model, workMs, performance.chunks);
}

} // namespace silverdaw
