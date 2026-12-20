// Track FX target caching and lock-free parameter publication.

#include "BusGraph.h"
#include "AudioConstants.h"

#include <cmath>

namespace silverdaw
{

void BusGraph::resetLatencyCompensation() noexcept
{
    const juce::ScopedLock sl(lock);
    for (auto& [trackId, runtime] : runtimes)
        if (runtime != nullptr) runtime->compensationDelay.requestReset();
}

void BusGraph::updateLatencyCompensation() noexcept
{
    const int bound = preparedRate > 0.0
                          ? static_cast<int>(kMaxLatencyCompensationSeconds * preparedRate)
                          : 0;

    int alignment = 0;
    for (const auto& [trackId, chain] : trackPlugins)
    {
        if (chain == nullptr) continue;
        alignment = juce::jmax(alignment, juce::jlimit(0, bound, chain->getLatencySamples()));
    }

    latencyCompensationSamples.store(alignment, std::memory_order_relaxed);

    for (auto& [trackId, runtime] : runtimes)
    {
        if (runtime == nullptr) continue;
        const auto chain = trackPlugins.find(trackId);
        const int own = chain != trackPlugins.end() && chain->second != nullptr
                            ? juce::jlimit(0, bound, chain->second->getLatencySamples())
                            : 0;
        runtime->compensationDelay.setDelaySamples(alignment - own);
    }
}

void BusGraph::applyPendingTrackFx(TrackRuntime& runtime)
{
    const auto& trackId = runtime.trackId;
    if (const auto fader = pendingFaders.find(trackId); fader != pendingFaders.end())
        runtime.chain.setFader(fader->second);
    if (const auto tone = pendingTone.find(trackId); tone != pendingTone.end())
    {
        const auto& params = tone->second;
        runtime.chain.setTone(params.bassDb, params.midDb, params.trebleDb, params.filter,
                              /*snap*/ true);
    }

    if (const auto leveler = pendingLeveler.find(trackId); leveler != pendingLeveler.end())
        runtime.chain.setLeveler(leveler->second, /*snap*/ true);
    if (const auto punch = pendingPunch.find(trackId); punch != pendingPunch.end())
        runtime.chain.setPunch(punch->second, /*snap*/ true);

    if (const auto saturation = pendingSaturation.find(trackId);
        saturation != pendingSaturation.end())
        runtime.chain.setSaturation(saturation->second.drive, saturation->second.mix,
                                    /*snap*/ true);

    if (const auto crusher = pendingBitCrusher.find(trackId);
        crusher != pendingBitCrusher.end())
        runtime.chain.setBitCrusher(crusher->second.rate, crusher->second.bits,
                                    crusher->second.boost, crusher->second.mix,
                                    /*snap*/ true);

    if (const auto sends = pendingSends.find(trackId); sends != pendingSends.end())
    {
        runtime.reverbSend.store(sends->second.reverbSend, std::memory_order_relaxed);
        runtime.delaySend.store(sends->second.delaySend, std::memory_order_relaxed);
    }

    if (const auto pan = pendingPans.find(trackId); pan != pendingPans.end())
    {
        runtime.pan.store(pan->second, std::memory_order_relaxed);
    }

    const auto chain = trackPlugins.find(trackId);
    runtime.chain.setInserts(chain != trackPlugins.end() ? chain->second.get() : nullptr);
}

void BusGraph::mutateTrackPlugins(const juce::String& trackId,
                                  const std::function<void(plugins::PluginChain&)>& mutation)
{
    if (trackId.isEmpty() || mutation == nullptr) return;

    const juce::ScopedLock sl(lock);

    auto entry = trackPlugins.find(trackId);
    if (entry == trackPlugins.end())
    {
        auto created = std::make_unique<plugins::PluginChain>();
        created->setPlayHead(pluginPlayHead);
        if (preparedMax > 0) created->prepare(preparedRate, preparedMax);
        entry = trackPlugins.emplace(trackId, std::move(created)).first;
    }

    auto& chain = *entry->second;
    mutation(chain);
    chain.publish();

    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setInserts(&chain);

    // Republishing the render snapshot waits out any callback still using the previous
    // one, which is also the barrier that makes destroying removed slots safe.
    publishRenderSnapshot();
    chain.collectRetired();
    updateLatencyCompensation();
}

plugins::PluginChain* BusGraph::getTrackPlugins(const juce::String& trackId) noexcept
{
    const auto entry = trackPlugins.find(trackId);
    return entry != trackPlugins.end() ? entry->second.get() : nullptr;
}

bool BusGraph::consumePluginEdits() noexcept
{
    bool edited = false;
    for (auto& entry : trackPlugins) edited |= entry.second->consumeEdits();
    return edited;
}

bool BusGraph::setTrackPluginBypassed(const juce::String& trackId, const juce::String& slotId,
                                      bool bypassed)
{
    const juce::ScopedLock sl(lock);
    auto* chain = getTrackPlugins(trackId);
    if (chain == nullptr || !chain->setSlotBypassed(slotId, bypassed)) return false;
    updateLatencyCompensation();
    return true;
}

void BusGraph::setPluginPlayHead(plugins::PluginPlayHead* playHead)
{
    const juce::ScopedLock sl(lock);
    pluginPlayHead = playHead;
    for (auto& entry : trackPlugins)
        entry.second->setPlayHead(playHead);
}

void BusGraph::setTrackTone(const juce::String& trackId,
                            float bassDb, float midDb, float trebleDb, float filter,
                            bool snap)
{
    if (trackId.isEmpty()) return;
    pendingTone[trackId] = {bassDb, midDb, trebleDb, filter};
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setTone(bassDb, midDb, trebleDb, filter, snap);
}

void BusGraph::setTrackLeveler(const juce::String& trackId, float amount, bool snap)
{
    if (trackId.isEmpty()) return;
    const float clamped = juce::jlimit(0.0F, 1.0F, std::isfinite(amount) ? amount : 0.0F);
    pendingLeveler[trackId] = clamped;
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setLeveler(clamped, snap);
}

void BusGraph::setTrackPunch(const juce::String& trackId, float amount, bool snap)
{
    if (trackId.isEmpty()) return;
    const float clamped = juce::jlimit(0.0F, 1.0F, std::isfinite(amount) ? amount : 0.0F);
    pendingPunch[trackId] = clamped;
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setPunch(clamped, snap);
}

void BusGraph::setTrackSaturation(const juce::String& trackId, float drive, float mix, bool snap)
{
    if (trackId.isEmpty()) return;
    const SaturationParams params{
        juce::jlimit(0.0F, 1.0F, std::isfinite(drive) ? drive : 0.0F),
        juce::jlimit(0.0F, 1.0F, std::isfinite(mix) ? mix : 1.0F),
    };
    pendingSaturation[trackId] = params;
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setSaturation(params.drive, params.mix, snap);
}

void BusGraph::setTrackBitCrusher(const juce::String& trackId, float rate, int bits,
                                  float boost, float mix, bool snap)
{
    if (trackId.isEmpty()) return;
    const BitCrusherParams params{
        juce::jlimit(0.01F, 1.0F, std::isfinite(rate) ? rate : 1.0F),
        juce::jlimit(1, 16, bits),
        juce::jlimit(0.0F, 1.0F, std::isfinite(boost) ? boost : 0.0F),
        juce::jlimit(0.0F, 1.0F, std::isfinite(mix) ? mix : 0.0F),
    };
    pendingBitCrusher[trackId] = params;
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setBitCrusher(params.rate, params.bits, params.boost, params.mix,
                                             snap);
}

void BusGraph::setTrackSends(const juce::String& trackId, float reverbSend, float delaySend)
{
    if (trackId.isEmpty()) return;
    const SendParams params{
        juce::jlimit(0.0F, 1.0F, std::isfinite(reverbSend) ? reverbSend : 0.0F),
        juce::jlimit(0.0F, 1.0F, std::isfinite(delaySend) ? delaySend : 0.0F),
    };
    pendingSends[trackId] = params;
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
    {
        runtime->second->reverbSend.store(params.reverbSend, std::memory_order_relaxed);
        runtime->second->delaySend.store(params.delaySend, std::memory_order_relaxed);
    }
}

void BusGraph::setTrackPan(const juce::String& trackId, float pan)
{
    if (trackId.isEmpty()) return;
    const float clamped = juce::jlimit(-1.0F, 1.0F, std::isfinite(pan) ? pan : 0.0F);
    pendingPans[trackId] = clamped;
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
    {
        runtime->second->pan.store(clamped, std::memory_order_relaxed);
    }
}

void BusGraph::setTrackFader(const juce::String& trackId, float gain)
{
    if (trackId.isEmpty()) return;
    pendingFaders[trackId] = gain;
    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setFader(gain);
}

void BusGraph::retireTrackFxState(const juce::String& trackId)
{
    if (trackId.isEmpty()) return;

    const juce::ScopedLock sl(lock);
    pendingTone.erase(trackId);
    pendingLeveler.erase(trackId);
    pendingPunch.erase(trackId);
    pendingSaturation.erase(trackId);
    pendingBitCrusher.erase(trackId);
    pendingSends.erase(trackId);
    pendingPans.erase(trackId);
    pendingFaders.erase(trackId);

    if (const auto runtime = runtimes.find(trackId); runtime != runtimes.end())
        runtime->second->chain.setInserts(nullptr);

    // Detach from the audio thread before the chain and its plugin instances are destroyed.
    publishRenderSnapshot();
    trackPlugins.erase(trackId);
    updateLatencyCompensation();
}

void BusGraph::restoreAutomationParam(TrackRuntime& track, AutomationParam param) noexcept
{
    const auto& trackId = track.trackId;
    switch (param)
    {
        case AutomationParam::filter:
        {
            const auto tone = pendingTone.find(trackId);
            track.chain.setFilterTarget(tone != pendingTone.end() ? tone->second.filter : 0.0F, false);
            break;
        }
        case AutomationParam::toneBass:
        {
            const auto tone = pendingTone.find(trackId);
            track.chain.setBassTarget(tone != pendingTone.end() ? tone->second.bassDb : 0.0F, false);
            break;
        }
        case AutomationParam::toneMid:
        {
            const auto tone = pendingTone.find(trackId);
            track.chain.setMidTarget(tone != pendingTone.end() ? tone->second.midDb : 0.0F, false);
            break;
        }
        case AutomationParam::toneTreble:
        {
            const auto tone = pendingTone.find(trackId);
            track.chain.setTrebleTarget(tone != pendingTone.end() ? tone->second.trebleDb : 0.0F, false);
            break;
        }
        case AutomationParam::leveler:
        {
            const auto leveler = pendingLeveler.find(trackId);
            track.chain.setLeveler(leveler != pendingLeveler.end() ? leveler->second : 0.0F, false);
            break;
        }
        case AutomationParam::punch:
        {
            const auto punch = pendingPunch.find(trackId);
            track.chain.setPunchTarget(punch != pendingPunch.end() ? punch->second : 0.0F, false);
            break;
        }
        case AutomationParam::saturationDrive:
        {
            const auto saturation = pendingSaturation.find(trackId);
            track.chain.setSaturationDriveTarget(
                saturation != pendingSaturation.end() ? saturation->second.drive : 0.0F, false);
            break;
        }
        case AutomationParam::saturationMix:
        {
            const auto saturation = pendingSaturation.find(trackId);
            track.chain.setSaturationMixTarget(
                saturation != pendingSaturation.end() ? saturation->second.mix : 1.0F, false);
            break;
        }
        case AutomationParam::bitCrusherRate:
        {
            const auto crusher = pendingBitCrusher.find(trackId);
            track.chain.setBitCrusherRateTarget(
                crusher != pendingBitCrusher.end() ? crusher->second.rate : 1.0F, false);
            break;
        }
        case AutomationParam::bitCrusherBits:
        {
            const auto crusher = pendingBitCrusher.find(trackId);
            track.chain.setBitCrusherBitsTarget(
                crusher != pendingBitCrusher.end() ? static_cast<float>(crusher->second.bits) : 16.0F,
                false);
            break;
        }
        case AutomationParam::bitCrusherBoost:
        {
            const auto crusher = pendingBitCrusher.find(trackId);
            track.chain.setBitCrusherBoostTarget(
                crusher != pendingBitCrusher.end() ? crusher->second.boost : 0.0F, false);
            break;
        }
        case AutomationParam::bitCrusherMix:
        {
            const auto crusher = pendingBitCrusher.find(trackId);
            track.chain.setBitCrusherMixTarget(
                crusher != pendingBitCrusher.end() ? crusher->second.mix : 0.0F, false);
            break;
        }
        case AutomationParam::level: track.chain.setLevelTarget(0.0F, false); break;
        case AutomationParam::reverbSend:
        {
            const auto sends = pendingSends.find(trackId);
            track.reverbSend.store(sends != pendingSends.end() ? sends->second.reverbSend : 0.0F,
                                   std::memory_order_relaxed);
            break;
        }
        case AutomationParam::delaySend:
        {
            const auto sends = pendingSends.find(trackId);
            track.delaySend.store(sends != pendingSends.end() ? sends->second.delaySend : 0.0F,
                                  std::memory_order_relaxed);
            break;
        }
        case AutomationParam::pan:
        {
            const auto pan = pendingPans.find(trackId);
            const float value = pan != pendingPans.end() ? pan->second : 0.0F;
            track.pan.store(value, std::memory_order_relaxed);
            break;
        }
        case AutomationParam::count_: break;
    }
}

void BusGraph::clearPendingTrackFx()
{
    pendingTone.clear();
    pendingLeveler.clear();
    pendingPunch.clear();
    pendingSaturation.clear();
    pendingBitCrusher.clear();
    pendingSends.clear();
    pendingPans.clear();
    pendingFaders.clear();
}

} // namespace silverdaw
