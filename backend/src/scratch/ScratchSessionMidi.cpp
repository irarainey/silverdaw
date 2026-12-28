#include "ScratchSessionController.h"

namespace silverdaw::scratch
{

// ── MIDI entry points ─────────────────────────────────────────────────────────

bool ScratchSessionController::midiSetTouch(const juce::String& deviceIdentifier,
                                            DeckSide deck, bool touched)
{
    // Pattern replay (ADR 0021, Amendment 15/17) drives the source directly;
    // MIDI touch must not claim ownership or mutate touch state meanwhile.
    if (scratchSource.isPatternReplaying())
        return false;
    if (touched)
    {
        std::scoped_lock lock(sessionMutex);
        if (!session || !scratchSource.isActive()
            || !claimMidiDeck(deviceIdentifier, deck))
            return false;
        if (session->armed)
            beginArmedRecordingLocked();
        return true;
    }
    // Release path.
    return releaseMidiOwner(deviceIdentifier, deck);
}

bool ScratchSessionController::midiMovePlatter(const juce::String& deviceIdentifier,
                                               DeckSide deck,
                                               double deltaTurns,
                                               double timestampMs)
{
    std::scoped_lock lock(sessionMutex);
    if (!session || !scratchSource.isActive() || scratchSource.isPatternReplaying()
        || !claimMidiDeck(deviceIdentifier, deck))
        return false;
    if (session->armed)
        beginArmedRecordingLocked();
    session->midiPlatterTargetTurns = juce::jlimit(
        0.0, scratchSource.lastSourceTurn(), session->midiPlatterTargetTurns + deltaTurns);
    applyPlatterMove(deltaTurns, timestampMs);
    scratchSource.setMidiTargetTurns(session->midiPlatterTargetTurns);

    return true;
}

void ScratchSessionController::primeMidiCrossfader(
    const juce::String& deviceIdentifier, std::optional<double> position, bool reversed)
{
    std::scoped_lock lock(sessionMutex);
    if (!session) return;
    auto& s = *session;
    if (!position && s.midiCrossfaderEligibleDeviceIdentifier == deviceIdentifier)
        s.midiCrossfaderEligibleDeviceIdentifier.reset();
    if (position)
    {
        if (s.crossfaderHasBeenAdjusted || s.ownerDeck || s.status == "recording"
            || scratchSource.isPatternReplaying()) return;
        if (s.midiCrossfaderEligibleDeviceIdentifier
            && *s.midiCrossfaderEligibleDeviceIdentifier != deviceIdentifier)
            return;
        s.initialCrossfaderDevice = deviceIdentifier;
        s.midiCrossfaderReversed = reversed;
        s.crossfaderDisplay = juce::jlimit(0.0, 1.0, *position);
        s.crossfader = reversed ? 1.0 - s.crossfaderDisplay : s.crossfaderDisplay;
    }
    else
    {
        if (s.initialCrossfaderDevice != deviceIdentifier) return;
        s.initialCrossfaderDevice.reset();
        if (s.status == "recording")
        {
            // Keep the level of the in-flight take without retaining device ownership.
            s.crossfaderHasBeenAdjusted = true;
            return;
        }
        s.midiCrossfaderReversed = false;
        alignCrossfader(s.crossfaderDeck.value_or(DeckSide::deck1), {});
    }
    if (scratchSource.isActive()) updateGain();
}

void ScratchSessionController::alignCrossfader(DeckSide deck, const juce::String& deviceIdentifier)
{
    auto& s = *session;
    s.crossfaderDeck = deck;
    if (s.crossfaderHasBeenAdjusted || s.initialCrossfaderDevice == deviceIdentifier) return;
    if (s.initialCrossfaderDevice)
    {
        s.initialCrossfaderDevice.reset();
        if (deviceIdentifier.isEmpty()) s.midiCrossfaderReversed = false;
    }
    s.crossfaderDisplay = deck == DeckSide::deck1 ? 0.0 : 1.0;
    s.crossfader = s.midiCrossfaderReversed ? 1.0 - s.crossfaderDisplay : s.crossfaderDisplay;
}

bool ScratchSessionController::midiSetCrossfader(const juce::String& deviceIdentifier,
                                                 double directedValue,
                                                 double displayValue,
                                                 bool reverseCrossfader)
{
    std::scoped_lock lock(sessionMutex);
    if (!session || !scratchSource.isActive() || scratchSource.isPatternReplaying()
        || deviceIdentifier.isEmpty())
    {
        return false;
    }
    // Crossfader controls are mixer-wide. They may align and update the
    // editor before a platter claims ownership, but never claim a platter.
    if (!session->midiCrossfaderEligibleDeviceIdentifier)
        session->midiCrossfaderEligibleDeviceIdentifier = deviceIdentifier;
    if (*session->midiCrossfaderEligibleDeviceIdentifier != deviceIdentifier)
        return false;
    session->initialCrossfaderDevice.reset();
    if (displayValue >= 0.0) session->midiCrossfaderReversed = reverseCrossfader;
    session->crossfader = juce::jlimit(0.0, 1.0, directedValue);
    session->crossfaderDisplay = displayValue >= 0.0
        ? juce::jlimit(0.0, 1.0, displayValue)
        : (session->midiCrossfaderReversed
               ? 1.0 - session->crossfader
               : session->crossfader);
    session->crossfaderHasBeenAdjusted = true;
    updateGain();

    if (recorder.state() == ScratchActionRecorder::State::recording)
        recorder.recordCrossfader(session->crossfader);
    return true;
}

bool ScratchSessionController::setMidiCrossfaderDirection(
    const juce::String& deviceIdentifier, bool reverseCrossfader)
{
    std::scoped_lock lock(sessionMutex);
    if (!session || !scratchSource.isActive()
        || (session->midiCrossfaderEligibleDeviceIdentifier != deviceIdentifier
            && session->initialCrossfaderDevice != deviceIdentifier)
        || session->midiCrossfaderReversed == reverseCrossfader)
    {
        return false;
    }
    session->midiCrossfaderReversed = reverseCrossfader;
    session->crossfader = 1.0 - session->crossfader;
    updateGain();
    return true;
}

void ScratchSessionController::setSelectedMidiDeck(
    const juce::String& deviceIdentifier, DeckSide deck, bool reverseCrossfader)
{
    std::scoped_lock lock(sessionMutex);
    if (!session)
        return;
    session->selectedDeck = deck;
    session->midiCrossfaderEligibleDeviceIdentifier = deviceIdentifier;
    session->midiCrossfaderReversed = reverseCrossfader;
    alignCrossfader(deck, deviceIdentifier);
    if (scratchSource.isActive())
        updateGain();
}

bool ScratchSessionController::releaseMidiOwner(
    const juce::String& deviceIdentifier,
    std::optional<DeckSide> deck)
{
    std::scoped_lock lock(sessionMutex);
    if (!session || !scratchSource.isActive()
        || !session->ownerDeviceIdentifier
        || *session->ownerDeviceIdentifier != deviceIdentifier
        || (deck && session->ownerDeck != deck))
    {
        return false;
    }
    scratchSource.setTouched(false);
    scratchSource.seekTurns(session->midiPlatterTargetTurns);
    session->ownerDeck.reset();
    session->ownerDeviceIdentifier.reset();
    resetOwnerTimestamp();
    updateGain();
    return true;
}

bool ScratchSessionController::claimMidiDeck(
    const juce::String& deviceIdentifier, DeckSide deck)
{
    auto& s = *session;
    if (deviceIdentifier.isEmpty()
        || (s.ownerDeck && *s.ownerDeck != deck)
        || (s.ownerDeviceIdentifier && *s.ownerDeviceIdentifier != deviceIdentifier)
        || (s.ownerDeck && !s.ownerDeviceIdentifier))
    {
        return false;
    }
    if (!s.ownerDeck)
    {
        s.ownerDeck = deck;
        s.selectedDeck = deck;
        s.ownerDeviceIdentifier = deviceIdentifier;
        s.midiCrossfaderEligibleDeviceIdentifier = deviceIdentifier;
        alignCrossfader(deck, deviceIdentifier);
        resetOwnerTimestamp();
        updateGain();
        s.midiPlatterTargetTurns = scratchSource.snapshot().platterTurns;
        scratchSource.setMidiTargetTurns(s.midiPlatterTargetTurns);
        scratchSource.setTouched(true);
    }
    return true;
}

} // namespace silverdaw::scratch
