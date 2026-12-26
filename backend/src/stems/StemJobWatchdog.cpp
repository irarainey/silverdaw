#include "StemJobWatchdog.h"

#include <string_view>

namespace silverdaw
{

StemJobWatchdog::StemJobWatchdog(std::atomic<bool>& cancelFlag, FailureFn onStall, Clock::duration loadLimit,
                                 Clock::duration cancelGrace, Clock::duration inferenceLimit)
    : cancel(cancelFlag), fail(std::move(onStall)), loadTimeout(loadLimit), cancelTimeout(cancelGrace),
      inferenceTimeout(inferenceLimit), worker([this] { watch(); })
{
}

StemJobWatchdog::~StemJobWatchdog()
{
    finish();
}

std::unique_lock<std::mutex> StemJobWatchdog::beforeUpdate(const StemProgress* progress)
{
    std::unique_lock lock(mutex);
    if (stalled) throw StemSeparationError(StemFailureCode::Cancelled, "Cancelled");
    if (progress != nullptr)
    {
        if (std::string_view(progress->stage) != "load-model")
            loadDeadline = Clock::time_point::max();
        else if (loadDeadline == Clock::time_point::max())
            loadDeadline = Clock::now() + loadTimeout;
    }
    return lock;
}

void StemJobWatchdog::beginGpuRun(const juce::String& provider)
{
    const auto guard = beforeUpdate();
    inferenceProvider = provider;
    inferenceDeadline = Clock::now() + inferenceTimeout;
}

bool StemJobWatchdog::endGpuRun()
{
    const std::scoped_lock lock(mutex);
    inferenceDeadline = Clock::time_point::max();
    return !inferenceTimedOut;
}

bool StemJobWatchdog::finish()
{
    if (worker.joinable())
    {
        finished.signal();
        worker.join();
    }
    return !stalled;
}

void StemJobWatchdog::watch()
{
    auto cancelDeadline = Clock::time_point::max();
    while (!finished.wait(50))
    {
        std::unique_lock lock(mutex);
        const auto now = Clock::now();
        const bool cancelling = cancel.load();
        if (cancelling && cancelDeadline == Clock::time_point::max())
            cancelDeadline = now + cancelTimeout;
        const bool inferring = inferenceDeadline != Clock::time_point::max();
        const auto deadline = inferring ? inferenceDeadline : loadDeadline;
        if (now < (cancelling ? cancelDeadline : deadline))
            continue;

        stalled = true;
        inferenceTimedOut = inferring && !cancelling;
        cancel.store(true);
        lock.unlock();
        if (cancelling)
            fail(StemFailureCode::Cancelled, "Cancelled");
        else if (inferring)
            fail(StemFailureCode::Inference,
                 inferenceProvider + " stopped responding during stem separation. Turn off GPU acceleration in "
                                     "Preferences > Stems. If separation is still busy, restart Silverdaw.");
        else
            fail(StemFailureCode::Model,
                 "Loading the stem models took too long. If this keeps happening, restart Silverdaw "
                 "and turn off GPU acceleration in Preferences > Stems.");
        return;
    }
}

} // namespace silverdaw
