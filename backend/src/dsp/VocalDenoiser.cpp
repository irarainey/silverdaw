#include "VocalDenoiser.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <vector>

#include <rnnoise.h>
#include <samplerate.h>

namespace silverdaw
{
namespace
{

// RNNoise only operates at this rate; everything is resampled to it and back.
constexpr double kRnnoiseRate = 48000.0;

// RNNoise consumes/produces samples scaled to the 16-bit PCM magnitude range
// rather than [-1, 1], so float audio is multiplied by this on the way in and
// divided by it on the way out.
constexpr float kPcmScale = 32768.0F;

// Keep one SINC filter across checkpoints and flush its tail only on the last block.
bool resampleMono(const float* in, int inLen, double inRate, double outRate, std::vector<float>& out,
                  const enhancer_dsp::Checkpoint& checkpoint)
{
    if (in == nullptr || inLen <= 0)
    {
        out.clear();
        return false;
    }
    if (inRate == outRate)
    {
        out.assign(in, in + inLen);
        return true;
    }

    const double ratio = outRate / inRate;
    const auto outCap = static_cast<long>(std::ceil(static_cast<double>(inLen) * ratio)) + 16L;
    out.assign(static_cast<size_t>(outCap), 0.0F);

    int error = 0;
    const std::unique_ptr<SRC_STATE, decltype(&src_delete)> state(src_new(SRC_SINC_BEST_QUALITY, 1, &error),
                                                                  src_delete);
    if (!state)
        return false;
    long written = 0;
    for (long used = 0; used < inLen;)
    {
        if (checkpoint)
            checkpoint();
        SRC_DATA data{};
        data.data_in = in + used;
        data.input_frames = std::min<long>(inLen - used, enhancer_dsp::kCheckpointFrames);
        data.data_out = out.data() + written;
        data.output_frames = outCap - written;
        data.src_ratio = ratio;
        data.end_of_input = used + data.input_frames == inLen;
        if (src_process(state.get(), &data) != 0 || data.input_frames_used == 0)
            return false;
        used += data.input_frames_used;
        written += data.output_frames_gen;
    }
    out.resize(static_cast<size_t>(written));
    return ! out.empty();
}

// Runs a 48 kHz mono signal through RNNoise, writing the denoised result into
// `dst` (same length as `src`). RNNoise delays its output by exactly one frame
// (FRAME_SIZE samples); that delay is compensated here by feeding one extra
// frame of zeros to flush the tail and then dropping the leading frame, so
// `dst[k]` is time-aligned with `src[k]`. Returns false on allocation failure.
bool denoiseMono48k(const std::vector<float>& src, std::vector<float>& dst,
                    const std::function<void(double)>& onFrameProgress, const enhancer_dsp::Checkpoint& checkpoint)
{
    const std::unique_ptr<DenoiseState, decltype(&rnnoise_destroy)> state(rnnoise_create(nullptr), rnnoise_destroy);
    if (!state) return false;

    const int frame = rnnoise_get_frame_size();
    if (frame <= 0) return false;

    const size_t n = src.size();
    const auto frameSz = static_cast<size_t>(frame);
    // Process whole frames only, with one extra frame past the input to flush
    // the network's one-frame delayed tail. Rounding up to a frame boundary
    // keeps every write inside `delayed`.
    const size_t inFrames = (n + frameSz - 1) / frameSz; // ceil(n / frameSz)
    const size_t totalFrames = inFrames + 1;             // + flush frame
    const size_t padded = totalFrames * frameSz;

    std::vector<float> in(frameSz, 0.0F);
    std::vector<float> out(frameSz, 0.0F);
    std::vector<float> delayed(padded, 0.0F);

    size_t frameIdx = 0;
    // Report at most ~100 times to keep the progress callback cheap.
    const size_t reportEvery = std::max<size_t>(1, totalFrames / 100);
    for (size_t pos = 0; pos < padded; pos += frameSz)
    {
        if (checkpoint)
            checkpoint();
        for (size_t i = 0; i < frameSz; ++i)
        {
            const size_t idx = pos + i;
            in[i] = (idx < n) ? src[idx] * kPcmScale : 0.0F;
        }
        rnnoise_process_frame(state.get(), out.data(), in.data());
        for (size_t i = 0; i < frameSz; ++i)
            delayed[pos + i] = out[i] / kPcmScale;
        ++frameIdx;
        if (onFrameProgress && (frameIdx % reportEvery == 0))
            onFrameProgress(static_cast<double>(frameIdx) / static_cast<double>(totalFrames));
    }

    dst.assign(n, 0.0F);
    for (size_t i = 0; i < n; ++i)
    {
        if (i % enhancer_dsp::kCheckpointFrames == 0 && checkpoint)
            checkpoint();
        dst[i] = delayed[i + frameSz]; // discard the one-frame leading delay
    }
    return true;
}

} // namespace

void VocalDenoiser::process(juce::AudioBuffer<float>& buffer, double sampleRate, float wetAmount,
                            const std::function<void(double)>& onProgress, const enhancer_dsp::Checkpoint& checkpoint)
{
    const float wet = std::clamp(wetAmount, 0.0F, 1.0F);
    if (wet <= 0.0F) return;

    const int numCh = buffer.getNumChannels();
    const int numSamples = buffer.getNumSamples();
    if (numCh <= 0 || numSamples <= 0) return;
    if (! (sampleRate > 0.0) || ! std::isfinite(sampleRate)) return;

    enhancer_dsp::sanitiseInPlace(buffer, checkpoint);

    // Produce the processed channels into a scratch buffer first and only commit
    // once every channel succeeds, so a mid-way failure never leaves the stem
    // half-processed.
    juce::AudioBuffer<float> result(numCh, numSamples);
    for (int ch = 0; ch < numCh; ++ch)
    {
        // Each channel owns an equal slice of the 0..1 progress range; the
        // denoise loop fills the middle of that slice (resampling brackets it).
        const double chBase = static_cast<double>(ch) / static_cast<double>(numCh);
        const double chSpan = 1.0 / static_cast<double>(numCh);

        std::vector<float> up;
        if (!resampleMono(buffer.getReadPointer(ch), numSamples, sampleRate, kRnnoiseRate, up, checkpoint))
            return;

        std::vector<float> denoised;
        const auto frameProgress = onProgress
            ? std::function<void(double)>(
                  [&](double f) { onProgress(chBase + chSpan * (0.05 + 0.90 * f)); })
            : std::function<void(double)>{};
        if (!denoiseMono48k(up, denoised, frameProgress, checkpoint))
            return;

        // Blend wet/dry at 48 kHz, before the single down-resample, so the dry
        // and wet components share one identical filter path and cannot comb.
        for (size_t i = 0; i < up.size(); ++i)
        {
            if (i % enhancer_dsp::kCheckpointFrames == 0 && checkpoint)
                checkpoint();
            up[i] += wet * (denoised[i] - up[i]);
        }

        std::vector<float> down;
        if (!resampleMono(up.data(), static_cast<int>(up.size()), kRnnoiseRate, sampleRate, down, checkpoint))
            return;

        // Round-trip resampling can land a sample or two short/long; copy what we
        // have and zero-pad the remainder to keep the stem length exact.
        float* dst = result.getWritePointer(ch);
        const int avail = std::min(numSamples, static_cast<int>(down.size()));
        std::copy_n(down.data(), avail, dst);
        for (int i = avail; i < numSamples; ++i) dst[i] = 0.0F;

        if (onProgress) onProgress(chBase + chSpan);
    }

    for (int ch = 0; ch < numCh; ++ch)
        buffer.copyFrom(ch, 0, result, ch, 0, numSamples);
}

} // namespace silverdaw
