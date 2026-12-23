#include "WindowsMLProviders.h"

#include "Log.h"
#include "WindowsMLRuntime.h"
#include <WinMLEpCatalog.h>
#include <algorithm>
#include <dxgi1_2.h>
#include <roapi.h>
#include <wrl/client.h>

namespace silverdaw::stems
{
namespace
{
std::atomic<unsigned> generation{0};

struct CatalogApi
{
    const HMODULE module = windowsMLCatalogModule();
    template <typename T>
    T resolve(const char* name) const
    {
        return module ? reinterpret_cast<T>(GetProcAddress(module, name)) : nullptr;
    }

    const decltype(&WinMLEpCatalogCreate) create = resolve<decltype(create)>("WinMLEpCatalogCreate");
    const decltype(&WinMLEpCatalogRelease) release = resolve<decltype(release)>("WinMLEpCatalogRelease");
    const decltype(&WinMLEpCatalogEnumProviders) enumerate = resolve<decltype(enumerate)>("WinMLEpCatalogEnumProviders");
    const decltype(&WinMLEpCatalogFindProvider) find = resolve<decltype(find)>("WinMLEpCatalogFindProvider");
    const decltype(&WinMLEpGetReadyState) state = resolve<decltype(state)>("WinMLEpGetReadyState");
    const decltype(&WinMLEpEnsureReady) activate = resolve<decltype(activate)>("WinMLEpEnsureReady");
    const decltype(&WinMLEpEnsureReadyAsync) install = resolve<decltype(install)>("WinMLEpEnsureReadyAsync");
    const decltype(&WinMLAsyncGetStatus) status = resolve<decltype(status)>("WinMLAsyncGetStatus");
    const decltype(&WinMLAsyncCancel) cancel = resolve<decltype(cancel)>("WinMLAsyncCancel");
    const decltype(&WinMLAsyncClose) close = resolve<decltype(close)>("WinMLAsyncClose");
    const decltype(&WinMLEpGetLibraryPathSize) pathSize = resolve<decltype(pathSize)>("WinMLEpGetLibraryPathSize");
    const decltype(&WinMLEpGetLibraryPath) path = resolve<decltype(path)>("WinMLEpGetLibraryPath");

    bool available() const
    {
        return create && release && enumerate && find && state && activate && install && status && cancel && close &&
               pathSize && path;
    }
};

const CatalogApi& api()
{
    static const CatalogApi catalog;
    return catalog;
}

bool succeeded(HRESULT result, const char* action)
{
    if (SUCCEEDED(result)) return true;
    log::warn("stems", "Windows ML " + juce::String(action) + " failed: 0x" + juce::String::toHexString(result));
    return false;
}

BOOL CALLBACK collect(WinMLEpHandle /*provider*/, const WinMLEpInfo* info, void* context)
{
    if (info && info->name && info->packageFamilyName && info->certification == WinMLEpCertification_Certified)
    {
        auto& providers = *static_cast<std::vector<WindowsMLProvider>*>(context);
        providers.push_back({juce::String::fromUTF8(info->name), {}, info->readyState != WinMLEpReadyState_NotPresent,
                             juce::String::fromUTF8(info->packageFamilyName),
                             info->version ? juce::String::fromUTF8(info->version) : juce::String{}});
    }
    return TRUE;
}

// OpenVINO can appear for just an Intel CPU or NPU. Only offer a matching GPU download.
bool hasAdapter(unsigned vendor)
{
    Microsoft::WRL::ComPtr<IDXGIFactory1> factory;
    if (!succeeded(CreateDXGIFactory1(IID_PPV_ARGS(factory.GetAddressOf())), "adapter enumeration")) return false;
    Microsoft::WRL::ComPtr<IDXGIAdapter1> adapter;
    for (UINT index = 0; SUCCEEDED(factory->EnumAdapters1(index, adapter.ReleaseAndGetAddressOf())); ++index)
    {
        DXGI_ADAPTER_DESC1 desc{};
        if (SUCCEEDED(adapter->GetDesc1(&desc)) && !(desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) && desc.VendorId == vendor)
            return true;
    }
    return false;
}

class Catalog
{
public:
    Catalog()
    {
        if (api().available() && (SUCCEEDED(apartment) || apartment == RPC_E_CHANGED_MODE))
            succeeded(api().create(&handle), "catalogue creation");
    }

    ~Catalog()
    {
        if (handle) api().release(handle);
        if (SUCCEEDED(apartment)) RoUninitialize();
    }

    std::optional<std::vector<WindowsMLProvider>> list() const
    {
        std::vector<WindowsMLProvider> providers;
        if (!handle || !succeeded(api().enumerate(handle, collect, &providers), "discovery")) return {};
        auto ordered = orderWindowsMLProviders(providers);
        ordered.erase(std::remove_if(ordered.begin(), ordered.end(), [](const auto& candidate)
        {
            const auto* spec = windowsMLGpuSpec(candidate.name);
            return !spec || !hasAdapter(spec->vendor);
        }), ordered.end());
        return ordered;
    }

    std::optional<WindowsMLProvider> lookup(const juce::String& requested, bool activateInstalled = false)
    {
        const auto providers = list();
        if (!providers) return {};
        auto selected = selectWindowsMLProvider(*providers, requested);
        if (!selected || !succeeded(api().find(handle, selected->name.toRawUTF8(), selected->family.toRawUTF8(),
                                               &provider), "lookup") ||
            !provider)
            return {};
        if (activateInstalled && selected->installed)
        {
            // NotReady means installed but not yet in this process's package graph.
            WinMLEpReadyState state{};
            if (!succeeded(api().state(provider, &state), "provider state")) return {};
            if (state == WinMLEpReadyState_NotReady)
            {
                if (!succeeded(api().activate(provider), "activate installed provider") ||
                    !succeeded(api().state(provider, &state), "activated provider state")) return {};
                log::info("stems", "Activated installed Windows ML provider " + selected->name);
            }
            if (state != WinMLEpReadyState_Ready) return {};
            size_t size = 0;
            if (!succeeded(api().pathSize(provider, &size), "library path size") || size == 0) return {};
            std::vector<char> path(size);
            if (!succeeded(api().path(provider, size, path.data(), nullptr), "library path")) return {};
            selected->library = juce::String::fromUTF8(path.data());
            if (!juce::File::isAbsolutePath(selected->library) || !juce::File(selected->library).existsAsFile())
            {
                log::warn("stems", "Windows ML provider library unavailable: " + selected->name);
                return {};
            }
        }
        return selected;
    }

    WinMLEpHandle provider = nullptr;

private:
    const HRESULT apartment = RoInitialize(RO_INIT_MULTITHREADED);
    WinMLEpCatalogHandle handle = nullptr;
    JUCE_DECLARE_NON_COPYABLE(Catalog)
};
} // namespace

std::vector<WindowsMLProvider> orderWindowsMLProviders(const std::vector<WindowsMLProvider>& providers)
{
    std::vector<WindowsMLProvider> result;
    for (const auto& spec : gpuProviders)
    {
        const WindowsMLProvider* match = nullptr;
        for (const auto& row : providers)
        {
            if (row.name != spec.name) continue;
            match = &row;
            if (row.installed) break;
        }
        if (match) result.push_back(*match);
    }
    std::stable_partition(result.begin(), result.end(), [](const auto& row) { return row.installed; });
    return result;
}

std::optional<WindowsMLProvider> selectWindowsMLProvider(const std::vector<WindowsMLProvider>& providers,
                                                       const juce::String& requested)
{
    for (const auto& row : providers)
        if (requested == row.name || (requested == "auto" && row.installed)) return row;
    return {};
}

std::optional<std::vector<WindowsMLProvider>> findWindowsMLProviders()
{
    if (!api().available()) return std::vector<WindowsMLProvider>{};
    return Catalog{}.list();
}

std::optional<WindowsMLProvider> activateInstalledWindowsMLProvider(const juce::String& requested)
{
    if (!api().available()) return {};
    return Catalog{}.lookup(requested, true);
}

bool installWindowsMLProvider(const juce::String& requested, const std::function<bool()>& cancelled)
{
    Catalog catalog;
    const auto selected = catalog.lookup(requested);
    if (!selected || selected->name != requested || cancelled()) return false;
    if (selected->installed) return true;

    juce::WaitableEvent finished;
    WinMLAsyncBlock operation{};
    operation.context = &finished;
    operation.callback = [](WinMLAsyncBlock* block) { static_cast<juce::WaitableEvent*>(block->context)->signal(); };
    if (!succeeded(api().install(catalog.provider, &operation), "start download")) return false;
    const juce::ScopeGuard close{[&] { api().close(&operation); }};
    while (!finished.wait(100))
    {
        if (!cancelled()) continue;
        succeeded(api().cancel(&operation), "cancel download");
        finished.wait();
        break;
    }
    if (!succeeded(api().status(&operation, TRUE), "download")) return false;
    ++generation;
    return true;
}

unsigned windowsMLGeneration() noexcept { return generation.load(); }
} // namespace silverdaw::stems
