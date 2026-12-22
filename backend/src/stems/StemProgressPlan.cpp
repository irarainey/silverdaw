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

void StemChunkTimings::record(bool gpu, const juce::String& model, double durationMs)
{
    if (!std::isfinite(durationMs) || durationMs <= 0.0) return;
    if (model != "vocals" && model != "rhythm") return;
    auto& provider = gpu ? gpuTimes : cpuTimes;
    auto& average = model == "vocals" ? provider.vocals : provider.rhythm;
    average.ms += (durationMs - average.ms) / ++average.count;
}

double StemChunkTimings::vocalWeight(bool gpu) const
{
    const auto& provider = gpu ? gpuTimes : cpuTimes;
    if (provider.vocals.count && provider.rhythm.count)
        return provider.vocals.ms / provider.rhythm.ms;
    // Cold-start profiles: roughly 7.5 s vs 6.5 s on DirectML, comparable times on CPU.
    return gpu ? 1.2 : 1.0;
}

double StemProgressBand::percentAtChunk(int completed) const
{
    if (completed <= 0) return base;
    if (completed >= chunks) return base + separation;
    if (completed <= vocalLead) return base + vocalLeadSpan * completed / vocalLead;
    return base + vocalLeadSpan + (separation - vocalLeadSpan) * (completed - vocalLead) / (chunks - vocalLead);
}

StemProgressPlan makeStemProgressPlan(const StemSeparationRequest& request, int samples,
                                      int stride, double overlap, bool vocalPack, bool rhythmPack,
                                      double vocalWeight)
{
    const auto chunks = [&](int length)
    {
        return static_cast<int>(roformerChunkStarts(samples, length, overlap).size());
    };
    const bool vocals = request.selects("vocals");
    const bool drums = request.selects("drums");
    const bool bass = request.selects("bass");
    const bool rhythm = rhythmPack && (drums || bass);
    const bool residual = vocals && drums && bass;
    StemProgressPlan plan;
    auto& [vocalBand, drumBand, bassBand, otherBand] = plan.bands;
    const auto backupChunks = [&](int shifts = 1)
    {
        int count = 0;
        for (int shift : shiftOffsetsFor(shifts, kModelSampleRate / 2))
            count += 1 + static_cast<int>((static_cast<long long>(samples) - 1 + shift) / stride);
        return count;
    };
    if (vocals)
        vocalBand.chunks = vocalPack ? chunks(MelRoformerSpectral::kChunkSamples) : backupChunks(request.shifts);
    if (rhythm)
    {
        auto& band = drums ? drumBand : bassBand;
        if (vocalPack && !vocals) band.vocalLead = chunks(MelRoformerSpectral::kChunkSamples);
        band.chunks = band.vocalLead + chunks(BsRoformerSpectral::kChunkSamples);
    }
    else
    {
        if (drums) drumBand.chunks = backupChunks();
        if (bass) bassBand.chunks = backupChunks();
    }
    if (request.selects("other") && !residual) otherBand.chunks = backupChunks();

    // Release profiles put almost all time in the model windows. Vocal cleanup
    // overlaps rhythm inference; only charge it when it runs on its own.
    const double trackWork = static_cast<double>(samples) / MelRoformerSpectral::kChunkSamples;
    if (vocals && !(vocalPack && rhythm) && (request.vocalEnhance.enabled || request.dereverb.enabled))
        vocalBand.cleanup = trackWork * 0.10;
    if (drums && request.drumEnhance.enabled) drumBand.cleanup = trackWork * 0.002;
    if (bass && request.bassEnhance.enabled) bassBand.cleanup = trackWork * 0.002;
    if (request.selects("other") && request.otherEnhance.enabled) otherBand.cleanup = trackWork * 0.01;

    // Both rhythm rows describe the same pass, but it only runs once.
    plan.chunks.sharedRhythm = rhythm && drums && bass;
    plan.chunks.byStem = {vocalBand.chunks, drumBand.chunks,
                          plan.chunks.sharedRhythm ? drumBand.chunks : bassBand.chunks, otherBand.chunks};
    // An internal vocal pass counts towards the rhythm row but takes vocal-model time.
    const double vocalUnits = vocalPack && rhythm ? vocalWeight : 1.0;
    for (auto& band : plan.bands)
    {
        plan.chunks.total += band.chunks;
        band.vocalLeadSpan = band.vocalLead * vocalUnits;
        band.separation = band.vocalLeadSpan + (band.chunks - band.vocalLead);
    }
    vocalBand.separation *= vocalUnits;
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
