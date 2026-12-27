#include "MixdownRender.h"
#include "MixdownTestAudio.h"
#include "ProjectState.h"
#include "TestRegistry.h"
#include "TrackExport.h"

namespace silverdaw::tests
{
namespace
{

void checkWindow(const juce::File& file, const juce::AudioBuffer<float>& reference,
                 int fadeFrames = 0, double gain = 1.0)
{
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(file));
    const auto count = reference.getNumSamples();
    juce::AudioBuffer<float> actual(2, count);
    require(reader && reader->lengthInSamples == count && reader->read(&actual, 0, count, 0, true, true),
            "window has the exact output frame count");
    for (int i = 0; i < count; ++i)
    {
        const auto fadeIndex = i - (count - fadeFrames);
        const auto level = fadeIndex < 0 ? 1.0 : fadeFrames == 1 ? 0.0 : 1.0 - double(fadeIndex) / (fadeFrames - 1);
        for (int ch = 0; ch < 2; ++ch)
            requireNear(actual.getSample(ch, i), reference.getSample(ch, i) * level * gain, 1.0e-5,
                        "stereo output must follow the reference with exactly one linear fade");
    }
}

void testTimelineRangeMatchesFullRender()
{
    const auto dir = makeTempDir("export-range");
    juce::ScopeGuard cleanup{[&] { dir.deleteRecursively(); }};
    const auto src = writeSineWav(dir, "tone.wav", 1, 44100, 237, 0.4F);
    ProjectState state;
    state.setTargetSampleRate(44100);
    state.setMasterVolume(1.0F);
    state.setSafetyLimiterEnabled(false);
    require(state.addTrack("t") && state.addLibraryItem("lib", src.getFullPathName(), "tone", 1000, 44100, 2)
            && state.addClip("t", "clip", "lib", 0, 200), "stage a clip ending before the range");
    state.setTrackName("t", "Echo");
    state.setProjectDelay("1/8", 0.3F, 0.5F, 1.0F);
    state.setTrackSends("t", 0.0F, 1.0F);
    MixdownOptions options;
    options.outputFile = dir.getChildFile("full.wav");
    options.outputSampleRate = 48000;
    options.bitDepth = 24;
    options.lengthMs = 1000;
    const auto snapshot = snapshotProjectForMixdown(state);
    std::atomic<bool> cancel{false};
    const auto progress = [](double, const char*) {};
    require(!renderOfflineFile(snapshot, options, progress, cancel).failure, "render full mix reference");
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    const juce::Range<int64_t> window{14413, 20571};
    const auto count = static_cast<int>(window.getLength());
    juce::AudioBuffer<float> reference(2, count);
    std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(options.outputFile));
    require(reader && reader->read(&reference, 0, count, window.getStart(), true, true)
            && reference.getMagnitude(0, count) > 0.02F, "reference contains the pre-range clip's delay return");

    options.outputFile = dir.getChildFile("range.wav");
    require(options.setOutputRange(14413.0 / 48, 20571.0 / 48).wasOk(), "select range");
    require(!renderOfflineFile(snapshot, options, progress, cancel).failure, "render selected mix range");
    const auto batch = renderTrackBatch(snapshot, dir.getChildFile("tracks"), options, true,
        [](double, const char*, int, int, const juce::String&) {}, cancel);
    require(!batch.failure, "render selected track range");
    checkWindow(options.outputFile, reference);
    checkWindow(batch.folder.getChildFile("Echo.wav"), reference);

    options.outputFile = dir.getChildFile("faded.wav");
    options.fadeOutSeconds = 0.125;
    require(!renderOfflineFile(snapshot, options, progress, cancel).failure, "fade resampled delay return");
    checkWindow(options.outputFile, reference, 6000);
    options.fadeOutSeconds = 0.13;
    require(renderOfflineFile(snapshot, options, progress, cancel).failure == MixdownFailureCode::Invalid,
            "reject fades longer than the selection");
}

void testMixdownEndingFade()
{
    const auto dir = makeTempDir("export-fade");
    juce::ScopeGuard cleanup{[&] { dir.deleteRecursively(); }};
    const auto src = writeSineWav(dir, "tone.wav", 2, 44100, 237, 0.1F);
    ProjectState state;
    state.setTargetSampleRate(44100);
    require(state.addTrack("t") && state.addLibraryItem("lib", src.getFullPathName(), "tone", 2000, 44100, 2)
            && state.addClip("t", "clip", "lib", 0, 2000), "stage a tone across both endpoints");
    const auto snapshot = snapshotProjectForMixdown(state);
    MixdownOptions options;
    options.outputSampleRate = 44100;
    options.bitDepth = 24;
    options.startMs = 250;
    options.lengthMs = 1250;
    options.tailSeconds = 3;
    std::atomic<bool> cancel{false};
    const auto render = [&](const char* name) {
        options.outputFile = dir.getChildFile(name);
        return renderOfflineFile(snapshot, options, [](double, const char*) {}, cancel);
    };
    for (double invalid : {0.0, -1.0, std::numeric_limits<double>::infinity(), 1.001})
    {
        options.fadeOutSeconds = invalid;
        require(render("invalid.wav").failure == MixdownFailureCode::Invalid && !options.outputFile.exists(),
                "invalid fade rejected before writing, excluding skipped time and tail");
    }
    options.fadeOutSeconds.reset();
    require(!render("reference.wav").failure, "render reference");
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(options.outputFile));
    juce::AudioBuffer<float> reference(2, 44100);
    require(reader && reader->lengthInSamples > 44100 && reader->read(&reference, 0, 44100, 0, true, true)
            && reference.getMagnitude(0, 44100) > 0.01F, "unfaded mix retains the extra tail");
    options.fadeOutSeconds = 0.25;
    require(!render("partial.wav").failure, "render a fractional fade");
    checkWindow(options.outputFile, reference, 11025);
    options.fadeOutSeconds = 1.0;
    options.loudnessMode = MixdownOptions::LoudnessMode::AnalyzeOnly;
    const auto measured = render("full.wav");
    require(!measured.failure && measured.loudness, "measure full-length fade");
    checkWindow(options.outputFile, reference, 44100);
    options.loudnessMode = MixdownOptions::LoudnessMode::Normalize;
    options.targetLufs = -20.0;
    const auto normalized = render("normalized.wav");
    require(!normalized.failure && normalized.loudness && !normalized.limitedByTruePeak, "normalize faded mix");
    requireNear(normalized.appliedGainDb, options.targetLufs - measured.loudness->integratedLufs, 0.01,
                "normalization gain uses faded loudness");
    requireNear(normalized.loudness->integratedLufs, options.targetLufs, 0.1, "faded audio reaches target");
    checkWindow(options.outputFile, reference, 44100, std::pow(10.0, normalized.appliedGainDb / 20.0));

    auto arrangement = snapshot;
    auto finalClip = arrangement.tracks.front().clips.front();
    finalClip.offsetMs = 2500;
    finalClip.warpEnabled = true;
    finalClip.tempoRatio = 2.0;
    finalClip.effectiveDurationMs = 1000;
    arrangement.tracks.front().clips.push_back(finalClip);
    options.outputFile = dir.getChildFile("too-long.wav");
    options.startMs = 0;
    options.lengthMs = 5000;
    options.fadeOutSeconds = 1.001;
    const auto rejectLongFade = [&] {
        const auto result = renderOfflineFile(arrangement, options, [](double, const char*) {}, cancel);
        require(result.failure == MixdownFailureCode::Invalid && !options.outputFile.exists(),
                "a fade cannot outlast the final warped clip even with surrounding silence");
    };
    rejectLongFade();
    requireNear(maxMixdownFadeSeconds(arrangement, 0, 5000), 1.0, 1e-9, "allow the entire final clip");
    require(options.setOutputRange(2750, 4500).wasOk(), "start inside the final clip");
    options.fadeOutSeconds = 0.751;
    rejectLongFade();
    requireNear(maxMixdownFadeSeconds(arrangement, 2750, 1750), 0.75, 1e-9, "exclude the skipped clip head");
    requireNear(maxMixdownFadeSeconds(arrangement, 0, 1500), 1.5, 1e-9, "ignore clips after the export");
}

} // namespace

void addMixdownWindowTests(std::vector<TestCase>& tests)
{
    tests.push_back({"Timeline range export matches the full resampled mix including prior effects", testTimelineRangeMatchesFullRender});
    tests.push_back({"Mixdown fades once before normalization and stops at the endpoint", testMixdownEndingFade});
}

} // namespace silverdaw::tests
