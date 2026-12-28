#pragma once

#include "MidiControllerMapping.h"

namespace silverdaw
{
using MidiFrames = std::vector<std::vector<juce::uint8>>;

// Message-thread capture, separate from both the live mapper and sampled MIDI monitor.
class MidiPositionTest
{
public:
    static constexpr double durationMs = 500.0;
    explicit MidiPositionTest(double nowMs, bool onConnection = false)
        : startMs(nowMs), connection(onConnection) {}
    bool expired(double nowMs) const noexcept { return nowMs - requestMs.value_or(startMs) >= durationMs; }
    void recordRequest(double nowMs, const MidiFrames& frames);
    bool awaitingReply(double nowMs) const noexcept { return requestMs && nowMs >= *requestMs && !expired(nowMs); }
    bool capture(double arrivalMs, int status, int data1, int data2);
    std::vector<MidiControllerEvent> finishStartup(MidiControllerMapper& mapper) const;
    juce::var result(const juce::String& identifier, const MidiControllerMapper* mapper,
                     const juce::String& status) const;
    bool truncated = false;

private:
    double startMs;
    bool connection;
    std::optional<double> requestMs;
    MidiFrames sent;
    juce::Array<juce::var> replies;
    juce::Array<juce::var> offsetsMs;
};
} // namespace silverdaw
