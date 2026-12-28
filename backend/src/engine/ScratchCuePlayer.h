#pragma once

#include <juce_audio_devices/juce_audio_devices.h>

#include <atomic>

namespace silverdaw
{
namespace scratch { class ScratchAudioSource; }
class ScratchCueOutput;

// Only the master pair enters the mixer, meters and limiter. The live platter
// writes the isolated headphone pair during that same pull.
class ScratchCuePlayer final : public juce::AudioSourcePlayer
{
  public:
    explicit ScratchCuePlayer(scratch::ScratchAudioSource& source) : platter(source) {}

    static int outputChannelsFor(const juce::String& type, const juce::String& name);
    static bool hasHeadphonePair(juce::AudioIODevice& device);
    static constexpr int splitChannels = 4;
    void setSeparateOutput(ScratchCueOutput* output, bool requested) noexcept;
    void setHeadphoneLevel(float level) noexcept;
    void prepareOutput(const juce::String& type, const juce::String& name,
                       int activeOutputs, double outputRate, int blockSize);
    void audioDeviceAboutToStart(juce::AudioIODevice* device) override;
    void audioDeviceStopped() override;
    void audioDeviceIOCallbackWithContext(const float* const* inputs, int numInputs,
                                          float* const* outputs, int numOutputs, int numSamples,
                                          const juce::AudioIODeviceCallbackContext& context) override;

  private:
    static constexpr int masterChannels = 2;
    scratch::ScratchAudioSource& platter;
    std::atomic<ScratchCueOutput*> separateOutput{nullptr};
    bool separateRequested = false;
    bool nativeAvailable = false;
    bool hardwareLevel = false;
    std::atomic<float> headphoneLevel{0.0F};
    juce::SmoothedValue<float> cueGain;
};
} // namespace silverdaw
