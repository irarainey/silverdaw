#include "StemOnnxSessions.h"

#include "OnnxLogging.h"
#include "StemJobWatchdog.h"
#include "StemStepTimer.h"

#include <algorithm>
#include <cmath>
#ifdef SILVERDAW_WINDOWS_ML
#include "StemGpuCache.h"
#include "WindowsMLProviders.h"
#endif
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
#include "GpuRoformerGraph.h"
#endif

namespace silverdaw
{
namespace
{
using Clock = std::chrono::steady_clock;

auto fileStamp(const juce::File& file)
{
    return std::make_tuple(file.getFileIdentifier(), file.getSize(), file.getLastModificationTime().toMilliseconds());
}

juce::File vocalWeights(const juce::File& graph)
{
    return graph.getSiblingFile(graph.getFileName() + ".data");
}

double elapsedMs(Clock::time_point start)
{
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

} // namespace

std::unique_ptr<Ort::Session> StemOnnxSessions::createStemSession(const StemModelPass& pass, Model& model)
{
    throwIfStemCancelled(pass.shouldCancel);
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
    if (provider.usesGpu && pass.roformer)
    {
        const auto pack = pass.model == "vocals" ? stems::RoformerPack::Vocals : stems::RoformerPack::Rhythm;
        if (const auto gpu = provider.roformerRewrite(pack))
        {
            auto session = stems::tryGpuRoformerSession(env, options, pass.file, pack, *gpu, pass.shouldCancel, pass.jobId);
            if (session)
            {
                model.splitRhythm = *gpu == stems::RoformerGpu::WebGpu;
                return session;
            }
        }
    }
#endif
#ifdef SILVERDAW_WINDOWS_ML
    if (provider.windowsML == stems::amdProvider)
    {
        const auto cache = stems::stemGpuCache(stems::stemGpuCacheRoot(), pass.file, provider.cacheDevice);
        return cache.loadReady(env, options, pass.shouldCancel, pass.jobId);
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
    models.clear();
    options = Ort::SessionOptions{nullptr};
    provider = {};
    configured = false;
}

bool StemOnnxSessions::configure(const StemSeparationRequest& request)
{
#ifdef SILVERDAW_WINDOWS_ML
    const auto generation = stems::windowsMLGeneration();
    if (request.useGpu && (generation != providerGeneration || requestedProvider != request.gpuProvider ||
                           (skipWindowsML && requestedProvider != "auto")))
    {
        requestedProvider = request.gpuProvider;
        providerGeneration = generation;
        configured = false;
        skipWindowsML = false;
    }
#endif
    const StemStepTimer setup(request.jobId, "provider-setup", "requested=" +
                              (request.useGpu ? request.gpuProvider : juce::String("cpu")));
    const bool gpu = configure(request.useGpu);
    setup.finish("provider=" + provider.name());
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
    clear();
#ifdef SILVERDAW_WINDOWS_ML
    if (useGpu && tryWindowsProvider)
    {
        auto candidate = requestedProvider;
        if (candidate == "auto")
        {
            const auto providers = stems::findWindowsMLProviders();
            if (!providers)
                throw StemSeparationError(StemFailureCode::Model, "Could not check the Windows ML providers.");
            const auto selected = providers->select(candidate);
            candidate = selected ? selected->name : juce::String{};
        }
        try
        {
            if (candidate.isNotEmpty())
                provider = configureWindowsMLGpu(env, options, registeredProvider, candidate);
        }
        catch (const Ort::Exception& error)
        {
            if (candidate == stems::webGpuProvider && classifyStemGpuFault(error.what()) == StemGpuFault::DeviceLost)
                fallback.quarantineDevice();
            log::warn("stems", "Windows ML initialisation failed: " + juce::String(error.what()));
        }
        if (!provider.usesGpu && candidate.isNotEmpty() && fallback.shouldUseGpu(requestGpu, true))
            throw StemSeparationError(StemFailureCode::Model,
                                      "The selected GPU provider is not ready. Check Preferences > Stems.");
        if (!provider.usesGpu) skipWindowsML = true;
    }
#endif
    const bool allowDirectML = fallback.shouldUseGpu(requestGpu);
    if (!provider.usesGpu)
        provider = setupProvider(options, allowDirectML);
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
    return session && file == pass.file && graph == fileStamp(file) &&
           (pass.model != "vocals" || weights == fileStamp(vocalWeights(file)));
}

void StemOnnxSessions::invalidate(const juce::String& kind) noexcept
{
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

bool StemOnnxSessions::trimRhythmPreload(const juce::String& jobId)
{
    const auto rhythm = models.find("rhythm");
    if (rhythm == models.end() || !rhythm->second.speculative || provider.canPreloadRhythm())
        return false;
    models.erase(rhythm);
    log::info("stem-perf", "preload-release job=" + jobId + " model=rhythm reason=memory-budget");
    return true;
}

bool StemOnnxSessions::preload(const StemModelPass& pass, size_t tensorCount)
{
    const auto it = models.find(pass.model);
    if (it != models.end() && it->second.matches(pass))
        return true;
    const bool second = provider.releaseAfterPass() && !models.empty() && it == models.end();
    if (second && !provider.canPreloadRhythm())
    {
        log::info("stem-perf", "preload-deferred job=" + pass.jobId + " model=" + pass.model + " reason=memory-budget");
        return false;
    }
    try
    {
        load(pass, 0, tensorCount, false).speculative = true;
        return !second || !trimRhythmPreload(pass.jobId);
    }
    catch (const Ort::Exception& error)
    {
        const auto fault = classifyStemGpuFault(error.what());
        if (provider.isDirectML() || (provider.isWebGpu() && fault == StemGpuFault::DeviceLost))
        {
            fallback.recordFault(fault);
            clear();
            throwIfStemCancelled(pass.shouldCancel);
            throw;
        }
        throwIfStemCancelled(pass.shouldCancel);
        if (!second)
            throw;
        log::warn("stems", "Deferring rhythm load until after vocals: " + juce::String(error.what()));
    }
    catch (const std::bad_alloc&)
    {
        if (!second)
            throw;
        log::warn("stems", "Not enough memory to preload rhythm alongside vocals.");
    }
    models.erase(pass.model);
    return false;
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
        const bool deviceLost = provider.isWebGpu() && classifyStemGpuFault(error.what()) == StemGpuFault::DeviceLost;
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
    // A backup specialist can run before the model warmed by the picker.
    if (chunk > 0 && (provider.isDirectML() || provider.isWebGpu()) && !models.count(pass.model))
        models.clear();
    auto& model = models[pass.model];
    // Pin the same weights across a pass; only probe files at handoff or first use.
    const bool cached = chunk > 1 ? model.session && model.file == pass.file : model.matches(pass);
    if (!cached)
    {
        if (!retry && pass.onModelState) pass.onModelState(StemModelState::Loading, gpuProvider());
        model = {};
        Model loaded;
        loaded.file = pass.file;
        loaded.graph = fileStamp(pass.file);
        if (pass.model == "vocals") loaded.weights = fileStamp(vocalWeights(pass.file));
        log::info("stem-perf", "session-start job=" + pass.jobId + " model=" + pass.model +
                      " configuredProvider=" + provider.name());
        loaded.session = createStemSession(pass, loaded);
        throwIfStemCancelled(pass.shouldCancel);
#ifdef SILVERDAW_WINDOWS_ML
        if (provider.windowsML.isNotEmpty())
            checkWindowsMLAssignment(*loaded.session, pass.model, provider.windowsML);
#endif

        Ort::AllocatorWithDefaultOptions allocator;
        for (size_t i = 0; i < tensorCount; ++i)
        {
            loaded.names.push_back(loaded.session->GetInputNameAllocated(i, allocator));
            loaded.inputs.push_back(loaded.names.back().get());
        }
        const auto outputCount = loaded.splitRhythm ? loaded.session->GetOutputCount() : tensorCount;
        for (size_t i = 0; i < outputCount; ++i)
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

double StemOnnxSessions::run(const StemModelPass& pass, int chunk, const Ort::Value* inputs, Ort::Value* outputs,
                             size_t tensorCount, StemOutputSlice selected)
{
    if (pass.model == "vocals" && provider.releaseAfterPass())
        trimRhythmPreload(pass.jobId);
    bool retry = false;
    double inferenceMs = 0.0;
    const auto attempt = [&]
    {
        auto& model = load(pass, chunk, tensorCount, retry);
        model.speculative = false;
        const auto fetch = model.splitRhythm ? selected : StemOutputSlice{outputs, 0, tensorCount};
        if (!fetch.tensors || !fetch.count || fetch.first >= model.outputs.size() ||
            fetch.count > model.outputs.size() - fetch.first)
            throw StemSeparationError(StemFailureCode::Inference, "Invalid stem output selection.");
        throwIfStemCancelled(pass.shouldCancel);
        const auto started = Clock::now();
        const juce::ScopeGuard recordTime{[&] { inferenceMs += elapsedMs(started); }};
        auto* monitor = provider.isDirectML() || provider.isWebGpu() ? watchdog : nullptr;
        if (monitor)
            monitor->beginGpuRun(provider.isWebGpu() ? "WebGPU" : "DirectML");
        const juce::ScopeGuard disarm{[&]
                                      {
                                          if (!monitor || monitor->endGpuRun())
                                              return;
                                          if (provider.isWebGpu())
                                              fallback.quarantineDevice();
                                          else
                                              fallback.quarantine();
                                      }};
        stems::runCancellable(
            {pass.jobId, pass.model, provider.usesGpu, chunk, pass.totalChunks, provider.name()}, pass.shouldCancel,
            {inputs, fetch.tensors, tensorCount, fetch.count},
            [&](Ort::RunOptions& runOptions)
            {
                model.session->Run(runOptions, model.inputs.data(), inputs, tensorCount,
                                   model.outputs.data() + fetch.first, fetch.tensors, fetch.count);
            },
            provider.memorySample);
        throwIfStemCancelled(pass.shouldCancel);
    };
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
    passRetried = retry || (chunk > 1 && passRetried);
    if (provider.releaseAfterPass() && chunk == pass.totalChunks)
    {
        const auto started = Clock::now();
        models.erase(pass.model);
        log::info("stem-perf", "session-release job=" + pass.jobId + " model=" + pass.model +
                      " chunks=" + juce::String(chunk) + " durationMs=" + juce::String(elapsedMs(started), 1));
    }
    return inferenceMs;
}

void StemOnnxSessions::finishPass(const StemModelPass& pass, const RoformerPerformance& performance)
{
    logRoformerPerformance(pass.jobId, pass.model, performance);
    if (passRetried) return;
    const double workMs = performance.hostPrepareMs + performance.inferenceMs +
                          performance.synthesisMs + performance.overlapAddMs;
    timings.record(provider.usesGpu, pass.model, workMs, performance.chunks);
}

} // namespace silverdaw
