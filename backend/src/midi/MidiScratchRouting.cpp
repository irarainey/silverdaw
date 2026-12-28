#include "MidiScratchRouting.h"

#include "AudioEngine.h"
#include "ScratchSessionCommands.h"

#include <cmath>

namespace silverdaw
{

std::optional<MidiScratchSettings> MidiScratchSettings::parse(const juce::var& payload)
{
    const auto identifier = payload.getProperty("deviceIdentifier", {});
    const auto direction = payload.getProperty("crossfaderDirection", {});
    const auto percent = payload.getProperty("scratchTravelPercent", defaultTravelPercent);
    if (!identifier.isString() || identifier.toString().isEmpty()
        || !direction.isString()
        || (direction.toString() != "leftToRight" && direction.toString() != "rightToLeft")
        || !(percent.isInt() || percent.isInt64() || percent.isDouble()))
        return std::nullopt;
    const auto value = static_cast<double>(percent);
    if (!std::isfinite(value) || value < 50.0 || value > 100.0 || std::floor(value) != value)
        return std::nullopt;
    MidiScratchSettings settings;
    settings.reverseCrossfader = direction.toString() == "rightToLeft";
    settings.travelPercent = static_cast<int>(value);
    if (payload.hasProperty("cueOutput"))
    {
        const auto& output = payload["cueOutput"];
        const auto type = output.getProperty("typeName", {});
        const auto device = output.getProperty("deviceName", {});
        if (!type.isString() || !device.isString() || type.toString().length() > 256
            || device.toString().length() > 512
            || ScratchCuePlayer::outputChannelsFor(type.toString(), device.toString()) <= 2)
            return std::nullopt;
        settings.cueTypeName = type.toString();
        settings.cueDeviceName = device.toString();
    }
    return settings;
}

void MidiScratchDeviceState::clearGesture(int deckIndex) noexcept
{
    touchPressed[deckIndex] = false;
    movementReleaseDeadlineMs[deckIndex] = 0.0;
}

void MidiScratchRouter::setEngine(AudioEngine& engine)
{
    scratchEngine = &engine;
}

void MidiScratchRouter::setSettings(const juce::String& identifier, const MidiScratchSettings& settings)
{
    deviceSettings[identifier] = settings;
}

MidiScratchSettings MidiScratchRouter::settingsFor(const juce::String& identifier) const
{
    const auto it = deviceSettings.find(identifier);
    return it != deviceSettings.end() ? it->second : MidiScratchSettings{};
}

void MidiScratchRouter::selectCueController(const juce::String& identifier, std::optional<double> level)
{
    if (scratchEngine == nullptr) return;
    cueController = identifier;
    if (level)
    {
        headphoneController = identifier;
        scratchEngine->setScratchHeadphoneLevel(static_cast<float>(*level));
    }
    else if (identifier.isNotEmpty() && headphoneController != identifier)
        scratchEngine->setScratchHeadphoneLevel(0.0F);
    const auto settings = settingsFor(identifier);
    scratchEngine->setScratchCueOutput(settings.cueTypeName, settings.cueDeviceName);
}

void MidiScratchRouter::primeCrossfader(const juce::String& identifier,
                                       const MidiScratchDeviceState& state,
                                       const MidiControllerMapper& mapper)
{
    if (!scratchEngine) return;
    if (const auto position = mapper.position(MidiControllerAction::crossfader))
        scratchEngine->primeScratchMidiCrossfader(identifier, position, state.settings.reverseCrossfader);
}

void MidiScratchRouter::clearInitialCrossfader(const juce::String& identifier)
{
    if (scratchEngine) scratchEngine->primeScratchMidiCrossfader(identifier, std::nullopt, false);
}

void MidiScratchRouter::releaseAllOwners(const juce::String& identifier)
{
    if (scratchEngine == nullptr)
        return;
    scratchEngine->releaseScratchMidiOwner(identifier);
    clearInitialCrossfader(identifier);
    if (headphoneController == identifier)
    {
        scratchEngine->setScratchHeadphoneLevel(0.0F);
        headphoneController.clear();
    }
}

void MidiScratchRouter::releaseDeckOwner(const juce::String& identifier,
                                          scratch::DeckSide deck)
{
    if (scratchEngine == nullptr)
        return;
    scratchEngine->releaseScratchMidiOwner(identifier, deck);
}

MidiScratchRouter::DeckButtonResult MidiScratchRouter::routeDeckButton(
    const juce::String& identifier, MidiScratchDeviceState& state,
    MidiDeckActivationState& activation, const MidiControllerEvent& event, BridgeServer* bridge)
{
    if (event.action != MidiControllerAction::deckToggle || event.deck < 1 || event.deck > 2)
        return DeckButtonResult::ignored;
    const int index = event.deck - 1;
    const bool pressed = event.value > 0.5;
    const bool rising = pressed && !state.cuePressed[index];
    state.cuePressed[index] = pressed;
    if (!rising) return DeckButtonResult::ignored;

    const auto session = scratchEngine ? scratchEngine->getScratchSessionSnapshot() : std::nullopt;
    if (!session)
    {
        activation.toggle(event.deck);
        return DeckButtonResult::selection;
    }

    const auto deck = static_cast<scratch::DeckSide>(event.deck);
    const int other = 1 - index;
    const bool alreadySelected = activation.isEnabled(event.deck) && !activation.isEnabled(other + 1)
        && (!session->selectedDeck || session->selectedDeck == deck);
    // A saved exclusive selection can already be lit before the first platter touch.
    if (!alreadySelected || !session->selectedDeck)
        scratchEngine->setScratchMidiSelectedDeck(identifier, deck, state.settings.reverseCrossfader);
    if (!alreadySelected)
    {
        activation.selectExclusive(event.deck);
        state.clearGesture(other);
        releaseDeckOwner(identifier, static_cast<scratch::DeckSide>(other + 1));
    }
    else if (session->headphoneCueAvailable)
    {
        scratch::SessionControlPayload control;
        control.sessionId = session->sessionId;
        control.action = scratch::ControlAction::headphoneCue;
        control.enabled = !session->headphoneCueEnabled;
        scratchEngine->controlScratchSession(control);
    }
    if (bridge != nullptr) broadcastScratchSessionState(*scratchEngine, *bridge);
    return alreadySelected ? DeckButtonResult::cue : DeckButtonResult::selection;
}

void MidiScratchRouter::routeImmediate(const juce::String& identifier,
                                        MidiScratchDeviceState& state,
                                        juce::int64 timestampMs,
                                        const MidiControllerEvent& event,
                                        BridgeServer* bridge)
{
    if (scratchEngine == nullptr)
        return;
    if (event.action == MidiControllerAction::headphoneLevel
        && event.kind == MidiControllerValueKind::absolute)
    {
        if (cueController.isNotEmpty() && cueController != identifier) return;
        headphoneController = identifier;
        scratchEngine->setScratchHeadphoneLevel(static_cast<float>(event.value));
        return;
    }
    bool applied = false;
    bool broadcastImmediately = true;
    // The deck's physical Play button drives scratch recording (arm → stop),
    // mirroring the on-screen Record button — pressing Play as the take begins
    // reads more naturally than the Cue button. The backing bed is not
    // MIDI-driven; it is controlled by the on-screen Play button only. The engine
    // call no-ops unless a scratch session is active, so when the editor is closed
    // (no session) the event falls through to the timeline's own play handling on
    // the frontend.
    if (event.action == MidiControllerAction::playPause
        && event.kind == MidiControllerValueKind::button
        && event.value > 0.5)
    {
        applied = scratchEngine->scratchMidiRecordToggle();
    }
    else if (event.action == MidiControllerAction::jogTouch
             && event.kind == MidiControllerValueKind::button
             && event.deck >= 1 && event.deck <= 2)
    {
        const auto deckIndex = static_cast<std::size_t>(event.deck - 1);
        const auto touched = event.value > 0.5;
        if (touched && state.touchPressed[deckIndex])
            return;
        if (touched)
            state.gestureTravel[deckIndex] = state.settings.travelScale();
        state.touchPressed[deckIndex] = touched;
        state.movementReleaseDeadlineMs[deckIndex] = 0;
        applied = scratchEngine->scratchMidiSetTouch(
            identifier, static_cast<scratch::DeckSide>(event.deck), touched);
    }
    else if (event.action == MidiControllerAction::crossfader
             && event.kind == MidiControllerValueKind::absolute)
    {
        const auto reversed = state.settings.reverseCrossfader;
        const auto directedValue = reversed ? 1.0 - event.value : event.value;
        applied = scratchEngine->scratchMidiSetCrossfader(
            identifier, directedValue, event.value, reversed);
        // High-resolution faders can emit hundreds of values per second. The
        // audio target follows each one; the 30 Hz state emitter updates the UI.
        broadcastImmediately = false;
    }
    if (applied && broadcastImmediately && bridge != nullptr)
        broadcastScratchSessionState(*scratchEngine, *bridge);
    juce::ignoreUnused(timestampMs);
}

void MidiScratchRouter::routeRelative(const juce::String& identifier,
                                       MidiScratchDeviceState& state,
                                       double timestampMs,
                                       const MidiControllerEvent& event) const
{
    if (scratchEngine == nullptr || event.deck < 1 || event.deck > 2
        || event.value == 0.0)
        return;
    const auto deckIndex = static_cast<std::size_t>(event.deck - 1);
    const bool isPlatterMovement =
        event.action == MidiControllerAction::jogScratch
        || event.action == MidiControllerAction::jogPitchBend;
    if (!isPlatterMovement)
        return;
    // Side/search-wheel movement has no touch state, so it is intentionally
    // excluded above. A capacitive platter's sensor remains authoritative.
    if (state.hasJogTouch && !state.touchPressed[deckIndex])
        return;
    // Keep one travel scale for both directions, even if preferences change mid-stroke.
    auto& deadline = state.movementReleaseDeadlineMs[deckIndex];
    if (!state.touchPressed[deckIndex] && timestampMs >= deadline)
    {
        if (deadline > 0.0)
            scratchEngine->releaseScratchMidiOwner(identifier, static_cast<scratch::DeckSide>(event.deck));
        state.gestureTravel[deckIndex] = state.settings.travelScale();
    }
    const auto ticksPerTurn = juce::jmax(1, state.scratchTicksPerTurn);
    const auto physicalTurns = event.value / static_cast<double>(ticksPerTurn);
    if (scratchEngine->scratchMidiMovePlatter(
            identifier,
            static_cast<scratch::DeckSide>(event.deck),
            physicalTurns * state.gestureTravel[deckIndex],
            timestampMs)
        && !state.touchPressed[deckIndex])
    {
        deadline = timestampMs + 120.0;
    }
}

void MidiScratchRouter::checkExpiredOwners(const juce::String& identifier,
                                            MidiScratchDeviceState& state,
                                            double nowMs,
                                            BridgeServer* bridge)
{
    if (scratchEngine == nullptr)
        return;
    for (int deckIndex = 0; deckIndex < 2; ++deckIndex)
    {
        auto& deadline = state.movementReleaseDeadlineMs[deckIndex];
        if (deadline <= 0 || nowMs < deadline)
            continue;
        deadline = 0;
        scratchEngine->releaseScratchMidiOwner(
            identifier, static_cast<scratch::DeckSide>(deckIndex + 1));
        if (bridge != nullptr)
            broadcastScratchSessionState(*scratchEngine, *bridge);
    }
}

} // namespace silverdaw
