#include "StemBroadcast.h"

#include "BridgeServer.h"

namespace silverdaw::stem_bridge
{
namespace
{
void addStemFile(juce::DynamicObject& obj, const StemResultFile& stem, const juce::var& attribution)
{
    obj.setProperty("stem", stem.stem);
    obj.setProperty("filePath", stem.file.getFullPathName());
    obj.setProperty("sampleRate", stem.sampleRate);
    obj.setProperty("durationMs", stem.durationMs);
    obj.setProperty("channelCount", stem.channelCount);
    if (stem.peakCount > 0)
    {
        auto* waveform = new juce::DynamicObject();
        waveform->setProperty("cachePath", stem.peaksFile.getFullPathName());
        waveform->setProperty("peakCount", stem.peakCount);
        waveform->setProperty("peaksPerSecond", stem.peaksPerSecond);
        obj.setProperty("waveform", juce::var(waveform));
    }
    if (attribution.isObject())
    {
        auto forStem = attribution.clone();
        forStem.getDynamicObject()->setProperty("stemRole", stem.stem);
        obj.setProperty("attribution", forStem);
    }
}
}

void broadcastProgress(BridgeServer& bridge,
                       const juce::String& jobId,
                       const juce::String& clipId,
                       const StemProgress& progress)
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("jobId", jobId);
    if (clipId.isNotEmpty())
        obj->setProperty("clipId", clipId);
    obj->setProperty("stage", juce::String(progress.stage));
    if (progress.gpuProvider.isNotEmpty()) obj->setProperty("gpuProvider", progress.gpuProvider);
    obj->setProperty("percent", juce::jlimit(0.0, 100.0, progress.percent));
    const juce::String detail(progress.detail);
    if (detail.isNotEmpty())
        obj->setProperty("detail", detail);
    if (progress.chunks.total > 0)
    {
        auto* chunks = new juce::DynamicObject();
        chunks->setProperty("completed", progress.completedChunks);
        chunks->setProperty("total", progress.chunks.total);
        auto* byStem = new juce::DynamicObject();
        for (size_t i = 0; i < kStemNames.size(); ++i)
            byStem->setProperty(kStemNames[i], progress.chunks.byStem[i]);
        chunks->setProperty("byStem", juce::var(byStem));
        chunks->setProperty("sharedRhythm", progress.chunks.sharedRhythm);
        obj->setProperty("chunks", juce::var(chunks));
    }
    if (progress.vocalCleanupPercent >= 0)
        obj->setProperty("vocalCleanupPercent", progress.vocalCleanupPercent);
    bridge.broadcast("STEM_PROGRESS", juce::var(obj));
}

void broadcastPartial(BridgeServer& bridge,
                      const juce::String& jobId,
                      const juce::String& clipId,
                      const juce::String& sourceName,
                      const StemResultFile& stem,
                      const juce::var& attribution)
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("jobId", jobId);
    if (clipId.isNotEmpty())
        obj->setProperty("clipId", clipId);
    obj->setProperty("sourceName", sourceName);
    addStemFile(*obj, stem, attribution);
    bridge.broadcast("STEM_PARTIAL", juce::var(obj));
}

void broadcastReady(BridgeServer& bridge,
                    const juce::String& jobId,
                    const juce::String& clipId,
                    const juce::String& sourceName,
                    const std::vector<StemResultFile>& stems,
                    const juce::var& attribution)
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("jobId", jobId);
    if (clipId.isNotEmpty())
        obj->setProperty("clipId", clipId);
    obj->setProperty("sourceName", sourceName);

    juce::Array<juce::var> stemArray;
    for (const auto& s : stems)
    {
        auto* entry = new juce::DynamicObject();
        addStemFile(*entry, s, attribution);
        stemArray.add(juce::var(entry));
    }
    obj->setProperty("stems", stemArray);
    bridge.broadcast("STEM_READY", juce::var(obj));
}

void broadcastFailed(BridgeServer& bridge,
                     const juce::String& jobId,
                     const juce::String& clipId,
                     StemFailureCode code,
                     const juce::String& error)
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("jobId", jobId);
    if (clipId.isNotEmpty())
        obj->setProperty("clipId", clipId);
    obj->setProperty("code", juce::String(stemFailureCodeToString(code)));
    obj->setProperty("error", error);
    bridge.broadcast("STEM_FAILED", juce::var(obj));
}

} // namespace silverdaw::stem_bridge
