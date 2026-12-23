#include "StemProviderCommands.h"

#include "BridgeServer.h"
#include "PayloadHelpers.h"
#ifdef SILVERDAW_WINDOWS_ML
#include "WindowsMLProviders.h"
#include <mutex>
#endif

namespace silverdaw
{
namespace
{
void report(BridgeServer& bridge, const char* state, const juce::String& name = {}, const juce::String& error = {})
{
    auto* status = new juce::DynamicObject();
    status->setProperty("state", state);
    if (name.isNotEmpty()) status->setProperty("name", name);
    if (error.isNotEmpty()) status->setProperty("error", error);
    bridge.broadcast("STEM_PROVIDER_STATUS", juce::var(status));
}

#ifdef SILVERDAW_WINDOWS_ML
// One OS-managed operation per engine, including when Preferences is reopened.
struct ProviderRequest
{
    std::mutex mutex;
    bool busy = false;
    juce::String installing;
    std::atomic<bool> cancel{false};
};

ProviderRequest request;

void runRequest(BridgeServer& bridge, const juce::String& name)
{
    const auto* job = juce::ThreadPoolJob::getCurrentThreadPoolJob();
    const auto stopped = [job] { return request.cancel.load() || (job && job->shouldExit()); };
    const bool ok = name.isEmpty() || stems::installWindowsMLProvider(name, stopped);
    const auto provider = stems::findWindowsMLProvider();
    const std::scoped_lock lock(request.mutex);
    request.busy = false;
    request.installing.clear();
    if (!stopped() && (!ok || (name.isNotEmpty() && (!provider || !provider->installed))))
        report(bridge, "failed", {}, "Windows could not install the GPU provider. Check your connection and try again.");
    else if (provider)
        report(bridge, provider->installed ? "installed" : "available", provider->name);
    else
        report(bridge, "unavailable");
}
#endif
} // namespace

void handleStemProviderCommand(const juce::String& type, const juce::var& payload,
                               BridgeServer& bridge, juce::ThreadPool& pool)
{
#ifdef SILVERDAW_WINDOWS_ML
    const std::scoped_lock lock(request.mutex);
    if (type == "STEM_PROVIDER_CANCEL")
    {
        if (request.installing.isNotEmpty()) request.cancel = true;
        return;
    }
    if (request.busy)
    {
        if (request.installing.isNotEmpty()) report(bridge, "downloading", request.installing);
        return;
    }
    if (type == "STEM_PROVIDER_INSTALL")
    {
        const auto name = bridge::tryGetRequiredString(payload, "name");
        if (!name || name->isEmpty() || name->length() > 64)
        {
            report(bridge, "failed", {}, "Invalid GPU provider.");
            return;
        }
        request.installing = *name;
        report(bridge, "downloading", *name);
    }
    request.busy = true;
    request.cancel = false;
    pool.addJob([&bridge, name = request.installing] { runRequest(bridge, name); });
#else
    juce::ignoreUnused(type, payload, pool);
    report(bridge, "unavailable");
#endif
}
} // namespace silverdaw
