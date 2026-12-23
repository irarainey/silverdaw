#include "MelRoformerSpectral.h"

#include <algorithm>

namespace silverdaw
{
namespace
{

// Reflect ("centre") padding, matching numpy/torch `pad_mode='reflect'` and the
// reference host's reflectIndex: mirror without repeating the edge sample.
inline int reflectIndex(int index, int samples) noexcept
{
    if (index < 0) return -index;
    if (index >= samples) return 2 * samples - 2 - index;
    return index;
}

} // namespace

MelRoformerSpectral::MelRoformerSpectral() : fft(kFftOrder), fftScratch(static_cast<size_t>(2 * kNFft), 0.0f) {}

void MelRoformerSpectral::analyze(const float* planarChunk, float* stftOut)
{
    for (int channel = 0; channel < kChannels; ++channel)
    {
        const float* src = planarChunk + static_cast<size_t>(channel) * kChunkSamples;
        for (int frame = 0; frame < kFrames; ++frame)
        {
            // Windowed, reflect-padded analysis frame into the real-only buffer.
            std::fill(fftScratch.begin(), fftScratch.end(), 0.0f);
            for (int n = 0; n < kNFft; ++n)
            {
                const int sample = reflectIndex(frame * kHop + n - kPad, kChunkSamples);
                fftScratch[static_cast<size_t>(n)] = src[sample] * window[n];
            }
            fft.performRealOnlyForwardTransform(fftScratch.data());

            // Pack bins 0..1024 of this (channel, frame) into the tensor:
            // packed = 2*freq + channel, layout [packed][frame][complex].
            for (int freq = 0; freq < kBins; ++freq)
            {
                const int packed = 2 * freq + channel;
                const size_t dst = (static_cast<size_t>(packed) * kFrames + frame) * 2;
                stftOut[dst] = fftScratch[static_cast<size_t>(2 * freq)];
                stftOut[dst + 1] = fftScratch[static_cast<size_t>(2 * freq + 1)];
            }
        }
    }
}

void MelRoformerSpectral::synthesize(const float* stft, const float* masks, float* planarOut)
{
    for (int channel = 0; channel < kChannels; ++channel)
    {
        float* out = planarOut + static_cast<size_t>(channel) * kChunkSamples;
        std::fill_n(out, kChunkSamples, 0.0f);

        for (int frame = 0; frame < kFrames; ++frame)
        {
            // Rebuild the (conjugate-symmetric) spectrum for bins 0..1024 from the
            // masked STFT, then mirror the upper half so the inverse is real.
            std::fill(fftScratch.begin(), fftScratch.end(), 0.0f);
            for (int freq = 0; freq < kBins; ++freq)
            {
                const int packed = 2 * freq + channel;
                const size_t off = (static_cast<size_t>(packed) * kFrames + frame) * 2;
                const float sRe = stft[off];
                const float sIm = stft[off + 1];
                const float mRe = masks[off];
                const float mIm = masks[off + 1];
                float outRe = sRe * mRe - sIm * mIm;
                float outIm = sRe * mIm + sIm * mRe;
                if (freq == 0 || freq == kNFft / 2) outIm = 0.0f; // DC + Nyquist are real
                fftScratch[static_cast<size_t>(2 * freq)] = outRe;
                fftScratch[static_cast<size_t>(2 * freq + 1)] = outIm;
            }
            for (int k = kNFft / 2 + 1; k < kNFft; ++k)
            {
                const int mirror = kNFft - k;
                fftScratch[static_cast<size_t>(2 * k)] = fftScratch[static_cast<size_t>(2 * mirror)];
                fftScratch[static_cast<size_t>(2 * k + 1)] = -fftScratch[static_cast<size_t>(2 * mirror + 1)];
            }

            fft.performRealOnlyInverseTransform(fftScratch.data()); // normalised by 1/N

            window.addFrame(frame, fftScratch.data(), out);
        }
        window.normalise(out);
    }
}

} // namespace silverdaw
