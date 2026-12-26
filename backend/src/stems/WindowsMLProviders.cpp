#include "WindowsMLProviders.h"

#include "Log.h"
#include "WindowsMLRuntime.h"
#include <algorithm>
#include <d3d12.h>
#include <dxgi1_6.h>
#include <roapi.h>
#include <wrl/client.h>

namespace silverdaw::stems
{
namespace
{
std::atomic<unsigned> generation{0};

using winml::api;
constexpr auto webGpuFamily = L"Microsoft.WinML.ONNX.WebGPU.EP.2_8wekyb3d8bbwe";

bool succeeded(HRESULT result, const char* action)
{
    if (SUCCEEDED(result)) return true;
    log::warn("stems", "Windows ML " + juce::String(action) + " failed: 0x" + juce::String::toHexString(result));
    return false;
}

juce::String providerVersion(WinMLEpHandle provider, const WinMLEpInfo& info)
{
    const auto version = juce::String::fromUTF8(info.version).trim();
    if (version.isNotEmpty() || info.readyState == WinMLEpReadyState_NotPresent ||
        !provider || !api().versionSize || !api().version)
        return version;

    size_t size = 0;
    if (FAILED(api().versionSize(provider, &size)) || size == 0) return {};
    std::vector<char> buffer(size);
    if (FAILED(api().version(provider, size, buffer.data(), nullptr))) return {};
    return juce::String::fromUTF8(buffer.data()).trim();
}

BOOL CALLBACK collect(WinMLEpHandle provider, const WinMLEpInfo* info, void* context)
{
    if (!info || !info->name) return TRUE;
    const auto name = juce::String::fromUTF8(info->name);
    log::debug("stems", "Windows ML catalogue provider=" + name + " certification=" +
                            juce::String(static_cast<int>(info->certification)) +
                            " readyState=" + juce::String(static_cast<int>(info->readyState)));
    auto& catalogue = *static_cast<WindowsMLProviderList*>(context);
    const bool installed = info->readyState != WinMLEpReadyState_NotPresent;
    if (!info->packageFamilyName || info->certification == WinMLEpCertification_Unknown)
    {
        if (installed && name == webGpuProvider)
            catalogue.webGpuUnverified = true;
        return TRUE;
    }
    const auto family = juce::String::fromUTF8(info->packageFamilyName);
    // Windows ML 2.5 lists Microsoft's WebGPU package as uncertified and can omit its family.
    if (name == webGpuProvider)
    {
        if (family.isNotEmpty() && family != webGpuFamily)
        {
            if (installed)
                catalogue.webGpuUnverified = true;
            return TRUE;
        }
    }
    else if (info->certification != WinMLEpCertification_Certified) return TRUE;

    catalogue.rows.push_back({name, {}, installed, family, providerVersion(provider, *info)});
    return TRUE;
}

std::optional<std::vector<WindowsMLAdapter>> windowsMLAdapters();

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

    std::optional<WindowsMLProviderList> list() const
    {
        WindowsMLProviderList catalogue;
        if (!handle || !succeeded(api().enumerate(handle, collect, &catalogue), "discovery"))
            return {};
        const auto adapters = windowsMLAdapters();
        if (!adapters) return {};
        auto result = matchWindowsMLProviders(catalogue.rows, *adapters);
        result.webGpuUnverified = catalogue.webGpuUnverified;
        result.verifyWebGpuPackage(!winml::trustedPackageDirectory(webGpuFamily).empty());
        return result;
    }

    std::optional<WindowsMLProvider> lookup(const juce::String& requested, bool activateInstalled = false)
    {
        const auto providers = list();
        if (!providers) return {};
        auto selected = providers->select(requested);
        if (!selected) return {};
        if (!succeeded(api().find(handle, selected->catalogName.toRawUTF8(), selected->family.toRawUTF8(),
                                  &provider), "lookup") || !provider)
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
            if (selected->name == webGpuProvider)
            {
                const auto root = winml::trustedPackageDirectory(webGpuFamily);
                if (root.empty() || !juce::File(selected->library).isAChildOf(juce::File(root.c_str())))
                {
                    log::warn("stems", "WebGPU library is outside its Microsoft Store package.");
                    return {};
                }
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

std::optional<std::vector<WindowsMLAdapter>> windowsMLAdapters()
{
    Microsoft::WRL::ComPtr<IDXGIFactory6> factory;
    if (!succeeded(CreateDXGIFactory1(IID_PPV_ARGS(factory.GetAddressOf())), "adapter enumeration")) return {};
    std::vector<WindowsMLAdapter> adapters;
    Microsoft::WRL::ComPtr<IDXGIAdapter1> adapter;
    for (UINT index = 0; ; ++index)
    {
        const auto hr = factory->EnumAdapterByGpuPreference(
            index, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, IID_PPV_ARGS(adapter.ReleaseAndGetAddressOf()));
        if (hr == DXGI_ERROR_NOT_FOUND) break;
        if (!succeeded(hr, "adapter preference")) return {};
        DXGI_ADAPTER_DESC1 desc{};
        if (FAILED(adapter->GetDesc1(&desc)) || (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) ||
            FAILED(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_11_0, __uuidof(ID3D12Device), nullptr)))
            continue;
        adapters.push_back({desc.VendorId, desc.DeviceId, juce::String(desc.Description).trim()});
        log::debug("stems", "Windows ML GPU priority=" + juce::String(static_cast<int>(adapters.size())) +
                                " adapter=" + adapters.back().description);
    }
    return adapters;
}
} // namespace

juce::String canonicalProviderName(const juce::String& name)
{
    // Windows ML and ONNX Runtime capitalise TensorRT RTX differently.
    return name.equalsIgnoreCase(nvidiaProvider) ? juce::String(nvidiaProvider) : name;
}

WindowsMLProviderList matchWindowsMLProviders(const std::vector<WindowsMLProvider>& providers,
                                             const std::vector<WindowsMLAdapter>& adapters)
{
    WindowsMLProviderList result;
    if (adapters.empty())
    {
        result.discoveryIncomplete = true;
        return result;
    }
    result.preferredAdapterName = adapters.front().description;
    // On hybrid laptops prefer DirectML on the fast GPU over a different vendor's installed provider.
    if (adapters.size() > 1)
    {
        for (const auto& spec : gpuProviders)
            if (spec.vendor == adapters.front().vendor) result.preferredProvider = spec.name;
    }

    for (const auto& row : providers)
    {
        const auto name = canonicalProviderName(row.name);
        const auto* spec = windowsMLGpuSpec(name);
        // OpenVINO may appear for an Intel CPU or NPU alone. WebGPU accepts any hardware D3D12 adapter.
        if (!spec) continue;
        const auto adapter = std::find_if(adapters.begin(), adapters.end(), [&](const auto& gpu)
        {
            return !spec->vendor || gpu.vendor == *spec->vendor;
        });
        if (adapter == adapters.end()) continue;
        auto& match = result.rows.emplace_back(row);
        match.catalogName = row.name;
        match.name = name;
        match.adapter = *adapter;
    }
    result.rows = orderWindowsMLProviders(result.rows);
    return result;
}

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

void WindowsMLProviderList::verifyWebGpuPackage(bool trustedPackagePresent)
{
    const auto row =
        std::find_if(rows.begin(), rows.end(), [](const auto& item) { return item.name == webGpuProvider; });
    // A catalogue/package mismatch is not proof of removal in either direction.
    if ((row != rows.end() && row->installed) != trustedPackagePresent)
        webGpuUnverified = true;
    if (webGpuUnverified && row != rows.end())
        rows.erase(row);
}

std::optional<WindowsMLProvider> WindowsMLProviderList::select(const juce::String& requested) const
{
    for (const auto& row : rows)
    {
        if (requested == row.name) return row;
        if (requested == "auto" && row.installed && row.name != webGpuProvider &&
            (preferredProvider.isEmpty() || row.name == preferredProvider)) return row;
    }
    return {};
}

std::optional<WindowsMLProviderList> findWindowsMLProviders()
{
    if (!api().available())
    {
        // Automatic may still use DirectML, but this is not evidence of an uninstall.
        WindowsMLProviderList unavailable;
        unavailable.discoveryIncomplete = true;
        return unavailable;
    }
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
