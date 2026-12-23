#pragma once

#include <chrono>

#include "Log.h"

namespace silverdaw
{

// Worker-only. Leave the last operation visible even if it never returns.
class StemStepTimer
{
  public:
    StemStepTimer(const juce::String& jobId, const char* operation, const juce::String& counts)
        : fields(" job=" + jobId + " operation=" + operation + " " + counts)
    {
        log::info("stem-perf", "step-start" + fields);
    }

    double finish(const juce::String& extra = {}) const
    {
        const std::chrono::duration<double, std::milli> elapsed = Clock::now() - started;
        log::info("stem-perf", "step" + fields + " durationMs=" + juce::String(elapsed.count(), 1) +
                      (extra.isEmpty() ? juce::String{} : " " + extra));
        return elapsed.count();
    }

  private:
    using Clock = std::chrono::steady_clock;
    juce::String fields;
    Clock::time_point started = Clock::now();
};

} // namespace silverdaw
