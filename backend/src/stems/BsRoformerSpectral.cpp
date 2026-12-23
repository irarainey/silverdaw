#include "BsRoformerSpectral.h"

#include <algorithm>

namespace silverdaw
{
namespace
{

// Reflect ("centre") padding, matching numpy/torch `pad_mode='reflect'`: mirror
// without repeating the edge sample.
inline int reflectIndex(int index, int samples) noexcept
{
    if (index < 0) return -index;
    if (index >= samples) return 2 * samples - 2 - index;
    return index;
}

} // namespace

BsRoformerSpectral::BsRoformerSpectral() : fft(kFftOrder), fftScratch(static_cast<size_t>(2 * kNFft), 0.0f) {}

void BsRoformerSpectral::analyze(const float* planarChunk, float* specReal, float* specImag)
{
    for (int channel = 0; channel < kChannels; ++channel)
    {
        const float* src = planarChunk + static_cast<size_t>(channel) * kChunkSamples;
        for (int frame = 0; frame < kFrames; ++frame)
        {
            std::fill(fftScratch.begin(), fftScratch.end(), 0.0f);
            for (int n = 0; n < kNFft; ++n)
            {
                const int sample = reflectIndex(frame * kHop + n - kPad, kChunkSamples);
                fftScratch[static_cast<size_t>(n)] = src[sample] * window[n];
            }
            fft.performRealOnlyForwardTransform(fftScratch.data());

            // Layout [channel, freq, frame] within a [1, 2, 1025, T] tensor.
            for (int freq = 0; freq < kBins; ++freq)
            {
                const size_t dst = (static_cast<size_t>(channel) * kBins + freq) * kFrames + frame;
                specReal[dst] = fftScratch[static_cast<size_t>(2 * freq)];
                specImag[dst] = fftScratch[static_cast<size_t>(2 * freq + 1)];
            }
        }
    }
}

void BsRoformerSpectral::synthesizeStem(const float* stemReal, const float* stemImag,
                                        float* planarOut)
{
    for (int channel = 0; channel < kChannels; ++channel)
    {
        float* out = planarOut + static_cast<size_t>(channel) * kChunkSamples;
        std::fill_n(out, kChunkSamples, 0.0f);

        for (int frame = 0; frame < kFrames; ++frame)
        {
            std::fill(fftScratch.begin(), fftScratch.end(), 0.0f);
            for (int freq = 0; freq < kBins; ++freq)
            {
                const size_t off =
                    (static_cast<size_t>(channel) * kBins + freq) * kFrames + frame;
                float outRe = stemReal[off];
                float outIm = stemImag[off];
                if (freq == 0 || freq == kNFft / 2) outIm = 0.0f; // DC + Nyquist are real
                fftScratch[static_cast<size_t>(2 * freq)] = outRe;
                fftScratch[static_cast<size_t>(2 * freq + 1)] = outIm;
            }
            for (int k = kNFft / 2 + 1; k < kNFft; ++k)
            {
                const int mirror = kNFft - k;
                fftScratch[static_cast<size_t>(2 * k)] = fftScratch[static_cast<size_t>(2 * mirror)];
                fftScratch[static_cast<size_t>(2 * k + 1)] =
                    -fftScratch[static_cast<size_t>(2 * mirror + 1)];
            }

            fft.performRealOnlyInverseTransform(fftScratch.data()); // normalised by 1/N

            window.addFrame(frame, fftScratch.data(), out);
        }
        window.normalise(out);
    }
}

} // namespace silverdaw
