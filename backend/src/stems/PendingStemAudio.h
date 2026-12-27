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

juce::File resolveStemAudio(const StemSeparationRequest& request, const DecodedCache& cache,
                            const StemCancelFn& shouldCancel);
StemInputAudio readStemAudio(const StemSeparationRequest& request, const juce::File& source,
                             const StemCancelFn& shouldCancel);

// The owning job joins the decoder before releasing the request or the cancellation callback.
class PendingStemAudio
{
  public:
    PendingStemAudio(const StemSeparationRequest& request, const DecodedCache& cache, const StemCancelFn& shouldCancel);
    ~PendingStemAudio();
    StemInputAudio take();
    bool pending() const;

  private:
    std::atomic<bool> stop{false};
    std::future<StemInputAudio> input;
};
} // namespace silverdaw
