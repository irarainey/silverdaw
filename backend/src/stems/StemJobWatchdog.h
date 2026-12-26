#pragma once

#include <chrono>
#include <thread>

#include "StemSeparator.h"

namespace silverdaw
{

// A provider can block inside session creation or inference even after ONNX accepts cancellation.
// End the bridge job once, but leave the worker in exclusive control of its sessions.
class StemJobWatchdog
{
  public:
    using Clock = std::chrono::steady_clock;
    using FailureFn = std::function<void(StemFailureCode, const juce::String&)>;

    StemJobWatchdog(std::atomic<bool>& cancelFlag, FailureFn onStall,
                    Clock::duration loadLimit = std::chrono::seconds(90),
                    Clock::duration cancelGrace = std::chrono::seconds(2),
                    Clock::duration inferenceLimit = std::chrono::seconds(90));
    ~StemJobWatchdog();

    std::unique_lock<std::mutex> beforeUpdate(const StemProgress* progress = nullptr);
    void beginGpuRun(const juce::String& provider);
    bool endGpuRun();
    bool finish();

  private:
    void watch();

    std::atomic<bool>& cancel;
    const FailureFn fail;
    const Clock::duration loadTimeout, cancelTimeout, inferenceTimeout;
    juce::WaitableEvent finished;
    std::mutex mutex;
    Clock::time_point loadDeadline = Clock::time_point::max();
    Clock::time_point inferenceDeadline = Clock::time_point::max();
    juce::String inferenceProvider;
    bool stalled = false;
    bool inferenceTimedOut = false;
    std::thread worker;
};

} // namespace silverdaw
