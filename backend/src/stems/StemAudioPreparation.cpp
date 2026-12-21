#include "StemAudioPreparation.h"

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

juce::AudioBuffer<float> denormaliseStemMixture(
    const juce::AudioBuffer<float>& mixture, int channelCount, float mean, float standardDeviation)
{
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

bool shouldBuildRawStemMixture(
    bool haveVocalPack, bool vocalsSelected, bool useRhythmPack) noexcept
{
    return (haveVocalPack && vocalsSelected) || useRhythmPack;
}

} // namespace silverdaw
