#pragma once

#include "MidiControllerMapping.h"

#include <optional>
#include <vector>

#include <juce_core/juce_core.h>

namespace silverdaw
{

enum class MidiInputEncoding
{
    button,
    relative,
    relativeTwosComplement,
    absolute7,
    absolute14,
    absolute14Relative,
    padRange
};

enum class MidiOutputPurpose
{
    channelMeter,
    playLight,
    cueLight,
    deckSelectionLight,
    hotCueLights
};

enum class HeadphoneRoute { none, midiLevel, hardwareLevel };

struct MidiInputBinding
{
    juce::String model;
    MidiControllerAction action;
    std::optional<MidiControllerAction> shiftedAction;
    std::optional<MidiControllerAction> touchedAction;
    MidiInputEncoding encoding;
    int messageType = 0;
    int data1 = 0;
    int data1Count = 1;
    int lsbData1 = -1;
    int center = 64;
    int direction = 1;
    int padOffset = 0;
    std::vector<int> channels;
    std::vector<int> decks;
};

struct MidiOutputBinding
{
    MidiOutputPurpose purpose;
    int messageType = 0;
    int data1 = 0;
    int onValue = 127;
    int offValue = 0;
    int count = 8;
    std::vector<int> data1Values;
    std::vector<int> channels;
};

struct MidiPositionSnapshot
{
    bool diagnosticOnly = false;
    bool captureBurst = false;
    int delayMs = 0;
    std::vector<std::vector<juce::uint8>> request;
    MidiPositionKey first;
    MidiPositionKey last;
};

struct MidiControllerProfile
{
    juce::String name;
    std::vector<juce::String> models;
    std::vector<juce::String> excludedModels;
    std::vector<juce::String> headphoneOutputs;
    std::vector<juce::String> mixerModeModels;
    std::vector<MidiInputBinding> inputs;
    std::vector<MidiOutputBinding> outputs;
    std::vector<std::vector<juce::uint8>> initMessages;
    std::map<juce::String, MidiPositionSnapshot> positionSnapshots;
    const MidiPositionSnapshot* snapshotFor(const juce::String& model) const noexcept;
    // Relative ticks per physical platter revolution for scratch.
    // 0 = auto-detect from jog binding encoding (512 for relative, 16384 for absolute14Relative).
    int scratchTicksPerTurn = 0;
};

const MidiControllerProfile* findMidiControllerProfile(const juce::String& deviceName,
                                                       juce::String* matchedModel = nullptr);
HeadphoneRoute headphoneRouteFor(const juce::String& deviceName);
const MidiOutputBinding* findMidiOutputBinding(const MidiControllerProfile& profile,
                                               MidiOutputPurpose purpose) noexcept;

} // namespace silverdaw
