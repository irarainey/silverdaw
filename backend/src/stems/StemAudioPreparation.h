#pragma once

#include <vector>

#include <juce_audio_basics/juce_audio_basics.h>

namespace silverdaw
{

std::vector<int> roformerChunkStarts(int numSamples, int chunkSamples, double overlap);
void prepareRoformerChunk(const juce::AudioBuffer<float>& mixture, int start, float scale,
                          std::vector<float>& stereoChunk);
std::vector<float> rhythmOverlapWindow(int chunkSamples);

juce::AudioBuffer<float> prepareRawStemMixture(
    juce::AudioBuffer<float>& mixture, bool normalised, float mean, float standardDeviation);

// Consume both buffers after the last specialist, returning the sum storage as Other.
juce::AudioBuffer<float> makeStemResidual(juce::AudioBuffer<float>& mixture, juce::AudioBuffer<float>& extractedSum,
                                          float mean, float standardDeviation);

bool shouldBuildRawStemMixture(
    bool haveVocalPack, bool vocalsSelected, bool useRhythmPack) noexcept;

} // namespace silverdaw
