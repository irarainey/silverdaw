#include "FileAnalysisCommands.h"
#include "AudioEngine.h"
#include "BridgeServer.h"
#include "DecodedCache.h"
#include "PayloadHelpers.h"
#include <cmath>
#include <juce_events/juce_events.h>

namespace silverdaw
{
namespace
{
juce::File takeAnalysisRequest(const juce::String& id, bool decodeAiff, juce::File& output)
{
    const auto dir = juce::SystemStats::getEnvironmentVariable("SILVERDAW_ANALYSIS_DIR", {});
    if (!juce::File::isAbsolutePath(dir) || id.length() != 32 || !id.containsOnly("0123456789abcdef"))
        return {};

    const auto request = juce::File(dir).getChildFile(id + (decodeAiff ? ".decode" : ".request"));
    if (!request.existsAsFile()) return {};
    const auto path = request.loadFileAsString();
    if (!request.deleteFile() || !juce::File::isAbsolutePath(path)) return {};
    const juce::File source(path);
    if (decodeAiff)
    {
        if (!source.hasFileExtension("aiff;aif")) return {};
        output = request.withFileExtension(".wav");
    }
    return source.hasFileExtension("wav;flac;aiff;aif;mp3") ? source : juce::File{};
}

void analyseFile(const juce::File& file, const DecodedCache& decodedCache,
                 juce::AudioFormatManager& formats, juce::DynamicObject& reply)
{
    juce::TemporaryFile temporary(".wav");
    auto wav = file;
    if (file.existsAsFile() && !file.hasFileExtension("wav"))
    {
        wav = decodedCache.getCacheFilePath(file);
        if (!decodedWavIsUsable(wav))
        {
            wav = temporary.getFile();
            if (!decodeToWav(file, wav, formats)) wav = juce::File{};
        }
    }
    const auto analysis = BpmDetector::analyse(wav, formats);
    reply.setProperty("ok", !analysis.decodeFailed && !analysis.timedOut);
    if (analysis.decodeFailed || analysis.timedOut)
    {
        reply.setProperty("error", analysis.timedOut ? "Tempo detection timed out." : "Could not decode audio.");
        return;
    }
    auto* tempo = new juce::DynamicObject();
    reply.setProperty("tempo", juce::var(tempo));
    writeDetectedTempo(*tempo, analysis.bpm, analysis.beatTimesSec, analysis.beatAnchorSec,
                       analysis.variableTempo, analysis.lowConfidence);
}
} // namespace

std::optional<BpmAnalysis> readDetectedTempo(const juce::var& tempo)
{
    const auto bpm = bridge::readOptionalNumber(tempo, "bpm");
    const auto anchor = bridge::readOptionalNumber(tempo, "beatAnchorSec");
    const auto variable = bridge::readOptionalBool(tempo, "variableTempo");
    const auto* beats = tempo["beats"].getArray();
    if (!bpm || !std::isfinite(*bpm) || (*bpm != 0 && *bpm < BpmDetector::kMinPlausibleBpm)
        || *bpm > BpmDetector::kMaxPlausibleBpm || !anchor || !std::isfinite(*anchor)
        || std::abs(*anchor) > BpmDetector::kMaxAnalysisSeconds || !variable || !beats
        || beats->size() > 10000 || (*bpm == 0) != beats->isEmpty())
        return std::nullopt;

    BpmAnalysis result;
    result.bpm = *bpm;
    result.beatAnchorSec = *anchor;
    result.variableTempo = *variable;
    result.lowConfidence = bridge::readOptionalBool(tempo, "lowConfidence").value_or(false);
    for (const auto& value : *beats)
    {
        if (!value.isDouble() && !value.isInt() && !value.isInt64()) return std::nullopt;
        const double sec = static_cast<double>(value);
        if (!std::isfinite(sec) || sec < 0 || sec > BpmDetector::kMaxAnalysisSeconds
            || (!result.beatTimesSec.empty() && sec <= result.beatTimesSec.back()))
            return std::nullopt;
        result.beatTimesSec.push_back(sec);
    }
    return result;
}

void writeDetectedTempo(juce::DynamicObject& result, double bpm, const std::vector<double>& beats,
                        double beatAnchorSec, bool variableTempo, bool lowConfidence)
{
    result.setProperty("bpm", bpm);
    result.setProperty("beatAnchorSec", beatAnchorSec);
    juce::Array<juce::var> times;
    times.ensureStorageAllocated(static_cast<int>(beats.size()));
    for (double t : beats) times.add(juce::var(t));
    result.setProperty("beats", juce::var(times));
    result.setProperty("variableTempo", variableTempo);
    result.setProperty("lowConfidence", lowConfidence);
}

void handleFileAnalyse(const juce::var& payload, AudioEngine& engine, BridgeServer& bridgeServer,
                       juce::ThreadPool& pool, const DecodedCache& decodedCache)
{
    const auto id = bridge::tryGetRequiredString(payload, "requestId");
    if (!id) return;
    const bool decodeAiff = bridge::readOptionalBool(payload, "decodeAiff").value_or(false);
    pool.addJob([requestId = *id, decodeAiff, &engine, &bridgeServer, &decodedCache] {
        juce::File output;
        const auto file = takeAnalysisRequest(requestId, decodeAiff, output);
        auto* reply = new juce::DynamicObject();
        const juce::var response(reply);
        reply->setProperty("requestId", requestId);
        if (decodeAiff)
        {
            const bool ok = file.existsAsFile() && decodeToWav(file, output, engine.getFormatManager());
            reply->setProperty("ok", ok);
            if (ok) reply->setProperty("decoded", true);
            else reply->setProperty("error", "Could not decode AIFF audio.");
        }
        else
            analyseFile(file, decodedCache, engine.getFormatManager(), *reply);
        juce::MessageManager::callAsync([response, &bridgeServer] {
            bridgeServer.broadcast("FILE_ANALYSED", response);
        });
    });
}
} // namespace silverdaw
