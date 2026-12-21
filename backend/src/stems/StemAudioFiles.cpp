#include "StemAudioFiles.h"

#include <cmath>
#include <cwchar>
#include <limits>

#include <windows.h>

namespace silverdaw
{

juce::AudioBuffer<float> decodeStereo44k(juce::AudioFormatReader& reader, double startMs, double lengthMs)
{
    const auto totalLength = reader.lengthInSamples;
    if (totalLength <= 0)
        throw StemSeparationError(StemFailureCode::Decode, "Source audio is empty.");
    const double readerRate = reader.sampleRate;
    if (! std::isfinite(readerRate) || readerRate <= 0.0 || reader.numChannels == 0)
        throw StemSeparationError(StemFailureCode::Decode, "Invalid source audio format.");

    // Resolve the clip window at the native rate. A non-positive length spans to EOF.
    juce::int64 startSample = startMs > 0.0
                                  ? static_cast<juce::int64>(startMs * readerRate / 1000.0)
                                  : 0;
    startSample = juce::jlimit<juce::int64>(0, totalLength, startSample);
    juce::int64 windowSamples = lengthMs > 0.0
                                    ? static_cast<juce::int64>(lengthMs * readerRate / 1000.0)
                                    : (totalLength - startSample);
    windowSamples = juce::jlimit<juce::int64>(0, totalLength - startSample, windowSamples);
    if (windowSamples <= 0)
        throw StemSeparationError(StemFailureCode::Decode, "Selected source window is empty.");
    const double ratio = readerRate / kModelSampleRate;
    const double outputSamples = std::ceil(static_cast<double>(windowSamples) / ratio);
    if (windowSamples > std::numeric_limits<int>::max() || outputSamples > std::numeric_limits<int>::max())
        throw StemSeparationError(StemFailureCode::Decode, "Selected source window is too long.");

    const auto sourceLength = static_cast<int>(windowSamples);
    juce::AudioBuffer<float> decoded(kModelChannels, sourceLength);
    decoded.clear();
    if (! reader.read(&decoded, 0, sourceLength, startSample, true, reader.numChannels > 1))
        throw StemSeparationError(StemFailureCode::Decode, "Could not read the selected source audio.");
    if (reader.numChannels == 1)
        decoded.copyFrom(1, 0, decoded, 0, 0, sourceLength);

    if (readerRate == kModelSampleRate) return decoded;

    const auto resampledLength = static_cast<int>(outputSamples);
    juce::AudioBuffer<float> resampled(kModelChannels, resampledLength);
    for (int ch = 0; ch < kModelChannels; ++ch)
    {
        juce::LagrangeInterpolator interpolator;
        interpolator.process(ratio, decoded.getReadPointer(ch),
                             resampled.getWritePointer(ch), resampledLength, sourceLength, 0);
    }
    return resampled;
}

juce::String stemFileName(const StemSeparationRequest& request, const juce::String& stem)
{
    // JUCE truncates long names at 128 characters. Never truncate the stem or job ID.
    constexpr int maxNameLength = 128;
    auto suffix = " - " + stem;
    if (request.fileNameToken.isNotEmpty()) suffix += " - " + request.fileNameToken;
    suffix += ".wav";
    auto title = juce::File::createLegalFileName(request.sourceName)
                     .substring(0, maxNameLength - suffix.length()).trim();
    // The parent folder may repeat the long source title. Leave space for the
    // separator and terminating NUL in the Windows path, measured in UTF-16 units.
    const auto path = request.outputDir.getFullPathName() + title + suffix;
    const auto excess = static_cast<int>(std::wcslen(path.toWideCharPointer())) + 2 - MAX_PATH;
    if (excess > 0) title = title.dropLastCharacters(juce::jmin(excess, title.length())).trimEnd();
    return title + suffix;
}

juce::File StemWavOutputs::stage(const juce::File& outputFile)
{
    const auto tempFile = outputFile.getSiblingFile(juce::Uuid().toString() + ".tmp");
    const auto [entry, inserted] = pending.try_emplace(outputFile, outputFile, tempFile);
    if (! inserted)
        throw StemSeparationError(StemFailureCode::Io, "Duplicate stem output: " + outputFile.getFullPathName());
    return entry->second.getFile();
}

void writeStemWav(const juce::File& tempFile, const juce::AudioBuffer<float>& buffer,
                  const StemCancelFn& shouldCancel)
{
    throwIfStemCancelled(shouldCancel);
    juce::WavAudioFormat wavFormat;
    std::unique_ptr<juce::OutputStream> stream(tempFile.createOutputStream());
    if (stream == nullptr)
        throw StemSeparationError(StemFailureCode::Io,
                                  "Could not open stem temp output: " + tempFile.getFullPathName());

    const auto writerOptions = juce::AudioFormatWriterOptions{}
                                   .withSampleRate(kModelSampleRate)
                                   .withNumChannels(kModelChannels)
                                   .withBitsPerSample(24);
    std::unique_ptr<juce::AudioFormatWriter> writer(wavFormat.createWriterFor(stream, writerOptions));
    if (writer == nullptr)
        throw StemSeparationError(StemFailureCode::Io,
                                  "Could not create WAV writer: " + tempFile.getFullPathName());

    if (! writer->writeFromAudioSampleBuffer(buffer, 0, buffer.getNumSamples()))
        throw StemSeparationError(StemFailureCode::Io, "Failed writing stem: " + tempFile.getFullPathName());
}

void StemWavOutputs::publish(const StemResultFile& stem, const StemCancelFn& shouldCancel,
                            const StemReadyFn& onReady)
{
    const auto& tempPath = pending.at(stem.file).getFile().getFullPathName();
    const auto& outputPath = stem.file.getFullPathName();
    throwIfStemCancelled(shouldCancel);
    // Same-directory rename, without replacing an existing stem on a name collision.
    if (! ::MoveFileExW(tempPath.toWideCharPointer(), outputPath.toWideCharPointer(), MOVEFILE_WRITE_THROUGH))
        throw StemSeparationError(StemFailureCode::Io, "Could not finalise stem output: " + outputPath);
    onReady(stem);
}

} // namespace silverdaw
