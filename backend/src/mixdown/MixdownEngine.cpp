#include "MixdownEngine.h"

#include "MixdownRender.h"

#include <cmath>
#include <limits>
#include <utility>

#include <juce_core/juce_core.h>

namespace silverdaw
{

juce::Result MixdownOptions::setOutputRange(double fromMs, double toMs)
{
    const auto first = fromMs * outputSampleRate / 1000.0;
    const auto end = toMs * outputSampleRate / 1000.0;
    if (!std::isfinite(first) || !std::isfinite(end) || first < 0 || first >= end
        || end >= static_cast<double>(std::numeric_limits<int64_t>::max()) || outputSampleRate <= 0)
        return juce::Result::fail("Invalid export range or sample rate.");
    const juce::Range<int64_t> frames{std::llround(first), std::llround(end)};
    if (frames.isEmpty()) return juce::Result::fail("The export range is shorter than one output sample.");
    outputFrameRange = frames;
    lengthMs = toMs - fromMs;
    startMs = fromMs;
    tailSeconds = 0;
    return juce::Result::ok();
}

std::optional<juce::Range<int64_t>> MixdownOptions::exactOutputWindow() const
{
    if (outputFrameRange || !alignTrackLength) return outputFrameRange;
    return juce::Range<int64_t>{0, static_cast<int64_t>(std::ceil(lengthMs * outputSampleRate / 1000.0))
                                   + std::llround(tailSeconds * outputSampleRate)};
}

const char* mixdownFailureCodeToString(MixdownFailureCode code) noexcept
{
    switch (code)
    {
        case MixdownFailureCode::Cancelled: return "cancelled";
        case MixdownFailureCode::Io:        return "io";
        case MixdownFailureCode::Decode:    return "decode";
        case MixdownFailureCode::Encode:    return "encode";
        case MixdownFailureCode::Invalid:   return "invalid";
    }
    return "invalid";
}

void renderMixdownAsync(MixdownSnapshot snapshot,
                        MixdownOptions options,
                        juce::ThreadPool& pool,
                        BridgeServer& bridge,
                        std::atomic<bool>& cancelFlag,
                        std::atomic<bool>& busyFlag)
{
    busyFlag.store(true);
    cancelFlag.store(false);

    pool.addJob([snapshot = std::move(snapshot), options = std::move(options), &bridge, &cancelFlag,
                 &busyFlag]() mutable { runMixdownJob(snapshot, std::move(options), bridge, cancelFlag, busyFlag); });
}

} // namespace silverdaw
