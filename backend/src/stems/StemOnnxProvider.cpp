#include "StemOnnxProvider.h"

#include "InferenceThreads.h"
#include "Log.h"
#include "StemGpuFallback.h"
#ifdef SILVERDAW_WINDOWS_ML
#include "WindowsMLProviders.h"
#include <onnxruntime_session_options_config_keys.h>
#endif

#include <windows.h>

#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
#include <dml_provider_factory.h>
#include <d3d12.h>
#include <dxgi1_4.h>
#include <wrl/client.h>
#endif

namespace silverdaw
{
namespace
{
void configureCpuOptions(Ort::SessionOptions& options)
{
    options = Ort::SessionOptions{};
    options.SetIntraOpNumThreads(stems::inferenceIntraOpThreads());
    options.SetGraphOptimizationLevel(GraphOptimizationLevel::ORT_ENABLE_ALL);
}

#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
constexpr auto mib = 1024ULL * 1024ULL;

juce::String sampleMemory(IDXGIAdapter3* adapter);

void inspectGpuMemory(StemOnnxProvider& provider, ID3D12Device& device, IDXGIAdapter1& adapter)
{
    Microsoft::WRL::ComPtr<IDXGIAdapter3> budget;
    if (FAILED(adapter.QueryInterface(IID_PPV_ARGS(budget.GetAddressOf()))))
        log::warn("stem-perf", "Selected adapter does not expose DXGI memory budgets");
    else if (log::isEnabled(log::Level::Debug))
        provider.memorySample = [budget] { return sampleMemory(budget.Get()); };

    provider.unifiedMemory = true;
    D3D12_FEATURE_DATA_ARCHITECTURE architecture{};
    if (FAILED(device.CheckFeatureSupport(D3D12_FEATURE_ARCHITECTURE, &architecture, sizeof(architecture))))
    {
        log::warn("stems", "Unknown GPU memory architecture; keeping one model at a time.");
        return;
    }
    provider.unifiedMemory = architecture.UMA != FALSE;
    if (!budget || !provider.releaseAfterPass() || provider.isDirectML())
        return;

    provider.memoryHeadroom = [budget]() -> StemGpuHeadroom
    {
        MEMORYSTATUSEX memory{};
        memory.dwLength = sizeof(memory);
        DXGI_QUERY_VIDEO_MEMORY_INFO local{};
        if (!GlobalMemoryStatusEx(&memory) ||
            FAILED(budget->QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &local)) ||
            local.CurrentUsage >= local.Budget)
            return {};
        return {memory.ullAvailPhys / mib, memory.ullAvailPageFile / mib, (local.Budget - local.CurrentUsage) / mib};
    };
}

#ifdef SILVERDAW_WINDOWS_ML
void inspectWindowsMLMemory(StemOnnxProvider& provider, unsigned vendor, unsigned deviceId)
{
    Microsoft::WRL::ComPtr<IDXGIFactory1> factory;
    if (SUCCEEDED(CreateDXGIFactory1(IID_PPV_ARGS(factory.GetAddressOf()))))
    {
        Microsoft::WRL::ComPtr<IDXGIAdapter1> adapter;
        for (UINT index = 0; SUCCEEDED(factory->EnumAdapters1(index, adapter.ReleaseAndGetAddressOf())); ++index)
        {
            DXGI_ADAPTER_DESC1 desc{};
            if (FAILED(adapter->GetDesc1(&desc)) || (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) ||
                desc.VendorId != vendor || desc.DeviceId != deviceId)
                continue;
            Microsoft::WRL::ComPtr<ID3D12Device> device;
            if (SUCCEEDED(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(device.GetAddressOf()))))
            {
                LARGE_INTEGER driver{};
                if (provider.windowsML == stems::amdProvider &&
                    SUCCEEDED(adapter->CheckInterfaceSupport(__uuidof(IDXGIDevice), &driver)))
                    provider.cacheDevice = juce::String(deviceId) + ":" + juce::String(driver.QuadPart);
                inspectGpuMemory(provider, *device.Get(), *adapter.Get());
                return;
            }
        }
    }
    log::warn("stems", "Could not inspect the Windows ML adapter; keeping one model at a time.");
    provider.unifiedMemory = true;
}
#endif

juce::String sampleMemory(IDXGIAdapter3* adapter)
{
    juce::String fields;
    MEMORYSTATUSEX memory{};
    memory.dwLength = sizeof(memory);
    if (GlobalMemoryStatusEx(&memory))
        fields << " availablePhysicalMiB=" << memory.ullAvailPhys / mib
               << " availableCommitMiB=" << memory.ullAvailPageFile / mib;
    else
        fields << " memoryError=" << static_cast<int>(GetLastError());

    if (adapter != nullptr)
    {
        for (const auto group : {DXGI_MEMORY_SEGMENT_GROUP_LOCAL, DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL})
        {
            const auto* label = group == DXGI_MEMORY_SEGMENT_GROUP_LOCAL ? " local" : " nonLocal";
            DXGI_QUERY_VIDEO_MEMORY_INFO info{};
            const auto status = adapter->QueryVideoMemoryInfo(0, group, &info);
            if (SUCCEEDED(status))
                fields << label << "UsageMiB=" << info.CurrentUsage / mib << label << "BudgetMiB=" << info.Budget / mib;
            else
                fields << label << "Error=" << juce::String::toHexString(status);
        }
    }
    return fields;
}

bool hasUnsafeSelectedDriver(const OrtDmlApi& api, Ort::SessionOptions& options, StemOnnxProvider& provider)
{
    // Keep the one-model limit if the selected device cannot be inspected.
    provider.unifiedMemory = true;
    // ORT 1.24 GetDMLDevice returns a borrowed pointer owned by the options' factory.
    IDMLDevice* dmlDevice = nullptr;
    const Ort::Status status(api.GetDMLDevice(options, &dmlDevice));
    if (!status.IsOK() || dmlDevice == nullptr)
    {
        log::warn("stems", "Could not query the selected DirectML device" +
                               (status.IsOK() ? juce::String{} : ": " + juce::String(status.GetErrorMessage())));
        return false;
    }

    Microsoft::WRL::ComPtr<ID3D12Device> device;
    Microsoft::WRL::ComPtr<IDXGIFactory4> factory;
    Microsoft::WRL::ComPtr<IDXGIAdapter1> adapter;
    DXGI_ADAPTER_DESC1 description{};
    if (FAILED(dmlDevice->GetParentDevice(IID_PPV_ARGS(device.GetAddressOf()))) ||
        FAILED(CreateDXGIFactory1(IID_PPV_ARGS(factory.GetAddressOf()))) ||
        FAILED(factory->EnumAdapterByLuid(device->GetAdapterLuid(), IID_PPV_ARGS(adapter.GetAddressOf()))) ||
        FAILED(adapter->GetDesc1(&description)))
    {
        log::warn("stems", "Could not resolve the selected DirectML adapter description");
        return false;
    }
    inspectGpuMemory(provider, *device.Get(), *adapter.Get());

    LARGE_INTEGER version{};
    juce::String driverVersion;
    if (SUCCEEDED(adapter->CheckInterfaceSupport(__uuidof(IDXGIDevice), &version)))
        driverVersion = juce::String(HIWORD(version.HighPart)) + "." + juce::String(LOWORD(version.HighPart)) + "." +
                        juce::String(HIWORD(version.LowPart)) + "." + juce::String(LOWORD(version.LowPart));
    else
        log::warn("stems", "Could not query the selected DirectML driver version");

    log::info("stems",
              "DirectML selected adapter: " + juce::String(description.Description) + " vendorId=" +
                  juce::String(description.VendorId) + " deviceId=" + juce::String(description.DeviceId) +
                  " driverVersion=" + driverVersion + " unifiedMemory=" + (provider.unifiedMemory ? "1" : "0") +
                  " dedicatedMemoryMiB=" +
                  juce::String(static_cast<juce::int64>(description.DedicatedVideoMemory / (1024ULL * 1024ULL))));
    return isUnsafeStemGpuDriver(description.VendorId, description.DeviceId, driverVersion);
}
#endif
} // namespace

#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
std::optional<stems::RoformerGpu> StemOnnxProvider::roformerRewrite(stems::RoformerPack pack) const
{
    if (isDirectML()) return stems::RoformerGpu::DirectML;
#ifdef SILVERDAW_WINDOWS_ML
    if (windowsML == "OpenVINOExecutionProvider") return stems::RoformerGpu::OpenVINO;
    if (isWebGpu() && pack == stems::RoformerPack::Rhythm)
        return stems::RoformerGpu::WebGpu;
    // TensorRT RTX cannot import the vocal export's Microsoft FastGelu nodes.
    if (windowsML == stems::nvidiaProvider && pack == stems::RoformerPack::Vocals) return stems::RoformerGpu::TensorRT;
#else
    juce::ignoreUnused(pack);
#endif
    return std::nullopt;
}
#endif

bool StemOnnxProvider::isWebGpu() const noexcept
{
#ifdef SILVERDAW_WINDOWS_ML
    return usesGpu && windowsML == stems::webGpuProvider;
#else
    return false;
#endif
}

bool StemOnnxProvider::canPreloadRhythm() const
{
    if (!releaseAfterPass())
        return true;
    if (isDirectML() || !memoryHeadroom)
        return false;
    // Leave room for the active model's workspace and the desktop, not just the weights.
    constexpr auto systemReserveMiB = 8ULL * 1024, gpuReserveMiB = 4ULL * 1024;
    const auto free = memoryHeadroom();
    return free.physicalMiB >= systemReserveMiB && free.commitMiB >= systemReserveMiB && free.localMiB >= gpuReserveMiB;
}

#ifdef SILVERDAW_WINDOWS_ML
StemOnnxProvider configureWindowsMLGpu(Ort::Env& env, Ort::SessionOptions& options, juce::String& registered,
                                       const juce::String& requested)
{
    const auto selected = stems::activateInstalledWindowsMLProvider(requested);
    if (!selected || !selected->installed)
    {
        if (requested != "auto") log::warn("stems", requested + " unavailable.");
        return {};
    }

    const auto& name = selected->name;
    if (registered != selected->catalogName)
    {
        if (registered.isNotEmpty())
        {
            env.UnregisterExecutionProviderLibrary(registered.toRawUTF8());
            registered.clear();
        }
        env.RegisterExecutionProviderLibrary(selected->catalogName.toRawUTF8(), selected->library.toWideCharPointer());
        registered = selected->catalogName;
    }
    const auto devices = env.GetEpDevices();
    const Ort::ConstEpDevice* best = nullptr;
    for (const auto& device : devices)
    {
        if (name != stems::canonicalProviderName(device.EpName()) || device.Device().Type() != OrtHardwareDeviceType_GPU)
            continue;
        const auto hardware = device.Device();
        if (hardware.VendorId() == selected->adapter.vendor && hardware.DeviceId() == selected->adapter.device)
        {
            best = &device;
            break;
        }
        // Some providers expose only a generic GPU without PCI IDs.
        if (!best && (hardware.VendorId() == 0 || hardware.VendorId() == selected->adapter.vendor ||
                      name == stems::webGpuProvider))
            best = &device;
    }
    if (best)
    {
        const auto& device = *best;
        configureCpuOptions(options);
        options.DisableMemPattern();
        options.SetExecutionMode(ORT_SEQUENTIAL);
        options.AddConfigEntry("session.intra_op.allow_spinning", "0");
        options.AddConfigEntry(kOrtSessionOptionsRecordEpGraphAssignmentInfo, "1");
        std::unordered_map<std::string, std::string> settings;
        if (name == "OpenVINOExecutionProvider")
        {
            options.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
            settings["load_config"] = R"({"GPU":{"PERFORMANCE_HINT":"LATENCY","NUM_STREAMS":"1",)"
                                      R"("GPU_ENABLE_KERNELS_REUSE":"YES","GPU_QUEUE_PRIORITY":"LOW"}})";
        }
        else if (name == stems::webGpuProvider)
        {
            // With the default NHWC layout, ORT omits WebGPU nodes from the assignment report.
            settings["preferredLayout"] = "NCHW";
            // The rhythm pack's 62-way splits and joins exceed WebGPU's per-shader buffer limit.
            settings["forceCpuNodeNames"] =
                "/band_split/Split\n/band_split/Concat\n/mask_estimators.0/Split\n"
                "/mask_estimators.0/Concat\n/mask_estimators.1/Concat\n/mask_estimators.2/Concat\n/mask_estimators.3/Concat";
        }
        options.AppendExecutionProvider_V2(env, {device}, settings);
        StemOnnxProvider provider;
        provider.usesGpu = true;
        provider.windowsML = name;
        inspectWindowsMLMemory(provider, device.Device().VendorId(), device.Device().DeviceId());
        if (provider.cacheDevice.isNotEmpty())
            provider.cacheDevice << ":" << selected->version << ":" << selected->library;
        log::info("stems", "Windows ML GPU provider=" + name + " vendorId=" + juce::String(device.Device().VendorId()) +
                               " deviceId=" + juce::String(device.Device().DeviceId()) +
                               " unifiedMemory=" + (provider.unifiedMemory ? "1" : "0"));
        if (!provider.memorySample && log::isEnabled(log::Level::Debug))
            provider.memorySample = [] { return sampleMemory(nullptr); };
        return provider;
    }
    log::warn("stems", "Windows ML provider " + name + " has no GPU device.");
    return {};
}

void checkWindowsMLAssignment(const Ort::Session& session, const juce::String& model, const juce::String& provider)
{
    size_t gpu = 0, other = 0, partitions = 0;
    juce::StringArray otherOps;
    for (const auto& graph : session.GetEpGraphAssignmentInfo())
    {
        const auto nodes = graph.GetNodes();
        if (provider == stems::canonicalProviderName(juce::String(graph.GetEpName())))
        {
            ++partitions;
            gpu += nodes.size();
        }
        else
        {
            other += nodes.size();
            for (const auto& node : nodes) otherOps.addIfNotAlreadyThere(juce::String(node.GetOperatorType()));
        }
    }
    log::info("stem-perf", "assignment model=" + model + " provider=" + provider +
                  " gpuNodes=" + juce::String(static_cast<juce::int64>(gpu)) +
                  " partitions=" + juce::String(static_cast<juce::int64>(partitions)) +
                  " otherNodes=" + juce::String(static_cast<juce::int64>(other)) +
                  " otherOps=" + otherOps.joinIntoString(","));
    if (gpu == 0) throw Ort::Exception("Windows ML assigned no nodes to the GPU", ORT_EP_FAIL);
}
#endif

StemOnnxProvider configureStemOnnxProvider(Ort::SessionOptions& options, bool useGpu)
{
    configureCpuOptions(options);
    if (useGpu)
    {
#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
        try
        {
            options.DisableMemPattern();
            options.SetExecutionMode(ORT_SEQUENTIAL);
            options.AddConfigEntry("session.intra_op.allow_spinning", "0");
            // Fusion breaks dynamic htdemucs compilation and RoFormer numerical parity.
            options.AddConfigEntry("ep.dml.disable_graph_fusion", "1");
            const OrtDmlApi* api = nullptr;
            Ort::ThrowOnError(
                Ort::GetApi().GetExecutionProviderApi("DML", ORT_API_VERSION, reinterpret_cast<const void**>(&api)));
            if (api == nullptr)
                throw Ort::Exception("DirectML provider API is unavailable", ORT_FAIL);
            // Driver metacommands can zero entire RoFormer projections before attention produces NaNs.
            options.AppendExecutionProvider("DML", {{"performance_preference", "high_performance"},
                                                     {"device_filter", "gpu"},
                                                     {"disable_metacommands", "True"}});
            StemOnnxProvider provider;
            provider.usesGpu = true;
            if (log::isEnabled(log::Level::Debug))
                provider.memorySample = [] { return sampleMemory(nullptr); };
            if (!hasUnsafeSelectedDriver(*api, options, provider))
            {
                log::info("stems", "ONNX execution provider configured: DirectML; preference=high-performance "
                                   "graphFusion=off metacommands=off cpuSpinning=off");
                return provider;
            }
            log::warn("stems", "Selected DirectML driver can crash during model loading; using CPU.");
        }
        catch (const Ort::Exception& error)
        {
            log::warn("stems", "DirectML initialisation failed; using CPU: " + juce::String(error.what()));
        }
        configureCpuOptions(options);
#else
        log::warn("stems", "GPU requested but this build ships the CPU ONNX Runtime; using CPU.");
#endif
    }
    log::info("stems", "ONNX execution provider configured: CPU (" + juce::String(stems::inferenceIntraOpThreads()) +
                           " intra-op threads)");
    return {};
}

} // namespace silverdaw
