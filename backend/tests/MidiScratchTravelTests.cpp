#include "TestRegistry.h"
#include "AudioEngine.h"
#include "ScratchCueOutput.h"
#include "ScratchTestFixtures.h"
#include "midi/MidiScratchRouting.h"
#include "scratch/ScratchAudioSource.h"

#include <cmath>
#include <memory>

namespace silverdaw::tests
{
namespace
{
struct ScratchDeck
{
    AudioEngine engine;
    MidiScratchRouter router;
    MidiScratchDeviceState state;
    MidiControllerMapper mapper;
    bool hercules;
    juce::AudioBuffer<float> output{2, 512};
    double nowMs = 1000.0;

    explicit ScratchDeck(const juce::String& profile, double outputRate = 48000.0)
        : mapper(profile), hercules(profile == "Hercules DJControl Inpulse 300")
    {
        engine.initialiseGraph();
        router.setEngine(engine);
        state.hasJogTouch = mapper.hasJogTouchBinding();
        state.scratchTicksPerTurn = mapper.scratchTicksPerTurn();
        const auto id = engine.beginScratchSession("test");
        source().prepareToPlay(512, outputRate);
        auto buffer = std::make_shared<juce::AudioBuffer<float>>(2, 4 * 48000);
        buffer->clear();
        require(engine.completeScratchSession(id, buffer, 48000.0), "prepare scratch clip");
        source().seekUs(2000000);
    }

    scratch::ScratchAudioSource& source() { return engine.scratchSourceForTest(); }

    void render(int samples)
    {
        source().getNextAudioBlock({&output, 0, samples});
    }

    void input(int status, int data1, int data2)
    {
        const auto event = mapper.mapMessage(status, data1, data2);
        if (!event) return;
        if (event->kind == MidiControllerValueKind::relative)
            router.routeRelative("deck", state, nowMs, *event);
        else
            router.routeImmediate("deck", state, 0, *event, nullptr);
    }

    void absolute(int position)
    {
        input(0xb0, 25, (position >> 7) & 127);
        input(0xb0, 57, position & 127);
    }

    void touch(bool down)
    {
        input(hercules ? 0x91 : 0x90, hercules ? 8 : 54, down ? 127 : 0);
    }

    void lift()
    {
        if (state.hasJogTouch)
            touch(false);
        else
        {
            nowMs += 120.0;
            router.checkExpiredOwners("deck", state, nowMs, nullptr);
        }
        render(128);
        require(!source().snapshot().touched, "lift or idle should release the deck");
    }
};

void testInitialScratchFader()
{
    ScratchDeck deck{"DDJ-RB"};
    deck.state.settings.reverseCrossfader = true;
    deck.mapper.mapMessage(0xb6, 31, 32);
    deck.mapper.mapMessage(0xb6, 63, 0);
    const auto id = deck.engine.beginScratchSession("snapshot");
    deck.router.primeCrossfader("deck", deck.state, deck.mapper);
    auto audio = std::make_shared<juce::AudioBuffer<float>>(2, 48000);
    audio->clear();
    require(deck.engine.completeScratchSession(id, audio, 48000), "prepare with cached fader");
    const auto snapshot = deck.engine.getScratchSessionSnapshot();
    constexpr auto position = 4096 / 16383.0;
    require(snapshot && !snapshot->ownerDeck && !snapshot->selectedDeck && snapshot->crossfaderReversed,
            "priming cannot claim a deck");
    requireNear(snapshot->crossfader, position, 1e-9, "show physical position on open");
    require(deck.engine.scratchMidiRecordToggle(), "arm without touching fader");
    deck.touch(true);
    deck.render(512);
    require(deck.engine.scratchMidiRecordToggle(), "stop take");
    const auto pattern = deck.engine.takeScratchRecordingPattern();
    require(pattern && !pattern->crossfader.empty(), "take has an initial keyframe");
    requireNear(pattern->crossfader.front().value, 1 - position, 1e-9, "first cut uses directed position");
    deck.lift();
    deck.input(0xb6, 31, 127);
    deck.input(0xb6, 63, 127);
    deck.engine.beginScratchSession("reopen");
    deck.router.primeCrossfader("deck", deck.state, deck.mapper);
    requireNear(deck.engine.getScratchSessionSnapshot()->crossfader, 1, 1e-9, "reopen uses latest value");
    deck.router.releaseAllOwners("deck");
    requireNear(deck.engine.getScratchSessionSnapshot()->crossfader, 0, 1e-9, "disconnect clears seed");
}

void testScratchSettings()
{
    auto payload = parseJson(R"({"deviceIdentifier":"deck","crossfaderDirection":"rightToLeft"})");
    const auto legacy = MidiScratchSettings::parse(payload);
    require(legacy && legacy->reverseCrossfader && legacy->travelScale() == 0.5,
            "older direction-only messages use the new midpoint response");
    for (const auto& invalid : {juce::var(49), juce::var(101), juce::var(70.5),
                                juce::var("60"), juce::var(true), juce::var()})
    {
        payload.getDynamicObject()->setProperty("scratchTravelPercent", invalid);
        require(!MidiScratchSettings::parse(payload), "invalid travel should reject the message");
    }
    payload.getDynamicObject()->setProperty("scratchTravelPercent", 50);
    const auto minimum = MidiScratchSettings::parse(payload);
    require(minimum.has_value(), "minimum travel should be valid");
    MidiScratchRouter router;
    router.setSettings("deck", *minimum);
    require(router.settingsFor("deck").travelScale() == 0.25
                && router.settingsFor("other").travelScale() == 0.5,
            "reopened devices should recover only their own scale");
    auto route = parseJson(R"({"typeName":"ASIO","deviceName":"DDJ-RB ASIO"})");
    payload.getDynamicObject()->setProperty("cueOutput", route);
    const auto selected = MidiScratchSettings::parse(payload);
    require(selected && selected->cueTypeName == "ASIO" && selected->cueDeviceName == "DDJ-RB ASIO",
            "accept a supported controller driver");
    route.getDynamicObject()->setProperty("deviceName", "Other interface");
    require(!MidiScratchSettings::parse(payload), "never assume an unrelated pair is headphones");
    route.getDynamicObject()->removeProperty("deviceName");
    require(!MidiScratchSettings::parse(payload), "reject partial cue destinations");
}

void testEncodedScratchTravel()
{
    for (const juce::String profile : {"DDJ-RB", "Hercules DJControl Inpulse 300", "DDJ-REV7"})
    {
        ScratchDeck deck(profile);
        const bool absolute = profile == "DDJ-REV7";
        if (absolute) deck.absolute(15000);
        struct TravelCase { int percent; double scale; };
        for (const auto [percent, travel] : {TravelCase{50, 0.25}, TravelCase{60, 0.35},
                                             TravelCase{75, 0.50}, TravelCase{100, 0.75}})
        {
            deck.state.settings.travelPercent = percent;
            for (const int sign : {1, -1})
            {
                const auto start = deck.source().snapshot().platterTurns;
                if (deck.state.hasJogTouch) deck.touch(true);
                for (int step = 1; step <= 16; ++step)
                {
                    deck.nowMs += 15.625;
                    if (absolute)
                        deck.absolute(15000 + (sign > 0 ? step : 16 - step) * 256);
                    else if (profile == "DDJ-RB")
                        deck.input(0xb0, 34, 64 + sign * 8);
                    else
                        deck.input(0xb1, 10, sign > 0 ? 8 : 120);
                    deck.render(512);
                    deck.render(238);
                }
                const auto held = deck.source().snapshot();
                requireNear(held.playbackRate, sign * travel * 1.8, 0.001,
                            "live rate must scale once for a 250 ms quarter turn");
                deck.lift();
                const auto end = deck.source().snapshot().platterTurns;
                requireNear((end - start) * 1800.0, sign * travel * 450.0, 0.0001,
                            "quarter turn should land at the configured signed distance");
                if (deck.state.hasJogTouch)
                {
                    if (deck.hercules) deck.input(0xb1, 10, 16);
                    else deck.input(0xb0, 34, 80);
                    deck.render(512);
                    requireNear(deck.source().snapshot().platterTurns, end, 1.0e-10,
                                "trailing unheld packets must not move the platter");
                }
            }
        }
    }
}

void testScratchTravelGesture()
{
    ScratchDeck deck("DDJ-RB");
    deck.touch(true);
    deck.state.settings.travelPercent = 85;
    deck.input(0xb0, 34, 72);
    deck.touch(true);
    deck.input(0xb0, 34, 56);
    deck.lift();
    const auto origin = VinylScratchProcessor::turnsForSeconds(2.0);
    requireNear(deck.source().snapshot().platterTurns, origin, 1.0e-10,
                "a setting change and duplicate touch cannot split a gesture");
    deck.touch(true);
    deck.input(0xb0, 34, 65);
    deck.lift();
    requireNear(deck.source().snapshot().platterTurns, origin + 0.6 / 512.0, 1.0e-10,
                "next gesture should use the new travel");
    deck.source().seekUs(0);
    deck.touch(true);
    deck.input(0xb0, 34, 40);
    deck.input(0xb0, 34, 65);
    deck.lift();
    requireNear(deck.source().snapshot().platterTurns, 0.6 / 512.0, 1.0e-10,
                "first inward tick should work at the edge");
}

void testScratchWobbleRelease()
{
    for (const auto rate : {44100.0, 48000.0, 96000.0})
    {
        ScratchDeck deck("DDJ-RB", rate);
        require(deck.engine.scratchMidiRecordToggle(), "arm a running scratch take");
        deck.touch(true);
        const auto origin = deck.source().snapshot().platterTurns;
        const auto tick = deck.state.settings.travelScale() / deck.state.scratchTicksPerTurn;
        const auto fourMs = static_cast<int>(rate * 0.004);
        bool moved = false;
        for (int i = 0; i < 40; ++i)
        {
            // Equal travel, but a quick pull and slower push arrive at different intervals.
            deck.nowMs += 4.0;
            deck.input(0xb0, 34, 56);
            deck.render(fourMs);
            deck.render(fourMs);
            moved |= deck.source().snapshot().platterTurns < origin - tick;
            deck.nowMs += 8.0;
            deck.input(0xb0, 34, 72);
            deck.render(fourMs);
            const auto position = deck.source().snapshot().platterTurns;
            require(position >= origin - 8 * tick && position <= origin,
                    "rapid reversals must stay inside the physical stroke");
        }
        require(moved, "a fast wobble must still move the sound");
        // One drain can deliver both halves of a wobble before another audio callback.
        deck.input(0xb0, 34, 72);
        deck.input(0xb0, 34, 56);
        for (int i = 0; i < 6; ++i)
            deck.render(static_cast<int>(rate * 0.005));
        const auto held = deck.source().snapshot();
        requireNear(held.platterTurns, origin, tick, "a stationary hand must settle before lift");
        deck.touch(false);
        requireNear(deck.source().snapshot().platterTurns, held.platterTurns, tick,
                    "lifting after a wobble must not jump the playhead");
        deck.render(fourMs);
        const auto resumed = deck.source().snapshot();
        require(resumed.playing && !resumed.touched && resumed.platterTurns > origin
                    && resumed.platterTurns <= origin + VinylScratchProcessor::turnsForSeconds(fourMs / rate),
                "the motor must resume forward from the cue point");
        require(resumed.playbackRate > 0.1 && resumed.playbackRate < 0.5,
                "a held platter should pick up speed gradually on the slipmat");
        for (int i = 0; i < 4; ++i)
            deck.render(fourMs);
        requireNear(deck.source().snapshot().playbackRate, 1.0, 0.05,
                    "release should be close to motor speed by 20 ms");
        deck.touch(true);
        const auto grabbed = deck.source().snapshot().platterTurns;
        deck.render(fourMs);
        requireNear(deck.source().snapshot().platterTurns, grabbed, 1.0e-10,
                    "a new touch must stop the motor under a stationary hand");
        for (int i = 0; i < 12; ++i)
        {
            deck.nowMs += 4.0;
            deck.input(0xb0, 34, 60);
            deck.input(0xb0, 34, 68);
            deck.render(fourMs);
        }
        const auto beforeLift = deck.source().snapshot().platterTurns;
        deck.touch(false);
        requireNear(deck.source().snapshot().platterTurns, beforeLift, tick,
                    "lifting immediately after balanced bursts must not undo phantom travel");
    }
}

void testScratchTravelDrift()
{
    for (const auto rate : {44100.0, 48000.0, 96000.0})
    {
        ScratchDeck deck("DDJ-REV7", rate);
        const auto origin = deck.source().snapshot().platterTurns;
        deck.absolute(16383);
        for (int i = 0; i < 100; ++i)
        {
            deck.state.settings.travelPercent = 85;
            deck.absolute(0);
            deck.state.settings.travelPercent = 100;
            deck.nowMs += 10.5;
            deck.absolute(1);
            deck.render(64);
            deck.lift();
            requireNear(deck.source().snapshot().platterTurns, origin + 1.2 / 16384.0, 1.0e-9,
                        "travel stays latched until idle, including wraparound");
            deck.state.settings.travelPercent = 85;
            deck.absolute(16383);
            deck.lift();
        }
        requireNear(deck.source().snapshot().platterTurns, origin, 1.0 / 16384.0,
                    "100 out-and-back cycles must drift less than one tick");
    }
}
void testScratchHeadphoneCue()
{
    ScratchDeck deck("DDJ-RB");
    auto& player = deck.engine.outputPlayerForTest();
    player.prepareOutput("ASIO", "DDJ-RB ASIO", 4, 48000.0, 512);
    const auto id = deck.engine.beginScratchSession("cue");
    auto audio = std::make_shared<juce::AudioBuffer<float>>(2, 48000);
    for (int i = 0; i < audio->getNumSamples(); ++i)
    {
        audio->setSample(0, i, 0.4F);
        audio->setSample(1, i, -0.2F);
    }
    require(deck.engine.completeScratchSession(id, audio, 48000.0), "prepare cue audio");
    deck.source().seekUs(500000);
    deck.engine.setScratchRealismLevel(scratch::ScratchRealismLevel::off);
    juce::AudioBuffer<float> out(4, 512);
    const auto render = [&]
    {
        deck.nowMs += 512000.0 / 48000.0;
        deck.input(0xb0, 34, 70);
        player.audioDeviceIOCallbackWithContext(nullptr, 0, out.getArrayOfWritePointers(),
                                                 4, 512, {});
    };
    scratch::SessionControlPayload cue;
    cue.sessionId = id;
    cue.action = scratch::ControlAction::headphoneCue;
    cue.enabled = true;
    deck.input(0xb6, 31, 127);
    deck.input(0xb6, 63, 127);
    deck.touch(true);
    deck.input(0xb6, 13, 64);
    deck.input(0xb6, 45, 0);
    render();
    require(out.getMagnitude(2, 0, 512) == 0.0F, "the knob must not turn cue on");
    require(deck.engine.controlScratchSession(cue), "enable headphone cue");
    render();
    render();
    require(out.getMagnitude(0, 0, 512) < 0.0001F && out.getMagnitude(1, 0, 512) < 0.0001F,
            "a closed fader must keep the cue out of the master");
    requireNear(out.getSample(2, 511), 0.2, 0.001, "half-level cue left");
    requireNear(out.getSample(3, 511), -0.1, 0.001, "half-level cue right");
    deck.input(0xb6, 31, 0);
    deck.input(0xb6, 63, 0);
    deck.input(0xb6, 13, 127);
    deck.input(0xb6, 45, 127);
    render();
    render();
    requireNear(out.getSample(2, 511), 0.4, 0.001, "full cue level follows the knob");
    const auto master = out.getSample(0, 511);
    require(master > 0.2F, "opening the fader restores the master");
    cue.enabled = false;
    require(deck.engine.controlScratchSession(cue), "disable cue");
    render();
    render();
    require(out.getMagnitude(2, 0, 512) == 0.0F && out.getMagnitude(3, 0, 512) == 0.0F,
            "cue off must clear both outputs even while scratching");
    requireNear(out.getSample(0, 511), master, 0.001, "cue must not change master level");
    cue.enabled = true;
    require(deck.engine.controlScratchSession(cue), "re-enable cue");
    render();
    requireNear(out.getSample(2, 511), 0.4, 0.001, "cue switch preserves knob position");
    deck.router.releaseAllOwners("deck");
    render();
    render();
    require(out.getMagnitude(2, 0, 512) == 0.0F, "disconnect mutes the headphone level");
    player.audioDeviceStopped();
    player.prepareOutput("ASIO", "Other interface", 4, 48000.0, 512);
    require(!deck.engine.controlScratchSession(cue), "unrelated outputs must not receive cue");
    player.audioDeviceStopped();
    player.prepareOutput("Windows Audio", "Speakers (DDJ-400)", 2, 48000.0, 512);
    require(!deck.engine.controlScratchSession(cue), "stereo endpoints cannot isolate cue");
    player.audioDeviceStopped();
    player.prepareOutput("Windows Audio", "Speakers (DJControl Inpulse 300)", 4, 48000.0, 512);
    require(!deck.engine.getScratchSessionSnapshot()->headphoneCueEnabled,
            "changing devices must not restore a live headphone send");
    require(deck.engine.controlScratchSession(cue), "enable a hardware-volume cue pair");
    deck.touch(true);
    render();
    requireNear(out.getSample(2, 511), 0.4, 0.001, "hardware knobs must not need MIDI gain");
    require(deck.engine.closeScratchSession(id), "close session while cue is active");
    render();
    require(out.getMagnitude(2, 0, 512) == 0.0F, "session teardown silences the headphone pair");
    player.audioDeviceStopped();
}

void testScratchDeckButtonCue()
{
    using Result = MidiScratchRouter::DeckButtonResult;
    ScratchDeck deck("DDJ-RB");
    MidiDeckActivationState activation;
    const auto button = [&](int side, bool pressed) {
        const auto event = deck.mapper.mapMessage((pressed ? 0x90 : 0x80) + side - 1, 84, 127);
        require(event.has_value(), "DDJ-RB PFL must map both press and release");
        return deck.router.routeDeckButton("deck", deck.state, activation, *event, nullptr);
    };
    const auto press = [&](int side) {
        const auto result = button(side, true);
        require(button(side, false) == Result::ignored, "release must not toggle cue");
        return result;
    };
    const auto snapshot = [&] { return deck.engine.getScratchSessionSnapshot().value(); };
    deck.source().setCueAvailable(true);
    require(press(1) == Result::selection && !snapshot().headphoneCueEnabled
                && activation.isEnabled(1) && !activation.isEnabled(2),
            "from both enabled the first press selects only");
    deck.touch(true);
    require(button(1, true) == Result::cue && button(1, true) == Result::ignored
                && button(1, false) == Result::ignored && snapshot().headphoneCueEnabled,
            "one physical press enables monitoring exactly once");
    require(press(1) == Result::cue && !snapshot().headphoneCueEnabled
                && snapshot().ownerDeck == scratch::DeckSide::deck1 && deck.state.touchPressed[0]
                && activation.isEnabled(1) && !activation.isEnabled(2),
            "cue off preserves the held platter and exclusive deck selection");
    scratch::SessionControlPayload control;
    control.sessionId = snapshot().sessionId;
    control.action = scratch::ControlAction::headphoneCue;
    control.enabled = true;
    require(deck.engine.controlScratchSession(control), "screen cue on");
    require(press(2) == Result::selection && snapshot().headphoneCueEnabled
                && !snapshot().ownerDeck && snapshot().selectedDeck == scratch::DeckSide::deck2,
            "changing decks releases the old platter without toggling monitoring");
    require(press(2) == Result::cue && !snapshot().headphoneCueEnabled,
            "hardware toggles the current on-screen state");
    deck.source().setCueAvailable(false);
    press(2);
    require(!snapshot().headphoneCueEnabled && activation.isEnabled(2),
            "unavailable headphones never deselect the deck");
    require(deck.engine.closeScratchSession(control.sessionId), "close scratch session");
    require(press(2) == Result::selection && !activation.isEnabled(2),
            "outside the editor PFL still disables a deck");
}

void testSeparateScratchCue()
{
    ScratchDeck deck("DDJ-RB");
    auto& player = deck.engine.outputPlayerForTest();
    player.prepareOutput("Windows Audio", "Speakers", 2, 48000.0, 480);
    const auto id = deck.engine.beginScratchSession("split");
    auto audio = std::make_shared<juce::AudioBuffer<float>>(2, 48000);
    for (int i = 0; i < 48000; ++i)
    {
        audio->setSample(0, i, 0.4F);
        audio->setSample(1, i, -0.2F);
    }
    require(deck.engine.completeScratchSession(id, audio, 48000.0), "prepare live scratch");
    deck.engine.setScratchRealismLevel(scratch::ScratchRealismLevel::off);
    deck.source().seekUs(500000);
    ScratchCueOutput cue(48000.0, 480, 44100.0, 256, false);
    cue.prepareOutput(44100.0, true);
    player.setSeparateOutput(&cue, true);
    require(deck.source().setCueEnabled(true), "separate cue enables on a stereo master");
    deck.touch(true);
    deck.input(0xb6, 31, 127);
    deck.input(0xb6, 63, 127);
    deck.input(0xb6, 13, 64);
    deck.input(0xb6, 45, 0);
    juce::AudioBuffer<float> headphones(4, 256);
    auto listen = [&] {
        cue.audioDeviceIOCallbackWithContext(nullptr, 0, headphones.getArrayOfWritePointers(), 4, 256, {});
    };
    int played = 0;
    for (int i = 0; i < 30; ++i)
    {
        deck.nowMs += 10.0;
        deck.input(0xb0, 34, 70);
        player.audioDeviceIOCallbackWithContext(nullptr, 0, deck.output.getArrayOfWritePointers(), 2, 480, {});
        if (i > 2) require(deck.output.getMagnitude(0, 480) < 0.0001F, "master stays silent");
        while (played + 256 <= (i + 1) * 441)
        {
            listen();
            played += 256;
            require(headphones.getMagnitude(0, 0, 256) == 0 && headphones.getMagnitude(1, 0, 256) == 0,
                    "secondary master pair stays silent");
            if (i < 3) continue;
            requireNear(headphones.getSample(2, 255), 0.2, 0.001, "resampled cue follows MIDI level");
            requireNear(headphones.getSample(3, 255), -0.1, 0.001, "stereo survives ring wrap");
        }
    }
    deck.source().setCueEnabled(false);
    for (int i = 0; i < 2; ++i)
        player.audioDeviceIOCallbackWithContext(nullptr, 0, deck.output.getArrayOfWritePointers(), 2, 480, {});
    listen();
    require(headphones.getMagnitude(0, 256) == 0, "cue off discards queued audio");
    cue.audioDeviceStopped();
    player.audioDeviceIOCallbackWithContext(nullptr, 0, deck.output.getArrayOfWritePointers(), 2, 480, {});
    require(!deck.source().setCueEnabled(true), "a stopped cue device disables monitoring");
    player.setSeparateOutput(nullptr, false);
    player.audioDeviceStopped();
}

void testCueClockConversion()
{
    for (const auto mainRate : {44100, 48000, 96000})
    {
        const int cueRate = mainRate == 44100 ? 48000 : 44100;
        const int frames = mainRate / 100;
        ScratchCueOutput cue(mainRate, frames, cueRate, 256, true);
        cue.prepareOutput(cueRate, true);
        juce::AudioBuffer<float> out(4, 256);
        auto listen = [&] {
            cue.audioDeviceIOCallbackWithContext(nullptr, 0, out.getArrayOfWritePointers(), 4, 256, {});
        };
        int rendered = 0, crossings = 0;
        float previous = 0.0F;
        for (int block = 0; block < 100; ++block)
        {
            for (int i = 0; i < frames; ++i)
            {
                const auto phase = juce::MathConstants<double>::twoPi * 440.0 * (block * frames + i) / mainRate;
                cue.buffer.setSample(0, i, static_cast<float>(0.5 * std::sin(phase)));
                cue.buffer.setSample(1, i, 0.0F);
            }
            cue.push(frames);
            while (rendered + 256 <= (block + 1) * cueRate / 100)
            {
                listen();
                for (int i = 0; i < 256; ++i)
                {
                    const auto sample = out.getSample(2, i);
                    if (rendered >= cueRate / 10 && previous <= 0.0F && sample > 0.0F) ++crossings;
                    previous = sample;
                    ++rendered;
                }
            }
        }
        requireNear(crossings, 440.0 * (rendered - cueRate / 10) / cueRate, 1.5,
                    "headphones must preserve pitch across independent sample rates");
        for (int i = 0; i < 20; ++i) listen();
        require(out.getMagnitude(0, 256) == 0.0F, "a starved cue device must play silence");
    }
}

void testScratchTakeCapture()
{
    for (const bool automatic : {false, true})
    {
        ScratchDeck deck("DDJ-RB");
        require(deck.engine.scratchMidiRecordToggle(), "arm scratch recording");
        deck.touch(true);
        const int blocks = automatic ? 120 : 45000; // 120 s at 48 kHz / 128
        for (int i = 0; i < blocks; ++i)
        {
            if (i == blocks - 100) deck.input(0xb0, 34, 80);
            if (i == blocks - 60) deck.input(0xb0, 34, 48);
            deck.render(128);
            if (i % 12 == 0 && !automatic)
                deck.engine.reconcileScratchSessionSourceEnd();
        }
        deck.lift();
        if (automatic)
        {
            for (int i = 0; i < 200; ++i) deck.render(512);
            require(deck.engine.reconcileScratchSessionSourceEnd(), "source end should stop the take");
        }
        else
            require(deck.engine.scratchMidiRecordToggle(), "stop long take");
        const auto pattern = deck.engine.takeScratchRecordingPattern();
        require(pattern && pattern->platter.size() > 3, "retain rendered motion on either stop path");
        const auto& lane = pattern->platter;
        require(lane.back().timeUs == pattern->durationUs && !lane.back().touched,
                "final point should carry the authoritative release");
        bool foundStroke = false;
        for (size_t i = 1; i < lane.size(); ++i)
        {
            require(lane[i].timeUs > lane[i - 1].timeUs, "strictly increasing take times");
            if (lane[i].touched && lane[i].turns > lane.front().turns + 0.01
                && (automatic || lane[i].timeUs > 119000000))
                foundStroke = true;
        }
        require(foundStroke, "take must include the late forward stroke before release");
    }
}
} // namespace

void addMidiScratchTravelTests(std::vector<TestCase>& tests)
{
    tests.push_back({"MIDI scratch settings validation and defaults", testScratchSettings});
    tests.push_back({"MIDI scratch encoded quarter turns and live rates", testEncodedScratchTravel});
    tests.push_back({"MIDI scratch travel changes on next gesture", testScratchTravelGesture});
    tests.push_back({"MIDI scratch wobble release resumes without jumping", testScratchWobbleRelease});
    tests.push_back({"MIDI scratch high resolution drift and idle", testScratchTravelDrift});
    tests.push_back({"MIDI scratch long take and automatic stop", testScratchTakeCapture});
    tests.push_back({"MIDI scratch isolated headphone cue and volume", testScratchHeadphoneCue});
    tests.push_back({"MIDI scratch starts with the cached crossfader", testInitialScratchFader});
    tests.push_back({"MIDI scratch selected deck button toggles headphone cue", testScratchDeckButtonCue});
    tests.push_back({"MIDI scratch separate headphone output and resampling", testSeparateScratchCue});
    tests.push_back({"MIDI scratch cue clock conversion preserves pitch", testCueClockConversion});
}
} // namespace silverdaw::tests
