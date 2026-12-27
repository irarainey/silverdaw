#pragma once

#include <juce_core/juce_core.h>
#ifdef SILVERDAW_WINDOWS_ML
#include "WindowsMLProviders.h"
#include <map>
#include <memory>
#endif

namespace silverdaw
{
class BridgeServer;

#ifdef SILVERDAW_WINDOWS_ML
// The command lock protects the catalogue. Only the cancellation flag crosses into the worker.
struct StemProviderDownloads
{
    using Cancellation = std::shared_ptr<std::atomic<bool>>;
    stems::WindowsMLProviderList providers;
    std::map<juce::String, Cancellation> active;
    juce::StringArray failed;

    void refresh(stems::WindowsMLProviderList catalogue);
    Cancellation start(const juce::String& name);
    void cancel(const juce::String& name);
    void finish(const juce::String& name, const std::optional<stems::WindowsMLProvider>& result);
};
#endif

void handleStemProviderCommand(const juce::String& type, const juce::var& payload,
                               BridgeServer& bridge, juce::ThreadPool& pool);
}
