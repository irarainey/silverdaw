#include "StemAudioFiles.h"

#include "Log.h"
#include "PeaksCache.h"
#include "WaveformCommands.h"

#include <array>
#include <cmath>
#include <cwchar>
#include <limits>

#include <windows.h>

namespace silverdaw
{
namespace
{
constexpr int kStemBitsPerSample = 24;
constexpr int kAudioBlockFrames = 16384;

template <typename Process>
void processAudioBlocks(int frames, const StemCancelFn& shouldCancel, Process process)
{
    for (int start = 0; start < frames;)
    {
        throwIfStemCancelled(shouldCancel);
        const int count = juce::jmin(kAudioBlockFrames, frames - start);
        process(start, count);
        start += count;
    }
}

// JUCE's WAV reader reports success even when it had to zero-fill a short read.
bool hasCompleteWavData(juce::InputStream& input)
{
    const auto bytes = input.getTotalLength();
    if (! input.setPosition(0)) return false;
    const auto fourCC = [](const char* id) { return static_cast<int>(juce::ByteOrder::littleEndianInt(id)); };
    const bool rf64 = input.readInt() == fourCC("RF64");
    juce::int64 rf64DataSize = 0;
    for (juce::int64 pos = 12; pos <= bytes - 8;)
    {
        if (! input.setPosition(pos)) return false;
        const int id = input.readInt();
        const juce::int64 size = static_cast<juce::uint32>(input.readInt());
        pos += 8;
        if (id == fourCC("data"))
        {
            const auto dataBytes = rf64 ? rf64DataSize : size;
            return dataBytes > 0 && dataBytes <= bytes - pos;
        }
        if (size > bytes - pos) return false;
        if (rf64 && id == fourCC("ds64") && size >= 16)
        {
            if (! input.setPosition(pos + 8)) return false;
            rf64DataSize = input.readInt64();
        }
        pos += size + (size & 1);
    }
    return false;
}

void verifyStemWav(const juce::File& file, const StemResultFile& stem)
{
    juce::WavAudioFormat wav;
    auto input = file.createInputStream();
    std::unique_ptr<juce::AudioFormatReader> reader(input ? wav.createReaderFor(input.release(), true) : nullptr);
    const auto frames = std::llround(stem.durationMs * kModelSampleRate / 1000.0);
    if (!reader || reader->sampleRate != kModelSampleRate || reader->numChannels != kModelChannels
        || reader->bitsPerSample != kStemBitsPerSample || frames <= 0 || reader->lengthInSamples != frames
        || !hasCompleteWavData(*reader->input))
        throw StemSeparationError(StemFailureCode::Io, "Incomplete stem WAV: " + file.getFullPathName());
}
} // namespace

void StemPadding::clearFrom(juce::AudioBuffer<float>& buffer) const
{
    // Resampling, inference and cleanup can all bleed into a silent overhang.
    if (leading > 0) buffer.clear(0, leading);
    if (trailing > 0) buffer.clear(buffer.getNumSamples() - trailing, trailing);
}

juce::AudioBuffer<float> decodeStereo44k(juce::AudioFormatReader& reader, double startMs, double lengthMs,
                                         StemPadding* padding, const StemCancelFn& shouldCancel)
{
    throwIfStemCancelled(shouldCancel);
    const auto totalLength = reader.lengthInSamples;
    if (totalLength <= 0)
        throw StemSeparationError(StemFailureCode::Decode, "Source audio is empty.");
    const double readerRate = reader.sampleRate;
    if (! std::isfinite(readerRate) || readerRate <= 0.0 || reader.numChannels == 0)
        throw StemSeparationError(StemFailureCode::Decode, "Invalid source audio format.");

    if (reader.input != nullptr && reader.getFormatName() == juce::WavAudioFormat().getFormatName()
        && ! hasCompleteWavData(*reader.input))
        throw StemSeparationError(StemFailureCode::Decode, "Source WAV audio is truncated.");

    const double startSample = std::round(startMs * readerRate / 1000.0);
    const double windowSamples = lengthMs > 0.0 ? std::round(lengthMs * readerRate / 1000.0)
                                                : static_cast<double>(totalLength) - startSample;
    const double ratio = readerRate / kModelSampleRate;
    const double outputSamples = lengthMs > 0.0 ? std::round(lengthMs * kModelSampleRate / 1000.0)
                                                : std::ceil(windowSamples / ratio);
    if (! std::isfinite(startSample) || ! std::isfinite(lengthMs) || windowSamples <= 0 || outputSamples <= 0)
        throw StemSeparationError(StemFailureCode::Decode, "Selected source window is empty or invalid.");
    if (windowSamples > std::numeric_limits<int>::max() || outputSamples > std::numeric_limits<int>::max())
        throw StemSeparationError(StemFailureCode::Decode, "Selected source window is too long.");

    const auto sourceLength = static_cast<int>(windowSamples);
    const auto resampledLength = static_cast<int>(outputSamples);
    const auto paddingLength = [ratio, outputSamples](double samples)
    {
        return static_cast<int>(juce::jlimit(0.0, outputSamples, std::round(samples / ratio)));
    };
    const StemPadding overhang{paddingLength(-startSample),
                               paddingLength(startSample + windowSamples - static_cast<double>(totalLength))};
    if (padding != nullptr) *padding = overhang;
    juce::AudioBuffer<float> decoded(kModelChannels, sourceLength);
    decoded.clear();
    // Preserve the clip's full window, including silence outside the source.
    if (startSample < static_cast<double>(totalLength) && startSample > -windowSamples)
    {
        const auto first = static_cast<juce::int64>(juce::jmax(0.0, startSample));
        const auto offset = static_cast<int>(juce::jmax(0.0, -startSample));
        const auto count = static_cast<int>(juce::jmin<juce::int64>(sourceLength - offset, totalLength - first));
        processAudioBlocks(count, shouldCancel, [&](int start, int frames)
        {
            if (!reader.read(&decoded, offset + start, frames, first + start, true, reader.numChannels > 1))
                throw StemSeparationError(StemFailureCode::Decode, "Could not read the selected source audio.");
            if (reader.numChannels == 1)
                decoded.copyFrom(1, offset + start, decoded, 0, offset + start, frames);
        });
    }

    throwIfStemCancelled(shouldCancel);
    if (readerRate == kModelSampleRate) return decoded;

    juce::AudioBuffer<float> resampled(kModelChannels, resampledLength);
    for (int ch = 0; ch < kModelChannels; ++ch)
    {
        juce::LagrangeInterpolator interpolator;
        // Prime at unity so the delay is removed in input samples, even for fractional ratios.
        constexpr int latency = static_cast<int>(juce::LagrangeInterpolator::getBaseLatency());
        std::array<float, latency> discarded{};
        const auto* input = decoded.getReadPointer(ch);
        int used = interpolator.process(1.0, input, discarded.data(), latency, sourceLength, 0);
        const float silence = 0.0f;
        processAudioBlocks(resampledLength, shouldCancel, [&](int start, int frames)
        {
            const int available = sourceLength - used;
            const int consumed = interpolator.process(ratio, available > 0 ? input + used : &silence,
                resampled.getWritePointer(ch, start), frames, juce::jmax(1, available), 0);
            used += juce::jmin(consumed, available);
        });
    }
    overhang.clearFrom(resampled);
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

namespace
{
void cacheStemWaveform(StemResultFile& stem, const PeaksCache& cache, const waveform::PeaksResult& peaks)
{
    if (peaks.peaks.empty()) return;
    cache.store(stem.file, peaks);
    const auto file = cache.getCacheFilePath(stem.file, peaks.peaksPerSecond);
    if (!file.existsAsFile())
    {
        log::warn("stems", "Could not cache " + stem.stem + " waveform; using WAV import.");
        return;
    }
    stem.peaksFile = file;
    stem.peakCount = peaks.bucketsPerLane();
    stem.peaksPerSecond = effectivePeaksPerSecond(peaks);
}
} // namespace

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
                                   .withBitsPerSample(kStemBitsPerSample);
    std::unique_ptr<juce::AudioFormatWriter> writer(wavFormat.createWriterFor(stream, writerOptions));
    if (writer == nullptr)
        throw StemSeparationError(StemFailureCode::Io,
                                  "Could not create WAV writer: " + tempFile.getFullPathName());

    processAudioBlocks(buffer.getNumSamples(), shouldCancel, [&](int start, int frames)
    {
        if (!writer->writeFromAudioSampleBuffer(buffer, start, frames))
            throw StemSeparationError(StemFailureCode::Io, "Failed writing stem: " + tempFile.getFullPathName());
    });
}

void StemWavOutputs::publish(StemResultFile stem, const StemCancelFn& shouldCancel,
                            const StemReadyFn& onReady, const PeaksCache* cache)
{
    const auto& tempFile = pending.at(stem.file).getFile();
    throwIfStemCancelled(shouldCancel);
    // JUCE finalises the header and flushes buffered writes during destruction.
    verifyStemWav(tempFile, stem);
    waveform::PeaksResult peaks;
    if (cache != nullptr)
    {
        juce::AudioFormatManager formats;
        formats.registerFormat(new juce::WavAudioFormat(), true);
        peaks = waveform::computePeaks(tempFile, formats, waveform::kDefaultPeaksPerSecond, shouldCancel);
    }
    const auto& tempPath = tempFile.getFullPathName();
    const auto& outputPath = stem.file.getFullPathName();
    throwIfStemCancelled(shouldCancel);
    // Same-directory rename, without replacing an existing stem on a name collision.
    if (! ::MoveFileExW(tempPath.toWideCharPointer(), outputPath.toWideCharPointer(), MOVEFILE_WRITE_THROUGH))
        throw StemSeparationError(StemFailureCode::Io, "Could not finalise stem output: " + outputPath);
    // Cache keys require the final path. Keep ownership until the handoff.
    bool delivered = false;
    const juce::ScopeGuard rollback{[&]
    {
        if (delivered) return;
        if (stem.peaksFile != juce::File() && !stem.peaksFile.deleteFile())
            log::warn("stems", "Could not remove unpublished waveform for " + outputPath);
        if (!stem.file.deleteFile()) log::warn("stems", "Could not remove unpublished stem " + outputPath);
    }};
    if (cache != nullptr) cacheStemWaveform(stem, *cache, peaks);
    throwIfStemCancelled(shouldCancel);
    onReady(stem);
    delivered = true;
}

} // namespace silverdaw
