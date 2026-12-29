#pragma once

#include <array>

#include "StemSeparator.h"

namespace silverdaw
{

// Keep timing history separate from model sessions, which may be released after each pass.
class StemChunkTimings
{
public:
    void record(bool gpu, const juce::String& model, double durationMs, int chunks = 1);
    void recordCleanup(bool gpu, const StemSeparationRequest& request, int samples,
                       const std::array<double, kStemNames.size()>& durationsMs);
    double vocalWeight(bool gpu) const;
    double cleanupWeight(bool gpu, const StemSeparationRequest& request, size_t index,
                         int samples, bool rhythm) const;

private:
    struct Average
    {
        double ms = 0.0;
        int count = 0;
    };
    struct Provider
    {
        Average vocals, rhythm;
        std::array<double, kStemNames.size()> cleanupMsPerSample{};
        bool enhancedVocals = false;
        bool dereverb = false;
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
    bool overlapsVocals = false;

    double percentAtChunk(int completed, int vocalCleanupPercent = -1) const;
    double percentAfterRhythm(double foreground, int vocalCleanupPercent) const;
    void skipRemainingVocals(int completed, StemChunkTotals& totals);
};

struct StemProgressPlan
{
    std::array<StemProgressBand, kStemNames.size()> bands{};
    StemChunkTotals chunks;
};

StemProgressPlan makeStemProgressPlan(const StemSeparationRequest& request, int samples,
                                      int stride, double overlap, bool vocalPack,
                                      const StemChunkTimings& timings = {}, bool gpu = false);

} // namespace silverdaw
