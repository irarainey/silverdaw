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

void testBlockedGpuRun(const juce::String& provider, bool userCancel)
{
    std::atomic<bool> cancel{false};
    juce::WaitableEvent notified;
    StemFailureCode failure = StemFailureCode::Invalid;
    int notifications = 0;
    juce::String detail;
    const auto immediate = StemJobWatchdog::Clock::duration::zero();
    StemJobWatchdog watchdog(
        cancel,
        [&](StemFailureCode code, const juce::String& message)
        {
            detail = message;
            failure = code;
            ++notifications;
            notified.signal();
        },
        std::chrono::minutes(1), immediate, userCancel ? std::chrono::minutes(1) : immediate);
    watchdog.beginGpuRun(provider);
    if (userCancel)
        cancel.store(true);
    require(notified.wait(5000) && cancel.load(), "a blocked run must request ONNX termination and report failure");
    require(watchdog.endGpuRun() == userCancel, "only an inference timeout retires the device");
    require(!watchdog.finish() && notifications == 1, "a late return must not complete a timed-out job");
    require(failure == (userCancel ? StemFailureCode::Cancelled : StemFailureCode::Inference),
            "report a stalled run separately from cancellation and model loading");
    require(userCancel || detail.contains(provider), "the timeout identifies the stalled provider");
}

void testCompletedDirectMLRun()
{
    std::atomic<bool> cancel{false};
    juce::WaitableEvent notified;
    StemJobWatchdog watchdog(
        cancel, [&](StemFailureCode, const juce::String&) { notified.signal(); }, std::chrono::minutes(1),
        std::chrono::seconds(2), std::chrono::milliseconds(100));
    watchdog.beginGpuRun("DirectML");
    require(watchdog.endGpuRun(), "a completed run keeps the device");
    require(!notified.wait(250) && watchdog.finish() && !cancel.load(),
            "a completed DirectML chunk cannot time out subsequent CPU work");
}
} // namespace

void addStemWatchdogTests(std::vector<TestCase>& tests)
{
    tests.push_back({"stem stalled session load times out", [] { testBlockedModelLoad(false); }});
    tests.push_back({"stem cancel can finish before the driver returns", [] { testBlockedModelLoad(true); }});
    tests.push_back({"stem completed loads disarm the deadline", testCompletedLoad});
    tests.push_back(
        {"stem DirectML inference timeout ends a blocked job", [] { testBlockedGpuRun("DirectML", false); }});
    tests.push_back({"stem DirectML cancellation takes precedence", [] { testBlockedGpuRun("DirectML", true); }});
    tests.push_back({"stem AMD DirectX inference timeout ends a blocked job", [] { testBlockedGpuRun("AMD DirectX", false); }});
    tests.push_back({"stem AMD DirectX cancellation takes precedence", [] { testBlockedGpuRun("AMD DirectX", true); }});
    tests.push_back({"stem DirectML inference deadline ends with the chunk", testCompletedDirectMLRun});
}
} // namespace silverdaw::tests
