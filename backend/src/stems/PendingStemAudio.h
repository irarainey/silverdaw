#pragma once

#include <future>

#include "StemAudioFiles.h"

namespace silverdaw
{
class DecodedCache;

struct StemInputAudio
{
    juce::AudioBuffer<float> mixture;
    StemPadding padding;
};

juce::File resolveStemAudio(const StemSeparationRequest&, const DecodedCache&, const StemCancelFn&);
StemInputAudio readStemAudio(const StemSeparationRequest&, const juce::File&, const StemCancelFn&);

// The owning job joins the decoder before releasing the request or the cancellation callback.
class PendingStemAudio
{
  public:
    PendingStemAudio(const StemSeparationRequest&, const DecodedCache&, const StemCancelFn&);
    ~PendingStemAudio();
    StemInputAudio take();
    bool pending() const;

  private:
    std::atomic<bool> stop{false};
    std::future<StemInputAudio> input;
};
} // namespace silverdaw
