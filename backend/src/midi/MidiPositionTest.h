#pragma once

#include "MidiControllerMapping.h"

namespace silverdaw
{
// Message-thread capture, separate from both the live mapper and sampled MIDI monitor.
class MidiPositionTest
{
public:
    static constexpr double durationMs = 500.0;
    explicit MidiPositionTest(double nowMs) : startMs(nowMs) {}
    bool expired(double nowMs) const noexcept { return nowMs - startMs >= durationMs; }
    bool capture(double arrivalMs, int status, int data1, int data2);
    juce::var result(const juce::String& identifier, const MidiControllerMapper* mapper,
                     const juce::String& status) const;
    bool truncated = false;

private:
    double startMs;
    juce::Array<juce::var> replies;
};
} // namespace silverdaw
