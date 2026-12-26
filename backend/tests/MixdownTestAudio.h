#pragma once

#include "TestSupport.h"

#include <cmath>

namespace silverdaw::tests
{

inline void writeStereoWav(const juce::File& file, double sampleRate, const juce::AudioBuffer<float>& buffer)
{
    juce::WavAudioFormat format;
    std::unique_ptr<juce::OutputStream> stream(file.createOutputStream());
    require(stream != nullptr, "fixture output stream should open");
    const auto writerOptions = juce::AudioFormatWriterOptions{}
                                   .withSampleRate(sampleRate)
                                   .withNumChannels(2)
                                   .withBitsPerSample(16);
    std::unique_ptr<juce::AudioFormatWriter> writer(format.createWriterFor(stream, writerOptions));
    require(writer && writer->writeFromAudioSampleBuffer(buffer, 0, buffer.getNumSamples()),
            "fixture WAV should be written");
}

inline juce::File writeSineWav(const juce::File& dir, const juce::String& name,
                               double seconds, double sampleRate, double freqHz, float amplitude)
{
    const int numSamples = juce::jmax(1, static_cast<int>(seconds * sampleRate));
    juce::AudioBuffer<float> buffer(2, numSamples);
    for (int i = 0; i < numSamples; ++i)
    {
        const auto s = amplitude * std::sin(2.0 * juce::MathConstants<double>::pi
                                             * freqHz * static_cast<double>(i) / sampleRate);
        buffer.setSample(0, i, static_cast<float>(s));
        buffer.setSample(1, i, static_cast<float>(s));
    }
    const auto file = dir.getChildFile(name);
    writeStereoWav(file, sampleRate, buffer);
    return file;
}

} // namespace silverdaw::tests
