#pragma once

#include <cmath>
#include <cstdint>

namespace silverdaw
{

inline constexpr double kWarpNegligibleDriftMs = 1.0;

inline bool warpChangesTiming(double durationMs, double ratio) noexcept
{
    if (ratio <= 0.0) return false;
    if (durationMs <= 0.0) return std::abs(ratio - 1.0) > 1.0e-9;
    return std::abs(durationMs / ratio - durationMs) >= kWarpNegligibleDriftMs;
}

inline bool warpChangesTimingForSamples(std::int64_t sourceSamples,
                                        double sampleRate,
                                        double ratio) noexcept
{
    const double durationMs = sourceSamples > 0 && sampleRate > 0.0
                                  ? static_cast<double>(sourceSamples) * 1000.0 / sampleRate
                                  : 0.0;
    return warpChangesTiming(durationMs, ratio);
}

inline double effectiveWarpRatioForSamples(std::int64_t sourceSamples,
                                           double sampleRate,
                                           double ratio) noexcept
{
    return warpChangesTimingForSamples(sourceSamples, sampleRate, ratio) ? ratio : 1.0;
}

} // namespace silverdaw
