#pragma once

#include <juce_audio_devices/juce_audio_devices.h>

namespace silverdaw
{
// The main callback owns the write side. Only the headphones callback advances
// the read position, including when it drops stale audio after a driver stall.
class ScratchCueOutput final : public juce::AudioIODeviceCallback
{
  public:
    ScratchCueOutput(double mainRate, int mainBlock, double outputRate, int outputBlock,
                     bool hardwareVolume);
    ~ScratchCueOutput() override;
    bool start(std::unique_ptr<juce::AudioIODevice> output);
    void prepareOutput(double rate, bool hasHeadphonePair) noexcept;
    bool isRunning() const noexcept { return running.load(std::memory_order_acquire); }
    void push(int samples) noexcept;
    void silence() noexcept { sending.store(false, std::memory_order_release); }
    void audioDeviceAboutToStart(juce::AudioIODevice* output) override;
    void audioDeviceStopped() override;
    void audioDeviceError(const juce::String& /*errorMessage*/) override { audioDeviceStopped(); }
    void audioDeviceIOCallbackWithContext(const float* const* inputs, int numInputs,
                                          float* const* outputs, int numOutputs, int samples,
                                          const juce::AudioIODeviceCallbackContext& context) override;

    juce::AudioBuffer<float> buffer;
    const bool hardwareLevel;
    const double sourceRate;

  private:
    void resetReader() noexcept;
    const double cueRate;
    const double ratio;
    const int prefill;
    juce::AudioBuffer<float> ring;
    juce::AudioBuffer<float> wrapped;
    juce::AbstractFifo fifo;
    juce::LagrangeInterpolator resamplers[2];
    bool primed = false;
    double drift = 0.0;
    std::atomic<bool> running{false};
    std::atomic<bool> sending{false};
    std::unique_ptr<juce::AudioIODevice> device;
};
} // namespace silverdaw
