#include "MelRoformerVocals.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <vector>

#include <onnxruntime_cxx_api.h>

#include "MelRoformerSpectral.h"
#include "RoformerPipeline.h"
#include "StemAudioPreparation.h"
#include "StemOnnxSessions.h"

namespace silverdaw
{
MelRoformerVocals::MelRoformerVocals() : spectral(std::make_unique<MelRoformerSpectral>()) {}
MelRoformerVocals::~MelRoformerVocals() = default;

juce::AudioBuffer<float> MelRoformerVocals::separate(
    const juce::File& modelFile, const juce::AudioBuffer<float>& mixture, StemOnnxSessions& sessions,
    double overlap, const std::function<void(double)>& onProgress,
    const std::function<bool()>& shouldCancel,
    const StemModelStateFn& onModelState,
    const juce::String& performanceJobId)
{
    using Spec = MelRoformerSpectral;
    const int numSamples = mixture.getNumSamples();
    juce::AudioBuffer<float> vocals(Spec::kChannels, numSamples);
    vocals.clear();
    if (numSamples <= 0) return vocals;

    using Clock = std::chrono::steady_clock;
    const auto elapsedMs = [](Clock::time_point started)
    {
        return std::chrono::duration<double, std::milli>(Clock::now() - started).count();
    };
    RoformerPerformance performance;
    const auto setupStarted = Clock::now();

    const auto memInfo = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

    // Peak-normalise the whole mixture to 0.9 (the model's expected input scale);
    // the vocal is rescaled back at the end so it sits at the mixture's level.
    float peak = 0.0f;
    for (int ch = 0; ch < Spec::kChannels && ch < mixture.getNumChannels(); ++ch)
        peak = std::max(peak, mixture.getMagnitude(ch, 0, numSamples));
    const float scale = peak > 1.0e-9f ? 0.9f / peak : 1.0f;

    struct Slot
    {
        std::vector<float> stft = std::vector<float>(MelRoformerSpectral::kTensorFloats);
        std::vector<float> masks = std::vector<float>(MelRoformerSpectral::kTensorFloats);
    };
    std::vector<float> chunk(static_cast<size_t>(Spec::kChunkFloats));
    std::vector<float> sep(static_cast<size_t>(Spec::kChunkFloats));
    // Accumulate into the output with one shared weight per stereo frame.
    std::vector<float> counter(static_cast<size_t>(numSamples), 0.0f);

    // Hamming chunk-recombination window (reference host uses Hamming here, Hann
    // for the inner STFT overlap-add — both reproduced exactly).
    std::vector<float> hwin(static_cast<size_t>(Spec::kChunkSamples));
    for (int i = 0; i < Spec::kChunkSamples; ++i)
        hwin[static_cast<size_t>(i)] =
            0.54f - 0.46f * std::cos(2.0f * juce::MathConstants<float>::pi * static_cast<float>(i) /
                                     static_cast<float>(Spec::kChunkSamples));

    const std::array<int64_t, 4> shape{1, Spec::kPackedBins, Spec::kFrames, 2};
    const auto starts = roformerChunkStarts(numSamples, Spec::kChunkSamples, overlap);
    const StemModelPass pass{performanceJobId, "vocals", modelFile, static_cast<int>(starts.size()),
                             shouldCancel, onModelState, true};
    const int clen = std::min(numSamples, Spec::kChunkSamples);
    performance.setupMs = elapsedMs(setupStarted);

    const auto prepare = [&](Slot& slot, int cstart)
    {
        const auto hostPrepareStarted = Clock::now();
        prepareRoformerChunk(mixture, cstart, scale, chunk);
        spectral->analyze(chunk.data(), slot.stft.data());
        performance.hostPrepareMs += elapsedMs(hostPrepareStarted);
    };
    const auto infer = [&](Slot& slot, int index)
    {
        auto input = Ort::Value::CreateTensor<float>(memInfo, slot.stft.data(), slot.stft.size(), shape.data(), shape.size());
        auto output = Ort::Value::CreateTensor<float>(memInfo, slot.masks.data(), slot.masks.size(), shape.data(), shape.size());
        return sessions.run(pass, index, &input, &output, 1);
    };
    const auto synthesize = [&](Slot& slot, int cstart)
    {
        const auto synthesisStarted = Clock::now();
        spectral->synthesize(slot.stft.data(), slot.masks.data(), sep.data());
        performance.synthesisMs += elapsedMs(synthesisStarted);

        const auto overlapAddStarted = Clock::now();
        for (int ch = 0; ch < Spec::kChannels; ++ch)
        {
            const float* s = sep.data() + static_cast<size_t>(ch) * Spec::kChunkSamples;
            float* t = vocals.getWritePointer(ch, cstart);
            for (int i = 0; i < clen; ++i)
                t[i] += s[i] * hwin[static_cast<size_t>(i)];
        }
        // Channel-independent recombination weight — accumulate once (mono).
        {
            float* c = counter.data() + cstart;
            for (int i = 0; i < clen; ++i) c[i] += hwin[static_cast<size_t>(i)];
        }
        performance.overlapAddMs += elapsedMs(overlapAddStarted);
    };
    runRoformerChunks<Slot>(starts, sessions.canOverlapSpectralWork(), performance, shouldCancel, onProgress,
                            prepare, infer, synthesize);

    // Finalise the chunk overlap-add and restore the mixture level so the vocal
    // is residual-consistent with the (unnormalised) drums/bass/other.
    const auto finaliseStarted = Clock::now();
    const float inv = scale > 0.0f ? 1.0f / scale : 1.0f;
    for (int ch = 0; ch < Spec::kChannels; ++ch)
    {
        float* out = vocals.getWritePointer(ch);
        for (int i = 0; i < numSamples; ++i)
            out[i] = (out[i] / std::max(counter[static_cast<size_t>(i)], 1.0e-10f)) * inv;
    }
    performance.finaliseMs = elapsedMs(finaliseStarted);
    sessions.finishPass(pass, performance);
    if (onProgress) onProgress(1.0);
    return vocals;
}

} // namespace silverdaw
