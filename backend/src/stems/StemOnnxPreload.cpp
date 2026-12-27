#include "StemOnnxSessions.h"

namespace silverdaw
{
void StemOnnxSessions::trimInactiveModels(const StemModelPass& pass)
{
    if (!provider.usesGpu || models.size() <= models.count(pass.model)) return;
    if (pace == StemGpuPace::Full && provider.canPreloadRhythm()) return;
    for (auto it = models.begin(); it != models.end();)
    {
        if (it->first == pass.model)
        {
            ++it;
            continue;
        }
        log::info("stem-perf", "preload-release job=" + pass.jobId + " model=" + it->first + " reason=memory-budget");
        it = models.erase(it);
    }
}

void StemOnnxSessions::preloadRhythm(const juce::String& jobId, const juce::File& file, const StemCancelFn& cancel)
{
    if (!provider.usesGpu || pace != StemGpuPace::Full || !file.existsAsFile()) return;
    try
    {
        throwIfStemCancelled(cancel);
        if (preload({jobId, "rhythm", file, 0, cancel, {}, true}, 2)) return;
        throwIfStemCancelled(cancel);
        stageRhythm(jobId, file);
    }
    catch (const std::exception& error)
    {
        if (!(cancel && cancel())) log::warn("stems", "Deferring rhythm preload: " + juce::String(error.what()));
    }
}

bool StemOnnxSessions::preload(const StemModelPass& pass, size_t tensorCount)
{
    // Only stage the DirectML graph until the HIP vocal session has finished.
    if (provider.isAmdHybrid() && !pass.isVocalPack()) return false;
    const auto it = models.find(pass.model);
    if (it != models.end() && it->second.matches(pass))
        return true;
    const bool second = provider.usesGpu && !models.empty() && it == models.end();
    if (second && (pace != StemGpuPace::Full || !provider.canPreloadRhythm()))
    {
        log::info("stem-perf", "preload-deferred job=" + pass.jobId + " model=" + pass.model + " reason=memory-budget");
        return false;
    }
    try
    {
        load(pass, 0, tensorCount, false).speculative = true;
        if (!second || provider.canPreloadRhythm()) return true;
        log::info("stem-perf", "preload-release job=" + pass.jobId + " model=" + pass.model + " reason=memory-budget");
    }
    catch (const Ort::Exception& error)
    {
        const auto fault = classifyStemGpuFault(error.what());
        if (provider.isDirectML() || (provider.usesGpu && fault == StemGpuFault::DeviceLost))
        {
            fallback.recordFault(fault);
            clear();
            throwIfStemCancelled(pass.shouldCancel);
            throw;
        }
        throwIfStemCancelled(pass.shouldCancel);
        if (!second) throw;
        log::warn("stems", "Deferring rhythm load until after vocals: " + juce::String(error.what()));
    }
    catch (const std::bad_alloc&)
    {
        if (!second) throw;
        log::warn("stems", "Not enough memory to preload rhythm alongside vocals.");
    }
    models.erase(pass.model);
    return false;
}

void StemOnnxSessions::keepWarm()
{
    if (!provider.usesGpu || !provider.releaseAfterPass()) return;
    releasePreloaded();
    if (models.empty()) return;
    if (!stems::canKeepWarm(provider, pace))
    {
        models.clear();
        return;
    }
    for (auto& entry : models) entry.second.speculative = true;
    idle.park(std::exchange(models, {}), provider);
}
} // namespace silverdaw
