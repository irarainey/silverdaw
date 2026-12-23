#include "StemVocalCleanup.h"

#include "Dereverberator.h"
#include "Log.h"
#include "StemStepTimer.h"
#include "VocalDebleeder.h"
#include "VocalRestorer.h"

namespace silverdaw
{
namespace
{
constexpr int kStemSampleRate = 44100;
} // namespace

void processStemVocalCleanup(juce::AudioBuffer<float>& vocal, const juce::AudioBuffer<float>& normalisedMixture,
                             float mixtureMean, float mixtureStandardDeviation, const StemSeparationRequest& request,
                             bool vocalFromRoformer, const StemVocalCleanupProgressFn& onProgress,
                             const StemCancelFn& shouldCancel, int denoiseWorkers)
{
    const enhancer_dsp::Checkpoint checkpoint = [&] { throwIfStemCancelled(shouldCancel); };
    const auto report = [&](double fraction)
    {
        checkpoint();
        if (onProgress)
            onProgress(fraction);
    };
    report(0.0);
    const auto counts = "stem=vocals samples=" + juce::String(vocal.getNumSamples());

    const double dereverbBand =
        request.dereverb.enabled ? (request.vocalEnhance.enabled ? 0.45 : 0.90) : 0.0;
    // Without restoration the final enhancer is only a short pass after denoising.
    const double denoiseBand = request.dereverb.enabled ? 0.90 - dereverbBand : 0.99;

    if (request.vocalEnhance.enabled && ! vocalFromRoformer)
    {
        const StemStepTimer debleed(request.jobId, "debleed", counts);
        juce::AudioBuffer<float> instrumental(vocal.getNumChannels(), vocal.getNumSamples());
        for (int channel = 0; channel < vocal.getNumChannels(); ++channel)
        {
            const float* mix = normalisedMixture.getReadPointer(channel);
            const float* vocalSamples = vocal.getReadPointer(channel);
            float* output = instrumental.getWritePointer(channel);
            for (int sample = 0; sample < vocal.getNumSamples(); ++sample)
            {
                if (sample % enhancer_dsp::kCheckpointFrames == 0)
                    checkpoint();
                output[sample] =
                    (mix[sample] * mixtureStandardDeviation + mixtureMean) - vocalSamples[sample];
            }
        }
        VocalDebleeder::process(vocal, instrumental, kStemSampleRate, request.vocalEnhance.strength, checkpoint);
        debleed.finish();
        throwIfStemCancelled(shouldCancel);
    }

    float vocalReferenceLevel = 0.0f;
    if (request.dereverb.enabled)
    {
        const StemStepTimer dereverb(request.jobId, "dereverb", counts);
        vocalReferenceLevel = VocalRestorer::activeLoudness(vocal, kStemSampleRate, checkpoint);
        silverdaw::log::info("stems",
                             juce::String("applied vocal dereverb strength=")
                                 + dereverbStrengthToString(request.dereverb.strength));
        Dereverberator::process(
            vocal, kStemSampleRate, request.dereverb.strength,
            [&](double fraction) { report(dereverbBand * fraction); }, checkpoint);
        dereverb.finish();
    }

    if (request.vocalEnhance.enabled)
    {
        auto vocalOptions = request.vocalEnhance;
        vocalOptions.cleanModel = vocalFromRoformer;
        const float wet =
            vocalDenoiseWetFor(request.vocalEnhance.strength, vocalFromRoformer);
        silverdaw::log::info(
            "stems",
            juce::String("applied vocal cleanup strength=")
                + vocalEnhanceStrengthToString(request.vocalEnhance.strength)
                + (vocalFromRoformer ? " (clean-model: de-bleed skipped)" : "")
                + " denoiseWet=" + juce::String(wet, 2));
        const StemStepTimer denoise(request.jobId, "denoise", counts + " workers=" + juce::String(denoiseWorkers));
        VocalDenoiser::process(
            vocal, kStemSampleRate, wet, [&](double fraction) { report(dereverbBand + denoiseBand * fraction); },
            checkpoint, denoiseWorkers);
        denoise.finish();
        const StemStepTimer enhance(request.jobId, "enhance", counts);
        VocalEnhancer::process(vocal, kStemSampleRate, vocalOptions, checkpoint);
        enhance.finish();
        throwIfStemCancelled(shouldCancel);
    }

    if (request.dereverb.enabled)
    {
        const StemStepTimer restoreTimer(request.jobId, "restore", counts);
        const auto restore =
            VocalRestorer::process(vocal, kStemSampleRate, request.dereverb.strength, vocalReferenceLevel, checkpoint);
        restoreTimer.finish();
        silverdaw::log::info(
            "stems",
            juce::String("applied vocal restore ref=")
                + juce::String(restore.referenceLevel, 4)
                + " proc=" + juce::String(restore.processedLevel, 4)
                + " makeup=" + juce::String(restore.makeupDb, 2) + "dB"
                + (restore.clamped ? " (clamped)" : ""));
    }
    report(1.0);
}

} // namespace silverdaw
