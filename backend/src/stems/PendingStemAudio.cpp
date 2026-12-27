#include "PendingStemAudio.h"

#include "DecodedCache.h"
#include "StemStepTimer.h"

namespace silverdaw
{
juce::File resolveStemAudio(const StemSeparationRequest& request, const DecodedCache& cache,
                            const StemCancelFn& shouldCancel)
{
    if (!request.sourceFile.hasFileExtension("mp3")) return request.sourceFile;
    throwIfStemCancelled(shouldCancel);
    const StemStepTimer decode(request.jobId, "mp3-cache", "files=1");
    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    const auto decoded = cache.ensureDecoded(request.sourceFile, formats, [&] { throwIfStemCancelled(shouldCancel); });
    decode.finish();
    throwIfStemCancelled(shouldCancel);
    if (!decoded.existsAsFile())
        throw StemSeparationError(StemFailureCode::Decode, "Could not decode the source MP3.");
    return decoded;
}

StemInputAudio readStemAudio(const StemSeparationRequest& request, const juce::File& source,
                             const StemCancelFn& shouldCancel)
{
    throwIfStemCancelled(shouldCancel);
    const StemStepTimer decode(request.jobId, "decode-resample", "files=1");
    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(source));
    if (!reader)
        throw StemSeparationError(StemFailureCode::Decode, "Could not read source audio: " + source.getFullPathName());
    StemInputAudio audio;
    audio.mixture = decodeStereo44k(*reader, request.startMs, request.lengthMs, &audio.padding, shouldCancel);
    decode.finish("samples=" + juce::String(audio.mixture.getNumSamples()));
    return audio;
}

PendingStemAudio::PendingStemAudio(const StemSeparationRequest& request, const DecodedCache& cache,
                                   const StemCancelFn& shouldCancel)
    : input(std::async(std::launch::async, [this, &request, &cache, shouldCancel]
      {
          const StemCancelFn cancelled = [&] { return stop.load() || (shouldCancel && shouldCancel()); };
          return readStemAudio(request, resolveStemAudio(request, cache, cancelled), cancelled);
      }))
{
}

PendingStemAudio::~PendingStemAudio()
{
    stop.store(true);
    if (input.valid()) input.wait();
}

bool PendingStemAudio::pending() const
{
    return input.wait_for(std::chrono::seconds(0)) != std::future_status::ready;
}

StemInputAudio PendingStemAudio::take()
{
    return input.get();
}
} // namespace silverdaw
