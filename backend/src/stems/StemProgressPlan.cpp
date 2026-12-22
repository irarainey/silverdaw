#include "StemProgressPlan.h"

#include <algorithm>

#include "BsRoformerSpectral.h"
#include "MelRoformerSpectral.h"
#include "StemAudioFiles.h"
#include "StemAudioPreparation.h"
#include "StemShifts.h"

namespace silverdaw
{

StemProgressPlan makeStemProgressPlan(const StemSeparationRequest& request, int samples,
                                      int stride, double overlap, bool vocalPack, bool rhythmPack)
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
    for (const auto& band : plan.bands) plan.chunks.total += band.chunks;
    double total = plan.chunks.total;
    for (const auto& band : plan.bands) total += band.cleanup;
    // Leave one percent each for preparation and committing the results.
    const double perUnit = 98.0 / std::max(1.0, total);
    double position = 1.0;
    for (auto& band : plan.bands)
    {
        band.base = position;
        band.separation = perUnit * band.chunks;
        band.cleanup *= perUnit;
        position += band.separation + band.cleanup;
    }
    return plan;
}

} // namespace silverdaw
