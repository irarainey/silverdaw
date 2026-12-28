#include "ScratchCueOutput.h"
#include "ScratchCuePlayer.h"

#include <cmath>

namespace silverdaw
{
ScratchCueOutput::ScratchCueOutput(double mainRate, int mainBlock, double outputRate,
                                   int outputBlock, bool hardwareVolume)
    : buffer(2, mainBlock), hardwareLevel(hardwareVolume), sourceRate(mainRate),
      cueRate(outputRate), ratio(mainRate / outputRate),
      prefill(mainBlock + static_cast<int>(std::ceil(outputBlock * ratio))),
      ring(2, 5 * prefill), wrapped(2, prefill + 2), fifo(ring.getNumSamples())
{
}

ScratchCueOutput::~ScratchCueOutput()
{
    if (device)
    {
        device->stop();
        device->close();
    }
}

bool ScratchCueOutput::start(std::unique_ptr<juce::AudioIODevice> output)
{
    device = std::move(output);
    device->start(this);
    return device->isPlaying() && isRunning();
}

void ScratchCueOutput::audioDeviceAboutToStart(juce::AudioIODevice* output)
{
    prepareOutput(output->getCurrentSampleRate(), ScratchCuePlayer::hasHeadphonePair(*output));
}

void ScratchCueOutput::prepareOutput(double rate, bool hasHeadphonePair) noexcept
{
    running.store(rate == cueRate && hasHeadphonePair, std::memory_order_release);
}

void ScratchCueOutput::audioDeviceStopped()
{
    running.store(false, std::memory_order_release);
}

void ScratchCueOutput::push(int samples) noexcept
{
    if (samples > fifo.getFreeSpace()) return;
    auto write = fifo.write(samples);
    for (int channel = 0; channel < 2; ++channel)
    {
        ring.copyFrom(channel, write.startIndex1, buffer, channel, 0, write.blockSize1);
        if (write.blockSize2 > 0)
            ring.copyFrom(channel, write.startIndex2, buffer, channel, write.blockSize1,
                          write.blockSize2);
    }
    sending.store(true, std::memory_order_release);
}

void ScratchCueOutput::resetReader() noexcept
{
    for (auto& resampler : resamplers) resampler.reset();
    primed = false;
    drift = 0.0;
}

void ScratchCueOutput::audioDeviceIOCallbackWithContext(
    const float* const* /*inputs*/, int /*numInputs*/, float* const* outputs, int numOutputs,
    int samples, const juce::AudioIODeviceCallbackContext& /*context*/)
{
    for (int ch = 0; ch < numOutputs; ++ch)
        if (outputs[ch] != nullptr) juce::FloatVectorOperations::clear(outputs[ch], samples);
    if (numOutputs != ScratchCuePlayer::splitChannels || !outputs[2] || !outputs[3]
        || samples <= 0 || !isRunning()) return;

    auto ready = fifo.getNumReady();
    if (!sending.load(std::memory_order_acquire))
    {
        fifo.finishedRead(ready);
        if (primed) resetReader();
        return;
    }
    if (ready > 3 * prefill)
    {
        fifo.finishedRead(ready - prefill);
        ready = prefill;
        resetReader();
    }
    if (!primed && ready < prefill) return;

    // Average over driver jitter; trim up to 0.1% for the two independent clocks.
    const double error = static_cast<double>(ready - prefill) / prefill;
    drift += 0.01 * (juce::jlimit(-0.001, 0.001, error * 0.002) - drift);
    const auto step = ratio * (1.0 + drift);
    const auto needed = static_cast<int>(std::ceil(step * samples)) + 1;
    if (needed > wrapped.getNumSamples()) return;
    const int available = juce::jmin(ready, needed);
    if (available == 0)
    {
        if (primed) resetReader();
        return;
    }
    primed = true;
    int start, first, secondStart, second;
    fifo.prepareToRead(available, start, first, secondStart, second);
    int used = 0;
    for (int ch = 0; ch < 2; ++ch)
    {
        auto* out = outputs[ch + 2];
        const auto* input = ring.getReadPointer(ch, start);
        if (second > 0)
        {
            wrapped.copyFrom(ch, 0, input, first);
            wrapped.copyFrom(ch, first, ring.getReadPointer(ch, secondStart), second);
            input = wrapped.getReadPointer(ch);
        }
        used = resamplers[ch].process(step, input, out, samples, available, 0);
        juce::FloatVectorOperations::clip(out, out, -1.0F, 1.0F, samples);
    }
    fifo.finishedRead(used);
    if (available < needed && used == available) resetReader();
}
} // namespace silverdaw
