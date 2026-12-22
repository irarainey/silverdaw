#pragma once

#include <array>

#include "StemSeparator.h"

namespace silverdaw
{

struct StemProgressBand
{
    int chunks = 0;
    int vocalLead = 0;
    double base = 0;
    double separation = 0;
    double cleanup = 0;
};

struct StemProgressPlan
{
    std::array<StemProgressBand, kStemNames.size()> bands{};
    StemChunkTotals chunks;
};

StemProgressPlan makeStemProgressPlan(const StemSeparationRequest& request, int samples,
                                      int stride, double overlap, bool vocalPack, bool rhythmPack);

} // namespace silverdaw
