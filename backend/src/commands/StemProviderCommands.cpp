#include "StemProviderCommands.h"

#include "BridgeServer.h"
#include "PayloadHelpers.h"
#include "WindowsMLProviders.h"
#ifdef SILVERDAW_WINDOWS_ML
#include <mutex>
#endif

namespace silverdaw
{
namespace
{
using Providers = std::vector<stems::WindowsMLProvider>;

void report(BridgeServer& bridge, const Providers& providers, const juce::String& downloading = {},
            const juce::String& error = {})
{
    auto* status = new juce::DynamicObject();
    juce::Array<juce::var> rows;
    for (const auto& provider : providers)
    {
        auto* row = new juce::DynamicObject();
        row->setProperty("name", provider.name);
        row->setProperty("installed", provider.installed);
        if (provider.version.isNotEmpty()) row->setProperty("version", provider.version);
        rows.add(juce::var(row));
    }
    status->setProperty("providers", rows);
    if (downloading.isNotEmpty()) status->setProperty("downloading", downloading);
    if (error.isNotEmpty()) status->setProperty("error", error);
    bridge.broadcast("STEM_PROVIDER_STATUS", juce::var(status));
}

#ifdef SILVERDAW_WINDOWS_ML
// One OS-managed operation per engine, including when Preferences is reopened.
struct ProviderRequest
{
    std::mutex mutex;
    bool busy = false;
    Providers providers;
    juce::String installing;
    std::atomic<bool> cancel{false};
};

ProviderRequest request;

void runRequest(BridgeServer& bridge, const juce::String& name)
{
    const auto* job = juce::ThreadPoolJob::getCurrentThreadPoolJob();
    const auto stopped = [job] { return request.cancel.load() || (job && job->shouldExit()); };
    juce::String error;
    const bool ok = name.isEmpty() || stems::installWindowsMLProvider(name, stopped);
    auto providers = stems::findWindowsMLProviders();
    if (!providers)
        error = "Could not check Windows ML providers. Try again.";
    else if (!stopped() && name.isNotEmpty())
    {
        const auto selected = stems::selectWindowsMLProvider(*providers, name);
        if (!ok || !selected || !selected->installed)
            error = "Windows could not install the GPU provider. Check your connection and try again.";
    }
    const std::scoped_lock lock(request.mutex);
    request.busy = false;
    request.installing.clear();
    request.providers = providers ? std::move(*providers) : Providers{};
    report(bridge, request.providers, {}, error);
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
        if (request.installing.isNotEmpty()) report(bridge, request.providers, request.installing);
        return;
    }
    if (type == "STEM_PROVIDER_INSTALL")
    {
        const auto name = bridge::tryGetRequiredString(payload, "name");
        const auto offered = name ? stems::selectWindowsMLProvider(request.providers, *name) : std::nullopt;
        if (!offered || offered->installed)
        {
            report(bridge, request.providers, {}, "This GPU provider is not available. Check again.");
            return;
        }
        request.installing = offered->name;
        report(bridge, request.providers, request.installing);
    }
    request.busy = true;
    request.cancel = false;
    pool.addJob([&bridge, name = request.installing] { runRequest(bridge, name); });
#else
    juce::ignoreUnused(type, payload, pool);
    report(bridge, {});
#endif
}
} // namespace silverdaw
