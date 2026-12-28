#include "AudioEngine.h"

namespace silverdaw
{

juce::String AudioEngine::beginScratchSession(const juce::String& clipId)
{
    const auto id = scratchController.beginSession(clipId);
    refreshScratchCueOutput();
    return id;
}

bool AudioEngine::completeScratchSession(
    const juce::String& sessionId,
    std::shared_ptr<const juce::AudioBuffer<float>> preparedAudio,
    double preparedSampleRate)
{
    return scratchController.completeSession(sessionId, std::move(preparedAudio), preparedSampleRate);
}

bool AudioEngine::failScratchSession(const juce::String& sessionId,
                                     const juce::String& error)
{
    if (!scratchController.failSession(sessionId, error)) return false;
    closeScratchCueOutput();
    return true;
}

bool AudioEngine::setScratchPreparationProgress(
    const juce::String& sessionId, double progress)
{
    return scratchController.setPreparationProgress(sessionId, progress);
}

bool AudioEngine::closeScratchSession(const juce::String& sessionId)
{
    if (!scratchController.closeSession(sessionId)) return false;
    closeScratchCueOutput();
    return true;
}

bool AudioEngine::beginScratchBackingPreparation(const juce::String& sessionId)
{
    return scratchController.beginBackingPreparation(sessionId);
}

bool AudioEngine::completeScratchBacking(
    const juce::String& sessionId,
    std::shared_ptr<const juce::AudioBuffer<float>> preparedAudio,
    double preparedSampleRate)
{
    return scratchController.completeBacking(sessionId, std::move(preparedAudio), preparedSampleRate);
}

bool AudioEngine::failScratchBacking(const juce::String& sessionId,
                                     const juce::String& error)
{
    return scratchController.failBacking(sessionId, error);
}

bool AudioEngine::clearScratchBacking(const juce::String& sessionId)
{
    return scratchController.clearBacking(sessionId);
}

bool AudioEngine::controlScratchSession(const scratch::SessionControlPayload& control)
{
    return scratchController.controlSession(control);
}

bool AudioEngine::scratchMidiRecordToggle()
{
    return scratchController.midiRecordToggle();
}

bool AudioEngine::scratchMidiSetTouch(const juce::String& deviceIdentifier,
                                      scratch::DeckSide deck,
                                      bool touched)
{
    return scratchController.midiSetTouch(deviceIdentifier, deck, touched);
}

bool AudioEngine::scratchMidiMovePlatter(const juce::String& deviceIdentifier,
                                         scratch::DeckSide deck,
                                         double deltaTurns,
                                         double timestampMs)
{
    return scratchController.midiMovePlatter(deviceIdentifier, deck, deltaTurns, timestampMs);
}

bool AudioEngine::scratchMidiSetCrossfader(const juce::String& deviceIdentifier,
                                           double directedValue,
                                           double displayValue,
                                           bool reverseCrossfader)
{
    return scratchController.midiSetCrossfader(
        deviceIdentifier, directedValue, displayValue, reverseCrossfader);
}

void AudioEngine::primeScratchMidiCrossfader(const juce::String& deviceIdentifier,
                                             std::optional<double> position, bool reversed)
{
    scratchController.primeMidiCrossfader(deviceIdentifier, position, reversed);
}

bool AudioEngine::setScratchMidiCrossfaderDirection(
    const juce::String& deviceIdentifier, bool reverseCrossfader)
{
    return scratchController.setMidiCrossfaderDirection(
        deviceIdentifier, reverseCrossfader);
}

void AudioEngine::setScratchRealismLevel(scratch::ScratchRealismLevel level) noexcept
{
    scratchSource.setRealismLevel(level);
}

bool AudioEngine::hasActiveScratchSession() const
{
    return scratchController.hasActiveSession();
}

void AudioEngine::setScratchMidiSelectedDeck(
    const juce::String& deviceIdentifier, scratch::DeckSide deck,
    bool reverseCrossfader)
{
    scratchController.setSelectedMidiDeck(
        deviceIdentifier, deck, reverseCrossfader);
}

bool AudioEngine::releaseScratchMidiOwner(
    const juce::String& deviceIdentifier,
    std::optional<scratch::DeckSide> deck)
{
    return scratchController.releaseMidiOwner(deviceIdentifier, deck);
}

bool AudioEngine::reconcileScratchSessionSourceEnd()
{
    return scratchController.reconcileSourceEnd();
}

std::optional<AudioEngine::ScratchSessionSnapshot>
AudioEngine::getScratchSessionSnapshot() const
{
    return scratchController.getSnapshot();
}

std::optional<scratch::Pattern> AudioEngine::takeScratchRecordingPattern()
{
    return scratchController.takeCompletedPattern();
}

std::shared_ptr<const juce::AudioBuffer<float>>
AudioEngine::getScratchPreparedSource() const
{
    return scratchController.preparedSourceAudio();
}

double AudioEngine::getScratchPreparedSourceSampleRate() const
{
    return scratchController.preparedSourceSampleRate();
}

} // namespace silverdaw
