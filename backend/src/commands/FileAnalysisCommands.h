#pragma once

#include "BpmDetector.h"
#include <optional>

namespace silverdaw
{
class AudioEngine;
class BridgeServer;
class DecodedCache;

void handleFileAnalyse(const juce::var& payload, AudioEngine& engine, BridgeServer& bridge,
                       juce::ThreadPool& pool, const DecodedCache& decodedCache);

std::optional<BpmAnalysis> readDetectedTempo(const juce::var& tempo);
void writeDetectedTempo(juce::DynamicObject& result, double bpm, const std::vector<double>& beats,
                        double beatAnchorSec, bool variableTempo, bool lowConfidence);
} // namespace silverdaw
