#include "StemOnnxProvider.h"

#include "InferenceThreads.h"
#include "Log.h"
#include "StemGpuFallback.h"

#ifdef SILVERDAW_ONNXRUNTIME_DIRECTML
#include <dml_provider_factory.h>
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
bool hasUnsafeSelectedDriver(const OrtDmlApi& api, Ort::SessionOptions& options, bool& unifiedMemory)
{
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
    D3D12_FEATURE_DATA_ARCHITECTURE architecture{};
    if (SUCCEEDED(device->CheckFeatureSupport(D3D12_FEATURE_ARCHITECTURE, &architecture, sizeof(architecture))))
        unifiedMemory = architecture.UMA != FALSE;
    else
        log::warn("stems", "Could not query DirectML memory architecture");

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
                  " driverVersion=" + driverVersion + " unifiedMemory=" + (unifiedMemory ? "1" : "0") +
                  " dedicatedMemoryMiB=" +
                  juce::String(static_cast<juce::int64>(description.DedicatedVideoMemory / (1024ULL * 1024ULL))));
    return isUnsafeStemGpuDriver(description.VendorId, description.DeviceId, driverVersion);
}
#endif
} // namespace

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
            bool unifiedMemory = false;
            if (!hasUnsafeSelectedDriver(*api, options, unifiedMemory))
            {
                log::info("stems", "ONNX execution provider configured: DirectML; preference=high-performance "
                                   "graphFusion=off metacommands=off cpuSpinning=off");
                return {true, unifiedMemory};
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
