#pragma once

#include "SharedFx.h"
#include "BeatRepeatProcessor.h"
#include "LatencyDelayLine.h"
#include "PluginChain.h"
#include "PluginPlayHead.h"
#include "TrackAutomationSnapshot.h"
#include "TrackChain.h"

#include <atomic>
#include <algorithm>
#include <cmath>
#include <functional>
#include <memory>
#include <thread>
#include <unordered_map>
#include <vector>

#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_core/juce_core.h>

namespace silverdaw
{

// Message-thread writes are published for bounded, lock-free audio-thread reads.
class BusGraph final : public juce::AudioSource
{
public:
    struct TrackRuntime final : public juce::AudioSource
    {
        juce::String trackId;
        TrackChain chain;
        // Aligns this track with every other one when a plugin reports latency (ADR 0026).
        LatencyDelayLine compensationDelay;
        // Message-thread-owned source list. The audio thread reads an immutable copy
        // from RenderSnapshot, never this vector directly.
        std::vector<juce::AudioSource*> clips;
        // Scalar mix params: atomically published by message-thread setters and
        // read by the audio thread, so setTrackSends/setTrackPan need no lock.
        std::atomic<float> reverbSend{0.0F};
        std::atomic<float> delaySend{0.0F};
        std::atomic<float> pan{0.0F};
        std::atomic<float> peakL{0.0F};
        std::atomic<float> peakR{0.0F};
        std::atomic<bool> automationResetRequested{false};
        std::atomic<bool> bypassRequested{false};
        std::atomic<bool> bypassReady{false};
        std::atomic<bool> beatRepeatResetRequested{false};
        bool renderEnabled = true;
        // Message-thread-owned pointer copied into each immutable RenderSnapshot.
        const TrackAutomationSnapshot* publishedAutomation = nullptr;
        const BeatRepeatSnapshot* publishedBeatRepeat = nullptr;
        const TrackAutomationSnapshot* lastAutomationSnapshot = nullptr;
        std::size_t automationSegments[TrackAutomationSnapshot::kNumParams] = {};
        juce::int64 automationLastEndSamples = -1;
        juce::int64 automationStartSamples = 0;
        float currentPanGainL = 1.0F;
        float currentPanGainR = 1.0F;

        void prepareToPlay(int samplesPerBlockExpected, double sampleRate) override;
        void releaseResources() override;
        void getNextAudioBlock(const juce::AudioSourceChannelInfo& info) override;

        void renderClips(const std::vector<juce::AudioSource*>& sources,
                         const juce::AudioSourceChannelInfo& info,
                         juce::int64 timelineStart,
                         const BeatRepeatSnapshot* beatRepeat, bool discontinuity);

        void consumePeaks(float& outL, float& outR) noexcept
        {
            outL = peakL.exchange(0.0F, std::memory_order_relaxed);
            outR = peakR.exchange(0.0F, std::memory_order_relaxed);
        }

    private:
        juce::AudioBuffer<float> mixScratch;
        BeatRepeatProcessor beatRepeatProcessor;
        int preparedBlockSize = 0;
        double preparedRate = 0.0;

        static void atomicMaxFloat(std::atomic<float>& a, float v) noexcept
        {
            float cur = a.load(std::memory_order_relaxed);
            while (v > cur && ! a.compare_exchange_weak(cur, v, std::memory_order_relaxed))
            {
            }
        }
    };

private:
    struct RenderTrack
    {
        TrackRuntime* runtime = nullptr;
        std::vector<juce::AudioSource*> clips;
        const TrackAutomationSnapshot* automation = nullptr;
        const BeatRepeatSnapshot* beatRepeat = nullptr;
    };

    struct RenderSnapshot
    {
        std::vector<RenderTrack> tracks;
        bool hasAutomation = false;
    };

    class RenderReadGuard
    {
    public:
        explicit RenderReadGuard(BusGraph& owner) noexcept;
        ~RenderReadGuard();

        const RenderSnapshot& get() const noexcept { return *snapshot; }

    private:
        BusGraph& graph;
        const RenderSnapshot* snapshot = nullptr;
    };

public:
    BusGraph();
    ~BusGraph() override = default;

    BusGraph(const BusGraph&) = delete;
    BusGraph& operator=(const BusGraph&) = delete;

    void prepareToPlay(int samplesPerBlockExpected, double sampleRate) override;
    void releaseResources() override;
    void getNextAudioBlock(const juce::AudioSourceChannelInfo& info) override;

    void attachClip(const juce::String& trackId,
                    const juce::String& clipId,
                    juce::AudioSource* clipTransport,
                    bool trackRenderingEnabled = true,
                    bool prepareSource = true);

    void detachClip(const juce::String& clipId,
                    juce::AudioSource* clipTransport,
                    bool releaseSource = true);

    struct ClipDetachment
    {
        juce::String clipId;
        juce::AudioSource* clipTransport = nullptr;
    };

    void detachClips(const std::vector<ClipDetachment>& clips,
                     bool releaseSources = true);

    bool consumeTrackPeaks(const juce::String& trackId,
                           float& outL, float& outR) noexcept;

    /** Let one final gain-ramp block render before removing the track. */
    void requestTrackBypass(const juce::String& trackId);

    /** Remove a track whose final block has rendered. Returns true when complete. */
    bool finalizeTrackBypass(const juce::String& trackId);

    /** Immediately include or exclude a track at a quiescent graph boundary. */
    void setTrackRenderingEnabled(const juce::String& trackId, bool enabled);

    void setTrackTone(const juce::String& trackId,
                      float bassDb, float midDb, float trebleDb, float filter,
                      bool snap);

    void setTrackLeveler(const juce::String& trackId, float amount, bool snap);
    void setTrackPunch(const juce::String& trackId, float amount, bool snap);
    void setTrackSaturation(const juce::String& trackId, float drive, float mix, bool snap);
    void setTrackBitCrusher(const juce::String& trackId, float rate, int bits,
                            float boost, float mix, bool snap);

    void setTrackSends(const juce::String& trackId, float reverbSend, float delaySend);

    static void equalPowerPanGains(float pan, float& gainL, float& gainR) noexcept
    {
        const float p = juce::jlimit(-1.0F, 1.0F, std::isfinite(pan) ? pan : 0.0F);
        const float theta = (p + 1.0F) * (juce::MathConstants<float>::pi * 0.25F);
        gainL = juce::MathConstants<float>::sqrt2 * std::cos(theta);
        gainR = juce::MathConstants<float>::sqrt2 * std::sin(theta);
    }

    void setTrackPan(const juce::String& trackId, float pan);
    void setTrackFader(const juce::String& trackId, float gain);

    /** Permanently discard static FX state after its ProjectState track is removed. */
    void retireTrackFxState(const juce::String& trackId);

    /** Message thread. Applies `mutation` to a track's VST3 insert chain, republishes it,
     *  waits for the audio thread to leave the previous chain, then destroys whatever the
     *  mutation removed (ADR 0025). The chain is created on first use and outlives the
     *  track's runtime, so detaching every clip does not drop a user's plugins. */
    void mutateTrackPlugins(const juce::String& trackId,
                            const std::function<void(plugins::PluginChain&)>& mutation);

    /** Message thread. Null until the track has an insert chain. */
    plugins::PluginChain* getTrackPlugins(const juce::String& trackId) noexcept;
    bool consumePluginEdits() noexcept;
    bool setTrackPluginBypassed(const juce::String& trackId, const juce::String& slotId, bool bypassed);

    int getPreparedBlockSize() const noexcept { return preparedMax; }

    /** Message thread, lock-free. Drops the compensation tails on a seek that discards
     *  continuity. Never call on a loop wrap: that would punch a hole the size of the
     *  alignment into the seam (ADR 0026). */
    void resetLatencyCompensation() noexcept;

    /** Worst-case chain latency across tracks, in samples. Every track is delayed to this
     *  common alignment, so the whole mix is uniformly this late (ADR 0026). */
    int getLatencyCompensationSamples() const noexcept
    {
        return latencyCompensationSamples.load(std::memory_order_relaxed);
    }

    /** The same alignment, for the audio thread to read directly (e.g. the metronome, which
     *  is mixed downstream of the compensation delays and so must offset its own position by
     *  it). Reading the live atomic rather than a pushed copy means it can never go stale. */
    const std::atomic<int>& latencyCompensationAtomicRef() const noexcept
    {
        return latencyCompensationSamples;
    }

    /** Wire the transport hosted plugins follow (once, at setup). Chains are created
     *  lazily, so this is stored and applied to each one as it appears. */
    void setPluginPlayHead(plugins::PluginPlayHead* playHead);

    void setProjectReverb(float size, float decay, float tone, float mix, bool snap);

    void setProjectDelay(double delayMs, float feedback, float tone, float mix, bool snap,
                         bool applyTimeNow);

    void resetSharedFx();

    /** Wire the block-start transport counter for automation sampling (once, at setup). */
    void setTimelineSamplesSource(const std::atomic<juce::int64>* p) noexcept
    {
        timelineSamplesPtr = p;
    }

    /** Force the next automated block to snap (no glide) — call on transport start
     *  so playback lands exactly on the curve value at the playhead. */
    void snapAutomationCursors() noexcept;

    /** Publish a track's automation snapshot (or nullptr to clear), then restore
     *  static targets for any lanes that were removed. The snapshot
     *  memory is owned + retired by the caller (AudioEngine). Resets the sampling
     *  cursor when the pointer changes so the next block re-seeks cleanly. */
    void setTrackAutomationPtr(const juce::String& trackId, const TrackAutomationSnapshot* snap);

    /** Publish a message-thread-owned immutable beat-repeat snapshot for one track. */
    void setTrackBeatRepeatPtr(const juce::String& trackId, const BeatRepeatSnapshot* snap);
    void resetBeatRepeats() noexcept;

    bool sharedFxTerminated()
    {
        // Lock-free: reads atomic done flags written by the audio-thread tail detectors.
        return sharedFx.bothTerminated();
    }

    /** Publish an equivalent render snapshot and wait for any callback using the
     *  previous snapshot. Message thread only; never called from the audio callback. */
    void synchronizeRenderThread();

    struct TrackPeakSnapshot
    {
        juce::String trackId;
        float peakL;
        float peakR;
    };

    void drainAllTrackPeaks(std::vector<TrackPeakSnapshot>& out);

    // Retained for diagnostics compatibility. Lock-free snapshots keep this at zero.
    juce::uint64 audioBlocksSkipped() const noexcept
    {
        return skippedBlocks.load(std::memory_order_relaxed);
    }

    void clear();

private:
    juce::CriticalSection lock;

    const RenderSnapshot* pinRenderSnapshot() noexcept;

    std::unique_ptr<RenderSnapshot> buildRenderSnapshot() const;

    std::unique_ptr<RenderSnapshot> buildRenderSnapshotExcluding(
        const std::vector<const juce::AudioSource*>& excluded) const;

    void publishRenderSnapshot();
    void publishEmptyRenderSnapshot();
    void publishRenderSnapshot(std::unique_ptr<RenderSnapshot> next) noexcept;

    void applyPendingTrackFx(TrackRuntime& runtime);
    void clearPendingTrackFx();

    /** Message thread, under `lock`. Recomputes the common alignment and republishes each
     *  track's compensating delay. Publishes atomics only, so the audio thread keeps
     *  rendering throughout (ADR 0026). */
    void updateLatencyCompensation() noexcept;
    void restoreAutomationParam(TrackRuntime& track, AutomationParam param) noexcept;

    static bool applyTrackAutomation(TrackRuntime& rt, const TrackAutomationSnapshot* snap,
                                     juce::int64 subStartSamples, int numSamples, double rate,
                                     int alignment) noexcept;

    std::atomic<juce::uint64> skippedBlocks{0};
    std::unique_ptr<RenderSnapshot> currentRenderSnapshot;
    std::atomic<const RenderSnapshot*> publishedRenderSnapshot{nullptr};
    std::atomic<const RenderSnapshot*> renderHazard{nullptr};
    std::unordered_map<juce::String, std::unique_ptr<TrackRuntime>> runtimes;
    std::unordered_map<juce::String, TrackRuntime*> clipToTrack;

    struct ToneParams
    {
        float bassDb = 0.0F;
        float midDb = 0.0F;
        float trebleDb = 0.0F;
        float filter = 0.0F;
    };
    std::unordered_map<juce::String, ToneParams> pendingTone;

    std::unordered_map<juce::String, float> pendingLeveler;
    std::unordered_map<juce::String, float> pendingPunch;

    struct SaturationParams
    {
        float drive = 0.0F;
        float mix = 1.0F;
    };
    std::unordered_map<juce::String, SaturationParams> pendingSaturation;

    struct BitCrusherParams
    {
        float rate = 1.0F;
        int bits = 16;
        float boost = 0.0F;
        float mix = 0.0F;
    };
    std::unordered_map<juce::String, BitCrusherParams> pendingBitCrusher;

    struct SendParams
    {
        float reverbSend = 0.0F;
        float delaySend = 0.0F;
    };
    std::unordered_map<juce::String, SendParams> pendingSends;

    std::unordered_map<juce::String, float> pendingPans;
    std::unordered_map<juce::String, float> pendingFaders;
    // Track-scoped, not runtime-scoped: plugin slots are project state and must survive
    // the runtime being torn down when a track's last clip detaches.
    std::unordered_map<juce::String, std::unique_ptr<plugins::PluginChain>> trackPlugins;
    plugins::PluginPlayHead* pluginPlayHead = nullptr;
    std::unordered_map<juce::String, const TrackAutomationSnapshot*> pendingAutomation;
    std::unordered_map<juce::String, const BeatRepeatSnapshot*> pendingBeatRepeats;

    SharedFx sharedFx;
    juce::AudioBuffer<float> reverbSendBuf;
    juce::AudioBuffer<float> delaySendBuf;

    juce::AudioBuffer<float> scratch;
    int preparedMax = 0;
    double preparedRate = 0.0;
    std::atomic<int> latencyCompensationSamples{0};

    // Fixed automation sampling granularity (frames). Keeps live and offline render
    // sampling the curves identically regardless of their differing block sizes.
    static constexpr int kAutomationControlQuantum = 256;

    // Block-start transport counter, read live on the audio thread (MasterClock).
    const std::atomic<juce::int64>* timelineSamplesPtr = nullptr;
};

} // namespace silverdaw
