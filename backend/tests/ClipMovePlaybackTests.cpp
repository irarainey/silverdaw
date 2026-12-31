#include "TestRegistry.h"

#include "AudioEngine.h"
#include "BridgeServer.h"
#include "ClipCommands.h"
#include "MixdownTestAudio.h"
#include "ProjectState.h"
#include "TrackCommands.h"

namespace silverdaw::tests
{
namespace
{
constexpr int blockSize = 512;
constexpr int rate = 44100;
constexpr int introSeconds = 8;
constexpr int durationSeconds = 12;
constexpr double introMs = introSeconds * 1000.0;
constexpr double durationMs = durationSeconds * 1000.0;

juce::File writeVocal(const juce::File& dir)
{
    juce::AudioBuffer<float> samples(2, durationSeconds * rate);
    samples.clear();
    // Reading the original start instead of the edited window must give a different result.
    for (int i = introSeconds * rate; i < samples.getNumSamples(); ++i)
    {
        const auto sample = static_cast<float>(0.1 * std::sin(juce::MathConstants<double>::twoPi * 220.0 * i / rate));
        samples.setSample(0, i, sample);
        samples.setSample(1, i, sample);
    }
    const auto file = dir.getChildFile("vocal.wav");
    writeStereoWav(file, rate, samples);
    return file;
}

struct VocalEdit
{
    const juce::File dir = makeTempDir("clip-move-playback");
    const juce::File vocal = writeVocal(dir);
    AudioEngine engine;
    ProjectState state;
    BridgeServer bridge{"test-token", [](BridgeServer&, const juce::String&, const juce::var&) {}};

    explicit VocalEdit(bool postFx = true)
    {
        engine.initialiseGraph();
        engine.setPostFxTrackGain(postFx);
        engine.outputPlayerForTest().prepareOutput({}, {}, 2, 48000.0, blockSize);
        const auto song = writeSineWav(dir, "song.wav", durationSeconds, rate, 440.0, 0.1F);
        require(state.addTrack("original") && state.addTrack("vocals"), "add original and stem tracks");
        require(state.addClip("original", "full", "song", 0.0, durationMs), "add original to project");
        require(engine.addClip("original", "full", song), "load original audio");
        require(state.addClip("vocals", "clip", "source", 0.0, durationMs), "add vocal to project");
        require(engine.addClip("vocals", "clip", vocal), "load vocal audio");
        handleTrackRemove(juce::JSON::parse(R"({"trackId":"original"})"), engine, state, bridge);
        require(state.addTrack("other") && state.addClip("other", "new", "song", 0.0, durationMs), "add new track");
        require(engine.addClip("other", "new", song), "load new clip");
        require(state.moveTrack("other", 0), "move other track above vocals");
    }

    ~VocalEdit()
    {
        engine.shutdown();
        dir.deleteRecursively();
    }

    void cutIntro(bool split, double ratio)
    {
        const double cutMs = introMs / ratio;
        engine.setPositionMs(cutMs);
        auto trim = std::make_unique<juce::DynamicObject>();
        trim->setProperty("clipId", "clip");
        trim->setProperty("startMs", split ? 0.0 : cutMs);
        trim->setProperty("inMs", split ? 0.0 : introMs);
        trim->setProperty("durationMs", split ? introMs : durationMs - introMs);
        handleClipTrim(juce::var(trim.release()), engine, state);
        if (!split) return;
        require(state.addClip("vocals", "right", "source", cutMs, durationMs - introMs, introMs), "split vocal");
        require(engine.addClip("vocals", "right", vocal, cutMs, introMs, durationMs - introMs), "load right half");
        handleClipRemove(juce::JSON::parse(R"({"clipId":"clip"})"), engine, state, bridge);
    }

    float playEarlier(const juce::String& clipId)
    {
        auto move = std::make_unique<juce::DynamicObject>();
        move->setProperty("clipId", clipId);
        move->setProperty("positionMs", 0.0);
        move->setProperty("commit", true);
        handleClipMove(juce::var(move.release()), engine, state);
        engine.setPositionMs(0.0);
        require(engine.play(), "moved clip should prime");
        juce::AudioBuffer<float> out(2, blockSize);
        for (int i = 0; i < 8; ++i)
            engine.outputPlayerForTest().audioDeviceIOCallbackWithContext(
                nullptr, 0, out.getArrayOfWritePointers(), 2, blockSize, {});
        float left = 0.0F, right = 0.0F;
        require(engine.consumeTrackPeaks("vocals", left, right), "vocal track should still render");
        return juce::jmax(left, right);
    }
};

void testSameTrackVocalEdit()
{
    for (const bool split : {false, true})
    {
        for (const double ratio : {1.0, 1.25})
        {
            VocalEdit edit;
            const auto warp = [&](const juce::String& id)
            {
                if (ratio != 1.0)
                    require(edit.engine.setClipWarp(id, true, juce::String("tonal"), ratio, {}, {}), "warp vocal");
            };
            warp("clip");
            edit.cutIntro(split, ratio);
            if (split) warp("right");
            require(edit.playEarlier(split ? "right" : "clip") > 0.001F,
                    "vocal should play after cutting the intro and moving earlier on its own track");
        }
    }
}

float movedClipPeak(bool crossMutedTrack, bool postFx)
{
    VocalEdit edit(postFx);
    edit.cutIntro(false, 1.0);
    if (crossMutedTrack)
    {
        handleTrackMute(juce::JSON::parse(R"({"trackId":"other","muted":true})"),
                        edit.engine, edit.state, edit.bridge);
        handleClipMove(juce::JSON::parse(R"({"clipId":"clip","positionMs":12000,"trackId":"other"})"),
                       edit.engine, edit.state);
        handleClipMove(juce::JSON::parse(R"({"clipId":"clip","positionMs":100,"trackId":"vocals"})"),
                       edit.engine, edit.state);
    }
    return edit.playEarlier("clip");
}

void testClipDragPlayback()
{
    const auto direct = movedClipPeak(false, true);
    require(direct > 0.001F, "trimmed vocal moved earlier should play after reordering");
    requireNear(movedClipPeak(true, true), direct, 0.0001, "crossing a muted track must not silence the vocal");
    requireNear(movedClipPeak(true, false), direct, 0.0001, "legacy clip gain must follow the final track");
}
} // namespace

void addClipMovePlaybackTests(std::vector<TestCase>& tests)
{
    tests.push_back({"Same-track vocal playback after reorder, cut and move", testSameTrackVocalEdit});
    tests.push_back({"Clip drag preserves playback across a muted track", testClipDragPlayback});
}
} // namespace silverdaw::tests
