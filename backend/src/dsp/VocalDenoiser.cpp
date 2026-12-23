#include "VocalDenoiser.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <future>
#include <memory>
#include <mutex>
#include <rnnoise.h>
#include <samplerate.h>
#include <utility>
#include <vector>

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

// RNNoise v0.1.1 lazily builds process-wide FFT tables on its first frame.
// Serialize only that frame, without feeding an extra frame into either channel.
void processFirstFrame(DenoiseState* state, float* out, const float* in)
{
    static std::once_flag initialised;
    bool processed = false;
    std::call_once(initialised,
                   [&]
                   {
                       rnnoise_process_frame(state, out, in);
                       processed = true;
                   });
    if (!processed)
        rnnoise_process_frame(state, out, in);
}

bool denoiseMono48k(std::vector<float>& samples, float wet, const std::function<void(double)>& onFrameProgress,
                    const enhancer_dsp::Checkpoint& checkpoint)
{
    const std::unique_ptr<DenoiseState, decltype(&rnnoise_destroy)> state(rnnoise_create(nullptr), rnnoise_destroy);
    if (!state) return false;

    const int frame = rnnoise_get_frame_size();
    if (frame <= 0) return false;

    const size_t n = samples.size();
    const auto frameSz = static_cast<size_t>(frame);
    const size_t totalFrames = (n + frameSz - 1) / frameSz + 1; // flush the one-frame delay

    std::vector<float> in(frameSz, 0.0F);
    std::vector<float> out(frameSz, 0.0F);

    const size_t reportEvery = std::max<size_t>(1, totalFrames / 100);
    for (size_t frameIdx = 0; frameIdx < totalFrames; ++frameIdx)
    {
        if (checkpoint)
            checkpoint();
        const size_t pos = frameIdx * frameSz;
        for (size_t i = 0; i < frameSz; ++i)
        {
            const size_t idx = pos + i;
            in[i] = (idx < n) ? samples[idx] * kPcmScale : 0.0F;
        }
        if (frameIdx == 0)
            processFirstFrame(state.get(), out.data(), in.data());
        else
        {
            rnnoise_process_frame(state.get(), out.data(), in.data());
            // The output belongs to the previous frame. Its dry input has already
            // been consumed, so blend there before the shared down-resample.
            const size_t start = pos - frameSz;
            const size_t count = std::min(frameSz, n - start);
            for (size_t i = 0; i < count; ++i)
            {
                float& dry = samples[start + i];
                dry += wet * (out[i] / kPcmScale - dry);
            }
        }
        if (onFrameProgress && (frameIdx + 1) % reportEvery == 0)
            onFrameProgress(0.05 + 0.90 * static_cast<double>(frameIdx + 1) / static_cast<double>(totalFrames));
    }
    return true;
}

bool processChannel(const float* input, int length, double stemRate, float wet, std::vector<float>& result,
                    const std::function<void(double)>& progress, const enhancer_dsp::Checkpoint& checkpoint)
{
    std::vector<float> samples;
    if (!resampleMono(input, length, stemRate, kRnnoiseRate, samples, checkpoint) ||
        !denoiseMono48k(samples, wet, progress, checkpoint))
        return false;
    if (stemRate == kRnnoiseRate)
        result = std::move(samples);
    else if (!resampleMono(samples.data(), static_cast<int>(samples.size()), kRnnoiseRate, stemRate, result,
                           checkpoint))
        return false;
    // Round-trip filtering can land a sample or two short/long.
    result.resize(static_cast<size_t>(length), 0.0f);
    return true;
}

bool processStereo(const juce::AudioBuffer<float>& buffer, double rate, float wet,
                   std::vector<std::vector<float>>& result, const std::function<void(double)>& onProgress,
                   const enhancer_dsp::Checkpoint& checkpoint)
{
    struct Abandoned
    {
    };
    std::atomic<double> rightProgress{0.0};
    std::atomic<bool> stop{false};
    auto right = std::async(std::launch::async,
                            [&]
                            {
                                return processChannel(
                                    buffer.getReadPointer(1), buffer.getNumSamples(), rate, wet, result[1],
                                    [&](double f) { rightProgress.store(f); },
                                    [&]
                                    {
                                        if (stop.load())
                                            throw Abandoned{};
                                    });
                            });
    // Signal before the future joins on cancellation or failure of the left channel.
    const juce::ScopeGuard stopRight{[&] { stop.store(true); }};
    const auto report = [&](double left)
    {
        if (onProgress)
            onProgress(0.5 * (left + rightProgress.load()));
    };
    if (!processChannel(buffer.getReadPointer(0), buffer.getNumSamples(), rate, wet, result[0], report, checkpoint))
        return false;
    while (right.wait_for(std::chrono::milliseconds(25)) != std::future_status::ready)
    {
        if (checkpoint)
            checkpoint();
        report(1.0);
    }
    if (!right.get())
        return false;
    if (checkpoint)
        checkpoint();
    if (onProgress)
        onProgress(1.0);
    return true;
}

} // namespace

void VocalDenoiser::process(juce::AudioBuffer<float>& buffer, double sampleRate, float wetAmount,
                            const std::function<void(double)>& onProgress, const enhancer_dsp::Checkpoint& checkpoint,
                            int maxWorkers)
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
    std::vector<std::vector<float>> result(static_cast<size_t>(numCh));
    if (numCh == 2 && maxWorkers >= 2)
    {
        if (!processStereo(buffer, sampleRate, wet, result, onProgress, checkpoint))
            return;
    }
    else
    {
        for (int ch = 0; ch < numCh; ++ch)
        {
            const auto report = [&](double fraction)
            {
                if (onProgress)
                    onProgress((ch + fraction) / numCh);
            };
            if (!processChannel(buffer.getReadPointer(ch), numSamples, sampleRate, wet, result[static_cast<size_t>(ch)],
                                report, checkpoint))
                return;
            report(1.0);
        }
    }

    for (int ch = 0; ch < numCh; ++ch)
        buffer.copyFrom(ch, 0, result[static_cast<size_t>(ch)].data(), numSamples);
}

} // namespace silverdaw
