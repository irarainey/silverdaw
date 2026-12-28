#pragma once

#include "Log.h"
#include "midi/MidiControllerProfiles.h"
#include "midi/MidiPositionTest.h"
#include "midi/MidiScratchRouting.h"

#include <juce_audio_devices/juce_audio_devices.h>

#include <array>
#include <atomic>
#include <memory>
#include <optional>

namespace silverdaw
{
inline constexpr int relativeControlCount = 5;

// Windows can drop early sends during a controller's power-on animation.
constexpr int kFeedbackWarmupMs = 2000;

struct QueuedMidiMessage
{
    juce::int64 timestampMs = 0;
    double arrivalMs = 0.0;
    int statusByte = 0;
    int data1 = -1;
    int data2 = -1;
};

inline std::unique_ptr<juce::MidiOutput> openMatchingMidiOutput(const juce::String& inputName,
                                                                const juce::String& model)
{
    const auto outputs = juce::MidiOutput::getAvailableDevices();
    std::optional<juce::MidiDeviceInfo> candidate;
    for (const auto& output : outputs)
    {
        if (!output.name.equalsIgnoreCase(inputName)) continue;
        if (candidate) return nullptr;
        candidate = output;
    }
    if (candidate) return juce::MidiOutput::openDevice(candidate->identifier);
    for (const auto& output : outputs)
    {
        if (!output.name.containsIgnoreCase(inputName) && !inputName.containsIgnoreCase(output.name))
            continue;
        juce::String outputModel;
        if (!findMidiControllerProfile(output.name, &outputModel) || outputModel != model) continue;
        if (candidate) return nullptr;
        candidate = output;
    }
    return candidate.has_value() ? juce::MidiOutput::openDevice(candidate->identifier) : nullptr;
}

inline bool isMidiInputConnected(const juce::String& identifier)
{
    for (const auto& device : juce::MidiInput::getAvailableDevices())
        if (device.identifier == identifier) return true;
    return false;
}

template <std::size_t Size>
void sendControllerMessages(
    juce::MidiOutput* output,
    const std::array<MidiControllerOutputMessage, Size>& messages)
{
    if (output == nullptr) return;
    for (const auto& message : messages)
    {
        if (message.statusByte == 0) continue;
        output->sendMessageNow(
            juce::MidiMessage(message.statusByte, message.data1, message.data2));
    }
}

class ActiveMidiInput final : public juce::MidiInputCallback
{
public:
    ActiveMidiInput(juce::String deviceName, juce::String deviceIdentifier)
        : name(std::move(deviceName)),
          identifier(std::move(deviceIdentifier)),
          hasControllerMapping(supportsMidiControllerMapping(name)),
          controllerMapper(name)
    {
    }

    ~ActiveMidiInput() override
    {
        sendControllerMessages(output.get(), controllerMapper.selectedTrackMeterMessages(0, 0));
        sendControllerMessages(output.get(), controllerMapper.transportPlayMessages(false));
        sendControllerMessages(output.get(), controllerMapper.cueLightMessages(false));
        sendControllerMessages(
            output.get(), controllerMapper.deckSelectionLightMessages(false, false));
        sendControllerMessages(output.get(), controllerMapper.hotCueLightMessages(0));
    }

    // Leave the dedupe caches invalid so the emitter can repeat missed sends.
    void resetControllerFeedback()
    {
        if (output == nullptr) return;
        sendControllerMessages(output.get(), controllerMapper.selectedTrackMeterMessages(0, 0));
        sendControllerMessages(output.get(), controllerMapper.transportPlayMessages(false));
        sendControllerMessages(output.get(), controllerMapper.cueLightMessages(false));
        sendControllerMessages(output.get(), controllerMapper.hotCueLightMessages(0));
        sendControllerMessages(
            output.get(), controllerMapper.deckSelectionLightMessages(
                              deckActivation.isEnabled(1), deckActivation.isEnabled(2)));
        feedbackForceUntilMs = juce::Time::currentTimeMillis() + kFeedbackWarmupMs;
    }

    // True while the post-connect warm-up window is open, during which LED sends
    // must bypass their per-value dedupe guard and re-assert state every tick.
    bool shouldForceFeedback(juce::int64 nowMs) const
    {
        return nowMs < feedbackForceUntilMs;
    }

    void connectOutput()
    {
        if (output || !supportsMidiControllerOutput(name)) return;
        output = openMatchingMidiOutput(name, controllerMapper.modelName());
        if (!output)
        {
            if (!missingOutputLogged && controllerMapper.requestsPositions())
                log::warn("midi", controllerMapper.modelName() + ": no matching output for startup positions");
            missingOutputLogged = true;
            return;
        }
        resetControllerFeedback();
        if (controllerMapper.initMessages().empty()) return;
        const auto now = juce::Time::getMillisecondCounterHiRes();
        const auto* query = controllerMapper.positionTest();
        initDueMs = now + (query ? query->delayMs : 0);
        startIfReady(now);
    }

    void startIfReady(double now);
    bool capturePosition(const QueuedMidiMessage& raw);
    void testPositions(BridgeServer& bridge, bool viewConnection, int frame, bool scratching);
    void finishTest(BridgeServer& bridge, const juce::String& status);

    void sendFrames(const MidiFrames& frames) const
    {
        for (const auto& frame : frames)
            output->sendMessageNow(juce::MidiMessage(frame.data(), static_cast<int>(frame.size())));
    }

    void handleIncomingMidiMessage(juce::MidiInput* /*source*/, const juce::MidiMessage& message) override
    {
        const auto* raw = message.getRawData();
        const auto size = message.getRawDataSize();
        const auto timestamp = juce::Time::currentTimeMillis();
        lastActivityMs.store(timestamp, std::memory_order_relaxed);

        int start1 = 0;
        int size1 = 0;
        int start2 = 0;
        int size2 = 0;
        fifo.prepareToWrite(1, start1, size1, start2, size2);
        if (size1 == 0)
        {
            droppedMessageCount.fetch_add(1, std::memory_order_relaxed);
            return;
        }

        queue[static_cast<size_t>(start1)] = {
            timestamp,
            juce::Time::getMillisecondCounterHiRes(),
            size > 0 ? static_cast<unsigned char>(raw[0]) : 0,
            size > 1 ? static_cast<unsigned char>(raw[1]) : -1,
            size > 2 ? static_cast<unsigned char>(raw[2]) : -1};
        fifo.finishedWrite(1);
    }

    bool pop(QueuedMidiMessage& message)
    {
        int start1 = 0;
        int size1 = 0;
        int start2 = 0;
        int size2 = 0;
        fifo.prepareToRead(1, start1, size1, start2, size2);
        if (size1 == 0) return false;
        message = queue[static_cast<size_t>(start1)];
        fifo.finishedRead(1);
        return true;
    }

    void discardAmbiguousGesture()
    {
        fifo.finishedRead(fifo.getNumReady());
        scratchState.clearGesture(0);
        scratchState.clearGesture(1);
        controllerMapper = MidiControllerMapper(name);
        scratchState.cuePressed[0] = scratchState.cuePressed[1] = false;
    }

    void sendDeckSelectionLights() const
    {
        sendControllerMessages(
            output.get(), controllerMapper.deckSelectionLightMessages(
                              deckActivation.isEnabled(1), deckActivation.isEnabled(2)));
    }

    static constexpr int queueCapacity = 512;
    juce::String name;
    juce::String identifier;
    bool hasControllerMapping = false;
    MidiControllerMapper controllerMapper;
    std::optional<MidiPositionTest> positionTest;
    MidiPositionTest connection{0.0, true};
    std::optional<double> initDueMs;
    std::optional<bool> hardwareMixer;
    bool startupPending = false;
    bool missingOutputLogged = false;
    bool hasInteracted = false;
    MidiDeckActivationState deckActivation;
    MidiScratchDeviceState scratchState;
    std::atomic<juce::int64> lastActivityMs{0};
    std::atomic<int> droppedMessageCount{0};
    std::array<QueuedMidiMessage, queueCapacity> queue{};
    juce::AbstractFifo fifo{queueCapacity};
    juce::int64 lastMonitorBroadcastMs = 0;
    // Persistent accumulator for throttled jog/relative UI broadcasts (~30 Hz).
    std::array<std::array<double, relativeControlCount>, 2> pendingRelativeDeltas{};
    std::array<std::array<juce::int64, relativeControlCount>, 2> pendingRelativeTimestamps{};
    juce::int64 lastRelativeBroadcastMs = 0;
    std::unique_ptr<juce::MidiInput> input;
    std::unique_ptr<juce::MidiOutput> output;
    int lastMeterValue = -1;
    int lastPlayingValue = -1;
    int lastCueValue = -1;
    int lastHotCueCount = -1;
    juce::int64 feedbackForceUntilMs = 0;
};
} // namespace silverdaw
