#include "AudioEngine.h"
#include "Log.h"
#include "ScratchCueOutput.h"
#include "midi/MidiControllerProfiles.h"

namespace silverdaw
{
namespace
{
std::unique_ptr<ScratchCueOutput> openCueOutput(
    juce::AudioDeviceManager& manager, const juce::String& typeName,
    const juce::String& name, double mainRate, int mainBlock)
{
    if (ScratchCuePlayer::outputChannelsFor(typeName, name) != ScratchCuePlayer::splitChannels)
        return {};

    for (auto* type : manager.getAvailableDeviceTypes())
    {
        if (!type || type->getTypeName() != typeName) continue;
        if (!type->getDeviceNames(false).contains(name)) type->scanForDevices();
        if (!type->getDeviceNames(false).contains(name)) return {};
        std::unique_ptr<juce::AudioIODevice> device(type->createDevice(name, {}));
        if (!device || device->getName() != name) return {};

        const auto rates = device->getAvailableSampleRates();
        auto rate = device->getCurrentSampleRate();
        if (rate <= 0.0 && !rates.isEmpty()) rate = rates.contains(mainRate) ? mainRate : rates[0];
        if (rate <= 0.0) return {};
        juce::BigInteger channels;
        channels.setRange(0, ScratchCuePlayer::splitChannels, true);
        const auto error = device->open({}, channels, rate, device->getDefaultBufferSize());
        if (error.isNotEmpty())
        {
            log::warn("audio", "opening cue output failed: " + error);
            return {};
        }
        const auto cueRate = device->getCurrentSampleRate();
        const auto cueBlock = device->getCurrentBufferSizeSamples();
        if (cueRate <= 0.0 || cueBlock <= 0 || !ScratchCuePlayer::hasHeadphonePair(*device))
            return {};

        auto output = std::make_unique<ScratchCueOutput>(
            mainRate, mainBlock, cueRate, cueBlock, headphoneRouteFor(name) == HeadphoneRoute::hardwareLevel);
        if (!output->start(std::move(device))) return {};
        log::info("audio", "scratch cue output: " + typeName + " / " + name
                              + " mainRate=" + juce::String(mainRate, 0)
                              + " cueRate=" + juce::String(cueRate, 0)
                              + " buffer=" + juce::String(cueBlock));
        return output;
    }
    return {};
}
} // namespace

void AudioEngine::publishScratchCueOutput(bool separate)
{
    // Fence JUCE's current callback on the message thread before retiring its
    // borrowed pointer. Opening, stopping and destroying devices stay outside.
    const juce::ScopedLock guard(deviceManager.getAudioCallbackLock());
    sourcePlayer.setSeparateOutput(separate ? cueOutput.get() : nullptr, separate);
}

void AudioEngine::closeScratchCueOutput()
{
    if (cueDeviceName.isEmpty() && !cueOutput) return;
    publishScratchCueOutput(false);
    cueOutput.reset();
}

void AudioEngine::setScratchCueOutput(const juce::String& typeName, const juce::String& deviceName)
{
    if (cueTypeName == typeName && cueDeviceName == deviceName) return;
    closeScratchCueOutput();
    cueTypeName = typeName;
    cueDeviceName = deviceName;
    refreshScratchCueOutput();
}

void AudioEngine::refreshScratchCueOutput()
{
    if (cueDeviceName.isEmpty() || !hasActiveScratchSession() || !isAudioReady()) return;
    const auto& main = devicesSnapshot;
    if (cueTypeName == main.currentTypeName && cueDeviceName == main.currentDeviceName)
    {
        if (cueOutput) closeScratchCueOutput();
        return;
    }
    if (cueOutput && cueOutput->isRunning() && cueOutput->sourceRate == main.currentSampleRate
        && cueOutput->buffer.getNumSamples() == main.currentBufferSize)
    {
        if (scratchSource.cueState() == scratch::ScratchAudioSource::CueState::unavailable)
            publishScratchCueOutput(true);
        return;
    }
    closeScratchCueOutput();
    if (main.currentSampleRate > 0.0 && main.currentBufferSize > 0)
        cueOutput = openCueOutput(deviceManager, cueTypeName, cueDeviceName,
                                  main.currentSampleRate, main.currentBufferSize);
    // An unavailable explicit route must never fall through to another pair.
    publishScratchCueOutput(true);
    if (!cueOutput)
        log::warn("audio", "scratch cue unavailable: " + cueTypeName + " / " + cueDeviceName);
}
} // namespace silverdaw
