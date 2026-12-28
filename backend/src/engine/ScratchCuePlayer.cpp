#include "ScratchCuePlayer.h"
#include "ScratchCueOutput.h"

#include "midi/MidiControllerProfiles.h"
#include "scratch/ScratchAudioSource.h"

namespace silverdaw
{
namespace
{
HeadphoneRoute cueRoute(const juce::String& type, const juce::String& name)
{
    if (type != "ASIO" && !type.startsWith("Windows Audio")) return HeadphoneRoute::none;
    return headphoneRouteFor(name);
}
}

int ScratchCuePlayer::outputChannelsFor(const juce::String& type, const juce::String& name)
{
    // Never assume that outputs 3/4 on an unrelated interface are headphones.
    return cueRoute(type, name) == HeadphoneRoute::none ? masterChannels : splitChannels;
}

void ScratchCuePlayer::setHeadphoneLevel(float level) noexcept
{
    headphoneLevel.store(juce::jlimit(0.0F, 1.0F, level), std::memory_order_relaxed);
}

void ScratchCuePlayer::setSeparateOutput(ScratchCueOutput* output, bool requested) noexcept
{
    separateRequested = requested;
    separateOutput.store(output, std::memory_order_release);
    cueGain.setCurrentAndTargetValue(0.0F);
    platter.setCueAvailable(requested ? output != nullptr : nativeAvailable);
}

void ScratchCuePlayer::prepareOutput(const juce::String& type, const juce::String& name,
                                     int activeOutputs, double outputRate, int blockSize)
{
    const auto route = cueRoute(type, name);
    hardwareLevel = route == HeadphoneRoute::hardwareLevel;
    nativeAvailable = route != HeadphoneRoute::none && activeOutputs == splitChannels;
    platter.setCueAvailable(!separateRequested && nativeAvailable);
    cueGain.reset(outputRate, 0.005);
    cueGain.setCurrentAndTargetValue(0.0F);
    prepareToPlay(outputRate, blockSize);
}

bool ScratchCuePlayer::hasHeadphonePair(juce::AudioIODevice& device)
{
    juce::BigInteger expected;
    expected.setRange(0, splitChannels, true);
    if (device.getActiveOutputChannels() != expected) return false;
    // Shared WASAPI may accept four channels but downmix them into a stereo endpoint.
    const auto& type = device.getTypeName();
    if (type.startsWith("Windows Audio") && type != "Windows Audio (Exclusive Mode)")
    {
        const auto layout = device.getDefaultOutputChannels();
        if (!layout || *layout != expected) return false;
    }
    return true;
}

void ScratchCuePlayer::audioDeviceAboutToStart(juce::AudioIODevice* device)
{
    prepareOutput(device->getTypeName(), device->getName(),
                  hasHeadphonePair(*device) ? splitChannels : masterChannels,
                  device->getCurrentSampleRate(), device->getCurrentBufferSizeSamples());
}

void ScratchCuePlayer::audioDeviceStopped()
{
    nativeAvailable = false;
    platter.setCueAvailable(false);
    juce::AudioSourcePlayer::audioDeviceStopped();
}

void ScratchCuePlayer::audioDeviceIOCallbackWithContext(
    const float* const* inputs, int numInputs, float* const* outputs, int numOutputs,
    int numSamples, const juce::AudioIODeviceCallbackContext& context)
{
    for (int ch = masterChannels; ch < numOutputs; ++ch)
        if (outputs[ch] != nullptr)
            juce::FloatVectorOperations::clear(outputs[ch], numSamples);

    const auto renderMaster = [&]
    {
        juce::AudioSourcePlayer::audioDeviceIOCallbackWithContext(
            inputs, numInputs, outputs, juce::jmin(numOutputs, masterChannels), numSamples, context);
    };
    auto* external = separateOutput.load(std::memory_order_acquire);
    if (external != nullptr && !external->isRunning())
    {
        platter.setCueAvailable(false);
        renderMaster();
        return;
    }
    if (numOutputs < masterChannels || outputs[0] == nullptr || outputs[1] == nullptr
        || (external != nullptr && numSamples > external->buffer.getNumSamples())
        || (external == nullptr && (numOutputs != splitChannels || outputs[2] == nullptr
                                    || outputs[3] == nullptr)))
    {
        renderMaster();
        return;
    }

    const bool enabled = platter.cueState() == scratch::ScratchAudioSource::CueState::on;
    const bool hardware = external != nullptr ? external->hardwareLevel : hardwareLevel;
    const float level = hardware ? 1.0F : headphoneLevel.load(std::memory_order_relaxed);
    cueGain.setTargetValue(enabled ? level : 0.0F);
    if (!cueGain.isSmoothing() && cueGain.getCurrentValue() == 0.0F)
    {
        if (external != nullptr) external->silence();
        renderMaster();
        return;
    }

    const auto* cueChannels = external != nullptr ? external->buffer.getArrayOfWritePointers()
                                                 : outputs + masterChannels;
    juce::AudioBuffer<float> cue(cueChannels, masterChannels, numSamples);
    if (external != nullptr) cue.clear();
    platter.setCueOutput(&cue);
    renderMaster();
    platter.setCueOutput(nullptr);
    cueGain.applyGain(cue, numSamples);
    if (external != nullptr)
    {
        external->push(numSamples);
        return;
    }
    for (int ch = 0; ch < cue.getNumChannels(); ++ch)
    {
        auto* samples = cue.getWritePointer(ch);
        juce::FloatVectorOperations::clip(samples, samples, -1.0F, 1.0F, numSamples);
    }
}
} // namespace silverdaw
