#include "OnnxStemSeparator.h"

#include "BsRoformerRhythm.h"
#include "InferenceThreads.h"
#include "Log.h"
#include "MelRoformerVocals.h"
#include "PendingStemAudio.h"
#include "PeaksCache.h"
#include "StemAudioFiles.h"
#include "StemAudioPreparation.h"
#include "StemOnnxSessions.h"
#include "StemProgressPlan.h"
#include "StemRhythmOverlap.h"
#include "StemShifts.h"
#include "StemStepTimer.h"
#include "StemVocalCleanup.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include <memory>
#include <onnxruntime_cxx_api.h>
#include <string>
#include <vector>

namespace silverdaw
{
namespace
{

// htdemucs-ft is a "bag" of four specialist models — one .onnx per source. Every
// specialist still emits all four demucs sources in the fixed order
// [drums, bass, other, vocals]; we keep only the source the specialist is
// fine-tuned for. The model's input is a fixed-length 7.8 s segment, so a full
// track is processed as overlapping windows that are weighted and summed back
// together (demucs `apply_model` overlap-add).
constexpr int kSegmentSamples = 343980; // 7.8 s @ 44.1 kHz — the model's fixed input length.
// Overlap is resolved per-request from the quality preset; clamp to a safe
// range so a malformed value can never produce a zero/negative stride.
constexpr double kMaxOverlap = 0.95;

// Index of a specialist's own source within the model's [drums, bass, other,
// vocals] output. Used to pick the trusted source out of the four it emits.
int sourceIndexForStem(const char* stem)
{
    const juce::String s(stem);
    if (s == "drums") return 0;
    if (s == "bass") return 1;
    if (s == "other") return 2;
    return 3; // vocals
}

juce::File modelFileFor(const juce::File& modelDir, const char* stem)
{
    return modelDir.getChildFile(juce::String("htdemucs_ft_") + stem + ".onnx");
}

const char* modelDetail(StemModelState state, const char* purpose)
{
    if (state == StemModelState::GpuRetry) return "gpu-retry";
    if (state == StemModelState::CpuFallback) return "gpu-fallback";
    return purpose;
}

// Triangular overlap-add window (demucs `apply_model`): rises 1..L/2 then falls
// L/2..1 so neighbouring windows cross-fade. Never zero, so the accumulated
// weight is always positive wherever a window covers a sample.
std::vector<float> makeTransitionWindow(int length)
{
    std::vector<float> w(static_cast<size_t>(length));
    const int half = length / 2;
    const auto peak = static_cast<float>(half);
    for (int n = 0; n < length; ++n)
    {
        const float rising = static_cast<float>(n + 1);
        const float falling = static_cast<float>(length - n);
        w[static_cast<size_t>(n)] = std::min(rising, falling) / peak;
    }
    return w;
}

// Per-track normalisation demucs applies before inference: centre and scale by
// the mono mixture's mean / standard deviation, undone on the separated output.
struct Normalisation
{
    float mean = 0.0f;
    float std = 1.0f;
};

Normalisation computeNormalisation(const juce::AudioBuffer<float>& mixture)
{
    const int n = mixture.getNumSamples();
    const float* left = mixture.getReadPointer(0);
    const float* right = mixture.getReadPointer(1);

    double sum = 0.0;
    for (int i = 0; i < n; ++i)
        sum += 0.5 * (static_cast<double>(left[i]) + static_cast<double>(right[i]));
    const double mean = n > 0 ? sum / n : 0.0;

    double sq = 0.0;
    for (int i = 0; i < n; ++i)
    {
        const double mono = 0.5 * (static_cast<double>(left[i]) + static_cast<double>(right[i]));
        const double d = mono - mean;
        sq += d * d;
    }
    // torch.std default is unbiased (N-1); guard a silent track against /0.
    const double variance = n > 1 ? sq / (n - 1) : 0.0;
    double stddev = std::sqrt(variance);
    if (stddev < 1.0e-8) stddev = 1.0;

    return {static_cast<float>(mean), static_cast<float>(stddev)};
}

class OnnxStemSeparator : public StemSeparator
{
  public:
    int preloadModels(const StemSeparationRequest& request, const StemPreloadStopFn& stop) override
    {
        sessions.configure(request);
        int count = 0;
        const auto warm = [&](StemPreloadModel kind, const juce::String& model, const juce::File& file, size_t tensors)
        {
            if (stop(StemPreloadModel::Next) || file == juce::File() || !file.existsAsFile())
                return;
            loadingModel.store(kind);
            const juce::ScopeGuard reset{[&] { loadingModel.store(StemPreloadModel::Next); }};
            const StemCancelFn cancel = [&] { return stop(kind); };
            if (sessions.preload({request.jobId, model, file, 0, cancel, {}, kind != StemPreloadModel::BackupVocals},
                                 tensors))
                ++count;
        };
        if (request.modelDir != juce::File())
        {
            // The backup uses separate specialists. Don't load all four speculatively.
            warm(StemPreloadModel::BackupVocals, "htdemucs-vocals", modelFileFor(request.modelDir, "vocals"), 1);
        }
        else
        {
            warm(StemPreloadModel::Vocals, "vocals", request.roformerModelFile, 1);
            warm(StemPreloadModel::Rhythm, "rhythm", request.rhythmModelFile, 2);
        }
        return count;
    }

    void releasePreloadedModels() noexcept override { sessions.releasePreloaded(); }
    void invalidateModel(const juce::String& kind) noexcept override { sessions.invalidate(kind); }
    void stageRhythm(const juce::String& jobId, const juce::File& file, const StemCancelFn& cancel) override
    {
        sessions.preloadRhythm(jobId, file, cancel);
    }

    StemSeparationResult separate(const StemSeparationRequest& request, const StemProgressFn& report,
                                  const StemReadyFn& onStemReady, const StemCancelFn& shouldCancel,
                                  StemJobContext context) override
    {
        const auto monitor = sessions.monitorJob(context.watchdog);
        bool completed = false;
        const juce::ScopeGuard releaseOnFailure{[&]
        {
            if (!completed) sessions.clear();
        }};
        throwIfStemCancelled(shouldCancel);
        report({"load-model", 0.0, request.useGpu ? "gpu-provider" : "provider"});
        bool usingGpu = sessions.configure(request);
        throwIfStemCancelled(shouldCancel);
        const char* provider = usingGpu ? "gpu" : "cpu";
        StemProgress preparing{"prepare", 0.0, request.useGpu && !usingGpu ? "gpu-fallback" : provider};
        preparing.gpuProvider = sessions.gpuProvider();
        report(preparing);

        // Which engine produces each stem. The optional RoFormer quality packs are
        // the primary engine when installed: vocals come from the vocal pack and
        // drums/bass from the 4-stem rhythm pack. htdemucs is the BACKUP — used per
        // stem only when that stem's pack is absent (or the renderer withheld it
        // because the user forced the backup model). `other` is the residual
        // mixture - (vocals + drums + bass) whenever all four stems are produced.
        const bool haveVocalPack = request.roformerModelFile != juce::File() &&
                                   request.roformerModelFile.existsAsFile();
        const bool haveRhythmPack = request.rhythmModelFile != juce::File() &&
                                    request.rhythmModelFile.existsAsFile();
        const auto isSelected = [&request](const char* stem) { return request.selects(stem); };
        const bool useRhythmPack = haveRhythmPack && (isSelected("drums") || isSelected("bass"));
        // ORT leaves two logical processors outside its pool. Use at most those
        // two for stereo cleanup, keeping single-worker machines sequential.
        const int denoiseWorkers = request.vocalEnhance.enabled && isSelected("vocals")
                                       ? std::min(kModelChannels, stems::inferenceIntraOpThreads())
                                       : 1;
        // A rhythm-only job can still use the vocal pack to remove vocal bleed.
        juce::File vocalSessionFile;
        if (haveVocalPack && (isSelected("vocals") || useRhythmPack))
            vocalSessionFile = request.roformerModelFile;
        else if (isSelected("vocals"))
            vocalSessionFile = modelFileFor(request.modelDir, "vocals");
        sessions.releasePreloaded(vocalSessionFile, useRhythmPack ? request.rhythmModelFile : juce::File());
        const bool allFourSelected = isSelected("vocals") && isSelected("drums") &&
                                     isSelected("bass") && isSelected("other");

        // True when this stem will be produced by the htdemucs backup (so its
        // weight file must be present). `other` is covered by the residual when
        // all four stems are produced, so it only needs htdemucs on a partial
        // selection that still includes `other`.
        const auto stemUsesBackup = [&](const juce::String& s)
        {
            if (s == "vocals") return ! haveVocalPack;
            if (s == "drums" || s == "bass") return ! haveRhythmPack;
            if (s == "other") return ! allFourSelected;
            return true;
        };

        // Validate only the htdemucs weights actually needed: a fully pack-covered
        // run requires no htdemucs model on disk at all.
        bool needsNormalisedMix = allFourSelected;
        for (const auto* stem : kStemNames)
        {
            if (! isSelected(stem) || ! stemUsesBackup(juce::String(stem))) continue;
            needsNormalisedMix = true;
            if (! modelFileFor(request.modelDir, stem).existsAsFile())
                throw StemSeparationError(StemFailureCode::Model,
                                          juce::String("Missing model weight: ") +
                                              modelFileFor(request.modelDir, stem).getFullPathName());
        }

        throwIfStemCancelled(shouldCancel);

        const bool removeVocalsBeforeRhythm = haveVocalPack && useRhythmPack;
        const bool internalVocals = removeVocalsBeforeRhythm && !isSelected("vocals");
        if (context.audio && usingGpu && (context.audio->pending() || removeVocalsBeforeRhythm))
        {
            const auto first = std::find_if(kStemNames.begin(), kStemNames.end(), isSelected);
            if (first == kStemNames.end())
                throw StemSeparationError(StemFailureCode::Invalid, "No stem selected.");
            const bool vocals = haveVocalPack && vocalSessionFile != juce::File();
            const bool rhythm = !vocals && useRhythmPack && !isSelected("vocals");
            const auto name = vocals ? juce::String("vocals") : rhythm ? juce::String("rhythm")
                                                                       : "htdemucs-" + juce::String(*first);
            const auto file = vocals ? vocalSessionFile : rhythm ? request.rhythmModelFile
                                                                 : modelFileFor(request.modelDir, *first);
            const StemModelStateFn loading = [&](StemModelState state, const juce::String& gpu)
            {
                if (state == StemModelState::Ready) return;
                const auto* purpose = internalVocals ? "vocal-removal" :
                                      rhythm && isSelected("drums") && isSelected("bass") ? "drums+bass" : *first;
                StemProgress progress{"load-model", 0.0, modelDetail(state, purpose)};
                progress.gpuProvider = gpu;
                report(progress);
            };
            sessions.prepareFirst({request.jobId, name, file, 0, shouldCancel, loading, vocals || rhythm},
                                  rhythm ? 2 : 1);
            preparing.gpuProvider = sessions.gpuProvider();
            usingGpu = preparing.gpuProvider.isNotEmpty();
            preparing.detail = usingGpu ? "gpu" : "cpu";
            report(preparing);
            if (usingGpu && useRhythmPack && vocals) sessions.stageRhythm(request.jobId, request.rhythmModelFile);
        }
        auto input = context.audio ? context.audio->take() : readStemAudio(request, request.sourceFile, shouldCancel);
        const auto padding = input.padding;
        auto mixture = std::move(input.mixture);
        const int numSamples = mixture.getNumSamples();
        const auto sampleCount = "samples=" + juce::String(numSamples);

        Normalisation norm;
        if (needsNormalisedMix)
        {
            const StemStepTimer normalise(request.jobId, "normalise", sampleCount);
            norm = computeNormalisation(mixture);
            for (int ch = 0; ch < kModelChannels; ++ch)
            {
                float* d = mixture.getWritePointer(ch);
                for (int i = 0; i < numSamples; ++i)
                    d[i] = (d[i] - norm.mean) / norm.std;
            }
            normalise.finish();
        }

        std::vector<float> window;
        const double overlap = std::clamp(request.overlap, 0.0, kMaxOverlap);
        const int stride = std::max(1, static_cast<int>(kSegmentSamples * (1.0 - overlap)));

        const auto plan = makeStemProgressPlan(request, numSamples, stride, overlap, haveVocalPack, haveRhythmPack,
                                               sessions.progressTimings(), usingGpu);
        std::array<double, kStemNames.size()> cleanupMs{};
        const auto& rhythmBand = plan.bands[isSelected("drums") ? 1 : 2];
        bool rhythmDone = false;
        std::atomic<int> vocalPercent{-1};
        StemProgress progress{"prepare", plan.bands.front().base, "", 0, plan.chunks};
        progress.gpuProvider = preparing.gpuProvider;
        const auto onProgress = [&](const char* stage, double percent, const char* detail)
        {
            if (rhythmDone && rhythmBand.overlapsVocals)
            {
                progress.vocalCleanupPercent = vocalPercent.load();
                percent = rhythmBand.percentAfterRhythm(percent, progress.vocalCleanupPercent);
            }
            progress.stage = stage;
            progress.percent = percent;
            progress.detail = detail;
            report(progress);
        };
        report(progress);

        StemSeparationResult result;
        const auto memInfo = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

        // Residual-into-other mixture consistency: htdemucs-ft is a bag of four
        // INDEPENDENT specialists, so the stems don't reconstruct the mixture and
        // leave a residual of unclaimed signal. When the user is extracting all
        // four sources, synthesise `other` as the exact residual
        // mixture - (vocals + drums + bass) instead of running the other
        // specialist: this folds every unclaimed component back into the catch-all
        // stem (the full residual) and skips one model run. kStemNames lists
        // `other` last, so the three extracted sources are always summed first.
        // This is also what lets a fully pack-covered run need no htdemucs at all.
        const bool mixtureConsistency = allFourSelected;
        juce::AudioBuffer<float> extractedSum;
        if (mixtureConsistency)
        {
            extractedSum.setSize(kModelChannels, numSamples);
            extractedSum.clear();
        }

        // Rhythm pack (4-stem BS-RoFormer) produces drums AND bass from a single
        // model run, so run it lazily on the first of the two and cache both; the
        // second stem is then served from the cache without a second inference.
        BsRoformerRhythmStems rhythmStems;

        juce::AudioBuffer<float> rawMix;
        if (shouldBuildRawStemMixture(haveVocalPack, isSelected("vocals"), useRhythmPack))
        {
            const StemStepTimer rawMixture(request.jobId, "raw-mixture", sampleCount);
            rawMix = prepareRawStemMixture(mixture, needsNormalisedMix, norm.mean, norm.std);
            rawMixture.finish();
        }

        // Only rhythm still needs rawMix after vocal inference. The residual uses mixture.
        const auto subtractVocals = [&](const juce::AudioBuffer<float>& vocal)
        {
            for (int ch = 0; ch < kModelChannels; ++ch)
                juce::FloatVectorOperations::subtract(rawMix.getWritePointer(ch), vocal.getReadPointer(ch), numSamples);
        };

        // Keep the files alive until the vocal worker joins, including on failure.
        StemWavOutputs outputs;
        const PeaksCache peaks;
        const auto finishStem = [&](const StemResultFile& file)
        {
            throwIfStemCancelled(shouldCancel);
            const StemStepTimer timer(request.jobId, "publish", "stem=" + file.stem + " files=1");
            outputs.publish(file, shouldCancel, [&](const StemResultFile& published)
            {
                onStemReady(result.stems.emplace_back(published));
            }, &peaks);
            timer.finish();
        };
        // Only the job thread reports progress and publishes files.
        PendingStemVocalCleanup vocalCleanup(shouldCancel, finishStem);
        const auto checkCancellation = [&] { throwIfStemCancelled(shouldCancel); };
        const auto finishRhythm = [&]
        {
            vocalCleanup.publishIfReady(true, [&]
            {
                if (vocalPercent.load() != progress.vocalCleanupPercent || juce::String(progress.detail) != "vocals")
                    onProgress("cleanup", plan.bands.back().base, "vocals");
            });
        };

        for (size_t s = 0; s < kStemNames.size(); ++s)
        {
            const auto* stem = kStemNames[s];
            if (! isSelected(stem)) continue;
            throwIfStemCancelled(shouldCancel);
            if (juce::String(stem) == "other") finishRhythm();
            const auto& band = plan.bands[s];
            const double stemBase = band.base;
            const double stemSpan = band.separation + band.cleanup;
            // One rhythm pass feeds both rows; cleanup is still per stem.
            const char* stemDetail =
                (plan.chunks.sharedRhythm &&
                 (juce::String(stem) == "drums" || juce::String(stem) == "bass"))
                    ? "drums+bass"
                    : stem;
            const char* sepDetail = band.vocalLead > 0 ? "vocal-removal" : stemDetail;
            const int before = progress.completedChunks;
            const auto chunkProgress = [&](int done)
            {
                progress.completedChunks = before + done;
                const double percent = band.percentAtChunk(done, progress.vocalCleanupPercent);
                const bool finished = done == band.chunks;
                const bool waitingForVocals = finished && band.overlapsVocals && progress.vocalCleanupPercent < 100;
                onProgress(finished ? "cleanup" : "separate", percent, waitingForVocals ? "vocals" : sepDetail);
            };
            const auto modelState = [&](StemModelState state, const juce::String& gpuProvider)
            {
                progress.gpuProvider = gpuProvider;
                onProgress(state == StemModelState::Ready ? "separate" : "load-model", progress.percent,
                           modelDetail(state, sepDetail));
            };
            if (band.chunks > 0) chunkProgress(0);
            const auto stemCounts = "stem=" + juce::String(stem) + " " + sampleCount;
            const StemStepTimer separation(request.jobId, "separate", stemCounts +
                " plannedChunks=" + juce::String(band.chunks) + " vocalLead=" + juce::String(band.vocalLead));

            const double cleanupSpan = band.cleanup;
            const double sepSpan = band.separation;
            const double cleanupBase = stemBase + sepSpan;

            const bool synthesiseResidual = mixtureConsistency && juce::String(stem) == "other";

            juce::AudioBuffer<float> stemBuffer;
            if (synthesiseResidual)
            {
                // Other is last and finishRhythm has joined the vocal worker.
                stemBuffer = makeStemResidual(mixture, extractedSum, norm.mean, norm.std);
                onProgress("cleanup", cleanupBase, stem);
            }
            else
            {
                const bool useRoformerVocals = juce::String(stem) == "vocals" && haveVocalPack;
                if (useRoformerVocals)
                {
                    // Mel-Band RoFormer vocal pack: separate from the RAW (denormalised)
                    // mixture in its own peak-normalised domain; it returns the vocal at
                    // the mixture's level, so no further denormalisation is needed.
                    silverdaw::log::info("stems", "vocals via Mel-Band RoFormer pack");
                    stemBuffer = roformerVocals.separate(
                        request.roformerModelFile, rawMix, sessions, overlap,
                        [&](double f) { chunkProgress(juce::roundToInt(f * band.chunks)); },
                        shouldCancel, modelState, request.jobId);

                    // Subtract the unprocessed estimate before handing it to cleanup.
                    if (removeVocalsBeforeRhythm)
                        subtractVocals(stemBuffer);
                    else
                        rawMix = {};
                }
                else if (useRhythmPack && (juce::String(stem) == "drums" ||
                                           juce::String(stem) == "bass"))
                {
                    // 4-stem BS-RoFormer rhythm pack: one model run yields drums +
                    // bass at the mixture's level (no further denormalisation needed);
                    // both stems are cached. When the vocal pack is also active the
                    // pack is fed `mixture - vocal` so vocal energy can't bleed into
                    // drums / bass (cascaded separation).
                    if (! rhythmDone)
                    {
                        if (removeVocalsBeforeRhythm)
                        {
                            if (internalVocals)
                            {
                                silverdaw::log::info("stems",
                                    "pre-removing vocals for rhythm (internal vocal pass)");
                                const auto vocalForRemoval = roformerVocals.separate(
                                    request.roformerModelFile, rawMix, sessions, overlap,
                                    [&](double f) { chunkProgress(juce::roundToInt(f * band.vocalLead)); },
                                    shouldCancel, modelState, request.jobId);
                                subtractVocals(vocalForRemoval);
                                sepDetail = stemDetail;
                                chunkProgress(band.vocalLead);
                            }
                            silverdaw::log::info("stems",
                                "drums/bass via BS-RoFormer rhythm pack (vocal-removed input)");
                        }
                        else
                        {
                            silverdaw::log::info("stems", "drums/bass via BS-RoFormer rhythm pack");
                        }

                        rhythmStems = runStemRhythmWithVocalOverlap(
                            roformerRhythm, request, rawMix, sessions, overlap, vocalCleanup,
                            {
                                [&](double fraction)
                                {
                                    chunkProgress(band.vocalLead + juce::roundToInt(
                                        fraction * (band.chunks - band.vocalLead)));
                                },
                                modelState,
                                vocalCleanup.cancellation(),
                                [&]
                                {
                                    const int percent = vocalPercent.load();
                                    if (percent == progress.vocalCleanupPercent) return;
                                    progress.vocalCleanupPercent = percent;
                                    progress.percent = band.percentAtChunk(progress.completedChunks - before, percent);
                                    report(progress);
                                }
                            });
                        rawMix = {};
                        rhythmDone = true;
                    }
                    stemBuffer = std::move(juce::String(stem) == "drums" ? rhythmStems.drums : rhythmStems.bass);
                }
                else
                {
                    // Vocals get test-time augmentation (shifts) in "best" quality;
                    // every other specialist runs single-pass (shifts=1).
                    const int stemShifts = juce::String(stem) == "vocals" ? std::max(1, request.shifts) : 1;
                    if (window.empty()) window = makeTransitionWindow(kSegmentSamples);
                    stemBuffer = separateOneStem(request, stem, mixture, numSamples, window,
                                                 stride, stemShifts, memInfo, band.chunks, chunkProgress,
                                                 shouldCancel, modelState);

                    // Undo the per-track normalisation applied before inference.
                    for (int ch = 0; ch < kModelChannels; ++ch)
                    {
                        float* d = stemBuffer.getWritePointer(ch);
                        for (int i = 0; i < numSamples; ++i)
                            d[i] = d[i] * norm.std + norm.mean;
                    }
                }

                // Accumulate the extracted (denormalised) sources so `other` can be
                // built as the residual once the three specialists have run.
                if (mixtureConsistency)
                {
                    for (int ch = 0; ch < kModelChannels; ++ch)
                    {
                        const float* src = stemBuffer.getReadPointer(ch);
                        float* acc = extractedSum.getWritePointer(ch);
                        for (int i = 0; i < numSamples; ++i)
                            acc[i] += src[i];
                    }
                }
            }
            separation.finish("chunks=" + juce::String(progress.completedChunks - before));

            throwIfStemCancelled(shouldCancel);
            const auto outFile = request.outputDir.getChildFile(stemFileName(request, stem));
            const auto tempFile = outputs.stage(outFile);
            const StemResultFile resultFile{
                juce::String(stem), outFile, kModelSampleRate,
                static_cast<double>(numSamples) * 1000.0 / kModelSampleRate, kModelChannels};
            const bool overlapVocalCleanup =
                juce::String(stem) == "vocals" && haveVocalPack && useRhythmPack &&
                (request.vocalEnhance.enabled || request.dereverb.enabled);
            if (overlapVocalCleanup)
            {
                onProgress("cleanup", cleanupBase, stem);
                auto vocal = std::move(stemBuffer);
                const auto& requestSnapshot = request;
                vocalCleanup.start(
                    [vocal = std::move(vocal), &mixture, &vocalPercent, &cleanupMs, requestSnapshot, resultFile,
                     tempFile, padding, stemCounts, denoiseWorkers, mixtureMean = norm.mean,
                     mixtureStd = norm.std](const StemCancelFn& cancel) mutable
                    {
                        const StemStepTimer cleanup(requestSnapshot.jobId, "cleanup", stemCounts);
                        processStemVocalCleanup(
                            vocal, mixture, mixtureMean, mixtureStd, requestSnapshot, true, [&](double fraction)
                            { vocalPercent.store(static_cast<int>(100 * fraction)); }, cancel, denoiseWorkers);
                        cleanupMs[0] = cleanup.finish();
                        const StemStepTimer write(requestSnapshot.jobId, "write-wav", stemCounts);
                        padding.clearFrom(vocal);
                        writeStemWav(tempFile, vocal, cancel);
                        write.finish();
                        return resultFile;
                    });
                continue;
            }
            const StemStepTimer cleanup(request.jobId, "cleanup", stemCounts +
                (band.cleanup > 0 ? " enabled=1" : " enabled=0"));
            // Optional vocal cleanup. Applied only to the vocals stem and only
            // after the (unprocessed) vocal has been folded into `extractedSum`,
            // so the `other` residual stays mixture-consistent. RNNoise removes
            // broadband noise/separation artefacts; the high-pass + expander
            // stage then pushes down residual sub-bass and inter-phrase bleed.
            if (juce::String(stem) == "vocals"
                && (request.vocalEnhance.enabled || request.dereverb.enabled))
            {
                const bool vocalFromRoformer = haveVocalPack;
                onProgress("cleanup", cleanupBase, stem);
                processStemVocalCleanup(
                    stemBuffer, mixture, norm.mean, norm.std, request, vocalFromRoformer,
                    [&](double fraction)
                    {
                        progress.vocalCleanupPercent = static_cast<int>(100 * fraction);
                        onProgress(
                            "cleanup", cleanupBase + cleanupSpan * fraction, stem);
                    },
                    shouldCancel, denoiseWorkers);
            }
            // Optional drum cleanup. Same contract: drums only, applied after the
            // raw drum buffer has been folded into the residual sum.
            if (request.drumEnhance.enabled && juce::String(stem) == "drums")
            {
                // Gentled when the drums came from the RoFormer rhythm pack.
                auto drumOpts = request.drumEnhance;
                drumOpts.cleanModel = useRhythmPack;
                silverdaw::log::info("stems",
                                     juce::String("applied drum cleanup strength=")
                                         + drumEnhanceStrengthToString(request.drumEnhance.strength)
                                         + (drumOpts.cleanModel ? " (clean-model)" : ""));
                onProgress("cleanup", cleanupBase, stem);
                DrumEnhancer::process(stemBuffer, kModelSampleRate, drumOpts, checkCancellation);
                onProgress("cleanup", stemBase + stemSpan, stem);
            }
            // Optional bass cleanup. Same contract: bass only, applied after the
            // raw bass buffer has been folded into the residual sum.
            if (request.bassEnhance.enabled && juce::String(stem) == "bass")
            {
                // Gentled when the bass came from the RoFormer rhythm pack.
                auto bassOpts = request.bassEnhance;
                bassOpts.cleanModel = useRhythmPack;
                silverdaw::log::info("stems",
                                     juce::String("applied bass cleanup strength=")
                                         + bassEnhanceStrengthToString(request.bassEnhance.strength)
                                         + (bassOpts.cleanModel ? " (clean-model)" : ""));
                onProgress("cleanup", cleanupBase, stem);
                BassEnhancer::process(stemBuffer, kModelSampleRate, bassOpts, checkCancellation);
                onProgress("cleanup", stemBase + stemSpan, stem);
            }
            // Optional residual cleanup. Applied to the synthesised `other` stem
            // only, just before it is written (nothing downstream depends on it).
            if (request.otherEnhance.enabled && juce::String(stem) == "other")
            {
                // The residual is clean when built from a full RoFormer hybrid
                // (clean vocals + rhythm), so gentle the widener / spectral pass.
                auto otherOpts = request.otherEnhance;
                otherOpts.cleanModel = mixtureConsistency && haveVocalPack && haveRhythmPack;
                silverdaw::log::info("stems",
                                     juce::String("applied other cleanup strength=")
                                         + otherEnhanceStrengthToString(request.otherEnhance.strength)
                                         + (otherOpts.cleanModel ? " (clean-model)" : ""));
                onProgress("cleanup", cleanupBase, stem);
                int lastPercent = 0;
                OtherEnhancer::process(stemBuffer, kModelSampleRate, otherOpts, [&](double fraction)
                {
                    throwIfStemCancelled(shouldCancel);
                    const int percent = static_cast<int>(100 * fraction);
                    if (percent <= lastPercent) return;
                    lastPercent = percent;
                    onProgress("cleanup", cleanupBase + cleanupSpan * fraction, stem);
                });
                onProgress("cleanup", stemBase + stemSpan, stem);
            }
            const auto elapsedMs = cleanup.finish();
            if (band.cleanup > 0) cleanupMs[s] = elapsedMs;
            onProgress("cleanup", stemBase + stemSpan, "save");
            const StemStepTimer write(request.jobId, "write-wav", stemCounts);
            padding.clearFrom(stemBuffer);
            writeStemWav(tempFile, stemBuffer, shouldCancel);
            write.finish();
            vocalCleanup.publishAfterVocals(resultFile);
        }

        finishRhythm();
        sessions.progressTimings().recordCleanup(usingGpu, request, numSamples, cleanupMs);
        onProgress("write", 100.0, "");
        sessions.keepWarm();
        completed = true;
        return result;
    }

  private:
    // Run one specialist model over a track and reconstruct its source via
    // weighted overlap-add. When `shifts > 1` (vocals, "best" quality) the model
    // is also run on a few small leading-zero time-shifts of the input and the
    // realigned outputs are averaged — the demucs `shifts` trick, which cancels
    // the translation-variance phase/edge artefacts on the stem. `shifts = 1` is
    // the plain single pass. Input mixture is already normalised.
    juce::AudioBuffer<float> separateOneStem(const StemSeparationRequest& request, const char* stem,
                                             const juce::AudioBuffer<float>& mixture, int numSamples,
                                             const std::vector<float>& window, int stride, int shifts,
                                             const Ort::MemoryInfo& memInfo, int totalChunks,
                                             const std::function<void(int)>& chunkProgress,
                                             const StemCancelFn& shouldCancel,
                                             const StemModelStateFn& onModelState)
    {
        const StemModelPass pass{request.jobId, "htdemucs-" + juce::String(stem), modelFileFor(request.modelDir, stem),
                                 totalChunks, shouldCancel, onModelState, false};

        const int sourceIndex = sourceIndexForStem(stem);

        // Reusable input tensor over a fixed-length, zero-padded window in
        // [ch0 samples..., ch1 samples...] layout.
        std::vector<float> inputData(static_cast<size_t>(kModelChannels) * kSegmentSamples, 0.0f);
        const std::array<int64_t, 3> inputShape{1, kModelChannels, kSegmentSamples};
        auto inputTensor = Ort::Value::CreateTensor<float>(
            memInfo, inputData.data(), inputData.size(), inputShape.data(), inputShape.size());

        // Reusable output buffer for the model's [1, sources, channels, segment]
        // tensor, bound once so ORT writes in place instead of allocating a fresh
        // ~21 MB output on every window. A shape mismatch surfaces as an
        // Ort::Exception from Run() and is reported as an inference failure.
        constexpr int kModelSources = 4;
        std::vector<float> outputData(static_cast<size_t>(kModelSources) *
                                      static_cast<size_t>(kModelChannels) * kSegmentSamples);
        const std::array<int64_t, 4> outputShape{1, kModelSources, kModelChannels, kSegmentSamples};
        auto outputTensor = Ort::Value::CreateTensor<float>(
            memInfo, outputData.data(), outputData.size(), outputShape.data(), outputShape.size());

        // Offsets of source `sourceIndex`, channels 0/1 in the contiguous
        // [1, sources, channels, segment] output tensor.
        const auto channelStride = static_cast<size_t>(kSegmentSamples);
        const auto sourceStride = static_cast<size_t>(kModelChannels) * channelStride;
        const float* outLeft = outputData.data() + static_cast<size_t>(sourceIndex) * sourceStride;
        const float* outRight = outLeft + channelStride;

        // Deterministic shift offsets (always includes 0). Up to 0.5 s, matching
        // demucs' max_shift; for shifts=1 this is just {0} (single pass).
        const auto shiftOffsets = shiftOffsetsFor(shifts, kModelSampleRate / 2);

        // Final per-shift-averaged accumulators for the un-shifted output.
        std::vector<float> finalLeft(static_cast<size_t>(numSamples), 0.0f);
        std::vector<float> finalRight(static_cast<size_t>(numSamples), 0.0f);

        int windowsDone = 0;

        for (int sh : shiftOffsets)
        {
            // The shifted signal has `sh` leading zeros, so content[idx] =
            // mixture[idx - sh] for idx >= sh, and the timeline is `sh` longer.
            const int effLen = numSamples + sh;
            std::vector<float> accLeft(static_cast<size_t>(effLen), 0.0f);
            std::vector<float> accRight(static_cast<size_t>(effLen), 0.0f);
            std::vector<float> weightSum(static_cast<size_t>(effLen), 0.0f);

            for (int start = 0; start < effLen; start += stride)
            {
                throwIfStemCancelled(shouldCancel);
                const int valid = std::min(kSegmentSamples, effLen - start);

                // Real (non-zero) content within this window is [contentBegin,
                // contentEnd) in shifted-timeline coords. Anything outside (the
                // leading zero-pad or the final partial tail) stays silent.
                const int contentBegin = std::max(start, sh);
                const int contentEnd = start + valid;
                const int contentLen = std::max(0, contentEnd - contentBegin);
                if (contentLen < kSegmentSamples) std::fill(inputData.begin(), inputData.end(), 0.0f);
                for (int ch = 0; ch < kModelChannels; ++ch)
                {
                    if (contentLen <= 0) continue;
                    const float* src = mixture.getReadPointer(ch) + (contentBegin - sh);
                    std::copy_n(src, contentLen,
                                inputData.begin()
                                    + static_cast<std::ptrdiff_t>(
                                        static_cast<size_t>(ch) * kSegmentSamples
                                        + static_cast<size_t>(contentBegin - start)));
                }

                sessions.run(pass, windowsDone + 1, &inputTensor, &outputTensor, 1);

                for (int i = 0; i < valid; ++i)
                {
                    const float wgt = window[static_cast<size_t>(i)];
                    const size_t pos = static_cast<size_t>(start + i);
                    accLeft[pos] += wgt * outLeft[i];
                    accRight[pos] += wgt * outRight[i];
                    weightSum[pos] += wgt;
                }

                chunkProgress(++windowsDone);
            }

            // Normalise this shift's overlap-add and fold it into the average,
            // dropping the `sh` leading-zero samples to realign with the output.
            for (int i = 0; i < numSamples; ++i)
            {
                const size_t pos = static_cast<size_t>(i + sh);
                const float denom = weightSum[pos];
                const float inv = denom > 0.0f ? 1.0f / denom : 0.0f;
                finalLeft[static_cast<size_t>(i)] += accLeft[pos] * inv;
                finalRight[static_cast<size_t>(i)] += accRight[pos] * inv;
            }
        }

        const float shiftNorm = 1.0f / static_cast<float>(std::max<size_t>(1, shiftOffsets.size()));
        juce::AudioBuffer<float> stemBuffer(kModelChannels, numSamples);
        float* left = stemBuffer.getWritePointer(0);
        float* right = stemBuffer.getWritePointer(1);
        for (int i = 0; i < numSamples; ++i)
        {
            left[i] = finalLeft[static_cast<size_t>(i)] * shiftNorm;
            right[i] = finalRight[static_cast<size_t>(i)] * shiftNorm;
        }
        return stemBuffer;
    }

    StemOnnxSessions sessions;
    MelRoformerVocals roformerVocals;
    BsRoformerRhythm roformerRhythm;
};

} // namespace

std::unique_ptr<StemSeparator> makeOnnxStemSeparator()
{
    return std::make_unique<OnnxStemSeparator>();
}

} // namespace silverdaw
