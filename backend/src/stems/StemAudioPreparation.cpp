#include "StemAudioPreparation.h"
#include "StemAudioFiles.h"

#include <cmath>
#include <limits>
#include <utility>

namespace silverdaw
{

std::vector<int> roformerChunkStarts(int numSamples, int chunkSamples, double overlap)
{
    if (numSamples <= 0 || chunkSamples <= 0) return {};
    const auto step = juce::jmax(1, static_cast<int>(chunkSamples * (1.0 - juce::jlimit(0.0, 0.9, overlap))));
    // Pin one final window to EOF. A short input needs just one zero-padded pass.
    const int last = juce::jmax(0, numSamples - chunkSamples);
    std::vector<int> starts;
    for (int offset = 0; offset < last; offset += step)
        starts.push_back(offset);
    starts.push_back(last);
    return starts;
}

void prepareRoformerChunk(const juce::AudioBuffer<float>& mixture, int start, float scale,
                          std::vector<float>& stereoChunk)
{
    const auto chunkSamples = static_cast<int>(stereoChunk.size() / kModelChannels);
    jassert(chunkSamples > 0 && stereoChunk.size() % kModelChannels == 0);
    jassert(start >= 0 && start < mixture.getNumSamples() && mixture.getNumChannels() > 0);
    const int count = juce::jmin(chunkSamples, mixture.getNumSamples() - start);
    for (int channel = 0; channel < kModelChannels; ++channel)
    {
        const auto* src = mixture.getReadPointer(juce::jmin(channel, mixture.getNumChannels() - 1), start);
        auto* dst = stereoChunk.data() + static_cast<size_t>(channel) * chunkSamples;
        if (scale == 1.0f)
            juce::FloatVectorOperations::copy(dst, src, count);
        else
            juce::FloatVectorOperations::copyWithMultiply(dst, src, scale, count);
        if (count < chunkSamples)
            juce::FloatVectorOperations::clear(dst + count, chunkSamples - count);
    }
}

std::vector<float> rhythmOverlapWindow(int chunkSamples)
{
    std::vector<float> window(static_cast<size_t>(chunkSamples));
    for (int i = 0; i < chunkSamples; ++i)
    {
        const float phase = juce::MathConstants<float>::twoPi * static_cast<float>(i) / static_cast<float>(chunkSamples);
        // No neighbouring chunk can make up for a zero weight at the outer edges.
        window[static_cast<size_t>(i)] = juce::jmax(std::numeric_limits<float>::epsilon(), 0.5f - 0.5f * std::cos(phase));
    }
    return window;
}

juce::AudioBuffer<float> prepareRawStemMixture(
    juce::AudioBuffer<float>& mixture, bool normalised, float mean, float standardDeviation)
{
    // Only a backup pass or residual needs to keep the original mixture.
    if (!normalised) return std::move(mixture);
    const int channelCount = mixture.getNumChannels();
    juce::AudioBuffer<float> raw(channelCount, mixture.getNumSamples());
    for (int channel = 0; channel < channelCount; ++channel)
    {
        const float* source = mixture.getReadPointer(channel);
        float* destination = raw.getWritePointer(channel);
        for (int sample = 0; sample < mixture.getNumSamples(); ++sample)
            destination[sample] = source[sample] * standardDeviation + mean;
    }
    return raw;
}

juce::AudioBuffer<float> makeStemResidual(juce::AudioBuffer<float>& mixture, juce::AudioBuffer<float>& extractedSum,
                                          float mean, float standardDeviation)
{
    jassert(mixture.getNumChannels() == extractedSum.getNumChannels());
    jassert(mixture.getNumSamples() == extractedSum.getNumSamples());
    for (int ch = 0; ch < mixture.getNumChannels(); ++ch)
    {
        const float* mix = mixture.getReadPointer(ch);
        float* sum = extractedSum.getWritePointer(ch);
        for (int i = 0; i < mixture.getNumSamples(); ++i)
            sum[i] = (mix[i] * standardDeviation + mean) - sum[i];
    }
    mixture = {};
    return std::exchange(extractedSum, {});
}

bool shouldBuildRawStemMixture(
    bool haveVocalPack, bool vocalsSelected, bool useRhythmPack) noexcept
{
    return (haveVocalPack && vocalsSelected) || useRhythmPack;
}

} // namespace silverdaw
