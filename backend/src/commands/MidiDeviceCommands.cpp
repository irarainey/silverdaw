#include "MidiDeviceCommands.h"

#include "ActiveMidiInput.h"
#include "BridgeServer.h"
#include "AudioEngine.h"
#include "Log.h"
#include "ScratchSessionCommands.h"
#include "midi/MidiControllerMapping.h"
#include "midi/MidiControllerProfiles.h"
#include "midi/MidiScratchRouting.h"

#include <juce_audio_devices/juce_audio_devices.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <memory>
#include <optional>
#include <vector>

namespace silverdaw
{
namespace
{
constexpr juce::int64 relativeBroadcastIntervalMs = 33;

void addControllerCapabilities(juce::DynamicObject& obj, const juce::String& name)
{
    juce::String model;
    const auto* profile = findMidiControllerProfile(name, &model);
    if (!profile) return;
    if (const auto* query = profile->snapshotFor(model))
    {
        obj.setProperty("positionTestModel", model);
        obj.setProperty("positionTestFrames", static_cast<int>(query->request.size()));
    }
    juce::Array<juce::var> controls;
    for (const auto& binding : profile->inputs)
    {
        if (binding.model.isNotEmpty() && binding.model != model) continue;
        switch (binding.action)
        {
            case MidiControllerAction::trackGain:
            case MidiControllerAction::toneBass:
            case MidiControllerAction::toneMid:
            case MidiControllerAction::toneTreble:
            case MidiControllerAction::filter:
            case MidiControllerAction::masterVolume:
            case MidiControllerAction::crossfader:
                controls.addIfNotAlreadyThere(midiControllerActionName(binding.action));
                break;
            default: break;
        }
    }
    obj.setProperty("absoluteControls", juce::var(controls));
}

class MidiInputMonitor final : private juce::Timer, private juce::AsyncUpdater
{
public:
    juce::var buildEnvelope() const
    {
        auto* obj = new juce::DynamicObject();
        juce::Array<juce::var> inputs;
        for (const auto& device : juce::MidiInput::getAvailableDevices())
        {
            const auto manufacturer = midiControllerManufacturerName(device.name);
            auto* inputObj = new juce::DynamicObject();
            inputObj->setProperty("name", device.name);
            inputObj->setProperty("identifier", device.identifier);
            inputObj->setProperty("connected", true);
            addControllerCapabilities(*inputObj, device.name);
            inputObj->setProperty("manufacturer",
                                  manufacturer.has_value()
                                      ? juce::var(*manufacturer)
                                      : juce::var());
            inputObj->setProperty("controllerProfile",
                                  manufacturer.has_value()
                                      ? juce::var("MIDI deck")
                                      : juce::var());

            const auto* active = findActive(device.identifier);
            inputObj->setProperty("enabled", active != nullptr && active->input != nullptr);
            juce::var lastActivity;
            if (active != nullptr)
            {
                if (active->hardwareMixer)
                    inputObj->setProperty("mixerMode", *active->hardwareMixer ? "hardware" : "midi");
                const auto activity = active->lastActivityMs.load(std::memory_order_relaxed);
                if (activity > 0)
                    lastActivity = static_cast<double>(activity);
            }
            inputObj->setProperty("lastActivityMs", lastActivity);
            inputs.add(juce::var(inputObj));
        }
        obj->setProperty("inputs", juce::var(inputs));
        return {obj};
    }

    // Flushes each input's ~30 Hz relative-control accumulator immediately
    // (ignoring the broadcast interval). Called on the message thread before
    // `activeInputs` is torn down so a partially-accumulated jog delta is not
    // silently dropped; `ActiveMidiInput`'s destructor cannot do this itself, as
    // it does not own the bridge/monitor context the broadcast needs.
    void flushPendingRelativeControls()
    {
        for (const auto& active : activeInputs)
        {
            broadcastRelativeControls(*active, active->pendingRelativeDeltas,
                                      active->pendingRelativeTimestamps);
            active->pendingRelativeDeltas = {};
        }
    }

    void setEnabledInputs(const juce::StringArray& identifiers, BridgeServer& targetBridge)
    {
        flushPendingRelativeControls();
        bridge = &targetBridge;
        enabledIdentifiers = identifiers;
        reconcileInputs();
    }

    void testPositions(const juce::String& identifier, BridgeServer& targetBridge,
                       bool connection, int frame)
    {
        bridge = &targetBridge;
        if (auto* active = findActive(identifier))
        {
            active->testPositions(targetBridge, connection, frame,
                scratchRouter.engine() && scratchRouter.engine()->hasActiveScratchSession());
            return;
        }
        log::warn("midi", "position test requested for inactive input");
        targetBridge.broadcast("MIDI_POSITION_RESULT", MidiPositionTest(0).result(identifier, nullptr, "unavailable"));
    }

    void reconcileInputs()
    {
        const auto devices = juce::MidiInput::getAvailableDevices();
        for (auto it = activeInputs.begin(); it != activeInputs.end();)
        {
            const auto& id = (*it)->identifier;
            if (enabledIdentifiers.contains(id)
                && std::any_of(devices.begin(), devices.end(),
                               [&id](const auto& device) { return device.identifier == id; }))
            {
                // Windows may publish the output after its corresponding input.
                (*it)->connectOutput();
                ++it;
                continue;
            }
            (*it)->finishTest(*bridge, "interrupted");
            if ((*it)->startupPending || (*it)->initDueMs)
                log::info("midi", (*it)->controllerMapper.modelName() + ": startup capture interrupted");
            scratchRouter.releaseAllOwners(id);
            it = activeInputs.erase(it);
        }
        for (const auto& device : devices)
        {
            if (!enabledIdentifiers.contains(device.identifier) || findActive(device.identifier)) continue;
            if (!supportsMidiControllerMapping(device.name))
            {
                silverdaw::log::warn("midi", "ignoring unsupported MIDI input enable request: " +
                                              device.name);
                continue;
            }

            auto active = std::make_unique<ActiveMidiInput>(device.name, device.identifier);
            active->scratchState.settings = scratchRouter.settingsFor(device.identifier);
            active->scratchState.scratchTicksPerTurn =
                active->controllerMapper.scratchTicksPerTurn();
            active->scratchState.hasJogTouch =
                active->controllerMapper.hasJogTouchBinding();
            active->input = juce::MidiInput::openDevice(device.identifier, active.get());
            if (active->input != nullptr)
            {
                // The input must already be listening when the output requests positions.
                active->connection = MidiPositionTest(juce::Time::getMillisecondCounterHiRes(), true);
                active->input->start();
                active->connectOutput();
                silverdaw::log::info(
                    "midi", "enabled '" + active->name + "' output=" +
                                (active->output != nullptr ? juce::String("open")
                                                           : juce::String("none")) +
                                " initFrames=" +
                                juce::String(static_cast<int>(
                                    active->controllerMapper.initMessages().size())));
                activeInputs.push_back(std::move(active));
            }
            else
            {
                silverdaw::log::warn("midi", "could not open MIDI input " + device.name);
            }
        }

        updateCueController();
        primeScratchFader();
        if (!activeInputs.empty()) startTimerHz(60);
        else stopTimer();
    }

    void primeScratchFader()
    {
        const ActiveMidiInput* candidate = nullptr;
        for (const auto& active : activeInputs)
        {
            if (!active->deckActivation.isEnabled(1) && !active->deckActivation.isEnabled(2)) continue;
            if (candidate)
            {
                for (const auto& input : activeInputs)
                    scratchRouter.clearInitialCrossfader(input->identifier);
                return;
            }
            candidate = active.get();
        }
        if (candidate)
            scratchRouter.primeCrossfader(candidate->identifier, candidate->scratchState,
                                          candidate->controllerMapper);
    }

    void setBridge(BridgeServer& targetBridge)
    {
        bridge = &targetBridge;
    }

    void setScratchEngine(AudioEngine& engine)
    {
        scratchRouter.setEngine(engine);
    }

    void setScratchSettings(const juce::String& identifier, const MidiScratchSettings& settings)
    {
        scratchRouter.setSettings(identifier, settings);
        for (const auto& active : activeInputs)
        {
            if (active->identifier == identifier)
            {
                active->scratchState.settings = settings;
                if (scratchRouter.engine() != nullptr)
                {
                    scratchRouter.engine()->setScratchMidiCrossfaderDirection(
                        identifier, settings.reverseCrossfader);
                }
                updateCueController();
                break;
            }
        }
    }

    void setDeckSelection(const juce::String& identifier, bool deck1Enabled, bool deck2Enabled)
    {
        for (const auto& active : activeInputs)
        {
            if (active->identifier != identifier) continue;
            for (int index = 0; index < 2; ++index)
            {
                if (index == 0 ? deck1Enabled : deck2Enabled) continue;
                active->scratchState.clearGesture(index);
                scratchRouter.releaseDeckOwner(identifier, static_cast<scratch::DeckSide>(index + 1));
            }
            active->deckActivation.setEnabled(1, deck1Enabled);
            active->deckActivation.setEnabled(2, deck2Enabled);
            if (!deck1Enabled && !deck2Enabled)
                scratchRouter.clearInitialCrossfader(identifier);
            primeScratchFader();
            active->scratchState.cuePressed[0] = active->scratchState.cuePressed[1] = false;
            active->sendDeckSelectionLights();
            broadcastDeckSelection(*active);
            return;
        }
        if (!isMidiInputConnected(identifier)) return;
        silverdaw::log::warn("midi", "deck selection target is not an enabled input: " +
                                          identifier);
    }

    void sendSelectedTrackMeter(float peakL, float peakR, bool playing)
    {
        const auto nowMs = juce::Time::currentTimeMillis();
        for (const auto& active : activeInputs)
        {
            const auto messages = active->controllerMapper.selectedTrackMeterMessages(
                playing ? peakL : 0.0F, playing ? peakR : 0.0F);
            const auto value = messages[0].data2;
            if (active->output == nullptr) continue;
            if (active->lastMeterValue == value && !active->shouldForceFeedback(nowMs)) continue;
            active->lastMeterValue = value;
            sendControllerMessages(active->output.get(), messages);
        }
    }

    void sendTransportPlaying(bool playing)
    {
        const auto value = playing ? 1 : 0;
        const auto nowMs = juce::Time::currentTimeMillis();
        for (const auto& active : activeInputs)
        {
            if (active->output == nullptr) continue;
            if (active->lastPlayingValue == value && !active->shouldForceFeedback(nowMs)) continue;
            active->lastPlayingValue = value;
            sendControllerMessages(
                active->output.get(), active->controllerMapper.transportPlayMessages(playing));
        }
    }

    void sendMarkerLights(bool cueActive, int markerCount)
    {
        const auto cueValue = cueActive ? 1 : 0;
        const auto clampedMarkerCount = juce::jlimit(0, 8, markerCount);
        const auto nowMs = juce::Time::currentTimeMillis();
        for (const auto& active : activeInputs)
        {
            if (active->output == nullptr) continue;
            const bool force = active->shouldForceFeedback(nowMs);
            if (active->lastCueValue != cueValue || force)
            {
                active->lastCueValue = cueValue;
                sendControllerMessages(
                    active->output.get(), active->controllerMapper.cueLightMessages(cueActive));
            }
            if (active->lastHotCueCount != clampedMarkerCount || force)
            {
                active->lastHotCueCount = clampedMarkerCount;
                sendControllerMessages(
                    active->output.get(),
                    active->controllerMapper.hotCueLightMessages(clampedMarkerCount));
            }
        }
    }

private:
    void updateCueController()
    {
        for (const auto& input : activeInputs)
        {
            if (input->scratchState.settings.cueDeviceName.isEmpty()) continue;
            scratchRouter.selectCueController(input->identifier,
                input->controllerMapper.position(MidiControllerAction::headphoneLevel));
            return;
        }
        scratchRouter.selectCueController({});
    }

    ActiveMidiInput* findActive(const juce::String& identifier) const
    {
        for (const auto& active : activeInputs)
            if (active->identifier == identifier) return active.get();
        return nullptr;
    }

    void handleAsyncUpdate() override
    {
        if (!bridge || enabledIdentifiers.isEmpty()) return;
        reconcileInputs();
        bridge->broadcast("MIDI_DEVICES_LIST", buildEnvelope());
    }

    void finishStartup(ActiveMidiInput& active, double now)
    {
        if (!active.startupPending || !active.connection.expired(now)) return;
        active.startupPending = false;
        const auto timestamp = juce::Time::currentTimeMillis();
        for (const auto& event : active.connection.finishStartup(active.controllerMapper))
        {
            if (!active.deckActivation.allows(event)) continue;
            if (event.action == MidiControllerAction::headphoneLevel)
                scratchRouter.routeImmediate(active.identifier, active.scratchState, timestamp, event, bridge);
            else
            {
                if (event.action == MidiControllerAction::crossfader) primeScratchFader();
                broadcastMappedControl(active, timestamp, event);
            }
        }
    }

    void timerCallback() override
    {
        bool activityChanged = false;
        bool modeChanged = false;
        for (const auto& active : activeInputs)
        {
            // Deck-selection LEDs are reset-only (not emitter-driven), so
            // re-assert them each tick during the warm-up window too.
            if (active->shouldForceFeedback(juce::Time::currentTimeMillis()))
                active->sendDeckSelectionLights();

            std::array<std::array<double, relativeControlCount>, 2> relativeDeltas{};
            std::array<std::array<juce::int64, relativeControlCount>, 2> relativeTimestamps{};
            std::optional<MidiControllerEvent> latestCrossfaderControl;
            juce::int64 latestCrossfaderTimestamp = 0;
            const auto dropped = active->droppedMessageCount.exchange(0, std::memory_order_relaxed);
            if (dropped > 0)
            {
                if (active->positionTest) active->positionTest->truncated = true;
                if (!active->connection.expired(juce::Time::getMillisecondCounterHiRes()) || active->startupPending)
                    active->connection.truncated = true;
                silverdaw::log::warn("midi", "dropped " + juce::String(dropped) +
                                                  " queued message(s) from " + active->name);
                // A lost lift or half a position pair makes the scratch gesture ambiguous.
                if (auto* engine = scratchRouter.engine(); engine && engine->hasActiveScratchSession())
                {
                    active->discardAmbiguousGesture();
                    scratchRouter.releaseAllOwners(active->identifier);
                    if (bridge != nullptr)
                        broadcastScratchSessionState(*engine, *bridge);
                    continue;
                }
            }

            QueuedMidiMessage raw;
            QueuedMidiMessage latest;
            bool received = false;
            while (active->pop(raw))
            {
                finishStartup(*active, raw.arrivalMs);
                if (active->capturePosition(raw)) continue;
                if (const auto mode = active->controllerMapper.hardwareMixerMode(raw.statusByte, raw.data1, raw.data2);
                    mode && mode != active->hardwareMixer)
                {
                    active->hardwareMixer = mode;
                    modeChanged = true;
                }
                latest = raw;
                received = true;
                if (active->hasControllerMapping)
                {
                    const auto mapped =
                        active->controllerMapper.mapMessage(raw.statusByte, raw.data1, raw.data2, raw.arrivalMs);
                    if (mapped.has_value())
                    {
                        active->hasInteracted = true;
                        if (mapped->initialPosition && mapped->action == MidiControllerAction::crossfader)
                        {
                            primeScratchFader();
                            if (active->deckActivation.allows(*mapped))
                                broadcastMappedControl(*active, raw.timestampMs, *mapped);
                            continue;
                        }
                        if (mapped->action == MidiControllerAction::deckToggle)
                        {
                            if (mapped->deck < 1 || mapped->deck > 2)
                            {
                                silverdaw::log::warn(
                                    "midi", active->name +
                                                " produced an invalid deck-toggle index");
                                continue;
                            }
                            if (mapped->value > 0.5)
                                scratchRouter.primeCrossfader(active->identifier, active->scratchState,
                                                              active->controllerMapper);
                            const auto result = scratchRouter.routeDeckButton(
                                active->identifier, active->scratchState, active->deckActivation,
                                *mapped, bridge);
                            if (result != MidiScratchRouter::DeckButtonResult::ignored)
                                active->sendDeckSelectionLights();
                            if (result == MidiScratchRouter::DeckButtonResult::selection)
                            {
                                broadcastDeckSelection(*active);
                                silverdaw::log::info(
                                    "midi",
                                    active->name + " deck " + juce::String(mapped->deck) +
                                        (active->deckActivation.isEnabled(mapped->deck)
                                             ? " enabled"
                                             : " disabled"));
                            }
                            continue;
                        }
                        if (!active->deckActivation.allows(*mapped)) continue;
                        if (mapped->action == MidiControllerAction::jogTouch && mapped->value > 0.5)
                            scratchRouter.primeCrossfader(active->identifier, active->scratchState,
                                                          active->controllerMapper);
                        scratchRouter.routeImmediate(
                            active->identifier, active->scratchState, raw.timestampMs,
                            *mapped, bridge);
                        // Headphone level is local to the cue output, not a renderer control.
                        if (mapped->action == MidiControllerAction::headphoneLevel) continue;

                        const auto relativeIndex = relativeControlIndex(mapped->action);
                        if (mapped->kind == MidiControllerValueKind::relative &&
                            relativeIndex.has_value() && mapped->deck >= 1 && mapped->deck <= 2)
                        {
                            const auto deckIndex = static_cast<size_t>(mapped->deck - 1);
                            const auto controlIndex = static_cast<size_t>(*relativeIndex);
                            relativeDeltas[deckIndex][controlIndex] += mapped->value;
                            relativeTimestamps[deckIndex][controlIndex] = raw.timestampMs;
                            scratchRouter.routeRelative(
                                active->identifier, active->scratchState, raw.arrivalMs,
                                *mapped);
                        }
                        else if (mapped->kind == MidiControllerValueKind::absolute
                                 && mapped->action == MidiControllerAction::crossfader)
                        {
                            latestCrossfaderControl = *mapped;
                            latestCrossfaderTimestamp = raw.timestampMs;
                        }
                        else
                        {
                            broadcastMappedControl(*active, raw.timestampMs, *mapped);
                        }
                    }
                }
            }
            const auto elapsedMs = juce::Time::getMillisecondCounterHiRes();
            finishStartup(*active, elapsedMs);
            active->startIfReady(elapsedMs);
            if (active->positionTest && active->positionTest->expired(elapsedMs))
                active->finishTest(*bridge, "complete");
            if (latestCrossfaderControl)
            {
                broadcastMappedControl(
                    *active, latestCrossfaderTimestamp, *latestCrossfaderControl);
            }
            const auto nowMs = juce::Time::currentTimeMillis();
            // Coalesce this tick's jog deltas into the persistent accumulator and
            // flush the UI-feedback broadcast at ~30 Hz. routeRelative already
            // applied the audio motion per message, so this throttle only affects
            // the visual echo, not scratch responsiveness.
            for (int deckIndex = 0; deckIndex < 2; ++deckIndex)
            {
                for (int controlIndex = 0; controlIndex < relativeControlCount; ++controlIndex)
                {
                    const auto delta = relativeDeltas[static_cast<size_t>(deckIndex)]
                                                     [static_cast<size_t>(controlIndex)];
                    if (delta == 0.0) continue;
                    active->pendingRelativeDeltas[static_cast<size_t>(deckIndex)]
                                                 [static_cast<size_t>(controlIndex)] += delta;
                    active->pendingRelativeTimestamps[static_cast<size_t>(deckIndex)]
                                                     [static_cast<size_t>(controlIndex)] =
                        relativeTimestamps[static_cast<size_t>(deckIndex)]
                                          [static_cast<size_t>(controlIndex)];
                }
            }
            if (nowMs - active->lastRelativeBroadcastMs >= relativeBroadcastIntervalMs)
            {
                broadcastRelativeControls(*active, active->pendingRelativeDeltas,
                                          active->pendingRelativeTimestamps);
                active->pendingRelativeDeltas = {};
                active->lastRelativeBroadcastMs = nowMs;
            }
            scratchRouter.checkExpiredOwners(
                active->identifier, active->scratchState,
                juce::Time::getMillisecondCounterHiRes(), bridge);
            if (!received) continue;

            activityChanged = true;
            if (latest.timestampMs - active->lastMonitorBroadcastMs >= 250)
            {
                active->lastMonitorBroadcastMs = latest.timestampMs;
                broadcastMonitorMessage(*active, latest);
            }
        }

        const auto now = juce::Time::currentTimeMillis();
        if (bridge != nullptr && (modeChanged || (activityChanged && now - lastDeviceListBroadcastMs >= 250)))
        {
            lastDeviceListBroadcastMs = now;
            bridge->broadcast("MIDI_DEVICES_LIST", buildEnvelope());
        }
    }

    void broadcastMonitorMessage(const ActiveMidiInput& active, const QueuedMidiMessage& raw) const
    {
        if (bridge == nullptr) return;
        auto* message = new juce::DynamicObject();
        message->setProperty("deviceIdentifier", active.identifier);
        message->setProperty("timestampMs", static_cast<double>(raw.timestampMs));
        message->setProperty("statusByte", raw.statusByte);
        message->setProperty("data1", raw.data1 >= 0 ? juce::var(raw.data1) : juce::var());
        message->setProperty("data2", raw.data2 >= 0 ? juce::var(raw.data2) : juce::var());
        bridge->broadcast("MIDI_MESSAGE", juce::var(message));
    }

    void broadcastDeckSelection(const ActiveMidiInput& active) const
    {
        if (bridge == nullptr) return;
        auto* payload = new juce::DynamicObject();
        payload->setProperty("deviceIdentifier", active.identifier);
        payload->setProperty("deck1Enabled", active.deckActivation.isEnabled(1));
        payload->setProperty("deck2Enabled", active.deckActivation.isEnabled(2));
        bridge->broadcast("MIDI_DECK_SELECTION", juce::var(payload));
    }

    static std::optional<int> relativeControlIndex(MidiControllerAction action)
    {
        // Browse/zoom remain per-event so one encoder message always means one UI step.
        switch (action)
        {
            case MidiControllerAction::jogScratch: return 0;
            case MidiControllerAction::jogPitchBend: return 1;
            case MidiControllerAction::jogSearch: return 2;
            case MidiControllerAction::wheelPitchBend: return 3;
            case MidiControllerAction::wheelSearch: return 4;
            default: return std::nullopt;
        }
    }

    static MidiControllerAction relativeControlAt(int index)
    {
        constexpr std::array<MidiControllerAction, relativeControlCount> controls{
            MidiControllerAction::jogScratch, MidiControllerAction::jogPitchBend,
            MidiControllerAction::jogSearch, MidiControllerAction::wheelPitchBend,
            MidiControllerAction::wheelSearch};
        return controls[static_cast<size_t>(index)];
    }

    void broadcastRelativeControls(
        const ActiveMidiInput& active,
        const std::array<std::array<double, relativeControlCount>, 2>& deltas,
        const std::array<std::array<juce::int64, relativeControlCount>, 2>& timestamps) const
    {
        for (int deckIndex = 0; deckIndex < 2; ++deckIndex)
        {
            for (int controlIndex = 0; controlIndex < relativeControlCount; ++controlIndex)
            {
                const auto delta = deltas[static_cast<size_t>(deckIndex)]
                                         [static_cast<size_t>(controlIndex)];
                if (delta == 0.0 || !active.deckActivation.isEnabled(deckIndex + 1)) continue;
                const MidiControllerEvent event{
                    relativeControlAt(controlIndex), MidiControllerValueKind::relative,
                    deckIndex + 1, delta};
                broadcastMappedControl(
                    active,
                    timestamps[static_cast<size_t>(deckIndex)][static_cast<size_t>(controlIndex)],
                    event);
            }
        }
    }

    void broadcastMappedControl(const ActiveMidiInput& active, juce::int64 timestampMs,
                                const MidiControllerEvent& event) const
    {
        if (bridge == nullptr) return;
        auto* message = new juce::DynamicObject();
        message->setProperty("deviceIdentifier", active.identifier);
        message->setProperty("timestampMs", static_cast<double>(timestampMs));
        message->setProperty("kind", midiControllerValueKindName(event.kind));
        message->setProperty("control", midiControllerActionName(event.action));
        if (event.deck > 0) message->setProperty("deck", event.deck);
        else message->setProperty("deck", juce::var());
        if (event.pad > 0) message->setProperty("pad", event.pad);
        if (event.initialPosition) message->setProperty("initialPosition", true);
        if (event.previousValue) message->setProperty("previousValue", *event.previousValue);
        if (event.kind == MidiControllerValueKind::button)
            message->setProperty("pressed", event.value > 0.5);
        else
            message->setProperty("value", event.value);
        bridge->broadcast("MIDI_CONTROL", juce::var(message));
    }

    BridgeServer* bridge = nullptr;
    std::vector<std::unique_ptr<ActiveMidiInput>> activeInputs;
    juce::int64 lastDeviceListBroadcastMs = 0;
    MidiScratchRouter scratchRouter;
    juce::StringArray enabledIdentifiers;
    juce::MidiDeviceListConnection deviceListConnection = juce::MidiDeviceListConnection::make(
        [this] { triggerAsyncUpdate(); });
};

MidiInputMonitor& midiInputMonitor()
{
    static MidiInputMonitor instance;
    return instance;
}
} // namespace

juce::var buildMidiDevicesListEnvelope()
{
    return midiInputMonitor().buildEnvelope();
}

void handleMidiDevicesRequest(silverdaw::BridgeServer& bridge)
{
    midiInputMonitor().setBridge(bridge);
    const auto envelope = buildMidiDevicesListEnvelope();
    silverdaw::log::info("midi",
                         "enumerated " +
                             juce::String(envelope["inputs"].getArray()->size()) +
                             " MIDI input device(s)");
    bridge.broadcast("MIDI_DEVICES_LIST", envelope);
}

void handleMidiPositionTest(const juce::var& payload, BridgeServer& bridge)
{
    const auto id = payload.getProperty("deviceIdentifier", {});
    const auto connection = payload.getProperty("connection", false);
    const auto frame = payload.getProperty("frame", 0);
    if (id.isString() && id.toString().isNotEmpty() && connection.isBool() && frame.isInt())
        midiInputMonitor().testPositions(id.toString(), bridge, static_cast<bool>(connection), static_cast<int>(frame));
}

void handleMidiInputsSet(const juce::var& payload, silverdaw::BridgeServer& bridge)
{
    juce::StringArray identifiers;
    const auto values = payload.getProperty("identifiers", juce::var());
    if (!values.isArray())
    {
        silverdaw::log::warn("midi", "MIDI_INPUTS_SET missing identifiers array");
        return;
    }
    for (const auto& value : *values.getArray())
    {
        if (value.isString() && value.toString().isNotEmpty())
            identifiers.addIfNotAlreadyThere(value.toString());
    }

    midiInputMonitor().setEnabledInputs(identifiers, bridge);
    bridge.broadcast("MIDI_DEVICES_LIST", buildMidiDevicesListEnvelope());
}

void handleMidiDeckSelectionSet(const juce::var& payload, silverdaw::BridgeServer& bridge)
{
    const auto identifier = payload.getProperty("deviceIdentifier", juce::var());
    const auto deck1Enabled = payload.getProperty("deck1Enabled", juce::var());
    const auto deck2Enabled = payload.getProperty("deck2Enabled", juce::var());
    if (!identifier.isString() || identifier.toString().isEmpty() ||
        !deck1Enabled.isBool() || !deck2Enabled.isBool())
    {
        silverdaw::log::warn("midi", "MIDI_DECK_SELECTION_SET has invalid payload");
        return;
    }
    midiInputMonitor().setBridge(bridge);
    midiInputMonitor().setDeckSelection(
        identifier.toString(), static_cast<bool>(deck1Enabled), static_cast<bool>(deck2Enabled));
}

void handleMidiScratchSettingsSet(const juce::var& payload)
{
    const auto settings = MidiScratchSettings::parse(payload);
    if (!settings)
    {
        silverdaw::log::warn("midi", "MIDI_SCRATCH_SETTINGS_SET has invalid payload");
        return;
    }
    midiInputMonitor().setScratchSettings(payload["deviceIdentifier"].toString(), *settings);
}

void setMidiScratchEngine(AudioEngine& engine)
{
    midiInputMonitor().setScratchEngine(engine);
}

void primeMidiScratchFader()
{
    midiInputMonitor().primeScratchFader();
}

void sendMidiSelectedTrackMeter(float peakL, float peakR, bool playing)
{
    midiInputMonitor().sendSelectedTrackMeter(peakL, peakR, playing);
}

void sendMidiTransportPlaying(bool playing)
{
    midiInputMonitor().sendTransportPlaying(playing);
}

void sendMidiMarkerLights(bool cueActive, int markerCount)
{
    midiInputMonitor().sendMarkerLights(cueActive, markerCount);
}

} // namespace silverdaw
