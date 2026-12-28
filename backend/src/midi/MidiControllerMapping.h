#pragma once

#include <array>
#include <map>
#include <optional>
#include <vector>

#include <juce_core/juce_core.h>

namespace silverdaw
{

struct MidiControllerProfile;
struct MidiPositionSnapshot;

enum class MidiControllerAction
{
    playPause,
    previousMarker,
    nextMarker,
    deckToggle,
    shift,
    syncModifier,
    jogScratch,
    jogPitchBend,
    jogSearch,
    jogTouch,
    wheelPitchBend,
    wheelSearch,
    browseTracks,
    browsePress,
    timelineZoom,
    markerJump,
    markerToggle,
    trackGain,
    toneBass,
    toneMid,
    toneTreble,
    filter,
    masterVolume,
    headphoneLevel,
    crossfader,
    trimPosition,
    fxPosition,
    tempoPosition
};

using MidiPositionKey = std::pair<MidiControllerAction, int>;

constexpr bool isSharedMidiPosition(MidiControllerAction action) noexcept
{
    return action == MidiControllerAction::crossfader || action == MidiControllerAction::masterVolume
        || action == MidiControllerAction::headphoneLevel;
}

enum class MidiControllerValueKind
{
    button,
    relative,
    absolute
};

struct MidiControllerEvent
{
    MidiControllerAction action;
    MidiControllerValueKind kind;
    int deck = 0;
    double value = 0.0;
    int pad = 0;
    std::optional<double> previousValue = std::nullopt;
    bool initialPosition = false;
};

struct MidiControllerOutputMessage
{
    int statusByte = 0;
    int data1 = 0;
    int data2 = 0;
};

class MidiDeckActivationState
{
public:
    bool toggle(int deck) noexcept;
    void selectExclusive(int deck) noexcept;
    void setEnabled(int deck, bool active) noexcept;
    bool isEnabled(int deck) const noexcept;
    bool allows(const MidiControllerEvent& event) const noexcept;

private:
    bool enabled[2]{true, true};
};

bool supportsMidiControllerMapping(const juce::String& deviceName);
bool supportsMidiControllerOutput(const juce::String& deviceName);
std::optional<juce::String> midiControllerManufacturerName(const juce::String& deviceName);
const char* midiControllerActionName(MidiControllerAction action) noexcept;
const char* midiControllerValueKindName(MidiControllerValueKind kind) noexcept;

class MidiControllerMapper
{
public:
    explicit MidiControllerMapper(const juce::String& deviceName);

    std::optional<MidiControllerEvent> mapMessage(int statusByte, int data1, int data2,
                                                   double arrivalMs = 0.0);
    bool requestsPositions() const noexcept;
    const MidiPositionSnapshot* positionTest() const noexcept { return snapshot; }
    const juce::String& modelName() const noexcept { return model; }
    std::map<MidiPositionKey, double> decodePositionReport(const juce::Array<juce::var>& replies,
                                                           bool requireStable = false) const;
    std::vector<MidiControllerEvent> acceptPositionBurst(const juce::Array<juce::var>& replies);
    std::optional<bool> hardwareMixerMode(int status, int data1, int data2) const;
    void beginPositionRequest(double nowMs) noexcept;
    std::optional<double> position(MidiControllerAction action, int deck = 0) const noexcept;
    std::array<MidiControllerOutputMessage, 2> selectedTrackMeterMessages(
        float peakL, float peakR) const noexcept;
    std::array<MidiControllerOutputMessage, 2> transportPlayMessages(bool playing) const noexcept;
    std::array<MidiControllerOutputMessage, 2> cueLightMessages(bool active) const noexcept;
    std::array<MidiControllerOutputMessage, 2> deckSelectionLightMessages(
        bool deck1Active, bool deck2Active) const noexcept;
    std::array<MidiControllerOutputMessage, 16> hotCueLightMessages(int markerCount) const noexcept;
    const std::vector<std::vector<juce::uint8>>& initMessages() const noexcept;
    int scratchTicksPerTurn() const noexcept;
    // True when the profile binds a jog-touch (capacitive platter) control, so
    // touch state is authoritative and untouched jog movement can be ignored.
    bool hasJogTouchBinding() const noexcept;

private:
    std::optional<MidiControllerEvent> mapPosition(MidiControllerAction action, int deck,
                                                   double value, double arrivalMs);
    std::map<MidiPositionKey, double> positions;
    std::optional<double> requestMs;
    bool receivingPositions = false;
    juce::String model;
    const MidiControllerProfile* profile = nullptr;
    const MidiPositionSnapshot* snapshot = nullptr;
    bool shiftPressed[2]{false, false};
    bool jogTouched[2]{false, false};
    std::array<std::array<int, 32>, 16> highResolutionMsb{};
    std::array<std::array<bool, 32>, 16> highResolutionMsbPending{};
    std::array<std::array<int, 32>, 16> previousAbsolute{};
    std::array<std::array<bool, 32>, 16> previousAbsoluteValid{};
};

} // namespace silverdaw
