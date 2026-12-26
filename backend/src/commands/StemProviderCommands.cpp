#include "StemProviderCommands.h"

#include "BridgeServer.h"
#include "PayloadHelpers.h"
#include "WindowsMLProviders.h"
#ifdef SILVERDAW_WINDOWS_ML
#include <mutex>
#endif

namespace silverdaw
{
#ifdef SILVERDAW_WINDOWS_ML
void StemProviderDownloads::refresh(stems::WindowsMLProviderList catalogue)
{
    // A fresh enumeration can omit the version reported immediately after installation.
    for (auto& row : catalogue.rows)
    {
        if (!row.installed || row.version.isNotEmpty()) continue;
        const auto previous = providers.select(row.name);
        if (previous && previous->installed && previous->family == row.family)
            row.version = previous->version;
    }
    providers = std::move(catalogue);
    failed.clear();
}

StemProviderDownloads::Cancellation StemProviderDownloads::start(const juce::String& name)
{
    const auto offered = providers.select(name);
    if (!offered || offered->name != name || offered->installed || active.count(name)) return {};
    failed.removeString(name);
    auto cancelled = std::make_shared<std::atomic<bool>>(false);
    active.emplace(name, cancelled);
    return cancelled;
}

void StemProviderDownloads::cancel(const juce::String& name)
{
    const auto it = active.find(name);
    if (it != active.end()) *it->second = true;
}

void StemProviderDownloads::finish(const juce::String& name, const std::optional<stems::WindowsMLProvider>& result)
{
    const auto it = active.find(name);
    if (it == active.end()) return;
    // Another worker's catalogue snapshot can predate a successful install. Merge only our row.
    if (result && result->installed)
    {
        for (auto& row : providers.rows)
            if (row.name == name) row = *result;
        providers.rows = stems::orderWindowsMLProviders(providers.rows);
    }
    else if (!it->second->load())
        failed.add(name);
    active.erase(it);
}
#endif

namespace
{
#ifdef SILVERDAW_WINDOWS_ML
std::mutex requestMutex;
bool querying = false;
StemProviderDownloads downloads;
#endif

void report(BridgeServer& bridge, const juce::String& error = {})
{
    auto* status = new juce::DynamicObject();
    juce::Array<juce::var> rows;
#ifdef SILVERDAW_WINDOWS_ML
    if (downloads.providers.preferredAdapterName.isNotEmpty())
        status->setProperty("preferredAdapterName", downloads.providers.preferredAdapterName);
    if (downloads.providers.preferredProvider.isNotEmpty())
        status->setProperty("preferredProvider", downloads.providers.preferredProvider);
    for (const auto& provider : downloads.providers.rows)
    {
        auto* row = new juce::DynamicObject();
        row->setProperty("name", provider.name);
        row->setProperty("installed", provider.installed);
        if (downloads.active.count(provider.name)) row->setProperty("download", "installing");
        else if (downloads.failed.contains(provider.name)) row->setProperty("download", "failed");
        if (provider.version.isNotEmpty()) row->setProperty("version", provider.version);
        rows.add(juce::var(row));
    }
    if (downloads.providers.discoveryIncomplete)
        status->setProperty("error", "Could not verify all Windows ML providers. Try again.");
    else if (downloads.providers.webGpuUnverified)
        status->setProperty("webGpuError", "Could not verify Microsoft WebGPU. Try again.");
#else
    status->setProperty("error", "Windows ML is unavailable in this build.");
#endif
    status->setProperty("providers", rows);
    if (error.isNotEmpty()) status->setProperty("error", error);
    bridge.broadcast("STEM_PROVIDER_STATUS", juce::var(status));
}

#ifdef SILVERDAW_WINDOWS_ML
void queryProviders(BridgeServer& bridge)
{
    auto providers = stems::findWindowsMLProviders();
    const std::scoped_lock lock(requestMutex);
    querying = false;
    if (!providers)
    {
        providers.emplace();
        providers->discoveryIncomplete = true;
    }
    downloads.refresh(std::move(*providers));
    report(bridge);
}

void installProvider(BridgeServer& bridge, const juce::String& name, const StemProviderDownloads::Cancellation& cancelled)
{
    const auto* job = juce::ThreadPoolJob::getCurrentThreadPoolJob();
    const auto stopped = [&] { return cancelled->load() || (job && job->shouldExit()); };
    stems::installWindowsMLProvider(name, stopped);
    const auto providers = stems::findWindowsMLProviders();
    const std::scoped_lock lock(requestMutex);
    if (!providers || providers->discoveryIncomplete)
        downloads.providers.discoveryIncomplete = true;
    else if (name == stems::webGpuProvider)
        downloads.providers.webGpuUnverified = providers->webGpuUnverified;
    downloads.finish(name, providers ? providers->select(name) : std::nullopt);
    report(bridge);
}
#endif
} // namespace

void handleStemProviderCommand(const juce::String& type, const juce::var& payload,
                               BridgeServer& bridge, juce::ThreadPool& pool)
{
#ifdef SILVERDAW_WINDOWS_ML
    const std::scoped_lock lock(requestMutex);
    if (querying) return;
    if (type == "STEM_PROVIDER_QUERY")
    {
        if (!downloads.active.empty())
            report(bridge);
        else
        {
            querying = true;
            pool.addJob([&bridge] { queryProviders(bridge); });
        }
        return;
    }
    const auto name = bridge::tryGetRequiredString(payload, "name");
    if (type == "STEM_PROVIDER_CANCEL")
    {
        if (name) downloads.cancel(*name);
        return;
    }
    if (type != "STEM_PROVIDER_INSTALL") return;
    if (!name || !stems::windowsMLGpuSpec(*name))
    {
        report(bridge, "This GPU provider is not available. Check again.");
        return;
    }
    const auto cancelled = downloads.start(*name);
    report(bridge);
    if (cancelled) pool.addJob([&bridge, name = *name, cancelled] { installProvider(bridge, name, cancelled); });
#else
    juce::ignoreUnused(type, payload, pool);
    report(bridge);
#endif
}
} // namespace silverdaw
