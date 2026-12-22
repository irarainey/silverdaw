#pragma once

#include <vector>

#include <juce_audio_basics/juce_audio_basics.h>

namespace silverdaw
{

std::vector<int> roformerChunkStarts(int numSamples, int chunkSamples, double overlap);
void prepareRoformerChunk(const juce::AudioBuffer<float>& mixture, int start, float scale,
                          std::vector<float>& stereoChunk);
std::vector<float> rhythmOverlapWindow(int chunkSamples);

juce::AudioBuffer<float> denormaliseStemMixture(
    const juce::AudioBuffer<float>& mixture, int channelCount, float mean, float standardDeviation);

bool shouldBuildRawStemMixture(
    bool haveVocalPack, bool vocalsSelected, bool useRhythmPack) noexcept;

} // namespace silverdaw
