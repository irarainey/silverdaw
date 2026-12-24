#include "TestRegistry.h"

#include "StemJobWatchdog.h"

namespace silverdaw::tests
{
namespace
{
void testBlockedModelLoad(bool userCancel)
{
    std::atomic<bool> cancel{false};
    juce::WaitableEvent notified;
    StemFailureCode failure = StemFailureCode::Invalid;
    int notifications = 0;
    const auto notify = [&](StemFailureCode code, const juce::String&)
    {
        ++notifications;
        failure = code;
        notified.signal();
    };
    const auto immediate = StemJobWatchdog::Clock::duration::zero();
    StemJobWatchdog watchdog(cancel, notify, userCancel ? std::chrono::minutes(1) : immediate, immediate);
    const StemProgress loading{"load-model", 0.0, "vocals"};
    {
        const auto guard = watchdog.beforeUpdate(&loading);
        cancel.store(userCancel);
    }
    require(notified.wait(5000) && cancel.load(), "a stalled driver cannot block the terminal message");
    try
    {
        const auto guard = watchdog.beforeUpdate();
        require(false, "late results must not be published after the stall");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled, "late publication rolls back its WAV");
    }
    require(!watchdog.finish() && notifications == 1, "a returning worker must not send another result");
    require(failure == (userCancel ? StemFailureCode::Cancelled : StemFailureCode::Model),
            "distinguish a user cancellation from a load timeout");
}

void testCompletedLoad()
{
    std::atomic<bool> cancel{false};
    juce::WaitableEvent notified;
    StemJobWatchdog watchdog(cancel, [&](StemFailureCode, const juce::String&) { notified.signal(); },
                             std::chrono::milliseconds(100));
    const StemProgress loading{"load-model", 0.0, "provider"};
    const StemProgress separating{"separate", 1.0, "vocals"};
    watchdog.beforeUpdate(&loading);
    watchdog.beforeUpdate(&separating);
    require(!notified.wait(250) && watchdog.finish() && !cancel.load(),
            "the model deadline must not limit normal inference");
}
} // namespace

void addStemWatchdogTests(std::vector<TestCase>& tests)
{
    tests.push_back({"stem stalled session load times out", [] { testBlockedModelLoad(false); }});
    tests.push_back({"stem cancel can finish before the driver returns", [] { testBlockedModelLoad(true); }});
    tests.push_back({"stem completed loads disarm the deadline", testCompletedLoad});
}
} // namespace silverdaw::tests
