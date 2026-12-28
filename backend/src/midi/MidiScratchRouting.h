#pragma once

#include "MidiControllerMapping.h"
#include "scratch/ScratchProtocol.h"

#include <juce_core/juce_core.h>

#include <map>
#include <optional>

namespace silverdaw
{

class AudioEngine;
class BridgeServer;

struct MidiScratchSettings
{
    static constexpr int defaultTravelPercent = 75;
    bool reverseCrossfader = false;
    int travelPercent = defaultTravelPercent;
    juce::String cueTypeName;
    juce::String cueDeviceName;

    // The slider's midpoint corresponds to half a virtual turn per physical turn.
    double travelScale() const noexcept { return (travelPercent - 25) / 100.0; }

    static std::optional<MidiScratchSettings> parse(const juce::var& payload);
};

// Per-device scratch routing state; stored inline in ActiveMidiInput.
struct MidiScratchDeviceState
{
    bool cuePressed[2]{false, false};
    bool touchPressed[2]{false, false};
    double movementReleaseDeadlineMs[2]{};
    double gestureTravel[2]{};
    MidiScratchSettings settings;
    void clearGesture(int deckIndex) noexcept;
    // True when the controller has a capacitive platter (jog-touch binding). When
    // set, touch state is authoritative: jog movement received while the platter
    // is not touched (a lift-off nudge or pitch-bend) is ignored so it cannot
    // re-claim the deck or re-arm the movement-release deadline.
    bool hasJogTouch = false;
    // Relative ticks that equal one physical platter revolution for scratch.
    // Set from the controller profile; defaults to 512 (ordinary 7-bit relative).
    int scratchTicksPerTurn = 512;
};

// Encapsulates scratch-specific MIDI routing logic and shared state, extracted
// from MidiInputMonitor so device monitoring and scratch semantics stay independent.
class MidiScratchRouter
{
public:
    void setEngine(AudioEngine& engine);

    void setSettings(const juce::String& identifier, const MidiScratchSettings& settings);
    MidiScratchSettings settingsFor(const juce::String& identifier) const;
    void selectCueController(const juce::String& identifier, std::optional<double> level = {});
    void primeCrossfader(const juce::String& identifier, const MidiScratchDeviceState& state,
                          const MidiControllerMapper& mapper);
    void clearInitialCrossfader(const juce::String& identifier);

    // Release all scratch ownership held by a device (e.g. on device close).
    void releaseAllOwners(const juce::String& identifier);
    // Release scratch ownership for one deck (e.g. on deck disable).
    void releaseDeckOwner(const juce::String& identifier, scratch::DeckSide deck);

    enum class DeckButtonResult { ignored, selection, cue };
    DeckButtonResult routeDeckButton(const juce::String& identifier,
                                     MidiScratchDeviceState& state,
                                     MidiDeckActivationState& activation,
                                     const MidiControllerEvent& event,
                                     BridgeServer* bridge);

    // Route an absolute/button event to the scratch engine.
    void routeImmediate(const juce::String& identifier,
                        MidiScratchDeviceState& state,
                        juce::int64 timestampMs,
                        const MidiControllerEvent& event,
                        BridgeServer* bridge);

    // Route a relative (platter movement) event to the scratch engine.
    // const-qualified so it can be called from a const MidiInputMonitor context;
    // mutates state through the non-const ref parameter only.
    void routeRelative(const juce::String& identifier,
                       MidiScratchDeviceState& state,
                       double timestampMs,
                       const MidiControllerEvent& event) const;

    // Release movement-only ownership whose idle deadline has passed.
    void checkExpiredOwners(const juce::String& identifier,
                            MidiScratchDeviceState& state,
                            double nowMs,
                            BridgeServer* bridge);

    AudioEngine* engine() const { return scratchEngine; }

private:
    AudioEngine* scratchEngine = nullptr;
    juce::String headphoneController;
    juce::String cueController;
    std::map<juce::String, MidiScratchSettings> deviceSettings;
};

} // namespace silverdaw
