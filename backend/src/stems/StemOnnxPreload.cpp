#include "StemOnnxSessions.h"

namespace silverdaw
{
void StemOnnxSessions::trimInactiveModels(const StemModelPass& pass)
{
    if (!provider.usesGpu || models.size() <= models.count(pass.model)) return;
    const auto rhythm = models.find("rhythm");
    const auto bytes = rhythm != models.end() ? rhythm->second.stamp.graphBytes() : 0;
    if (pace == StemGpuPace::Full && provider.canPreloadRhythm(bytes)) return;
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

bool StemOnnxSessions::preload(const StemModelPass& pass, size_t tensorCount)
{
    const auto it = models.find(pass.model);
    if (it != models.end() && it->second.matches(pass))
        return true;
    const bool second = provider.usesGpu && !models.empty() && it == models.end();
    const auto rhythmBytes = second && pass.model == "rhythm" ? pass.file.getSize() : 0;
    if (second && (pace != StemGpuPace::Full || !provider.canPreloadRhythm(rhythmBytes)))
    {
        log::info("stem-perf", "preload-deferred job=" + pass.jobId + " model=" + pass.model + " reason=memory-budget");
        return false;
    }
    try
    {
        auto& loaded = load(pass, 0, tensorCount, false);
        loaded.speculative = true;
        if (!second || provider.canPreloadRhythm(loaded.stamp.graphBytes())) return true;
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
