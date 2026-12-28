#include "ScratchAudioSource.h"
#include "ScratchPatternEvaluator.h"

#include <algorithm>
#include <iterator>
#include <thread>

namespace silverdaw::scratch
{

ScratchAudioSource::ScratchAudioSource() = default;

ScratchAudioSource::ScratchAudioSource(
    std::shared_ptr<const juce::AudioBuffer<float>> preparedAudio,
    double preparedSampleRate)
    : audio(std::move(preparedAudio)),
      sourceSampleRate(juce::jmax(1.0, preparedSampleRate))
{
    active.store(audio != nullptr && audio->getNumSamples() > 0,
                 std::memory_order_release);
}

void ScratchAudioSource::waitForCallbackQuiescence() const noexcept
{
    // Spin-yield until no callback is in-flight.  Called only from message/
    // control threads — never from the audio callback.
    while (callbackInFlight.load(std::memory_order_acquire) > 0)
        std::this_thread::yield();
}

void ScratchAudioSource::activate(
    std::shared_ptr<const juce::AudioBuffer<float>> preparedAudio,
    double preparedSampleRate)
{
    // 1. Gate: prevent new callbacks from doing work.
    active.store(false, std::memory_order_release);
    // 2. Wait for any in-flight callback to finish.
    waitForCallbackQuiescence();
    // 3. Now safe to mutate non-atomic fields.
    audio = std::move(preparedAudio);
    sourceSampleRate = juce::jmax(1.0, preparedSampleRate);
    sourceSamplesPerOutputSample = sourceSampleRate / outputSampleRate;
    motorPlaying.store(false, std::memory_order_release);
    setTouched(false);
    manualSemanticRate.store(0.0, std::memory_order_release);
    targetGain.store(1.0F, std::memory_order_release);
    outputSampleCounter.store(0, std::memory_order_release);
    pendingSeekSourceSample.store(0, std::memory_order_release);
    publishedSourcePosition.store(0.0, std::memory_order_release);
    publishedSemanticRate.store(0.0, std::memory_order_release);
    sourceEndReached.store(false, std::memory_order_release);
    seekGeneration.fetch_add(1, std::memory_order_acq_rel);
    VinylScratchProcessor::Settings settings;
    settings.maxAbsRate = juce::jmin(32.0, 8.0 * sourceSamplesPerOutputSample);
    processor.prepare(outputSampleRate, settings);
    processor.reset(0.0, 0.0, 1.0F);
    realismProcessor.prepare(outputSampleRate);
    cueRealismProcessor.prepare(outputSampleRate);
    appliedSeekGeneration = seekGeneration.load(std::memory_order_acquire);
    // 4. Re-enable.
    active.store(audio != nullptr && audio->getNumSamples() > 0,
                 std::memory_order_release);
}

void ScratchAudioSource::deactivate() noexcept
{
    // 1. Gate: stop callbacks from doing work.
    active.store(false, std::memory_order_release);
    // 2. Wait for any in-flight callback.
    waitForCallbackQuiescence();
    // 3. Silence atomics — do NOT release the audio buffer here;
    //    a subsequent activate() or destructor handles that.
    motorPlaying.store(false, std::memory_order_release);
    setTouched(false);
    endRenderedPlatterCapture();
    setCueEnabled(false);
    targetGain.store(0.0F, std::memory_order_release);
    publishedSourcePosition.store(0.0, std::memory_order_release);
    publishedSemanticRate.store(0.0, std::memory_order_release);
    sourceEndReached.store(false, std::memory_order_release);
}

void ScratchAudioSource::prepareToPlay(int samplesPerBlockExpected, double newOutputSampleRate)
{
    juce::ignoreUnused(samplesPerBlockExpected);
    outputSampleRate = juce::jmax(1.0, newOutputSampleRate);
    sourceSamplesPerOutputSample = sourceSampleRate / outputSampleRate;
    VinylScratchProcessor::Settings settings;
    settings.maxAbsRate = juce::jmin(32.0, 8.0 * sourceSamplesPerOutputSample);
    processor.prepare(outputSampleRate, settings);
    processor.reset(
        pendingSeekSourceSample.load(std::memory_order_acquire),
        0.0,
        targetGain.load(std::memory_order_acquire));
    realismProcessor.prepare(outputSampleRate);
    cueRealismProcessor.prepare(outputSampleRate);
    appliedSeekGeneration = seekGeneration.load(std::memory_order_acquire);
    sourceEndReached.store(false, std::memory_order_release);
}

void ScratchAudioSource::renderReplayGain(const juce::AudioSourceChannelInfo& info,
                                          const PatternReplaySnapshot& replay,
                                          const EvalResult& blockMidpoint) noexcept
{
    if (!replay.hasCrossfaderCuts)
    {
        processor.setTargetGain(static_cast<float>(blockMidpoint.crossfaderGain));
        processor.process(*audio, *info.buffer, info.startSample, info.numSamples);
        replayCrossfaderPosition.store(blockMidpoint.crossfaderPosition, std::memory_order_release);
        return;
    }

    // Split at every knot, not just cuts: the outgoing ramp can end in this same callback.
    const auto& lane = replay.crossfader;
    double position = 0.0;
    for (int start = 0; start < info.numSamples;)
    {
        const auto sample = replayOutputSamples + start;
        const double timeUs = static_cast<double>(sample) * 1000000.0 / outputSampleRate;
        const auto next = std::upper_bound(lane.begin(), lane.end(), sample,
            [&](std::int64_t s, const CrossfaderKeyframe& kf) {
                return s < firstSampleAtOrAfterUs(kf.timeUs, outputSampleRate);
            });
        // The cropped lane includes both endpoints; only in-crop samples are rendered.
        const auto& previous = *std::prev(next);
        const double slope = (next->value - previous.value)
                             / static_cast<double>(next->timeUs - previous.timeUs);
        position = previous.value + slope * (timeUs - static_cast<double>(previous.timeUs));
        const double positionStep = slope * 1000000.0 / outputSampleRate;
        const int count = static_cast<int>(std::min<std::int64_t>(info.numSamples - start,
            firstSampleAtOrAfterUs(next->timeUs, outputSampleRate) - sample));
        processor.setTargetGain(static_cast<float>(
            ScratchPatternEvaluator::linearV1Gain(position, replay.ownerDeck)));
        const double gainStep = replay.ownerDeck == DeckSide::deck1 ? -positionStep : positionStep;
        processor.process(*audio, *info.buffer, info.startSample + start, count, gainStep);
        position += (count - 1) * positionStep;
        start += count;
    }
    replayCrossfaderPosition.store(position, std::memory_order_release);
}

void ScratchAudioSource::releaseResources()
{
}

void ScratchAudioSource::getNextAudioBlock(const juce::AudioSourceChannelInfo& info)
{
    if (info.buffer == nullptr || info.numSamples <= 0)
        return;

    // Acquire the in-flight guard BEFORE checking active.
    callbackInFlight.fetch_add(1, std::memory_order_acq_rel);

    if (!active.load(std::memory_order_acquire)
        || audio == nullptr || audio->getNumChannels() <= 0 || audio->getNumSamples() <= 0)
    {
        info.clearActiveBufferRegion();
        callbackInFlight.fetch_sub(1, std::memory_order_release);
        return;
    }

    const auto requestedSeekGeneration = seekGeneration.load(std::memory_order_acquire);
    if (requestedSeekGeneration != appliedSeekGeneration)
    {
        processor.reset(
            pendingSeekSourceSample.load(std::memory_order_acquire),
            0.0,
            targetGain.load(std::memory_order_acquire));
        appliedSeekGeneration = requestedSeekGeneration;
    }

    const auto blockStart = outputSampleCounter.load(std::memory_order_relaxed);
    const auto* replay = replaySnapshot.load(std::memory_order_acquire);
    if (replay != nullptr)
    {
        const auto timeUs = static_cast<std::int64_t>(
            static_cast<double>(replayOutputSamples) * 1000000.0 / outputSampleRate);
        const auto replayDurationUs = replay->durationUs();
        const auto endSample = firstSampleAtOrAfterUs(replayDurationUs, outputSampleRate);
        const int count = static_cast<int>(std::clamp<std::int64_t>(
            endSample - replayOutputSamples, 0, info.numSamples));
        if (count > 0)
        {
            const auto midpointUs = timeUs + static_cast<std::int64_t>(
                static_cast<double>(count) * 500000.0 / outputSampleRate);
            const auto evaluation = ScratchPatternEvaluator::evaluate(
                *replay, juce::jmin(replayDurationUs - 1, midpointUs));
            processor.setManualWeightEngaged(false);
            processor.setTargetRate(evaluation.playbackRate * sourceSamplesPerOutputSample);
            renderReplayGain({info.buffer, info.startSample, count}, *replay, evaluation);
            replayOutputSamples += count;
            publishedSemanticRate.store(juce::jlimit(-8.0, 8.0, evaluation.playbackRate),
                                        std::memory_order_release);
        }
        if (count < info.numSamples)
            info.buffer->clear(info.startSample + count, info.numSamples - count);
        outputSampleCounter.store(blockStart + info.numSamples, std::memory_order_release);
        publishedSourcePosition.store(processor.getSourcePosition(), std::memory_order_release);
        const bool finished = replayOutputSamples >= endSample;
        replayNormalized.store(finished ? 1.0 : static_cast<double>(timeUs) / static_cast<double>(replayDurationUs),
                               std::memory_order_release);
        if (finished)
        {
            processor.reset(processor.getSourcePosition(), 0.0, 0.0f);
            motorPlaying.store(false, std::memory_order_release);
            setTouched(false);
            publishedSemanticRate.store(0.0, std::memory_order_release);
            replaySnapshot.store(nullptr, std::memory_order_release);
            sourceEndReached.store(true, std::memory_order_release);
        }
        callbackInFlight.fetch_sub(1, std::memory_order_release);
        return;
    }

    double semanticRate = 0.0;
    const bool playing = motorPlaying.load(std::memory_order_acquire);
    const bool touched = platterTouched.load(std::memory_order_acquire);
    if (touched && blockStart < manualRateUntilOutputSample.load(std::memory_order_acquire))
    {
        semanticRate = manualSemanticRate.load(std::memory_order_acquire);
    }
    const auto midiTarget = touched ? midiTargetSourceSample.load(std::memory_order_acquire) : -1.0;
    processor.setManualWeightEngaged(touched);
    if (midiTarget >= 0.0)
        processor.setPlatterTarget(midiTarget, semanticRate * sourceSamplesPerOutputSample);
    else if (playing && !touched)
        processor.setMotorRate(sourceSamplesPerOutputSample);
    else
        processor.setTargetRate(semanticRate * sourceSamplesPerOutputSample);
    processor.setTargetGain(targetGain.load(std::memory_order_acquire));
    processor.process(*audio, *info.buffer, info.startSample, info.numSamples, 0.0, cueOutput);
    const auto renderedSemanticRate =
        sourceSamplesPerOutputSample > 0.0
            ? processor.getCurrentRate() / sourceSamplesPerOutputSample
            : 0.0;
    const auto level = realismLevel.load(std::memory_order_acquire);
    realismProcessor.process(
        *info.buffer, info.startSample, info.numSamples, renderedSemanticRate,
        processor.getCurrentGain(), touched, level);
    if (cueOutput != nullptr)
        cueRealismProcessor.process(*cueOutput, 0, info.numSamples, renderedSemanticRate,
                                    1.0F, touched, level);

    const auto sourceSamples = audio->getNumSamples();
    const auto lastSourceSample = juce::jmax(0, sourceSamples - 1);
    const auto sourcePosition = juce::jlimit(
        0.0, static_cast<double>(lastSourceSample), processor.getSourcePosition());
    const bool reachedForwardEnd =
        playing && !touched && sourcePosition >= static_cast<double>(lastSourceSample);

    const auto nextOutputSample = blockStart + info.numSamples;
    outputSampleCounter.store(nextOutputSample, std::memory_order_release);
    publishedSourcePosition.store(sourcePosition, std::memory_order_release);
    if (renderedCaptureActive.load(std::memory_order_acquire))
    {
        const auto write = renderedCaptureWrite.load(std::memory_order_relaxed);
        const auto next = (write + 1) % kRenderedCaptureCapacity;
        if (next != renderedCaptureRead.load(std::memory_order_acquire))
        {
            const auto start = renderedCaptureStartSample.load(std::memory_order_relaxed);
            renderedCapture[write] = {
                (nextOutputSample - start) * 1000000 / static_cast<std::int64_t>(outputSampleRate),
                VinylScratchProcessor::turnsForSeconds(sourcePosition / sourceSampleRate),
                touched};
            renderedCaptureWrite.store(next, std::memory_order_release);
        }
        else
            renderedCaptureOverflow.store(true, std::memory_order_release);
    }
    const auto semanticRateOut =
        sourceSamplesPerOutputSample > 0.0
            ? (reachedForwardEnd ? 0.0
                                 : processor.getCurrentRate() / sourceSamplesPerOutputSample)
            : 0.0;
    publishedSemanticRate.store(
        juce::jlimit(-8.0, 8.0, semanticRateOut),
        std::memory_order_release);
    if (reachedForwardEnd)
        sourceEndReached.store(true, std::memory_order_release);

    callbackInFlight.fetch_sub(1, std::memory_order_release);
}

void ScratchAudioSource::setPlaying(bool shouldPlay) noexcept
{
    motorPlaying.store(shouldPlay, std::memory_order_release);
    if (shouldPlay)
        sourceEndReached.store(false, std::memory_order_release);
}

void ScratchAudioSource::setTouched(bool isTouched) noexcept
{
    platterTouched.store(isTouched, std::memory_order_release);
    if (!isTouched)
    {
        midiTargetSourceSample.store(-1.0, std::memory_order_release);
        manualRateUntilOutputSample.store(0, std::memory_order_release);
    }
}

void ScratchAudioSource::setMidiTargetTurns(double turns) noexcept
{
    midiTargetSourceSample.store(VinylScratchProcessor::secondsForTurns(turns) * sourceSampleRate,
                                 std::memory_order_release);
}

void ScratchAudioSource::setManualRate(double semanticRate, double holdSeconds) noexcept
{
    manualSemanticRate.store(juce::jlimit(-8.0, 8.0, semanticRate), std::memory_order_release);
    const auto holdSamples = static_cast<std::int64_t>(
        juce::jmax(0.0, holdSeconds) * outputSampleRate);
    manualRateUntilOutputSample.store(
        outputSampleCounter.load(std::memory_order_acquire) + holdSamples,
        std::memory_order_release);
}

bool ScratchAudioSource::setCueEnabled(bool enabled) noexcept
{
    auto expected = enabled ? CueState::off : CueState::on;
    const auto desired = enabled ? CueState::on : CueState::off;
    return cue.compare_exchange_strong(expected, desired, std::memory_order_relaxed)
           || expected == desired;
}

void ScratchAudioSource::setRealismLevel(ScratchRealismLevel level) noexcept
{
    realismLevel.store(level, std::memory_order_release);
}

void ScratchAudioSource::beginRenderedPlatterCapture() noexcept
{
    renderedCaptureActive.store(false, std::memory_order_release);
    renderedCaptureOverflow.store(false, std::memory_order_release);
    renderedCaptureRead.store(0, std::memory_order_release);
    renderedCaptureWrite.store(0, std::memory_order_release);
    renderedCaptureStartSample.store(
        outputSampleCounter.load(std::memory_order_acquire), std::memory_order_release);
    renderedCaptureActive.store(true, std::memory_order_release);
}

void ScratchAudioSource::endRenderedPlatterCapture() noexcept
{
    renderedCaptureActive.store(false, std::memory_order_release);
}

bool ScratchAudioSource::consumeCaptureOverflow() noexcept
{
    return renderedCaptureOverflow.exchange(false, std::memory_order_acq_rel);
}

bool ScratchAudioSource::popRenderedPlatterSample(RenderedPlatterSample& sample) noexcept
{
    const auto read = renderedCaptureRead.load(std::memory_order_relaxed);
    if (read == renderedCaptureWrite.load(std::memory_order_acquire))
        return false;
    sample = renderedCapture[read];
    renderedCaptureRead.store((read + 1) % kRenderedCaptureCapacity,
                              std::memory_order_release);
    return true;
}

void ScratchAudioSource::setGain(float gain) noexcept
{
    targetGain.store(juce::jlimit(0.0F, 1.0F, gain), std::memory_order_release);
}

void ScratchAudioSource::seekUs(std::int64_t positionUs) noexcept
{
    const auto requestedSample = static_cast<std::int64_t>(
        (static_cast<double>(juce::jmax<std::int64_t>(0, positionUs)) * sourceSampleRate)
        / 1000000.0);
    seekSourceSample(static_cast<double>(requestedSample));
}

double ScratchAudioSource::lastSourceSample() const noexcept
{
    return audio != nullptr ? juce::jmax(0, audio->getNumSamples() - 1) : 0;
}

double ScratchAudioSource::lastSourceTurn() const noexcept
{
    return VinylScratchProcessor::turnsForSeconds(lastSourceSample() / sourceSampleRate);
}

void ScratchAudioSource::seekTurns(double turns) noexcept
{
    // Fractional samples must survive repeated short out-and-back MIDI strokes.
    seekSourceSample(VinylScratchProcessor::secondsForTurns(turns) * sourceSampleRate);
}

void ScratchAudioSource::seekSourceSample(double sample) noexcept
{
    const auto clampedSample = juce::jlimit(0.0, lastSourceSample(), sample);
    pendingSeekSourceSample.store(clampedSample, std::memory_order_release);
    publishedSourcePosition.store(clampedSample, std::memory_order_release);
    sourceEndReached.store(false, std::memory_order_release);
    seekGeneration.fetch_add(1, std::memory_order_acq_rel);
}

void ScratchAudioSource::beginPatternReplay(const PatternReplaySnapshot* snapshot) noexcept
{
    const bool wasActive = active.exchange(false, std::memory_order_acq_rel);
    replaySnapshot.store(nullptr, std::memory_order_release);
    waitForCallbackQuiescence();
    replayOutputSamples = 0;
    replayNormalized.store(0.0, std::memory_order_release);
    replayCrossfaderPosition.store(0.0, std::memory_order_release);
    outputSampleCounter.store(0, std::memory_order_release);
    sourceEndReached.store(false, std::memory_order_release);

    if (snapshot == nullptr || snapshot->empty())
    {
        active.store(wasActive, std::memory_order_release);
        return;
    }

    const auto initialTurns = snapshot->platter.front().turns;
    const auto initialPosition = initialTurns * VinylScratchProcessor::kSecondsPerTurn
                                 * sourceSampleRate;
    const auto initial = ScratchPatternEvaluator::evaluate(
        *snapshot, juce::jmin<std::int64_t>(snapshot->durationUs() - 1, 1));
    const auto initialPositionCf = snapshot->hasCrossfaderCuts
        ? ScratchPatternEvaluator::interpolateCrossfader(snapshot->crossfader, 0)
        : initial.crossfaderPosition;
    processor.reset(
        initialPosition,
        initial.playbackRate * sourceSamplesPerOutputSample,
        static_cast<float>(ScratchPatternEvaluator::linearV1Gain(initialPositionCf, snapshot->ownerDeck)));
    replayCrossfaderPosition.store(
        initialPositionCf,
        std::memory_order_release);
    publishedSourcePosition.store(initialPosition, std::memory_order_release);
    replaySnapshot.store(snapshot, std::memory_order_release);
    active.store(wasActive, std::memory_order_release);
}

void ScratchAudioSource::endPatternReplay() noexcept
{
    const bool wasActive = active.exchange(false, std::memory_order_acq_rel);
    replaySnapshot.store(nullptr, std::memory_order_release);
    waitForCallbackQuiescence();
    replayOutputSamples = 0;
    replayNormalized.store(0.0, std::memory_order_release);
    replayCrossfaderPosition.store(0.0, std::memory_order_release);
    // Defensive teardown: replay always forces setManualWeightEngaged(false),
    // so touch/manual-rate state is inert during replay, but stale state left
    // over from before replay began must not resume and contaminate the first
    // post-replay callback with the heavier 13 ms manual-scratch smoothing
    // weight (VinylScratchProcessor::Settings::manualRateSmoothingSeconds).
    setTouched(false);
    manualSemanticRate.store(0.0, std::memory_order_release);
    active.store(wasActive, std::memory_order_release);
}

bool ScratchAudioSource::consumeEndReached() noexcept
{
    return sourceEndReached.exchange(false, std::memory_order_acq_rel);
}

bool ScratchAudioSource::isAtForwardBoundary() const noexcept
{
    const auto sourceSamples = audio != nullptr ? audio->getNumSamples() : 0;
    if (sourceSamples <= 0)
        return false;
    return publishedSourcePosition.load(std::memory_order_acquire)
           >= static_cast<double>(sourceSamples - 1);
}

ScratchAudioSource::Snapshot ScratchAudioSource::snapshot() const noexcept
{
    Snapshot result;
    const auto sourcePosition = publishedSourcePosition.load(std::memory_order_acquire);
    result.positionUs = static_cast<std::int64_t>(
        juce::jmax(0.0, sourcePosition) * 1000000.0 / sourceSampleRate);
    const auto sourceSamples = audio != nullptr ? audio->getNumSamples() : 0;
    result.durationUs = static_cast<std::int64_t>(
        static_cast<double>(sourceSamples) * 1000000.0 / sourceSampleRate);
    result.platterTurns = VinylScratchProcessor::turnsForSeconds(
        sourcePosition / sourceSampleRate);
    result.playbackRate = publishedSemanticRate.load(std::memory_order_acquire);
    result.replayCrossfaderPosition =
        replayCrossfaderPosition.load(std::memory_order_acquire);
    result.playing = motorPlaying.load(std::memory_order_acquire);
    result.touched = platterTouched.load(std::memory_order_acquire);
    return result;
}

} // namespace silverdaw::scratch
