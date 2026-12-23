#pragma once

#include <juce_core/juce_core.h>

namespace silverdaw
{
class BridgeServer;

void handleStemProviderCommand(const juce::String& type, const juce::var& payload,
                               BridgeServer& bridge, juce::ThreadPool& pool);
}
