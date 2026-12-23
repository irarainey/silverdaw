#pragma once

#include <algorithm>
#include <cmath>
#include <juce_core/juce_core.h>
#include <vector>

namespace silverdaw
{

// The two exports share a periodic Hann and centre padding, but not chunk length.
// Keep the sum of squared windows in the same frame order as the overlap-add.
class RoformerWindow
{
  public:
    RoformerWindow(int fftSize, int hop, int frames)
        : stride(hop), hann(static_cast<size_t>(fftSize)), envelope(static_cast<size_t>(hop * (frames - 1)))
    {
        for (int n = 0; n < fftSize; ++n)
            hann[static_cast<size_t>(n)] = 0.5f - 0.5f * std::cos(2.0f * juce::MathConstants<float>::pi *
                                                                  static_cast<float>(n) / static_cast<float>(fftSize));
        for (int frame = 0; frame < frames; ++frame)
            addFrame(frame, hann.data(), envelope.data());
    }

    float operator[](int n) const noexcept
    {
        return hann[static_cast<size_t>(n)];
    }

    void addFrame(int frame, const float* samples, float* out) const noexcept
    {
        const int size = static_cast<int>(hann.size());
        const int base = frame * stride - size / 2;
        const int end = std::min(size, static_cast<int>(envelope.size()) - base);
        for (int n = std::max(0, -base); n < end; ++n)
            out[base + n] += samples[n] * hann[static_cast<size_t>(n)];
    }

    void normalise(float* out) const noexcept
    {
        for (size_t i = 0; i < envelope.size(); ++i)
            out[i] = envelope[i] > 1.0e-8f ? out[i] / envelope[i] : 0.0f;
    }

  private:
    int stride;
    std::vector<float> hann;
    std::vector<float> envelope;
};

} // namespace silverdaw
