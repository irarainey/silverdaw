#include "StemProgressPlan.h"

#include <algorithm>
#include <cmath>

#include "BsRoformerSpectral.h"
#include "MelRoformerSpectral.h"
#include "StemAudioFiles.h"
#include "StemAudioPreparation.h"
#include "StemShifts.h"

namespace silverdaw
{

void StemChunkTimings::record(bool gpu, const juce::String& model, double durationMs, int chunks)
{
    if (!std::isfinite(durationMs) || durationMs <= 0.0 || chunks <= 0) return;
    if (model != "vocals" && model != "rhythm") return;
    auto& provider = gpu ? gpuTimes : cpuTimes;
    auto& average = model == "vocals" ? provider.vocals : provider.rhythm;
    average.count += chunks;
    average.ms += (durationMs - average.ms * chunks) / average.count;
}

void StemChunkTimings::recordCleanup(bool gpu, const StemSeparationRequest& request, int samples,
                                    const std::array<double, kStemNames.size()>& durationsMs)
{
    if (samples <= 0) return;
    auto& provider = gpu ? gpuTimes : cpuTimes;
    for (size_t i = 0; i < durationsMs.size(); ++i)
    {
        if (durationsMs[i] <= 0 || !std::isfinite(durationsMs[i])) continue;
        provider.cleanupMsPerSample[i] = durationsMs[i] / samples;
        if (i == 0)
        {
            provider.enhancedVocals = request.vocalEnhance.enabled;
            provider.dereverb = request.dereverb.enabled;
        }
    }
}

double StemChunkTimings::cleanupWeight(bool gpu, const StemSeparationRequest& request, size_t index,
                                      int samples, bool rhythm) const
{
    const auto& provider = gpu ? gpuTimes : cpuTimes;
    const double chunkMs = rhythm ? provider.rhythm.ms : provider.vocals.ms;
    const double rate = provider.cleanupMsPerSample[index];
    if (chunkMs > 0 && rate > 0 && (index != 0 || (provider.enhancedVocals == request.vocalEnhance.enabled &&
                                                  provider.dereverb == request.dereverb.enabled)))
        return rate * samples / chunkMs;

    // Cleanup runs on the CPU even with GPU inference. It costs a much smaller
    // fraction of a CPU model window, particularly for the residual.
    constexpr std::array<double, kStemNames.size()> gpuWindows{0.5, 0.02, 0.02, 0.15};
    constexpr std::array<double, kStemNames.size()> cpuWindows{0.09, 0.001, 0.001, 0.01};
    return (gpu ? gpuWindows : cpuWindows)[index] * samples / MelRoformerSpectral::kChunkSamples;
}

double StemChunkTimings::vocalWeight(bool gpu) const
{
    const auto& provider = gpu ? gpuTimes : cpuTimes;
    if (provider.vocals.count && provider.rhythm.count)
        return provider.vocals.ms / provider.rhythm.ms;
    // Cold-start profiles: roughly 7.5 s vs 6.5 s on DirectML, comparable times on CPU.
    return gpu ? 1.2 : 1.0;
}

double StemProgressBand::percentAtChunk(int completed, int vocalCleanupPercent) const
{
    if (completed <= 0) return base;
    if (overlapsVocals)
    {
        // Both workers must finish. Count their common interval once, at the slower pace.
        const double rhythm = static_cast<double>(completed) / chunks;
        return base + separation * std::min(rhythm, std::clamp(vocalCleanupPercent, 0, 100) / 100.0);
    }
    if (completed >= chunks) return base + separation;
    if (completed <= vocalLead) return base + vocalLeadSpan * completed / vocalLead;
    return base + vocalLeadSpan + (separation - vocalLeadSpan) * (completed - vocalLead) / (chunks - vocalLead);
}

double StemProgressBand::percentAfterRhythm(double foreground, int vocalCleanupPercent) const
{
    if (!overlapsVocals) return foreground;
    const double unfinished = 1.0 - std::clamp(vocalCleanupPercent, 0, 100) / 100.0;
    return foreground - separation * unfinished;
}

void StemProgressBand::skipRemainingVocals(int completed, StemChunkTotals& totals)
{
    // Keep progress earned so far and give the remaining span to the rhythm pass.
    const int skipped = vocalLead - completed;
    vocalLeadSpan = percentAtChunk(completed) - base;
    vocalLead = completed;
    chunks -= skipped;
    totals.total -= skipped;
    for (size_t index : {1u, 2u})
        if (totals.byStem[index] > 0) totals.byStem[index] = chunks;
}

StemProgressPlan makeStemProgressPlan(const StemSeparationRequest& request, int samples,
                                      int stride, double overlap, bool vocalPack,
                                      const StemChunkTimings& timings, bool gpu)
{
    const auto chunks = [&](int length)
    {
        return static_cast<int>(roformerChunkStarts(samples, length, overlap).size());
    };
    const bool vocals = request.selects("vocals");
    const bool drums = request.selects("drums");
    const bool bass = request.selects("bass");
    const bool residual = request.usesResidual();
    const bool rhythm = request.needsRhythmPack();
    StemProgressPlan plan;
    auto& [vocalBand, drumBand, bassBand, otherBand] = plan.bands;
    auto& rhythmBand = drums || residual ? drumBand : bassBand;
    const auto backupChunks = [&](int shifts = 1)
    {
        int count = 0;
        for (int shift : shiftOffsetsFor(shifts, kModelSampleRate / 2))
            count += 1 + static_cast<int>((static_cast<long long>(samples) - 1 + shift) / stride);
        return count;
    };
    if (request.useBackupModel)
    {
        if (vocals) vocalBand.chunks = backupChunks(request.shifts);
        if (drums) drumBand.chunks = backupChunks();
        if (bass) bassBand.chunks = backupChunks();
        if (request.selects("other") && !residual) otherBand.chunks = backupChunks();
    }
    else
    {
        if (vocals) vocalBand.chunks = chunks(MelRoformerSpectral::kChunkSamples);
        if (rhythm)
        {
            if (vocalPack && !vocals) rhythmBand.vocalLead = chunks(MelRoformerSpectral::kChunkSamples);
            rhythmBand.chunks = rhythmBand.vocalLead + chunks(BsRoformerSpectral::kChunkSamples);
        }
    }

    const std::array<bool, kStemNames.size()> cleanup{
        request.vocalEnhance.enabled || request.dereverb.enabled, request.drumEnhance.enabled,
        request.bassEnhance.enabled, request.otherEnhance.enabled};
    for (size_t i = 0; i < cleanup.size(); ++i)
        if (cleanup[i] && request.selects(kStemNames[i]))
            plan.bands[i].cleanup = timings.cleanupWeight(gpu, request, i, samples, rhythm);

    // Charge internal work to the first requested output that needs it.
    plan.chunks.sharedRhythm = rhythm && drums && bass;
    plan.chunks.byStem = {vocalBand.chunks, drums ? drumBand.chunks : 0,
                          rhythm && bass ? rhythmBand.chunks : bassBand.chunks,
                          residual && !drums && !bass ? rhythmBand.chunks : otherBand.chunks};
    // An internal vocal pass counts towards the rhythm row but takes vocal-model time.
    const double vocalUnits = vocalPack && rhythm ? timings.vocalWeight(gpu) : 1.0;
    for (auto& band : plan.bands)
    {
        plan.chunks.total += band.chunks;
        band.vocalLeadSpan = band.vocalLead * vocalUnits;
        band.separation = band.vocalLeadSpan + (band.chunks - band.vocalLead);
    }
    vocalBand.separation *= vocalUnits;
    if (vocalPack && rhythm && vocalBand.cleanup > 0)
    {
        rhythmBand.overlapsVocals = true;
        rhythmBand.separation = std::max(rhythmBand.separation, vocalBand.cleanup);
        vocalBand.cleanup = 0;
    }
    double total = 0.0;
    for (const auto& band : plan.bands) total += band.separation + band.cleanup;
    // Leave one percent each for preparation and committing the results.
    const double perUnit = 98.0 / std::max(1.0, total);
    double position = 1.0;
    for (auto& band : plan.bands)
    {
        band.base = position;
        band.separation *= perUnit;
        band.vocalLeadSpan *= perUnit;
        band.cleanup *= perUnit;
        position += band.separation + band.cleanup;
    }
    return plan;
}

} // namespace silverdaw
