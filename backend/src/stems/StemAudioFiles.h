#pragma once

#include <map>

#include <juce_audio_formats/juce_audio_formats.h>

#include "StemSeparator.h"

namespace silverdaw
{
class PeaksCache;

inline constexpr int kModelSampleRate = 44100;
inline constexpr int kModelChannels = 2;

struct StemPadding
{
    int leading = 0;
    int trailing = 0;

    void clearFrom(juce::AudioBuffer<float>& buffer) const;
};

juce::AudioBuffer<float> decodeStereo44k(juce::AudioFormatReader& reader, double startMs, double lengthMs,
                                         StemPadding* padding = nullptr, const StemCancelFn& shouldCancel = {});
juce::String stemFileName(const StemSeparationRequest& request, const juce::String& stem);
void writeStemWav(const juce::File& tempFile, const juce::AudioBuffer<float>& buffer,
                  const StemCancelFn& shouldCancel);

// One separation attempt owns the temporary WAVs until their partial notifications.
// Unwinding a cancelled or failed job discards only unpublished files.
class StemWavOutputs
{
  public:
    juce::File stage(const juce::File& outputFile);
    void publish(StemResultFile stem, const StemCancelFn& shouldCancel, const StemReadyFn& onReady,
                 const PeaksCache* cache = nullptr);

  private:
    std::map<juce::File, juce::TemporaryFile> pending;
};

} // namespace silverdaw
