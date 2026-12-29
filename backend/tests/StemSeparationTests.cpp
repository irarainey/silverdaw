// Stem-separation wiring tests: failure-code mapping, the background job's
// busy-flag / cancel lifecycle against an injected fake separator, and the
// default separator's fail-fast contract. The real ONNX inference is exercised
// elsewhere (it needs the model + audio); here we prove the plumbing.

#include "BridgeServer.h"
#include "BsRoformerSpectral.h"
#include "ChannelSplitDsp.h"
#include "DecodedCache.h"
#include "EnginePlaybackPath.h"
#include "LamePath.h"
#include "Log.h"
#include "MelRoformerSpectral.h"
#include "Mp3Export.h"
#include "PeaksCache.h"
#include "PendingStemAudio.h"
#include "ProjectSession.h"
#include "ProjectState.h"
#include "StemAudioFiles.h"
#include "StemAudioPreparation.h"
#include "StemGpuFallback.h"
#include "StemMetrics.h"
#include "StemProgressCoalescer.h"
#include "StemSeparationCommands.h"
#include "StemSeparationEngine.h"
#include "StemSeparator.h"
#include "StemShifts.h"
#include "StemVocalCleanup.h"
#include "TestRegistry.h"
#include "VocalDebleeder.h"

#include <atomic>
#include <chrono>
#include <cmath>
#include <vector>
#include <windows.h>
#if defined(SILVERDAW_STEM_SEPARATION)
#include "StemRhythmOverlap.h"
#endif

namespace silverdaw::tests
{
namespace
{

silverdaw::BridgeServer makeSilentBridge()
{
    return silverdaw::BridgeServer(
        "test-token", [](silverdaw::BridgeServer&, const juce::String&, const juce::var&) {});
}

// Records how it was driven and writes a placeholder stem so the result paths
// are real files, mirroring what the ONNX separator produces.
class FakeSeparator : public silverdaw::StemSeparator
{
  public:
    int calls = 0;
    bool sawProgress = false;
    bool sawStemReady = false;
    bool cancelObserved = false;
    int preparedSamples = 0;
    juce::File sourceFile;
    std::function<void()> beforeCancelCheck;

    silverdaw::StemSeparationResult separate(const silverdaw::StemSeparationRequest& request,
                                             const silverdaw::StemProgressFn& onProgress,
                                             const silverdaw::StemReadyFn& onStemReady,
                                             const silverdaw::StemCancelFn& shouldCancel,
                                             silverdaw::StemJobContext context) override
    {
        ++calls;
        sourceFile = request.sourceFile;
        if (context.audio) preparedSamples = context.audio->take().mixture.getNumSamples();
        onProgress({"prepare", 0.0, ""});
        sawProgress = true;
        if (beforeCancelCheck) beforeCancelCheck();
        if (shouldCancel())
        {
            cancelObserved = true;
            throw silverdaw::StemSeparationError(silverdaw::StemFailureCode::Cancelled, "Cancelled");
        }

        silverdaw::StemSeparationResult result;
        const StemChunkTotals chunks{2, {2, 0, 0, 0}};
        onProgress({"separate", 50.0, "vocals", 1, chunks});
        onProgress({"separate", 98.0, "vocals", 2, chunks});
        const auto file = request.outputDir.getChildFile("vocals.wav");
        file.create();
        const silverdaw::StemResultFile stem{juce::String("vocals"), file, 44100.0, 1000.0, 2};
        onStemReady(stem);
        sawStemReady = true;
        result.stems.push_back(stem);
        return result;
    }
};

silverdaw::StemSeparationRequest makeRequest(const juce::File& outputDir)
{
    silverdaw::StemSeparationRequest request;
    request.jobId = "job-1";
    request.clipId = "clip-1";
    request.sourceName = "Loop";
    request.outputDir = outputDir;
    return request;
}

void testFailureCodeStrings()
{
    requireEqual(silverdaw::stemFailureCodeToString(silverdaw::StemFailureCode::Cancelled),
                 "cancelled", "cancelled string");
    requireEqual(silverdaw::stemFailureCodeToString(silverdaw::StemFailureCode::Model), "model",
                 "model string");
    requireEqual(silverdaw::stemFailureCodeToString(silverdaw::StemFailureCode::Decode), "decode",
                 "decode string");
    requireEqual(silverdaw::stemFailureCodeToString(silverdaw::StemFailureCode::Inference),
                 "inference", "inference string");
    requireEqual(silverdaw::stemFailureCodeToString(silverdaw::StemFailureCode::Io), "io",
                 "io string");
    requireEqual(silverdaw::stemFailureCodeToString(silverdaw::StemFailureCode::Invalid), "invalid",
                 "invalid string");
}

void testJobRunsSeparatorAndClearsBusy()
{
    const auto dir = makeTempDir("stem-success");
    auto bridge = makeSilentBridge();
    FakeSeparator separator;
    std::atomic<bool> busy{true};
    std::atomic<bool> cancel{false};

    log::initialise(dir.getFullPathName());
    juce::ScopeGuard closeLog{[] { log::shutdown(); }};
    auto request = makeRequest(dir);
    request.stems = {"vocals"};
    silverdaw::runStemSeparationJob(request, separator, bridge, DecodedCache{}, cancel, busy);
    const auto trace = dir.getChildFile("backend.log").loadFileAsString();
    require(trace.contains("phase=separate/vocals chunks=1/2") && trace.contains("phase=separate/vocals chunks=2/2"),
            "trace every chunk even when progress broadcasts are coalesced");
    require(trace.contains("partial job=job-1 stem=vocals chunks=2/2 partials=1 requested=1 elapsedMs=") &&
                trace.contains("summary job=job-1 outcome=ready chunks=2/2 partials=1 requested=1 totalMs="),
            "time the handoff and final outcome with actual counts");
    require(separator.calls == 1, "separator invoked exactly once");
    require(separator.sawProgress, "progress callback fired");
    require(separator.sawStemReady, "per-stem ready callback fired");
    require(! busy.load(), "busy flag cleared after success");
    require(dir.getChildFile("vocals.wav").existsAsFile(), "stem file written");
}

void testStemMp3Decode()
{
    const auto dir = makeTempDir("stem-mp3");
    juce::ScopeGuard cleanup{[&] { dir.deleteRecursively(); }};
    const DecodedCache cache;
    const auto source = dir.getChildFile("song.mp3");
    require(source.replaceWithText("previous recording"), "old source created");
    const auto previous = cache.getCacheFilePath(source);
    juce::ScopeGuard clearPrevious{[&] { previous.deleteFile(); }};
    juce::AudioBuffer<float> pcm(2, kModelSampleRate);
    pcm.clear();
    writeStemWav(previous, pcm, {});
    ProjectState project;
    require(project.addLibraryItem("song", source.getFullPathName(), "song.mp3", 1000, kModelSampleRate, 2,
                                   previous.getFullPathName()), "source has a persisted decode");

    std::atomic<bool> cancel{false}, busy{true};
    MixdownOptions options;
    options.outputSampleRate = kModelSampleRate;
    require(mixdown_export::encodeMp3(findLameExecutable(), previous, source, options, pcm.getNumSamples(),
                                       cancel).wasOk(), "replace the source at the same path");
    const auto current = cache.getCacheFilePath(source);
    juce::ScopeGuard clearCurrent{[&] { current.deleteFile(); }};
    juce::AudioFormatManager formats;
    int checks = 0;
    try
    {
        cache.ensureDecoded(source, formats, [&] { throwIfStemCancelled([&] { return ++checks == 2; }); });
        require(false, "the MP3 worker should honour cancellation after launching the decoder");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled && !current.exists() &&
                    !current.withFileExtension(".wav.tmp").exists(),
                "cancelled decode leaves no cache or staging file");
    }
    auto request = makeRequest(dir);
    request.sourceFile = juce::File(resolveEnginePlaybackPath(source.getFullPathName(), project, cache));
    require(request.sourceFile == source, "a stale playback WAV must not mask a cache miss");
    auto bridge = makeSilentBridge();
    FakeSeparator separator;
    runStemSeparationJob(request, separator, bridge, cache, cancel, busy);
    require(separator.calls == 1 && separator.sourceFile == current && decodedWavIsUsable(current),
            "the worker must supply the current decoded WAV, never the raw MP3");
    requireEqual(resolveEnginePlaybackPath(source.getFullPathName(), project, cache), current.getFullPathName(),
                 "playback and separation share the new decode");
    request.useGpu = true;
    request.startMs = 250;
    request.lengthMs = 500;
    busy.store(true);
    runStemSeparationJob(request, separator, bridge, cache, cancel, busy);
    require(separator.preparedSamples == kModelSampleRate / 2 && !busy.load(),
            "GPU jobs consume the clip window from the shared MP3 cache");
}

void testPendingAudioCancellation()
{
    auto request = makeRequest(makeTempDir("stem-pending"));
    const DecodedCache cache;
    juce::WaitableEvent reading, resume;
    PendingStemAudio pending(request, cache, [&]
    {
        reading.signal();
        resume.wait(5000);
        return true;
    });
    require(reading.wait(5000) && pending.pending(), "audio starts independently of session loading");
    resume.signal();
    try
    {
        pending.take();
        require(false, "a cancelled decoder cannot supply an empty mixture");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled, "preserve decoder cancellation at handoff");
    }
}

void testStemCleanupCancellation()
{
    const auto interrupted = [](const auto& process, int stopAfter = 4)
    {
        juce::AudioBuffer<float> audio(1, kModelSampleRate);
        audio.clear();
        audio.setSample(0, 0, 0.25f);
        int checks = 0;
        const StemCancelFn cancel = [&] { return ++checks > stopAfter; };
        try
        {
            process(audio, [&] { throwIfStemCancelled(cancel); });
        }
        catch (const StemSeparationError& error)
        {
            return error.code == StemFailureCode::Cancelled;
        }
        return false;
    };
    require(interrupted([](auto& audio, const auto& check)
                        { DrumEnhancer::process(audio, kModelSampleRate, {true}, check); }),
            "drum cleanup stops mid-pass");
    require(interrupted([](auto& audio, const auto& check)
                        { BassEnhancer::process(audio, kModelSampleRate, {true}, check); }),
            "bass cleanup stops mid-pass");
    require(interrupted(
                [](auto& audio, const auto& check)
                { VocalDebleeder::process(audio, audio, kModelSampleRate, VocalEnhanceStrength::Medium, check); }, 8),
            "de-bleed stops mid-pass");
    require(interrupted([](auto& audio, const auto& check)
                        { Dereverberator::process(audio, kModelSampleRate, DereverbStrength::Medium, {}, check); }),
            "de-reverb stops mid-pass");
    require(interrupted(
                [](auto& audio, const auto& check)
                {
                    VocalDenoiser::process(
                        audio, kModelSampleRate, 1.0f, [](double) { require(false, "reached RNNoise"); }, check);
                }),
            "resampling stops before the first denoising frame");
}

void testStemShutdownCancelsWorker()
{
    auto bridge = makeSilentBridge();
    FakeSeparator separator;
    std::atomic<bool> busy{false};
    std::atomic<bool> cancel{false};
    juce::WaitableEvent started, resume;
    separator.beforeCancelCheck = [&]
    {
        started.signal();
        resume.wait(5000);
    };
    juce::ThreadPool pool(1);
    const DecodedCache cache;
    runStemSeparationAsync(makeRequest(makeTempDir("stem-stop")), separator, pool, bridge, cache, cancel, busy);
    const bool running = started.wait(5000);
    const bool drained = pool.removeAllJobs(true, 0);
    resume.signal();
    pool.removeAllJobs(true, -1);
    require(running && !drained, "shutdown interrupts a running separation");
    require(separator.cancelObserved && !separator.sawStemReady && !busy.load(),
            "worker observes pool shutdown without a user cancel");
}

void testJobPropagatesCancel()
{
    const auto dir = makeTempDir("stem-cancel");
    auto bridge = makeSilentBridge();
    FakeSeparator separator;
    std::atomic<bool> busy{true};
    std::atomic<bool> cancel{true};

    silverdaw::runStemSeparationJob(makeRequest(dir), separator, bridge, DecodedCache{}, cancel, busy);

    require(separator.cancelObserved, "separator observed the cancel flag");
    require(! busy.load(), "busy flag cleared after cancel");
    require(!dir.exists(), "cancel before publication removes the empty job folder");
}

void testFailedStemOutputDirectory()
{
    const auto dir = makeTempDir("stem-failed-output");
    auto bridge = makeSilentBridge();
    FakeSeparator separator;
    separator.beforeCancelCheck = [] { throw StemSeparationError(StemFailureCode::Model, "Cannot load model"); };
    std::atomic<bool> busy{true}, cancel{false};
    runStemSeparationJob(makeRequest(dir), separator, bridge, DecodedCache{}, cancel, busy);
    require(!dir.exists(), "failure before publication releases the folder name for retry");

    const auto published = dir.getChildFile("vocals.wav");
    require(dir.createDirectory().wasOk() && published.replaceWithText("published"), "seed partial result");
    busy.store(true);
    runStemSeparationJob(makeRequest(dir), separator, bridge, DecodedCache{}, cancel, busy);
    require(published.loadFileAsString() == "published", "failure preserves previously published stems");
}

void testProgressCoalescing()
{
    silverdaw::StemProgressCoalescer coalescer;
    const auto start = silverdaw::StemProgressCoalescer::Clock::time_point{};

    require(coalescer.shouldEmitAt("separate", 10.0, "vocals", start),
            "first progress update is emitted");
    require(! coalescer.shouldEmitAt("separate", 11.0, "vocals",
                                     start + std::chrono::milliseconds(50)),
            "same-context progress is suppressed inside 100 ms");
    require(coalescer.shouldEmitAt("separate", 12.0, "vocals",
                                   start + std::chrono::milliseconds(100)),
            "latest progress is emitted after 100 ms");
    require(coalescer.shouldEmitAt("cleanup", 12.1, "vocals",
                                   start + std::chrono::milliseconds(101)),
            "stage changes are emitted immediately");
    require(coalescer.shouldEmitAt("cleanup", 12.2, "drums",
                                   start + std::chrono::milliseconds(102)),
            "detail changes are emitted immediately");
    require(coalescer.shouldEmitAt("cleanup", 100.0, "drums",
                                   start + std::chrono::milliseconds(103)),
            "terminal progress is emitted immediately");
}

void testUnsafeStemGpuDriver()
{
    using silverdaw::isUnsafeStemGpuDriver;
    require(isUnsafeStemGpuDriver(0x8086, 0x7D51, "32.0.101.9150"), "affected Intel driver requires CPU");
    require(!isUnsafeStemGpuDriver(0x8086, 0x7D51, "32.0.101.9151"), "driver updates can use DirectML");
    require(!isUnsafeStemGpuDriver(0x8086, 0x7D51, {}), "unknown version is not a positive match");
    require(!isUnsafeStemGpuDriver(0x8086, 0x7D55, "32.0.101.9150"), "other Intel devices are unaffected");
    require(!isUnsafeStemGpuDriver(0x10DE, 0x7D51, "32.0.101.9150"), "device IDs are vendor-specific");
}

void testGpuFallbackQuarantine()
{
    silverdaw::StemGpuFallbackState fallback;
    require(fallback.shouldUseGpu(true), "initial GPU request is honoured");
    require(! fallback.shouldUseGpu(false), "CPU request remains on CPU");

    fallback.quarantine();
    require(fallback.isQuarantined(), "recoverable failure quarantines the GPU");
    require(! fallback.shouldUseGpu(true), "later GPU requests route to CPU");
    require(fallback.shouldUseGpu(true, true), "a different Windows ML provider can still be tried");
    require(!fallback.shouldUseGpu(false, true), "CPU-only never probes a provider");
    require(!fallback.shouldUseGpu(true), "trying Windows ML must not re-enable failed DirectML");
}

void testRecoverableGpuFaultMessages()
{
    using silverdaw::classifyStemGpuFault;
    using silverdaw::StemGpuFault;
    require(classifyStemGpuFault("DXGI_ERROR_DEVICE_HUNG 0x887A0006") == StemGpuFault::DeviceLost,
            "device loss is recoverable");
    require(classifyStemGpuFault("E_OUTOFMEMORY 0x8007000E") == StemGpuFault::OutOfMemory,
            "GPU out of memory is recoverable");
    require(classifyStemGpuFault("Invalid model input dimensions") == StemGpuFault::Other,
            "unrelated ONNX failures are not recoverable GPU faults");
    require(classifyStemGpuFault("Cancelled") == StemGpuFault::Other,
            "cancellation does not quarantine the GPU");
}

void testLongStemNamesKeepTheirIdentity()
{
    StemSeparationRequest request;
    request.sourceName = juce::String::repeatedString("Long:Title?", 25);
    request.fileNameToken = juce::Uuid().toDashedString();
    request.outputDir = juce::File("C:\\Projects").getChildFile(juce::String::repeatedString("x", 128) + "-stems");
    for (const auto* stem : {"vocals", "drums", "bass", "other"})
    {
        const auto name = stemFileName(request, stem);
        require(name.endsWith(juce::String(" - ") + stem + " - " + request.fileNameToken + ".wav"),
                "long titles must preserve both the stem and the complete job token");
        requireEqual(juce::File::createLegalFileName(name), name, "stem filename is safe without further truncation");
        require(request.outputDir.getChildFile(name).getFullPathName().length() < 260,
                "repeated source titles fit the Windows path limit");
    }
    request.fileNameToken.clear();
    require(stemFileName(request, "bass").endsWith(" - bass.wav"), "legacy names retain the stem");
}

void testStemDecodeRejectsShortReads()
{
    struct ShortReader final : juce::AudioFormatReader
    {
        ShortReader() : AudioFormatReader(nullptr, "Short")
        {
            sampleRate = 44100;
            numChannels = 2;
            usesFloatingPointData = true;
            lengthInSamples = 1000;
        }

        bool readSamples(int* const*, int, int, juce::int64 start, int count) override
        {
            return start + count <= 500;
        }
    } reader;
    require(decodeStereo44k(reader, 0, 10).getNumSamples() == 441, "readable clip window succeeds");
    try
    {
        decodeStereo44k(reader, 0, 0);
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Decode, "short reads are decode failures");
        return;
    }
    require(false, "a failed read must not send a partially silent buffer to inference");
}

void testStemDecodePreservesOverhangs()
{
    juce::TemporaryFile file(".wav");
    juce::AudioBuffer<float> source(2, 441);
    source.clear();
    source.setSample(0, 0, 0.5f);
    source.setSample(1, 440, -0.5f);
    writeStemWav(file.getFile(), source, {});
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(file.getFile().createInputStream().release(), true));
    require(reader != nullptr, "test WAV opens");
    StemPadding padding;
    auto padded = decodeStereo44k(*reader, -10.0, 30.0, &padding);
    require(padded.getNumSamples() == 1323, "both overhangs count towards the requested duration");
    require(padded.getMagnitude(0, 441) == 0 && padded.getMagnitude(882, 441) == 0, "overhangs are silent");
    requireNear(padded.getSample(0, 441), 0.5, 1e-6, "first source sample follows leading silence");
    requireNear(padded.getSample(1, 881), -0.5, 1e-6, "last source sample precedes trailing silence");
    padded.setSample(1, 440, 0.25f);
    padded.setSample(0, 882, 0.25f);
    padding.clearFrom(padded);
    require(padded.getMagnitude(0, 441) == 0 && padded.getMagnitude(882, 441) == 0,
            "model bleed is cleared before publishing stems");
    requireNear(padded.getSample(1, 881), -0.5, 1e-6, "clearing bleed preserves the last valid sample");
    const auto outside = decodeStereo44k(*reader, 20.0, 10.0);
    require(outside.getNumSamples() == 441 && outside.getMagnitude(0, 441) == 0, "fully outside clip is silent");
}

void testStemResamplingTiming()
{
    juce::TemporaryFile file(".wav");
    juce::AudioBuffer<float> source(2, 480);
    source.clear();
    source.setSample(0, 0, 0.5f);
    source.setSample(0, 160, 0.75f);
    source.setSample(1, 479, -0.5f);
    writeStemWav(file.getFile(), source, {});
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(file.getFile().createInputStream().release(), true));
    require(reader != nullptr, "impulse WAV opens");
    reader->sampleRate = 48000;
    const auto result = decodeStereo44k(*reader, 0, 10);
    require(result.getNumSamples() == 441, "resampled window retains its duration");
    requireNear(result.getSample(0, 0), 0.5, 1e-6, "first impulse has no interpolation delay");
    requireNear(result.getSample(0, 147), 0.75, 1e-6, "fractional ratio does not shift interior impulses");
    require(result.getSample(1, 440) < -0.4f, "last impulse survives resampling");
    const auto single = decodeStereo44k(*reader, 0, 1000.0 / 48000);
    requireNear(single.getSample(0, 0), 0.5, 1e-6, "shorter than interpolator latency");
}

void testStemAudioBlocks()
{
    juce::TemporaryFile file(".wav");
    juce::AudioBuffer<float> source(2, 96000);
    source.clear();
    source.setSample(0, 48000, 0.5f);
    source.setSample(1, 95999, -0.5f);
    writeStemWav(file.getFile(), source, {});
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(file.getFile().createInputStream().release(), true));
    require(reader != nullptr, "multi-block WAV opens");
    reader->sampleRate = 48000;
    const auto result = decodeStereo44k(*reader, 0, 0);
    requireNear(result.getSample(0, 44100), 0.5, 1e-6, "resampler phase survives block boundaries");
    require(result.getSample(1, 88199) < -0.4f, "the final partial block retains its last frame");

    const auto expectCancelled = [](const auto& run)
    {
        int polls = 0;
        try
        {
            run([&] { return ++polls >= 5; });
        }
        catch (const StemSeparationError& error)
        {
            require(error.code == StemFailureCode::Cancelled, "block processing reports cancellation");
            return;
        }
        require(false, "audio processing must poll cancellation between blocks");
    };
    reader->sampleRate = 44100;
    expectCancelled([&](const StemCancelFn& cancel) { decodeStereo44k(*reader, 0, 0, nullptr, cancel); });
    reader->sampleRate = 8000;
    expectCancelled([&](const StemCancelFn& cancel) { decodeStereo44k(*reader, 0, 1500, nullptr, cancel); });
    juce::TemporaryFile partial(".wav");
    expectCancelled([&](const StemCancelFn& cancel) { writeStemWav(partial.getFile(), source, cancel); });
    require(partial.getFile().getSize() < file.getFile().getSize(), "cancelled write stops before EOF");
}

void testStemDecodeRejectsTruncatedWav()
{
    juce::TemporaryFile file(".wav");
    juce::AudioBuffer<float> source(2, 441);
    source.clear();
    writeStemWav(file.getFile(), source, {});
    juce::MemoryBlock data;
    require(file.getFile().loadFileAsData(data), "test WAV should load");
    data.setSize(data.getSize() - 1);
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(new juce::MemoryInputStream(data, false), true));
    require(reader != nullptr, "truncated data still has a readable WAV header");
    try
    {
        decodeStereo44k(*reader, 0, 0);
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Decode, "truncated WAV is a decode failure");
        return;
    }
    require(false, "missing WAV data must not be mistaken for source silence");
}

void testRoformerChunkStarts()
{
    require(roformerChunkStarts(75, 80, 0.1) == std::vector<int>{0}, "one short padded window");
    require(roformerChunkStarts(80, 80, 0.25) == std::vector<int>{0}, "one exact window");
    require(roformerChunkStarts(150, 80, 0.1) == std::vector<int>{0, 70}, "only one pinned tail");
    require(roformerChunkStarts(200, 80, 0.25) == std::vector<int>{0, 60, 120}, "exact stride ends once");
    require(roformerChunkStarts(201, 80, 0.25) == std::vector<int>{0, 60, 120, 121}, "one-sample tail covered");
}

void testRoformerChunkPreparation()
{
    juce::AudioBuffer<float> source(2, 4);
    source.clear();
    source.setSample(0, 1, -0.25f);
    source.setSample(1, 3, 0.5f);
    std::vector<float> chunk(6);
    prepareRoformerChunk(source, 1, 1.0f, chunk);
    require(chunk == std::vector<float>{-0.25f, 0, 0, 0, 0, 0.5f},
            "rhythm reads the requested planar stereo window without rescaling");

    juce::AudioBuffer<float> mono(1, 2);
    mono.setSample(0, 0, 0.5f);
    mono.setSample(0, 1, -0.5f);
    prepareRoformerChunk(mono, 0, 0.5f, chunk);
    require(chunk == std::vector<float>{0.25f, -0.25f, 0, 0.25f, -0.25f, 0},
            "vocals mirror mono, apply the track scale and clear stale samples in both tails");
}

void testRhythmWindowEdges()
{
    const auto weights = rhythmOverlapWindow(BsRoformerSpectral::kChunkSamples);
    for (const auto weight : weights)
        require(weight > 0.0f && weight <= 1.0f, "every rhythm sample must contribute to overlap-add");
    requireNear(weights[weights.size() / 4], 0.5, 1e-6, "overlap still uses a Hann crossfade");
}

void testIncompleteStemPublication()
{
    const auto dir = makeTempDir("stem-incomplete");
    const StemResultFile stem{"drums", dir.getChildFile("drums.wav"), kModelSampleRate, 10.0, kModelChannels};
    for (const bool truncate : {false, true})
    {
        StemWavOutputs outputs;
        const auto temp = outputs.stage(stem.file);
        juce::AudioBuffer<float> buffer(2, truncate ? 441 : 440);
        buffer.clear();
        writeStemWav(temp, buffer, {});
        if (truncate)
        {
            auto stream = temp.createOutputStream();
            require(stream != nullptr && stream->setPosition(temp.getSize() - 1) && stream->truncate().wasOk(),
                    "truncate the staged audio without changing the header");
        }
        bool rejected = false;
        bool notified = false;
        try
        {
            outputs.publish(stem, {}, [&](const StemResultFile&) { notified = true; });
        }
        catch (const StemSeparationError& error)
        {
            rejected = error.code == StemFailureCode::Io;
        }
        require(rejected && !notified && !stem.file.exists(), "incomplete WAV must never be published");
    }
}

void testStemWaveformCache()
{
    const auto dir = makeTempDir("stem-waveform");
    const PeaksCache cache(dir.getChildFile("peaks"));
    StemResultFile stem{"vocals", dir.getChildFile("vocals.wav"), kModelSampleRate, 10.0, kModelChannels};
    juce::AudioBuffer<float> buffer(kModelChannels, 441);
    buffer.clear();
    buffer.setSample(0, 0, 0.75f);
    buffer.setSample(1, 0, -0.5f);
    StemWavOutputs outputs;
    writeStemWav(outputs.stage(stem.file), buffer, {});
    outputs.publish(stem, {}, [&](const StemResultFile& ready) { stem = ready; }, &cache);
    const auto peaks = cache.tryLoad(stem.file, waveform::kDefaultPeaksPerSecond);
    require(stem.peaksFile.existsAsFile() && peaks.laneCount == 3 && peaks.bucketsPerLane() == 6,
            "cache the summary, both channels and the partial final bucket");
    require(stem.peakCount == peaks.bucketsPerLane(), "envelope count is per lane");
    requireNear(stem.peaksPerSecond, 44100.0 / 88.0, 1e-6, "publish the effective bucket rate");
    requireNear(peaks.peaks[1], 0.125, 1e-5, "summary matches the written mix");
    requireNear(peaks.peaks[13], 0.75, 1e-5, "preserve the left channel peak");
    requireNear(peaks.peaks[24], -0.5, 1e-5, "preserve the right channel trough");
}

void testCancelledStemPublication()
{
    const auto dir = makeTempDir("stem-publish");
    const StemResultFile vocals{"vocals", dir.getChildFile("vocals.wav"), kModelSampleRate, 10.0, kModelChannels};
    const StemResultFile other{"other", dir.getChildFile("other.wav"), kModelSampleRate, 10.0, kModelChannels};
    juce::AudioBuffer<float> buffer(2, 441);
    buffer.clear();
    int published = 0;
    const auto ready = [&](const StemResultFile& file)
    {
        require(file.file.getSize() > 0, "WAV exists before notification");
        ++published;
    };
    juce::File pending;
    bool cancelled = false;
    try
    {
        StemWavOutputs outputs;
        writeStemWav(outputs.stage(vocals.file), buffer, {});
        outputs.publish(vocals, {}, ready);
        pending = outputs.stage(other.file);
        writeStemWav(pending, buffer, {});
        const PeaksCache cache(dir.getChildFile("peaks"));
        outputs.publish(other, [&] { return other.file.existsAsFile(); }, ready, &cache);
    }
    catch (const StemSeparationError& error)
    {
        cancelled = error.code == StemFailureCode::Cancelled;
    }
    require(cancelled && published == 1, "cancellation stops publication after the first stem");
    require(vocals.file.existsAsFile(), "already delivered stems survive cancellation");
    require(! pending.exists() && ! other.file.exists(), "unpublished temporary and final files are absent");
    require(dir.getChildFile("peaks").getNumberOfChildFiles(juce::File::findFiles) == 0,
            "a cancellation during cache publication removes the unpublished waveform");

    int polls = 0;
    try
    {
        StemWavOutputs outputs;
        const PeaksCache cache(dir.getChildFile("peaks"));
        juce::AudioBuffer<float> longer(2, kModelSampleRate * 3);
        longer.clear();
        const StemResultFile drums{"drums", dir.getChildFile("drums.wav"), kModelSampleRate, 3000.0, kModelChannels};
        pending = outputs.stage(drums.file);
        writeStemWav(pending, longer, {});
        outputs.publish(drums, [&] { return ++polls >= 3 && !drums.file.exists(); }, ready, &cache);
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled && published == 1 && !pending.exists(),
                "cancel a staged waveform scan without publishing it");
        return;
    }
    require(false, "the waveform scan must poll for cancellation before rename");
}

void testOtherCleanupHonoursCancellation()
{
    juce::AudioBuffer<float> buffer(2, 8192);
    for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
        juce::FloatVectorOperations::fill(buffer.getWritePointer(ch), 0.25f, buffer.getNumSamples());

    int polls = 0;
    const StemCancelFn cancel = [&] { return ++polls >= 5; };
    try
    {
        OtherEnhancer::process(buffer, 44100, {true, OtherEnhanceStrength::Strong},
                               [&](double) { throwIfStemCancelled(cancel); });
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled, "residual cleanup propagates cancellation");
        return;
    }
    require(false, "residual cleanup must poll during spectral processing");
}

void testOtherCleanupProgress()
{
    juce::AudioBuffer<float> buffer(2, 8192);
    for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
        juce::FloatVectorOperations::fill(buffer.getWritePointer(ch), 0.25f, buffer.getNumSamples());
    double previous = 0;
    int steps = 0;
    OtherEnhancer::process(buffer, 44100, {true, OtherEnhanceStrength::Strong}, [&](double fraction)
    {
        require(fraction >= previous && fraction <= 1, "spectral cleanup cannot go backwards");
        if (fraction > previous && fraction < 1) ++steps;
        previous = fraction;
    });
    require(steps > 1 && previous == 1, "report intermediate work and completion even on self-bypass");
}

void testStemMixtureDenormalisation()
{
    juce::AudioBuffer<float> normalised(2, 3);
    normalised.setSample(0, 0, -1.0f);
    normalised.setSample(0, 1, 0.0f);
    normalised.setSample(0, 2, 1.0f);
    normalised.setSample(1, 0, 0.25f);
    normalised.setSample(1, 1, -0.5f);
    normalised.setSample(1, 2, 0.75f);

    const auto raw = prepareRawStemMixture(normalised, true, 0.1f, 2.0f);
    requireNear(normalised.getSample(0, 0), -1.0, 1e-6, "backup and residual retain the normalised input");
    requireNear(raw.getSample(0, 0), -1.9, 1e-6, "left negative sample is preserved");
    requireNear(raw.getSample(0, 1), 0.1, 1e-6, "mean is restored");
    requireNear(raw.getSample(0, 2), 2.1, 1e-6, "left positive sample is preserved");
    requireNear(raw.getSample(1, 0), 0.6, 1e-6, "right sample is preserved");
    requireNear(raw.getSample(1, 1), -0.9, 1e-6, "right negative sample is preserved");
    requireNear(raw.getSample(1, 2), 1.6, 1e-6, "right positive sample is preserved");

    const auto* samples = normalised.getReadPointer(0);
    const auto reused = prepareRawStemMixture(normalised, false, 0.0f, 1.0f);
    require(reused.getReadPointer(0) == samples, "pack-only jobs reuse the decoded allocation");
}

void testStemResidualReusesSum()
{
    juce::AudioBuffer<float> mixture(2, 2), sum(2, 2);
    for (int ch = 0; ch < 2; ++ch)
    {
        mixture.setSample(ch, 0, -1.0f);
        mixture.setSample(ch, 1, 0.25f);
        sum.setSample(ch, 0, 0.5f);
        sum.setSample(ch, 1, static_cast<float>(ch));
    }
    const auto* storage = sum.getReadPointer(0);
    const auto other = makeStemResidual(mixture, sum, 0.1f, 2.0f);
    require(mixture.getNumSamples() == 0 && sum.getNumSamples() == 0, "release both inputs before Other cleanup");
    require(other.getReadPointer(0) == storage, "Other reuses the full-length sum allocation");
    requireNear(other.getSample(0, 0), -2.4, 1e-6, "subtract in the original amplitude domain");
    requireNear(other.getSample(0, 1), 0.6, 1e-6, "left residual");
    requireNear(other.getSample(1, 1), -0.4, 1e-6, "right residual");
}

void testVocalCleanupHonoursCancellation()
{
    juce::AudioBuffer<float> vocal(2, 64);
    juce::AudioBuffer<float> mixture(2, 64);
    silverdaw::StemSeparationRequest request;
    request.vocalEnhance.enabled = true;

    bool cancelled = false;
    try
    {
        silverdaw::processStemVocalCleanup(
            vocal, mixture, 0.0f, 1.0f, request, true, {}, [] { return true; });
    }
    catch (const silverdaw::StemSeparationError& error)
    {
        cancelled = error.code == silverdaw::StemFailureCode::Cancelled;
    }
    require(cancelled, "vocal cleanup stops before work when the job is cancelled");
}

#if defined(SILVERDAW_STEM_SEPARATION)
void testPendingVocalCleanupPublishesOnCaller()
{
    int published = 0;
    juce::WaitableEvent progressDrained;
    silverdaw::PendingStemVocalCleanup cleanup(
        [] { return false; },
        [&](const silverdaw::StemResultFile& stem)
        {
            requireEqual(stem.stem, "vocals", "pending cleanup publishes the vocal result");
            ++published;
        });
    cleanup.start(
        [&](const silverdaw::StemCancelFn&)
        {
            require(progressDrained.wait(5000), "waiting for cleanup must still drain progress");
            return silverdaw::StemResultFile{
                "vocals", juce::File("vocals.wav"), 44100.0, 1000.0, 2};
        });

    require(published == 0, "worker completion does not publish from the worker thread");
    cleanup.publishIfReady(true, [&] { progressDrained.signal(); });
    require(published == 1, "caller explicitly publishes the completed vocal");
    require(! cleanup.hasPending(), "published cleanup no longer remains pending");
}

void testPendingVocalCleanupAbortCancelsWorker()
{
    silverdaw::PendingStemVocalCleanup cleanup(
        [] { return false; }, [](const silverdaw::StemResultFile&) {});
    const auto cancellation = cleanup.cancellation();
    require(! cancellation(), "overlap cancellation starts clear");
    cleanup.abort();
    require(cancellation(), "aborting overlap is visible to worker cancellation");
}

void testRhythmPublicationWaitsForVocals()
{
    juce::WaitableEvent release;
    juce::StringArray order;
    PendingStemVocalCleanup cleanup({}, [&](const StemResultFile& file) { order.add(file.stem); });
    cleanup.start([&](const StemCancelFn&)
    {
        require(release.wait(5000), "rhythm cleanup must not block on vocals");
        return StemResultFile{"vocals"};
    });
    cleanup.publishAfterVocals({"drums"});
    cleanup.publishAfterVocals({"bass"});
    require(order.isEmpty(), "rhythm files stay staged until vocals succeed");
    release.signal();
    cleanup.publishIfReady(true);
    requireEqual(order.joinIntoString(","), "vocals,drums,bass", "publish staged files in stem order");
}

void testFailedVocalsDiscardDeferredRhythm()
{
    juce::WaitableEvent release;
    int published = 0;
    PendingStemVocalCleanup cleanup({}, [&](const StemResultFile&) { ++published; });
    cleanup.start([&](const StemCancelFn&) -> StemResultFile
    {
        require(release.wait(5000), "rhythm can stage before vocal cleanup fails");
        throw StemSeparationError(StemFailureCode::Io, "vocal write failed");
    });
    cleanup.publishAfterVocals({"drums"});
    release.signal();
    try
    {
        cleanup.publishIfReady(true);
        require(false, "vocal write failure must reach the caller");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Io && published == 0, "no staged file is published on failure");
    }
}
#endif

void testRawStemMixturePlanning()
{
    require(! silverdaw::shouldBuildRawStemMixture(false, false, false),
            "backup-only separation skips the raw mixture");
    require(! silverdaw::shouldBuildRawStemMixture(true, false, false),
            "an installed but unused vocal pack skips the raw mixture");
    require(silverdaw::shouldBuildRawStemMixture(true, true, false),
            "selected RoFormer vocals require the raw mixture");
    require(silverdaw::shouldBuildRawStemMixture(false, false, true),
            "selected RoFormer rhythm requires the raw mixture");
}

void testDefaultSeparatorFailsFastWithoutModel()
{
    auto separator = silverdaw::createDefaultStemSeparator();
    require(separator != nullptr, "factory returns a separator");

    bool threw = false;
    try
    {
        silverdaw::StemSeparationRequest request; // empty modelDir -> no weights
        separator->separate(request, [](StemProgress) {},
                            [](const silverdaw::StemResultFile&) {}, [] { return false; });
    }
    catch (const silverdaw::StemSeparationError& e)
    {
        threw = true;
        require(e.code == silverdaw::StemFailureCode::Model,
                "missing/unavailable model surfaces StemFailureCode::Model");
    }
    require(threw, "default separator throws without a usable model");
}

void testStemsOutputBaseDir()
{
    const auto previous = juce::SystemStats::getEnvironmentVariable("SILVERDAW_WORKSPACE_ID", {});
    const juce::ScopeGuard restore{[&] {
        SetEnvironmentVariableW(L"SILVERDAW_WORKSPACE_ID", previous.isEmpty() ? nullptr : previous.toWideCharPointer());
    }};
    require(SetEnvironmentVariableW(L"SILVERDAW_WORKSPACE_ID", L"0123456789abcdef") != 0,
            "select temporary workspace");
    const auto temp = silverdaw::stemsOutputBaseDir(juce::String{});
    const auto systemTemp = juce::File::getSpecialLocation(juce::File::tempDirectory);
    requireEqual(temp.getFullPathName(), systemTemp.getChildFile("Silverdaw-0123456789abcdef")
                                                  .getChildFile("stems").getFullPathName(),
                 "unsaved stems use the workspace selected by Electron");
    require(temp.getParentDirectory() == silverdaw::tempArtifactsRoot(), "first save uses the same workspace");

    // Saved project -> a portable "stems" subfolder beside the project file.
    const auto projectDir = makeTempDir("stem-base");
    const auto projectFile = projectDir.getChildFile("My Mix.silverdaw");
    const auto base = silverdaw::stemsOutputBaseDir(projectFile.getFullPathName());
    requireEqual(base.getFullPathName(), projectDir.getChildFile("stems").getFullPathName(),
                 "saved project keeps stems beside the project file");
    projectDir.deleteRecursively();

    require(SetEnvironmentVariableW(L"SILVERDAW_WORKSPACE_ID", L"..\\outside") != 0, "set invalid workspace");
    const auto isolated = silverdaw::tempArtifactsRoot();
    require(isolated.getParentDirectory() == systemTemp && isolated.getFileName().startsWith("Silverdaw-"),
            "invalid identifiers cannot redirect workspace deletion");
    require(SetEnvironmentVariableW(L"SILVERDAW_WORKSPACE_ID", nullptr) != 0, "clear workspace override");
    require(silverdaw::tempArtifactsRoot() == systemTemp.getChildFile("Silverdaw"),
            "default workspace stays compatible with older installations");
}

void testOverlapForStemQuality()
{
    const auto check = [](const juce::String& quality, double expectedOverlap,
                          size_t vocalChunks, size_t rhythmChunks)
    {
        constexpr int trackSamples = 12'589'679; // 4:45.48 at 44.1 kHz
        const auto overlap = overlapForStemQuality(quality);
        requireNear(overlap, expectedOverlap, 1e-9, "preset overlap");
        require(roformerChunkStarts(trackSamples, MelRoformerSpectral::kChunkSamples, overlap).size() == vocalChunks,
                "preset schedules the expected vocal windows");
        require(roformerChunkStarts(trackSamples, BsRoformerSpectral::kChunkSamples, overlap).size() == rhythmChunks,
                "preset schedules the expected shared rhythm windows");
    };
    check("fast", 0.005, 27, 36);
    check("balanced", 0.15, 31, 42);
    check("best", 0.25, 35, 48);

    const auto balanced = overlapForStemQuality("balanced");
    requireNear(StemSeparationRequest{}.overlap, balanced, 1e-9, "requests default to balanced");
    requireNear(overlapForStemQuality(""), balanced, 1e-9, "empty quality falls back to balanced");
    requireNear(overlapForStemQuality("bogus"), balanced, 1e-9, "unknown quality falls back to balanced");
}

void testShiftsForStemQuality()
{
    // Only "best" pays for vocal test-time augmentation; fast/balanced/unknown
    // stay single-pass so the default separation time is unchanged.
    require(silverdaw::shiftsForStemQuality("best") > 1, "best uses multiple vocal shifts");
    require(silverdaw::shiftsForStemQuality("fast") == 1, "fast is single-pass");
    require(silverdaw::shiftsForStemQuality("balanced") == 1, "balanced is single-pass");
    require(silverdaw::shiftsForStemQuality("") == 1, "absent quality is single-pass");
    require(silverdaw::shiftsForStemQuality("bogus") == 1, "unknown quality is single-pass");
}

void testShiftOffsets()
{
    // Single pass always yields just {0} — the unshifted run, no behaviour change.
    require(silverdaw::shiftOffsetsFor(1, 22050) == std::vector<int>{0}, "shifts<=1 is {0}");
    require(silverdaw::shiftOffsetsFor(0, 22050) == std::vector<int>{0}, "shifts=0 clamps to {0}");

    // Deterministic, ascending, starts at 0, stays within [0, maxShift).
    const auto four = silverdaw::shiftOffsetsFor(4, 22050);
    require(four.size() == 4, "four distinct shift offsets");
    require(four.front() == 0, "first offset is the unshifted run");
    for (size_t i = 1; i < four.size(); ++i)
        require(four[i] > four[i - 1], "offsets strictly ascending");
    require(four.back() < 22050, "offsets stay below max shift (demucs spreads up to max)");

    // Degenerate max shift collapses to a single unique run (no wasted passes).
    require(silverdaw::shiftOffsetsFor(4, 0) == std::vector<int>{0}, "zero max shift dedupes to {0}");
}

void testStemMetrics()
{
    juce::AudioBuffer<float> ref(2, 1000);
    for (int ch = 0; ch < 2; ++ch)
        for (int i = 0; i < 1000; ++i)
            ref.setSample(ch, i, std::sin(0.05f * static_cast<float>(i)) * (ch == 0 ? 1.0f : 0.8f));

    // Identical estimate: both metrics hit the ceiling (perfect separation).
    require(silverdaw::siSdrDb(ref, ref) >= silverdaw::kStemMetricCeilingDb - 1e-6,
            "identical buffers give ceiling SI-SDR");
    require(silverdaw::sdrDb(ref, ref) >= silverdaw::kStemMetricCeilingDb - 1e-6,
            "identical buffers give ceiling SDR");

    // Scale invariance: a half-gain copy is still perfect SI-SDR (gain is not a
    // separation error) but plain SDR penalises the level mismatch.
    juce::AudioBuffer<float> half(2, 1000);
    for (int ch = 0; ch < 2; ++ch)
        for (int i = 0; i < 1000; ++i)
            half.setSample(ch, i, ref.getSample(ch, i) * 0.5f);
    require(silverdaw::siSdrDb(ref, half) >= silverdaw::kStemMetricCeilingDb - 1e-6,
            "scaled copy is perfect SI-SDR");
    require(silverdaw::sdrDb(ref, half) < 40.0, "plain SDR penalises the level mismatch");

    // Uncorrelated estimate scores far worse than a correlated one.
    juce::AudioBuffer<float> noise(2, 1000);
    juce::Random rng(1234);
    for (int ch = 0; ch < 2; ++ch)
        for (int i = 0; i < 1000; ++i)
            noise.setSample(ch, i, rng.nextFloat() * 2.0f - 1.0f);
    require(silverdaw::siSdrDb(ref, noise) < silverdaw::siSdrDb(ref, half),
            "noise scores worse than a correct (scaled) stem");

    // Silent reference is a no-op (nothing to separate) -> 0 dB, never NaN/inf.
    juce::AudioBuffer<float> silent(2, 1000);
    silent.clear();
    requireNear(silverdaw::siSdrDb(silent, noise), 0.0, 1e-9, "silent reference yields 0 dB");
}

// Split-stereo-channels DSP: the chosen channel is copied across both outputs so the
// exported clip is a stereo file carrying only that channel; out-of-range/mono is a no-op.
void testDuplicateChannelAcross()
{
    juce::AudioBuffer<float> buffer(2, 4);
    for (int i = 0; i < 4; ++i)
    {
        buffer.setSample(0, i, 0.1f * static_cast<float>(i + 1)); // left ramp
        buffer.setSample(1, i, -0.5f);                            // right constant
    }

    // Duplicate the left channel: both channels become the left ramp.
    silverdaw::duplicateChannelAcross(buffer, 4, 0);
    for (int i = 0; i < 4; ++i)
    {
        requireNear(buffer.getSample(0, i), 0.1f * static_cast<float>(i + 1), 1e-6, "left preserved");
        requireNear(buffer.getSample(1, i), 0.1f * static_cast<float>(i + 1), 1e-6, "right becomes left");
    }

    // Duplicate the right channel of a fresh buffer: both become the right constant.
    juce::AudioBuffer<float> other(2, 4);
    for (int i = 0; i < 4; ++i)
    {
        other.setSample(0, i, 0.9f);
        other.setSample(1, i, -0.25f);
    }
    silverdaw::duplicateChannelAcross(other, 4, 1);
    for (int i = 0; i < 4; ++i)
    {
        requireNear(other.getSample(0, i), -0.25f, 1e-6, "left becomes right");
        requireNear(other.getSample(1, i), -0.25f, 1e-6, "right preserved");
    }

    // A mono buffer and an out-of-range channel are both no-ops (leave audio untouched).
    juce::AudioBuffer<float> mono(1, 4);
    for (int i = 0; i < 4; ++i) mono.setSample(0, i, 0.3f);
    silverdaw::duplicateChannelAcross(mono, 4, 0);
    for (int i = 0; i < 4; ++i) requireNear(mono.getSample(0, i), 0.3f, 1e-6, "mono untouched");
    silverdaw::duplicateChannelAcross(buffer, 4, 5); // out of range: no change
    requireNear(buffer.getSample(1, 0), 0.1f, 1e-6, "out-of-range channel is a no-op");
}

} // namespace

void addStemSeparationTests(std::vector<TestCase>& tests)
{
    tests.push_back({"stem failure code strings", testFailureCodeStrings});
    tests.push_back({"stem job runs separator and clears busy", testJobRunsSeparatorAndClearsBusy});
    tests.push_back({"stem job propagates cancel", testJobPropagatesCancel});
    tests.push_back({"stem failures remove only empty output folders", testFailedStemOutputDirectory});
    tests.push_back({"stem MP3 separation decodes the current source revision", testStemMp3Decode});
    tests.push_back({"stem audio preparation overlaps loading and propagates cancellation", testPendingAudioCancellation});
    tests.push_back({"stem job observes pool shutdown", testStemShutdownCancelsWorker});
    tests.push_back({"stem cleanup honours cancellation during DSP", testStemCleanupCancellation});
    tests.push_back({"stem progress coalesces without hiding transitions", testProgressCoalescing});
    tests.push_back({"stem GPU fallback targets the affected driver only", testUnsafeStemGpuDriver});
    tests.push_back({"stem GPU fallback quarantine persists", testGpuFallbackQuarantine});
    tests.push_back({"stem GPU fallback classifies recoverable faults", testRecoverableGpuFaultMessages});
    tests.push_back({"stem long filenames preserve identity", testLongStemNamesKeepTheirIdentity});
    tests.push_back({"stem decode rejects short reads", testStemDecodeRejectsShortReads});
    tests.push_back({"stem decode preserves clip overhangs", testStemDecodePreservesOverhangs});
    tests.push_back({"stem resampling preserves impulse timing", testStemResamplingTiming});
    tests.push_back({"stem audio blocks preserve timing and support cancellation", testStemAudioBlocks});
    tests.push_back({"stem decode rejects truncated WAV", testStemDecodeRejectsTruncatedWav});
    tests.push_back({"stem RoFormer windows cover the tail only once", testRoformerChunkStarts});
    tests.push_back({"stem RoFormer chunks preserve channel layout, scale and padding", testRoformerChunkPreparation});
    tests.push_back({"stem rhythm overlap preserves outer edges", testRhythmWindowEdges});
    tests.push_back({"stem publication rejects incomplete WAVs", testIncompleteStemPublication});
    tests.push_back({"stem cancellation preserves only published files", testCancelledStemPublication});
    tests.push_back({"stem waveform cache preserves stereo geometry", testStemWaveformCache});
    tests.push_back({"stem other cleanup honours cancellation", testOtherCleanupHonoursCancellation});
    tests.push_back({"stem other cleanup reports progress", testOtherCleanupProgress});
    tests.push_back({"stem raw mixture denormalisation preserves samples", testStemMixtureDenormalisation});
    tests.push_back({"stem raw mixture follows the selected execution plan", testRawStemMixturePlanning});
    tests.push_back({"stem residual reuses the extracted sum", testStemResidualReusesSum});
    tests.push_back({"stem vocal cleanup honours cancellation", testVocalCleanupHonoursCancellation});
#if defined(SILVERDAW_STEM_SEPARATION)
    tests.push_back({"stem pending vocal cleanup publishes on caller", testPendingVocalCleanupPublishesOnCaller});
    tests.push_back({"stem pending vocal cleanup aborts worker", testPendingVocalCleanupAbortCancelsWorker});
    tests.push_back({"stem rhythm files publish after concurrent vocals", testRhythmPublicationWaitsForVocals});
    tests.push_back({"stem failed vocals leave staged rhythm unpublished", testFailedVocalsDiscardDeferredRhythm});
#endif
    tests.push_back({"default separator fails fast without model", testDefaultSeparatorFailsFastWithoutModel});
    tests.push_back({"stem quality maps to overlap", testOverlapForStemQuality});
    tests.push_back({"stem quality maps to vocal shifts", testShiftsForStemQuality});
    tests.push_back({"shift offsets are deterministic and deduped", testShiftOffsets});
    tests.push_back({"stem metrics: SI-SDR scale-invariance and SDR", testStemMetrics});
    tests.push_back({"stems output base dir follows the project", testStemsOutputBaseDir});
    tests.push_back({"split-channels duplicates the chosen channel", testDuplicateChannelAcross});
}

} // namespace silverdaw::tests
