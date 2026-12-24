#pragma once

#include <chrono>
#include <thread>

#include "StemSeparator.h"

namespace silverdaw
{

// A provider can block inside session creation even after ONNX accepts cancellation.
// End the bridge job once, but leave the worker in exclusive control of its sessions.
class StemJobWatchdog
{
  public:
    using Clock = std::chrono::steady_clock;
    using FailureFn = std::function<void(StemFailureCode, const juce::String&)>;

    StemJobWatchdog(std::atomic<bool>& cancelFlag, FailureFn onStall,
                    Clock::duration loadLimit = std::chrono::seconds(90),
                    Clock::duration cancelGrace = std::chrono::seconds(2));
    ~StemJobWatchdog();

    std::unique_lock<std::mutex> beforeUpdate(const StemProgress* progress = nullptr);
    bool finish();

  private:
    void watch();

    std::atomic<bool>& cancel;
    const FailureFn fail;
    const Clock::duration loadTimeout, cancelTimeout;
    juce::WaitableEvent finished;
    std::mutex mutex;
    Clock::time_point loadDeadline = Clock::time_point::max();
    bool stalled = false;
    std::thread worker;
};

} // namespace silverdaw
