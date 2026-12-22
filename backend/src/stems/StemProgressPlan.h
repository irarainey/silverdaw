#pragma once

#include <array>

#include "StemSeparator.h"

namespace silverdaw
{

// Keep timing history separate from model sessions, which may be released after each pass.
class StemChunkTimings
{
public:
    void record(bool gpu, const juce::String& model, double durationMs);
    double vocalWeight(bool gpu) const;

private:
    struct Average
    {
        double ms = 0.0;
        int count = 0;
    };
    struct Provider
    {
        Average vocals, rhythm;
    };
    Provider cpuTimes, gpuTimes;
};

struct StemProgressBand
{
    int chunks = 0;
    int vocalLead = 0;
    double base = 0;
    double separation = 0;
    double vocalLeadSpan = 0;
    double cleanup = 0;

    double percentAtChunk(int completed) const;
};

struct StemProgressPlan
{
    std::array<StemProgressBand, kStemNames.size()> bands{};
    StemChunkTotals chunks;
};

StemProgressPlan makeStemProgressPlan(const StemSeparationRequest& request, int samples,
                                      int stride, double overlap, bool vocalPack, bool rhythmPack,
                                      double vocalWeight = 1.0);

} // namespace silverdaw
