#include "TestRegistry.h"

#include "midi/MidiControllerMapping.h"
#include "midi/MidiControllerProfiles.h"
#include "midi/MidiPositionTest.h"

#include <array>

namespace silverdaw::tests
{
namespace
{
void testMidiProfilesCoverInstalledDecks()
{
    constexpr std::array models{
        "DDJ-1000", "DDJ-200", "DDJ-400", "DDJ-800", "DDJ-ERGO", "DDJ-FLX10",
        "DDJ-FLX4", "DDJ-FLX6", "DDJ-RB", "DDJ-REV5", "DDJ-REV7", "DDJ-RR",
        "DDJ-RX", "DDJ-RZ", "DDJ-RZX", "DDJ-SB", "DDJ-SB2", "DDJ-SB3", "DDJ-SR",
        "DDJ-SR2", "DDJ-SX", "DDJ-SX2", "DDJ-SX3", "DDJ-SZ", "DDJ-WeGO",
        "DDJ-WeGO2", "DDJ-WeGO3", "DDJ-WeGO4",
        "OMNIS-DUO", "XDJ-AERO", "XDJ-R1", "XDJ-RR", "XDJ-RX",
        "XDJ-RX2", "XDJ-RX3", "XDJ-XZ",
        "DJCONTROL INPULSE 200", "DJCONTROL INPULSE 300",
        "DJCONTROL INPULSE 500", "DJCONTROL STARLIGHT", "DJCONTROL MIX",
        "DJ2GO2 TOUCH", "MIXTRACK 3", "MIXTRACK PRO 3", "MC7000",
        "BEATMIX 2 MK2", "BEATMIX 4 MK2"};
    for (const auto* model : models)
        require(supportsMidiControllerMapping(model),
                "each installed deck should resolve to a JSON controller profile");
    require(midiControllerManufacturerName("2- DDJ-FLX4") == juce::String("Pioneer"),
            "manufacturer should come from the matched profile despite a Windows prefix");
    require(midiControllerManufacturerName("DJCONTROL INPULSE 500") ==
                juce::String("Hercules"),
            "manufacturer should reflect the matched profile family");
    require(!midiControllerManufacturerName("MPK mini").has_value(),
            "unmapped devices should not report a manufacturer");
}

void testMidiProfilesRejectUnmappedDevices()
{
    require(!supportsMidiControllerMapping("MPK mini"),
            "unrelated MIDI devices should remain unsupported");
    require(!supportsMidiControllerMapping("DJM-900NXS2"),
            "mixer-only devices should not resolve to a deck profile");
    require(!supportsMidiControllerMapping("DDJ-XP2"),
            "performance-pad accessories should not resolve to a deck profile");
    require(!supportsMidiControllerMapping("DJCONTROL INPULSE 200 MK2") &&
                !supportsMidiControllerMapping("DJCONTROL INPULSE 300 MK2"),
            "unverified Hercules variants should not inherit a family profile");
    require(!supportsMidiControllerMapping("KORG KAOSS DJ") &&
                !supportsMidiControllerMapping("TRAKTOR KONTROL S4") &&
                !supportsMidiControllerMapping("ROLAND DJ-505"),
            "controllers requiring SysEx, HID, or keep-alives should remain unsupported");
}

void testMidiProfilesUseModelSpecificCodes()
{
    MidiControllerMapper compact{"DDJ-400"};
    const auto compactSearch = compact.mapMessage(0xb0, 0x29, 0x41);
    require(compactSearch.has_value() &&
                compactSearch->action == MidiControllerAction::jogSearch,
            "DDJ-400 should use its JSON-defined jog-search controller");

    MidiControllerMapper sx3{"DDJ-SX3"};
    require(sx3.mapMessage(0x90, 0x5d, 0x7f).has_value(),
            "DDJ-SX3 should use its JSON-defined Sync note");
    require(!sx3.mapMessage(0x90, 0x58, 0x7f).has_value(),
            "DDJ-SX3 should not inherit another model's Sync note");
}

void testMidiMappingMapsDeckTransport()
{
    MidiControllerMapper mapper{"DDJ-RB"};
    const auto deck1 = mapper.mapMessage(0x90, 0x0b, 0x7f);
    const auto deck2 = mapper.mapMessage(0x91, 0x0b, 0x7f);
    require(deck1.has_value() && deck1->action == MidiControllerAction::playPause &&
                deck1->deck == 1 && deck1->value == 1.0,
            "deck 1 Play should map to pressed play/pause");
    require(deck2.has_value() && deck2->action == MidiControllerAction::playPause &&
                deck2->deck == 2,
            "deck 2 Play should map from its configured MIDI channel");

    const auto touch = mapper.mapMessage(0x91, 54, 127);
    const auto release = mapper.mapMessage(0x91, 54, 0);
    require(touch.has_value() && touch->action == MidiControllerAction::jogTouch &&
                touch->deck == 2 && touch->value == 1.0,
            "deck 2 jog touch should map Note 54 press");
    require(release.has_value() && release->action == MidiControllerAction::jogTouch &&
                release->deck == 2 && release->value == 0.0,
            "deck 2 jog touch should map Note 54 release");

    const auto sideWheelClockwise = mapper.mapMessage(0xb1, 33, 65);
    const auto sideWheelAntiClockwise = mapper.mapMessage(0xb1, 33, 63);
    require(sideWheelClockwise.has_value()
                && sideWheelClockwise->action == MidiControllerAction::wheelPitchBend
                && sideWheelClockwise->deck == 2 && sideWheelClockwise->value == 1.0,
            "DDJ-RB side wheel clockwise movement should map from CC 33");
    require(sideWheelAntiClockwise.has_value()
                && sideWheelAntiClockwise->action == MidiControllerAction::wheelPitchBend
                && sideWheelAntiClockwise->deck == 2 && sideWheelAntiClockwise->value == -1.0,
            "DDJ-RB side wheel anti-clockwise movement should map from CC 33");
}

void testMidiMappingMapsShiftedCue()
{
    MidiControllerMapper mapper{"DDJ-RB"};
    mapper.mapMessage(0x90, 0x3f, 0x7f);
    const auto shifted = mapper.mapMessage(0x90, 0x0c, 0x7f);
    require(shifted.has_value() && shifted->action == MidiControllerAction::nextMarker,
            "a profile's shifted Cue action should navigate to the next marker");
    mapper.mapMessage(0x90, 0x3f, 0);
    const auto unshifted = mapper.mapMessage(0x90, 0x0c, 0x7f);
    require(unshifted.has_value() &&
                unshifted->action == MidiControllerAction::previousMarker,
            "releasing Shift should restore the unshifted Cue action");
}

void testMidiProfileReportsJogTouchBinding()
{
    MidiControllerMapper touchDeck{"DDJ-RB"};
    require(touchDeck.hasJogTouchBinding(),
            "a deck that binds jog touch (e.g. DDJ-RB Note 54) should report a touch sensor");

    MidiControllerMapper unmapped{"MPK mini"};
    require(!unmapped.hasJogTouchBinding(),
            "a device with no controller profile should not report a jog-touch binding");
}

void testMidiMappingMapsRelativeControls()
{
    MidiControllerMapper mapper{"DDJ-RB"};
    const auto clockwise = mapper.mapMessage(0xb0, 0x22, 0x43);
    const auto counterClockwise = mapper.mapMessage(0xb1, 0x22, 0x3e);
    require(clockwise.has_value() && clockwise->action == MidiControllerAction::jogScratch &&
                clockwise->value == 3.0,
            "clockwise jog movement should retain its relative delta");
    require(counterClockwise.has_value() && counterClockwise->deck == 2 &&
                counterClockwise->value == -2.0,
            "counter-clockwise deck 2 movement should decode its relative delta");
}

void testMidiMappingMapsHighResolutionControls()
{
    MidiControllerMapper mapper{"DDJ-RB"};
    require(!mapper.mapMessage(0xb6, 0x3f, 0x7f).has_value(),
            "an orphan configured LSB should be ignored");
    mapper.mapMessage(0xb6, 0x1f, 0x40);
    const auto crossfader = mapper.mapMessage(0xb6, 0x3f, 0);
    require(crossfader.has_value() &&
                crossfader->action == MidiControllerAction::crossfader &&
                crossfader->kind == MidiControllerValueKind::absolute &&
                crossfader->value > 0.49 && crossfader->value < 0.51,
            "a complete configured 14-bit pair should normalize near its midpoint");

    require(!mapper.mapMessage(0xb6, 13, 64), "headphone level needs a complete pair");
    const auto level = mapper.mapMessage(0xb6, 45, 0);
    require(level && level->action == MidiControllerAction::headphoneLevel && level->deck == 0,
            "DDJ-RB headphones level is shared, not a deck selection");
    requireNear(level->value, 8192.0 / 16383.0, 1.0e-8, "decode the full headphone position");
    MidiControllerMapper other{"DDJ-SR2"};
    other.mapMessage(0xb6, 13, 64);
    require(!other.mapMessage(0xb6, 45, 0), "do not infer headphone controls for sibling models");
    for (const auto* name : {"DDJ-400", "DDJ-SB3"})
    {
        MidiControllerMapper headphones{name};
        headphones.mapMessage(0xb6, 13, 127);
        const auto full = headphones.mapMessage(0xb6, 45, 127);
        require(full && full->action == MidiControllerAction::headphoneLevel && full->value == 1.0,
                "14-bit headphone level should reach full scale");
    }
    struct Knob { const char* name; int status; int cc; };
    for (const auto knob : {Knob{"Numark DJ2GO2 Touch", 0xbf, 12},
                            Knob{"Mixtrack Pro 3", 0xb0, 8}, Knob{"Mixtrack 3", 0xb0, 8},
                            Knob{"Hercules DJControl MIX", 0xb0, 4}})
    {
        MidiControllerMapper headphones{knob.name};
        const auto half = headphones.mapMessage(knob.status, knob.cc, 64);
        require(half && half->action == MidiControllerAction::headphoneLevel && half->deck == 0,
                "7-bit headphone level must not be confused with cue mix or the crossfader");
        requireNear(half->value, 64.0 / 127.0, 1.0e-8, "decode 7-bit headphone level");
    }
}

void testMidiMappingMapsBrowseAndPads()
{
    MidiControllerMapper mapper{"DDJ-400"};
    const auto browse = mapper.mapMessage(0xb6, 0x40, 0x42);
    const auto press = mapper.mapMessage(0x96, 0x41, 0x7f);
    const auto pad = mapper.mapMessage(0x97, 0x02, 0x7f);
    require(browse.has_value() && browse->action == MidiControllerAction::browseTracks &&
                browse->value == -2.0,
            "Browse direction should come from its JSON binding");
    require(press.has_value() && press->action == MidiControllerAction::browsePress,
            "Browse press should map from its JSON binding");
    require(pad.has_value() && pad->action == MidiControllerAction::markerJump &&
                pad->deck == 1 && pad->pad == 3,
            "a configured pad range should map to one-based marker slots");

    mapper.mapMessage(0x90, 0x3f, 0x7f);
    const auto zoomIn = mapper.mapMessage(0xb6, 0x40, 0x3e);
    const auto zoomOut = mapper.mapMessage(0xb6, 0x40, 0x42);
    require(zoomIn.has_value() && zoomIn->action == MidiControllerAction::timelineZoom &&
                zoomIn->value == 2.0,
            "Shift plus clockwise Browse should map to timeline zoom in");
    require(zoomOut.has_value() && zoomOut->action == MidiControllerAction::timelineZoom &&
                zoomOut->value == -2.0,
            "Shift plus anticlockwise Browse should map to timeline zoom out");

    mapper.mapMessage(0x80, 0x3f, 0);
    const auto browseAfterShift = mapper.mapMessage(0xb6, 0x40, 0x3e);
    require(browseAfterShift.has_value() &&
                browseAfterShift->action == MidiControllerAction::browseTracks,
            "Browse should return to track selection when Shift is released");

    MidiControllerMapper ddjRb{"2 - DDJ-RB"};
    ddjRb.mapMessage(0x90, 63, 127);
    const auto ddjRbZoomIn = ddjRb.mapMessage(0xb6, 100, 1);
    const auto ddjRbZoomOut = ddjRb.mapMessage(0xb6, 100, 127);
    ddjRb.mapMessage(0x90, 63, 0);
    require(ddjRbZoomIn.has_value() &&
                ddjRbZoomIn->action == MidiControllerAction::timelineZoom &&
                ddjRbZoomIn->value == 1.0,
            "DDJ-RB Shift plus clockwise Browse should map CC 100 value 1 to zoom in");
    require(ddjRbZoomOut.has_value() &&
                ddjRbZoomOut->action == MidiControllerAction::timelineZoom &&
                ddjRbZoomOut->value == -1.0,
            "DDJ-RB Shift plus anticlockwise Browse should map CC 100 value 127 to zoom out");
}

void testMidiMappingMapsSevenBitMixerControls()
{
    MidiControllerMapper mapper{"OMNIS-DUO"};
    const auto untouchedJog = mapper.mapMessage(0xb0, 0x22, 0x41);
    mapper.mapMessage(0x90, 0x20, 0x7f);
    const auto touchedJog = mapper.mapMessage(0xb0, 0x22, 0x41);
    const auto fader = mapper.mapMessage(0xb4, 0x11, 0x40);
    const auto cue = mapper.mapMessage(0xb4, 0x46, 0x7f);
    require(untouchedJog.has_value() &&
                untouchedJog->action == MidiControllerAction::jogPitchBend &&
                touchedJog.has_value() &&
                touchedJog->action == MidiControllerAction::jogScratch,
            "shared jog codes should select their touch-dependent action");
    require(fader.has_value() && fader->action == MidiControllerAction::trackGain &&
                fader->deck == 1 && fader->kind == MidiControllerValueKind::absolute,
            "standalone seven-bit faders should map through JSON");
    require(cue.has_value() && cue->action == MidiControllerAction::deckToggle &&
                cue->deck == 1 && cue->value == 1.0,
            "CC-based headphone Cue buttons should map as buttons");
}

void testMidiMappingMapsAbsoluteJog()
{
    MidiControllerMapper mapper{"DDJ-REV7"};
    mapper.mapMessage(0xb0, 0x19, 0x20);
    require(!mapper.mapMessage(0xb0, 0x39, 0).has_value(),
            "the first absolute platter position should establish an anchor");
    mapper.mapMessage(0xb0, 0x19, 0x20);
    const auto moved = mapper.mapMessage(0xb0, 0x39, 4);
    require(moved.has_value() && moved->action == MidiControllerAction::jogScratch &&
                moved->kind == MidiControllerValueKind::relative && moved->value == 4.0,
            "successive absolute platter positions should publish relative movement");
}

void testMidiMappingMapsRev7ScratchControls()
{
    MidiControllerMapper mapper{"DDJ-REV7"};
    const auto play = mapper.mapMessage(0x90, 19, 127);
    const auto cue = mapper.mapMessage(0x91, 18, 127);
    require(play.has_value() && play->action == MidiControllerAction::playPause &&
                play->deck == 1,
            "DDJ-REV7 Play should map from the manufacturer-defined deck 1 note");
    require(cue.has_value() && cue->action == MidiControllerAction::previousMarker &&
                cue->deck == 2,
            "DDJ-REV7 Cue should map from the manufacturer-defined deck 2 note");
}

void testMidiMappingMapsHerculesControls()
{
    require(supportsMidiControllerMapping("Hercules DJControl Inpulse 300"),
            "the Hercules device name should resolve to its JSON profile");
    MidiControllerMapper mapper{"Hercules DJControl Inpulse 300"};

    const auto play = mapper.mapMessage(0x91, 0x07, 0x7f);
    const auto shiftedCue = mapper.mapMessage(0x94, 0x06, 0x7f);
    const auto deckToggle = mapper.mapMessage(0x92, 0x0c, 0x7f);
    const auto browseDown = mapper.mapMessage(0xb0, 0x01, 0x01);
    const auto browseUp = mapper.mapMessage(0xb0, 0x01, 0x7f);
    const auto jogBackward = mapper.mapMessage(0xb1, 0x0a, 0x7f);
    const auto deckTwoFader = mapper.mapMessage(0xb2, 0x00, 0x40);
    const auto hotCue = mapper.mapMessage(0x96, 0x02, 0x7f);

    require(play.has_value() && play->action == MidiControllerAction::playPause &&
                play->deck == 1,
            "Hercules Play should map from deck A's MIDI channel");
    require(shiftedCue.has_value() &&
                shiftedCue->action == MidiControllerAction::nextMarker &&
                shiftedCue->deck == 1,
            "Hercules Shift+Cue should use its dedicated shifted channel");
    require(deckToggle.has_value() &&
                deckToggle->action == MidiControllerAction::deckToggle &&
                deckToggle->deck == 2,
            "Hercules PFL should toggle deck 2");
    require(browseDown.has_value() && browseDown->value == -1.0 &&
                browseUp.has_value() && browseUp->value == 1.0,
            "Hercules Browse should decode two's-complement direction");
    require(jogBackward.has_value() &&
                jogBackward->action == MidiControllerAction::jogScratch &&
                jogBackward->value == -1.0,
            "Hercules jog movement should decode two's-complement values");
    require(deckTwoFader.has_value() &&
                deckTwoFader->action == MidiControllerAction::trackGain &&
                deckTwoFader->deck == 2 &&
                deckTwoFader->kind == MidiControllerValueKind::absolute,
            "Hercules channel faders should map as seven-bit absolute controls");
    require(hotCue.has_value() && hotCue->action == MidiControllerAction::markerJump &&
                hotCue->deck == 1 && hotCue->pad == 3,
            "Hercules hot-cue pads should map to marker slots");

    const auto playLights = mapper.transportPlayMessages(true);
    const auto hotCueLights = mapper.hotCueLightMessages(1);
    require(playLights[0].statusByte == 0x91 && playLights[1].statusByte == 0x92 &&
                playLights[0].data1 == 0x07,
            "Hercules Play output should use deck channels 2 and 3");
    require(hotCueLights[0].statusByte == 0x96 &&
                hotCueLights[8].statusByte == 0x97 &&
                hotCueLights[0].data2 == 0x7e && hotCueLights[1].data2 == 0,
            "Hercules pad lights should use their configured active value");
}

void testMidiMappingMapsAdditionalControllers()
{
    MidiControllerMapper inpulse500{"Hercules DJControl Inpulse 500"};
    require(!inpulse500.mapMessage(0xb1, 0x00, 0x40).has_value(),
            "Hercules 14-bit faders should wait for their precision byte");
    const auto inpulseFader = inpulse500.mapMessage(0xb1, 0x20, 0);
    require(inpulseFader.has_value() &&
                inpulseFader->action == MidiControllerAction::trackGain &&
                inpulseFader->value > 0.49 && inpulseFader->value < 0.51,
            "Hercules Inpulse 500 should decode its 14-bit channel fader");

    MidiControllerMapper mixtrack{"Numark Mixtrack Pro 3"};
    mixtrack.mapMessage(0x91, 0x0b, 0x7f);
    const auto shiftedPad = mixtrack.mapMessage(0x91, 0x1c, 0x7f);
    require(shiftedPad.has_value() &&
                shiftedPad->action == MidiControllerAction::markerToggle &&
                shiftedPad->deck == 1 && shiftedPad->pad == 2,
            "Numark shifted pads should clear markers through profile state");

    MidiControllerMapper dj2go{"Numark DJ2GO2 Touch"};
    const auto clearPad = dj2go.mapMessage(0x94, 0x0a, 0x7f);
    require(clearPad.has_value() &&
                clearPad->action == MidiControllerAction::markerToggle &&
                clearPad->deck == 1 && clearPad->pad == 2,
            "Numark DJ2GO2 Touch should map its dedicated clear-pad bank");

    MidiControllerMapper denon{"Denon DJ MC7000"};
    const auto denonJog = denon.mapMessage(0xb1, 0x06, 0x7f);
    require(denonJog.has_value() &&
                denonJog->action == MidiControllerAction::jogPitchBend &&
                denonJog->deck == 2 && denonJog->value == -1.0,
            "Denon MC7000 should decode deck 2 jog movement");

    MidiControllerMapper reloop{"Reloop Beatmix 4 MK2"};
    const auto reloopJog = reloop.mapMessage(0xb1, 0x60, 0x41);
    require(reloopJog.has_value() &&
                reloopJog->action == MidiControllerAction::jogPitchBend &&
                reloopJog->value == 1.0,
            "Reloop Beatmix should decode centre-relative jog movement");

    MidiControllerMapper inpulse200{"Hercules DJControl Inpulse 200"};
    const auto fourPadLights = inpulse200.hotCueLightMessages(8);
    require(fourPadLights[3].statusByte == 0x96 &&
                fourPadLights[4].statusByte == 0 &&
                fourPadLights[11].statusByte == 0x97 &&
                fourPadLights[12].statusByte == 0,
            "four-pad profiles should not emit output for nonexistent pads");
}

void testMidiMappingBuildsConfiguredOutputs()
{
    MidiControllerMapper ddj{"DDJ-RB"};
    const auto playing = ddj.transportPlayMessages(true);
    const auto meters = ddj.selectedTrackMeterMessages(0.5F, 0.25F);
    require(playing[0].statusByte == 0x90 && playing[1].statusByte == 0x91 &&
                playing[0].data1 == 0x0b && playing[0].data2 == 0x7f,
            "Play lights should use profile output bindings");
    require(meters[0].statusByte == 0xb0 && meters[1].statusByte == 0xb1 &&
                meters[0].data1 == 0x02 && meters[0].data2 > 0,
            "meter output should use profile output bindings");
}

void testMidiDeckActivation()
{
    MidiDeckActivationState activation;
    const MidiControllerEvent deckOne{
        MidiControllerAction::playPause, MidiControllerValueKind::button, 1, 1.0};
    const MidiControllerEvent shared{
        MidiControllerAction::browseTracks, MidiControllerValueKind::relative, 0, 1.0};
    require(activation.allows(deckOne) && activation.allows(shared),
            "deck and shared actions should start enabled");
    activation.toggle(1);
    activation.toggle(2);
    require(!activation.allows(deckOne) && !activation.allows(shared),
            "disabling both decks should disable deck and shared actions");
    const MidiControllerEvent toggle{
        MidiControllerAction::deckToggle, MidiControllerValueKind::button, 1, 1.0};
    require(activation.allows(toggle), "deck toggles should remain available");

    activation.selectExclusive(2);
    require(!activation.isEnabled(1) && activation.isEnabled(2),
            "exclusive selection should enable only the selected deck");
}

void testMidiProfileInitMessages()
{
    MidiControllerMapper ddjRb{"2 - DDJ-RB"};
    const auto& init = ddjRb.initMessages();
    require(init.size() == 1 && init.front() == std::vector<juce::uint8>{
                0xf0, 0, 0x40, 5, 0, 0, 0, 0x0e, 0, 3, 1, 0xf7},
            "only send the hardware-verified DDJ-RB query");
    MidiControllerMapper sr2{"DDJ-SR2"};
    require(!sr2.requestsPositions() && sr2.initMessages().size() == 3,
            "preserve the shared profile's ordinary SR2 startup");

    MidiControllerMapper unmapped{"MPK mini"};
    require(unmapped.initMessages().empty(),
            "an unmapped device should expose no init frames");
}

void testMidiPositionDiagnostics()
{
    for (const auto* name : {"DDJ-200", "DDJ-400", "DDJ-FLX4", "DDJ-SB2", "DDJ-SB3", "DDJ-SX",
                             "DJControl Inpulse 200", "DJControl Inpulse 300", "DJControl Inpulse 500",
                             "DJControl Starlight", "DJControl Mix", "MC7000", "DJ2GO2 Touch",
                             "Beatmix 2 MK2", "Beatmix 4 MK2", "Beatmix 2/4 MK2"})
    {
        MidiControllerMapper mapper{name};
        require(mapper.requestsPositions() && mapper.positionTest()->captureBurst
                && !mapper.initMessages().empty(), "automatic snapshots use the exact model's request");
    }
    for (const auto* name : {"DDJ-RR", "DDJ-RX", "DDJ-RZ", "DDJ-RZX", "DDJ-SX2", "DDJ-SX3", "DDJ-SZ"})
    {
        MidiControllerMapper mapper{name};
        require(mapper.positionTest() && !mapper.requestsPositions() && mapper.initMessages().empty(),
                "app connection notifications require explicit testing");
    }
    for (const auto* name : {"DDJ-SB", "DDJ-FLX6", "DDJ-SR2", "unknown"})
        require(!MidiControllerMapper(name).positionTest(), "never guess a sibling model's command");

    MidiControllerMapper mapper{"DDJ-SB2"};
    MidiPositionTest probe{1000};
    probe.recordRequest(1000, mapper.initMessages());
    require(!probe.capture(999, 0xb0, 4, 30), "ignore stale queued messages");
    require(probe.capture(1001, 0xb0, 19, 60) && probe.capture(1002, 0xb0, 51, 42),
            "intercept both halves of a position");
    require(probe.capture(1003, 0xf0, 0, 1), "do not route a SysEx prefix");
    require(!probe.capture(1500, 0xb0, 5, 80), "resume normal controls after timeout");
    const auto report = probe.result("port", &mapper, "complete");
    require(report["request"][0][1].toString() == "9" && report["replies"].size() == 2
            && report["replies"][1][2].toString() == "42", "report exact request and replies in order");
    require(report["positions"].size() == 1 && report["positions"][0]["control"].toString() == "trackGain",
            "decode a mapped position using the selected model");
    requireNear(static_cast<double>(report["positions"][0]["value"]), (60 * 128 + 42) / 16383.0,
                1e-10, "preserve 14-bit precision in the position report");
    for (int i = 0; i < 260; ++i) probe.capture(1010, 0xb0, 5, 80);
    require(probe.truncated && probe.result("port", &mapper, "complete")["replies"].size() == 256,
            "mark incomplete reports and bound bridge traffic");
}

void testMidiStartupBurst()
{
    using Action = MidiControllerAction;
    MidiControllerMapper mapper{"DDJ-SB3"};
    MidiPositionTest capture{1000, true};
    capture.capture(1001, 0xb6, 8, 127);
    capture.recordRequest(1010, mapper.initMessages());
    capture.capture(1011, 0xb6, 40, 127);
    capture.capture(1012, 0x90, 11, 127);
    capture.capture(1013, 0xb6, 31, 0);
    capture.capture(1014, 0xb6, 63, 0);
    capture.capture(1015, 0xb0, 19, 100);
    capture.capture(1016, 0xb0, 51, 0);
    const auto events = capture.finishStartup(mapper);
    require(events.size() == 1 && events.front().action == Action::crossfader
            && events.front().initialPosition && events.front().value == 0.0,
            "only complete shared positions after the request are applied, never buttons");
    const auto report = capture.result("id", &mapper, "complete");
    require(report["request"].size() == 2 && report["request"][0][0].toString() == "240"
            && report["request"][1][0].toString() == "155"
            && static_cast<double>(report["requestOffsetMs"]) == 10.0
            && static_cast<double>(report["offsetsMs"][0]) == 1.0,
            "keep both SB3 frames and the timing of passive input");
    mapper.mapMessage(0xb0, 19, 100);
    require(!mapper.mapMessage(0xb0, 51, 0), "repeating a connection value is not a movement");
    mapper.mapMessage(0xb0, 19, 101);
    const auto moved = mapper.mapMessage(0xb0, 51, 0);
    require(moved && moved->previousValue == 12800 / 16383.0 && !moved->initialPosition,
            "first movement uses the cached channel position");

    MidiControllerMapper compact{"DJ2GO2 Touch"};
    MidiPositionTest partial{1000, true};
    partial.recordRequest(1000, compact.initMessages());
    partial.capture(1001, 0xbf, 10, 127);
    require(partial.finishStartup(compact).empty() && !compact.position(Action::masterVolume),
            "an isolated master reading must not raise the output");
    partial.capture(1002, 0xbf, 8, 62);
    partial.capture(1003, 0xbf, 12, 0);
    partial.truncated = true;
    require(partial.finishStartup(compact).empty() && !compact.position(Action::crossfader),
            "dropped messages invalidate the whole startup burst");
    partial.truncated = false;
    partial.capture(1004, 0xbf, 8, 62);
    require(partial.finishStartup(compact).size() == 3 && compact.position(Action::headphoneLevel) == 0.0
            && compact.position(Action::masterVolume) == 1.0, "identical replies sync shared seven-bit controls once");
    partial.capture(1005, 0xbf, 10, 1);
    MidiControllerMapper unstable{"DJ2GO2 Touch"};
    require(partial.finishStartup(unstable).empty() && !unstable.position(Action::masterVolume),
            "conflicting replies must not set the master or seed a partial cache");

    MidiControllerMapper beatmix{"Beatmix 4 MK2"};
    MidiPositionTest delayed{1000, true};
    delayed.recordRequest(1000 + beatmix.positionTest()->delayMs, beatmix.initMessages());
    require(!delayed.awaitingReply(2499) && delayed.awaitingReply(2500) && delayed.expired(3000),
            "Beatmix warm-up precedes the full reply window");
    require(!delayed.capture(3001, 0xb5, 47, 1) && delayed.finishStartup(beatmix).empty()
            && beatmix.mapMessage(0xb5, 47, 1).has_value(), "silence cannot disable live input");
}

void testMidiMixerCapabilities()
{
    for (const auto* name : {"XDJ-RR", "XDJ-RX", "XDJ-RX2", "XDJ-RX3", "OMNIS-DUO"})
    {
        const MidiControllerMapper mapper{name};
        require(mapper.hardwareMixerMode(0xb4, 101, 127) == true
                && mapper.hardwareMixerMode(0xb4, 101, 0) == false
                && !mapper.hardwareMixerMode(0xb4, 101, 1).has_value(), "decode mixer mode endpoints only");
    }
    require(!MidiControllerMapper("XDJ-XZ").hardwareMixerMode(0xb4, 101, 127), "no inferred mode on XZ");
    for (const auto* name : {"DDJ-SB3", "DDJ-400", "DDJ-FLX6", "DDJ-FLX4", "DDJ-SB2"})
    {
        MidiControllerMapper mapper{name};
        mapper.mapMessage(0xb6, 8, 64);
        const auto event = mapper.mapMessage(0xb6, 40, 0);
        const bool software = mapper.modelName() != "DDJ-FLX4" && mapper.modelName() != "DDJ-SB2";
        require(software ? event && event->action == MidiControllerAction::masterVolume : !event,
                "do not double-attenuate hardware outputs or inherit a sibling's master");
    }
    for (const auto* name : {"Mixtrack 3", "Mixtrack Pro 3", "DJControl MIX"})
    {
        MidiControllerMapper mapper{name};
        const auto event = mapper.mapMessage(0xb0, mapper.modelName() == "DJCONTROL MIX" ? 3 : 10, 63);
        require(event && event->action == MidiControllerAction::masterVolume && event->value == 63 / 127.0,
                "map software master independently of headphone level");
    }
}

void testMidiPositionSnapshot()
{
    using Action = MidiControllerAction;
    MidiControllerMapper mapper{"DDJ-RB"};
    mapper.beginPositionRequest(1000);
    // Hardware capture in wire order. Track settings wait for a physical movement.
    struct Pair { int status, cc, value; Action action; int deck; };
    const Pair reports[] = {
        {0xb0, 4, 8037, Action::trimPosition, 1}, {0xb1, 4, 7891, Action::trimPosition, 2},
        {0xb0, 7, 8192, Action::toneTreble, 1}, {0xb1, 7, 8192, Action::toneTreble, 2},
        {0xb0, 11, 8192, Action::toneMid, 1}, {0xb1, 11, 8192, Action::toneMid, 2},
        {0xb0, 15, 8192, Action::toneBass, 1}, {0xb1, 15, 8192, Action::toneBass, 2},
        {0xb0, 19, 13059, Action::trackGain, 1}, {0xb1, 19, 10825, Action::trackGain, 2},
        {0xb6, 31, 928, Action::crossfader, 0}, {0xb6, 13, 4767, Action::headphoneLevel, 0},
        {0xb6, 8, 10429, Action::masterVolume, 0},
        {0xb6, 23, 8192, Action::filter, 1}, {0xb6, 24, 8192, Action::filter, 2},
        {0xb4, 2, 8192, Action::fxPosition, 1}, {0xb5, 2, 8192, Action::fxPosition, 2},
        {0xb0, 0, 8192, Action::tempoPosition, 1}, {0xb1, 0, 8192, Action::tempoPosition, 2}
    };
    for (const auto& report : reports)
    {
        require(!mapper.mapMessage(report.status, report.cc, report.value >> 7, 1001), "wait for LSB");
        const auto event = mapper.mapMessage(report.status, report.cc + 32, report.value & 127, 1002);
        if (report.deck == 0)
            require(event && event->initialPosition && event->action == report.action
                    && event->value == report.value / 16383.0, "sync shared controls on connection");
        else
            require(!event, "initial positions must not edit a track");
        requireNear(mapper.position(report.action, report.deck).value_or(-1), report.value / 16383.0,
                    1.0e-10, "retain each high-resolution position by deck");
    }
    require(!mapper.mapMessage(0x90, 23, 127) && !mapper.mapMessage(0x91, 23, 127),
            "status notes are not button presses");
    mapper.mapMessage(0xb6, 8, 81, 1003);
    require(!mapper.mapMessage(0xb6, 40, 61, 1003), "unchanged master is not a gesture");
    mapper.mapMessage(0xb6, 8, 0, 1004);
    const auto moved = mapper.mapMessage(0xb6, 40, 0, 1004);
    require(moved && !moved->initialPosition && moved->value == 0.0
            && moved->previousValue == 10429 / 16383.0, "first live master movement uses snapshot");
    MidiControllerMapper reopened{"DDJ-RB"};
    require(!reopened.position(Action::masterVolume), "port opens never inherit old values");
    reopened.beginPositionRequest(1000);
    reopened.mapMessage(0xb0, 4, 64, 1001);
    reopened.mapMessage(0xb0, 36, 0, 1001);
    reopened.mapMessage(0xb0, 7, 64, 2000);
    require(reopened.mapMessage(0xb0, 39, 0, 2000).has_value(), "partial reply cannot block live controls");
    MidiControllerMapper partial{"DDJ-RB"};
    partial.beginPositionRequest(1000);
    partial.mapMessage(0xb6, 8, 64, 1002);
    const auto master = partial.mapMessage(0xb6, 40, 0, 1002);
    require(master && master->initialPosition && partial.position(Action::masterVolume),
            "recognise the initial master even when the opening pair is missing");
    partial.mapMessage(0xb0, 19, 64, 1003);
    require(!partial.mapMessage(0xb0, 51, 0, 1003) && partial.position(Action::trackGain, 1),
            "a partial reply must not set track gain");
}
} // namespace

void addMidiControllerMappingTests(std::vector<TestCase>& tests)
{
    tests.push_back({"MIDI profiles cover installed decks", testMidiProfilesCoverInstalledDecks});
    tests.push_back({"MIDI profiles reject unmapped devices", testMidiProfilesRejectUnmappedDevices});
    tests.push_back({"MIDI profiles use model-specific codes", testMidiProfilesUseModelSpecificCodes});
    tests.push_back({"MIDI mapping maps deck transport", testMidiMappingMapsDeckTransport});
    tests.push_back({"MIDI profile reports jog-touch binding",
                     testMidiProfileReportsJogTouchBinding});
    tests.push_back({"MIDI mapping maps shifted Cue", testMidiMappingMapsShiftedCue});
    tests.push_back({"MIDI mapping maps relative controls", testMidiMappingMapsRelativeControls});
    tests.push_back({"MIDI mapping maps high-resolution controls",
                     testMidiMappingMapsHighResolutionControls});
    tests.push_back({"MIDI mapping maps Browse and pads", testMidiMappingMapsBrowseAndPads});
    tests.push_back({"MIDI mapping maps seven-bit mixer controls",
                     testMidiMappingMapsSevenBitMixerControls});
    tests.push_back({"MIDI mapping maps absolute jog", testMidiMappingMapsAbsoluteJog});
    tests.push_back({"MIDI mapping maps DDJ-REV7 Scratch controls",
                     testMidiMappingMapsRev7ScratchControls});
    tests.push_back({"MIDI mapping maps Hercules controls",
                     testMidiMappingMapsHerculesControls});
    tests.push_back({"MIDI mapping maps additional controllers",
                     testMidiMappingMapsAdditionalControllers});
    tests.push_back({"MIDI mapping builds configured outputs",
                     testMidiMappingBuildsConfiguredOutputs});
    tests.push_back({"MIDI mapping applies deck activation", testMidiDeckActivation});
    tests.push_back({"MIDI profile exposes init frames", testMidiProfileInitMessages});
    tests.push_back({"MIDI DDJ-RB syncs shared positions without track edits", testMidiPositionSnapshot});
    tests.push_back({"MIDI position diagnostics isolate model queries and raw replies", testMidiPositionDiagnostics});
    tests.push_back({"MIDI startup isolates timed bursts and rejects partial replies", testMidiStartupBurst});
    tests.push_back({"MIDI mixer modes and software master levels", testMidiMixerCapabilities});
}

} // namespace silverdaw::tests
