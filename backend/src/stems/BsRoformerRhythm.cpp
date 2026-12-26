#include "BsRoformerRhythm.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <vector>

#include <onnxruntime_cxx_api.h>

#include "BsRoformerSpectral.h"
#include "RoformerPerformance.h"
#include "StemAudioPreparation.h"
#include "StemOnnxSessions.h"

namespace silverdaw
{
namespace
{
using Spec = BsRoformerSpectral;
} // namespace

struct BsRoformerRhythm::Impl
{
    BsRoformerSpectral spectral;

    BsRoformerRhythmStems run(const juce::File& modelFile, const juce::AudioBuffer<float>& mixture,
                              StemOnnxSessions& sessions, double overlap,
                              const std::function<void(double)>& onProgress,
                              const StemModelStateFn& onModelState,
                              const std::function<bool()>& shouldCancel,
                              const juce::String& performanceJobId, RhythmSelection selection)
    {
        using Clock = std::chrono::steady_clock;
        const auto elapsedMs = [](Clock::time_point started)
        {
            return std::chrono::duration<double, std::milli>(Clock::now() - started).count();
        };
        RoformerPerformance performance;
        const auto setupStarted = Clock::now();

        const auto memInfo = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);

        const int numSamples = mixture.getNumSamples();
        BsRoformerRhythmStems out;
        const auto prepareOutput = [numSamples](juce::AudioBuffer<float>& buffer)
        {
            buffer.setSize(Spec::kChannels, numSamples);
            buffer.clear();
        };
        if (selection.drums) prepareOutput(out.drums);
        if (selection.bass) prepareOutput(out.bass);

        std::vector<float> specReal(static_cast<size_t>(Spec::kSpecFloats));
        std::vector<float> specImag(static_cast<size_t>(Spec::kSpecFloats));
        std::vector<float> outReal(static_cast<size_t>(Spec::kOutFloats));
        std::vector<float> outImag(static_cast<size_t>(Spec::kOutFloats));
        std::vector<float> chunk(static_cast<size_t>(Spec::kChunkFloats));
        std::vector<float> sep(static_cast<size_t>(Spec::kChunkFloats));
        // Accumulate directly into the two outputs; the weights are common to both.
        std::vector<float> counter(static_cast<size_t>(numSamples), 0.0f);

        const auto hwin = rhythmOverlapWindow(Spec::kChunkSamples);

        const std::array<int64_t, 4> inShape{1, Spec::kChannels, Spec::kBins, Spec::kFrames};
        const std::array<int64_t, 5> outShape{1, Spec::kNumStems, Spec::kChannels, Spec::kBins,
                                              Spec::kFrames};
        std::array<Ort::Value, 2> inputs{
            Ort::Value::CreateTensor<float>(memInfo, specReal.data(), specReal.size(),
                                            inShape.data(), inShape.size()),
            Ort::Value::CreateTensor<float>(memInfo, specImag.data(), specImag.size(),
                                            inShape.data(), inShape.size())};
        std::array<Ort::Value, 2> outputs{
            Ort::Value::CreateTensor<float>(memInfo, outReal.data(), outReal.size(),
                                            outShape.data(), outShape.size()),
            Ort::Value::CreateTensor<float>(memInfo, outImag.data(), outImag.size(),
                                            outShape.data(), outShape.size())};
        // Alias the normal output buffers so a retry can still use the original four-stem graph.
        auto partShape = outShape;
        partShape[1] = 1;
        std::vector<Ort::Value> parts;
        const auto addPart = [&](int index)
        {
            const auto offset = static_cast<size_t>(index) * Spec::kSpecFloats;
            for (auto* data : {outReal.data(), outImag.data()})
                parts.push_back(Ort::Value::CreateTensor<float>(memInfo, data + offset, Spec::kSpecFloats,
                                                                partShape.data(), partShape.size()));
        };
        if (selection.drums)
            addPart(Spec::kDrumsIndex);
        if (selection.bass)
            addPart(Spec::kBassIndex);
        const StemOutputSlice selected{parts.data(), selection.drums ? 0 : inputs.size(), parts.size()};
        const auto starts = roformerChunkStarts(numSamples, Spec::kChunkSamples, overlap);
        const StemModelPass pass{performanceJobId, "rhythm", modelFile, static_cast<int>(starts.size()),
                                 shouldCancel, onModelState, true};
        const int clen = std::min(numSamples, Spec::kChunkSamples);
        performance.setupMs = elapsedMs(setupStarted);

        const auto reconstruct = [&](juce::AudioBuffer<float>& acc, int index, int cstart)
        {
            const auto synthesisStarted = Clock::now();
            const auto offset = static_cast<size_t>(index) * Spec::kSpecFloats;
            spectral.synthesizeStem(outReal.data() + offset, outImag.data() + offset, sep.data());
            performance.synthesisMs += elapsedMs(synthesisStarted);
            const auto overlapAddStarted = Clock::now();
            for (int ch = 0; ch < Spec::kChannels; ++ch)
            {
                const float* s = sep.data() + static_cast<size_t>(ch) * Spec::kChunkSamples;
                float* a = acc.getWritePointer(ch, cstart);
                for (int i = 0; i < clen; ++i)
                    a[i] += s[i] * hwin[static_cast<size_t>(i)];
            }
            performance.overlapAddMs += elapsedMs(overlapAddStarted);
        };

        for (int cstart : starts)
        {
            if (shouldCancel && shouldCancel())
                throw StemSeparationError(StemFailureCode::Cancelled, "Cancelled");

            const auto hostPrepareStarted = Clock::now();
            prepareRoformerChunk(mixture, cstart, 1.0f, chunk);

            spectral.analyze(chunk.data(), specReal.data(), specImag.data());
            performance.hostPrepareMs += elapsedMs(hostPrepareStarted);

            performance.inferenceMs +=
                sessions.run(pass, performance.chunks + 1, inputs.data(), outputs.data(), inputs.size(), selected);

            if (selection.drums)
                reconstruct(out.drums, Spec::kDrumsIndex, cstart);
            if (selection.bass)
                reconstruct(out.bass, Spec::kBassIndex, cstart);

            const auto overlapAddStarted = Clock::now();
            for (int i = 0; i < clen; ++i)
                counter[static_cast<size_t>(cstart + i)] += hwin[static_cast<size_t>(i)];
            performance.overlapAddMs += elapsedMs(overlapAddStarted);

            ++performance.chunks;
            if (onProgress) onProgress(static_cast<double>(performance.chunks) / static_cast<double>(starts.size()));
        }

        const auto finalise = [&](juce::AudioBuffer<float>& dst)
        {
            for (int ch = 0; ch < Spec::kChannels; ++ch)
            {
                float* o = dst.getWritePointer(ch);
                for (int i = 0; i < numSamples; ++i)
                    o[i] /= std::max(counter[static_cast<size_t>(i)], 1.0e-10f);
            }
        };
        const auto finaliseStarted = Clock::now();
        if (selection.drums) finalise(out.drums);
        if (selection.bass) finalise(out.bass);
        performance.finaliseMs = elapsedMs(finaliseStarted);
        sessions.finishPass(pass, performance);
        if (onProgress) onProgress(1.0);
        return out;
    }
};

BsRoformerRhythm::BsRoformerRhythm() : impl(std::make_unique<Impl>()) {}
BsRoformerRhythm::~BsRoformerRhythm() = default;

BsRoformerRhythmStems BsRoformerRhythm::separate(
    const juce::File& modelFile, const juce::AudioBuffer<float>& mixture, StemOnnxSessions& sessions,
    double overlap, const std::function<void(double)>& onProgress,
    const std::function<bool()>& shouldCancel,
    const StemModelStateFn& onModelState,
    const juce::String& performanceJobId, RhythmSelection selection)
{
    if (mixture.getNumSamples() <= 0) return {};
    return impl->run(
        modelFile, mixture, sessions, overlap, onProgress, onModelState, shouldCancel,
        performanceJobId, selection);
}

} // namespace silverdaw
