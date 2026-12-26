#include "TestRegistry.h"

#if defined(SILVERDAW_STEM_SEPARATION)
#include "StemOnnxSessions.h"
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
#include "GpuRoformerGraph.h"
#endif
#ifdef SILVERDAW_WINDOWS_ML
#include "StemProviderCommands.h"
#include "WindowsMLProviders.h"
#endif

namespace silverdaw::tests
{
namespace
{
void testStemGpuSessionRetention()
{
    StemOnnxProvider provider;
    provider.usesGpu = true;
    require(provider.releaseAfterPass() && !provider.canPreloadRhythm(),
            "discrete DirectML must not retain a completed pass or warm a second model");
    provider.windowsML = "OpenVINOExecutionProvider";
    require(!provider.releaseAfterPass() && provider.canPreloadRhythm(), "discrete Windows ML keeps its cache");
    provider.unifiedMemory = true;
    require(!provider.canPreloadRhythm(), "unknown headroom cannot authorise a second GPU session");
    StemGpuHeadroom budget{13000, 18000, 9000};
    provider.memoryHeadroom = [&] { return budget; };
    require(provider.canPreloadRhythm() && provider.releaseAfterPass(),
            "shared GPU can warm rhythm but still releases each completed pass");
    budget.localMiB = 1000;
    require(!provider.canPreloadRhythm(), "a shrinking GPU budget overrides ample RAM");
    budget = {2000, 18000, 9000};
    require(!provider.canPreloadRhythm(), "shared memory pressure defers rhythm");
    budget = {13000, 2000, 9000};
    require(!provider.canPreloadRhythm(), "commit pressure defers rhythm");
    provider.windowsML.clear();
    budget = {13000, 18000, 9000};
    require(!provider.canPreloadRhythm() && provider.releaseAfterPass(),
            "ample shared memory does not override the DirectML limit");
}

void testDirectMLPreloadRecovery()
{
    StemOnnxSessions sessions(
        [](Ort::SessionOptions& options, bool useGpu)
        {
            options = Ort::SessionOptions{};
            StemOnnxProvider provider;
            provider.usesGpu = useGpu;
            return provider;
        });
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml";
    require(sessions.configure(request), "simulate a DirectML picker without touching a real GPU");
    const StemModelStateFn loseDevice = [](StemModelState, const juce::String&)
    { throw Ort::Exception("DXGI_ERROR_DEVICE_REMOVED", ORT_EP_FAIL); };
    try
    {
        sessions.preload({"picker", "vocals", {}, 0, {}, loseDevice, true}, 1);
        require(false, "device loss must stop the speculative preload");
    }
    catch (const Ort::Exception&)
    {
        sessions.releasePreloaded();
    }
    require(!sessions.configure(request) && sessions.gpuProvider().isEmpty(),
            "Start must bypass a DirectML device lost during preload");
}

void testDirectMLMemoryRecovery()
{
    StemGpuFallbackState pressure;
    pressure.recordFault(classifyStemGpuFault("Invalid model"));
    require(pressure.shouldUseGpu(true) && !pressure.lowMemoryMode(), "model errors are not GPU failures");
    pressure.recordFault(classifyStemGpuFault("E_OUTOFMEMORY"));
    require(pressure.shouldUseGpu(true) && pressure.lowMemoryMode(), "Start gets one reduced-memory attempt");
    pressure.recordFault(classifyStemGpuFault("E_OUTOFMEMORY"));
    require(!pressure.shouldUseGpu(true), "a failed low-memory attempt must not restart the GPU retry cycle");
}

#ifdef SILVERDAW_WINDOWS_ML
void testWebGpuRetention()
{
    StemOnnxProvider provider;
    provider.usesGpu = true;
    provider.windowsML = stems::webGpuProvider;
    require(provider.releaseAfterPass() && !provider.canPreloadRhythm(),
            "unknown discrete WebGPU budgets must keep only one model");
    StemGpuHeadroom available{12000, 12000, 6000};
    provider.memoryHeadroom = [&] { return available; };
    require(provider.canPreloadRhythm(), "ample discrete WebGPU headroom permits speculative rhythm loading");
    available.localMiB = 512;
    require(!provider.canPreloadRhythm(), "shrinking VRAM budget overrides ample physical RAM");
    require(!provider.roformerRewrite(stems::RoformerPack::Vocals) &&
                provider.roformerRewrite(stems::RoformerPack::Rhythm) == stems::RoformerGpu::WebGpu,
            "only the rhythm pack needs selectable WebGPU outputs");
}

StemOnnxProvider simulateWebGpu(Ort::SessionOptions& options, bool gpu)
{
    options = Ort::SessionOptions{};
    StemOnnxProvider provider;
    provider.usesGpu = gpu;
    if (gpu)
        provider.windowsML = stems::webGpuProvider;
    return provider;
}

void testWebGpuDeviceLoss()
{
    StemOnnxSessions sessions(simulateWebGpu);
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml"; // Inject the simulated provider without probing the Windows ML catalogue.
    require(sessions.configure(request), "start on simulated WebGPU");
    const StemModelStateFn lost = [](StemModelState, const juce::String&)
    { throw Ort::Exception("WGPUDeviceLostReason_Unknown", ORT_EP_FAIL); };
    try
    {
        sessions.preload({"picker", "vocals", {}, 0, {}, lost, true}, 1);
        require(false, "a lost WebGPU device must stop preload");
    }
    catch (const Ort::Exception&)
    {
        require(sessions.gpuProvider().isEmpty(), "drop the lost provider before the next job");
    }
    for (const auto* choice : {"directml", "auto", stems::webGpuProvider})
    {
        request.gpuProvider = choice;
        require(!sessions.configure(request), "do not reopen the lost GPU under another provider");
    }
    require(classifyStemGpuFault("DXGI_ERROR_INVALID_CALL 0x887A0001") == StemGpuFault::Other,
            "a generic DXGI error is not device loss");
}

void testWebGpuChunkRecovery()
{
    juce::MemoryOutputStream graph;
    require(
        juce::Base64::convertFromBase64(
            graph, "CAg6PgoQCgF4EgF5IghJZGVudGl0eRIIaWRlbnRpdHlaDwoBeBIKCggIARIECgIIBGIPCgF5EgoKCAgBEgQKAggEQgQKABAR"),
        "decode identity model");
    const auto file = makeTempDir("webgpu-retry").getChildFile("original.onnx");
    require(file.replaceWithData(graph.getData(), graph.getDataSize()), "write original model");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "webgpu-fallback");
    require(!stems::tryGpuRoformerSession(env, Ort::SessionOptions{}, file, stems::RoformerPack::Rhythm,
                                          stems::RoformerGpu::WebGpu, {}, "unrecognised"),
            "unknown revisions must use the original output layout");
    StemOnnxSessions sessions(simulateWebGpu);
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml";
    require(sessions.configure(request), "simulate WebGPU");
    int retries = 0;
    const StemModelStateFn fail = [&](StemModelState state, const juce::String& provider)
    {
        if (state == StemModelState::Loading && provider == stems::webGpuProvider)
            throw Ort::Exception("GPU device lost", ORT_EP_FAIL);
        if (state == StemModelState::CpuFallback)
            ++retries;
    };
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{4};
    std::array<float, 4> data{1, 2, 3, 4}, output{};
    auto input = Ort::Value::CreateTensor<float>(memory, data.data(), data.size(), shape, 1);
    auto result = Ort::Value::CreateTensor<float>(memory, output.data(), output.size(), shape, 1);
    sessions.run({"retry", "rhythm", file, 1, {}, fail, true}, 1, &input, &result, 1, {nullptr, 2, 2});
    require(retries == 1 && data == output, "retry on CPU using the original graph's complete output");
    request.gpuProvider = stems::webGpuProvider;
    require(!sessions.configure(request), "manual WebGPU selection cannot revive a lost device");
}

void testWebGpuRhythmOutputs()
{
    // Four mask heads, the export's final reshapes, then Abs and Neg for distinguishable spectra.
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(
                graph,
                "CAg62QUKLwoEZGF0YRIBZBIBYhIFb3RoZXISBnZvY2FscyIFU3BsaXQqCwoEYXhpcxgBoAECChUKBnZvY2FscxIGdW51c2VkIgNB"
                "YnMKPwoBZAoBYgoFb3RoZXIKBnVudXNlZBITL0NvbmNhdF8xN19vdXRwdXRfMCIGQ29uY2F0KgsKBGF4aXMYAaABAgpDEhYvQ29u"
                "c3RhbnRfMTA4X291dHB1dF8wIghDb25zdGFudCofCgV2YWx1ZSoTCAUQBzoHAQSBCAKhBkIEZGltc6ABBApBChMvQ29uY2F0XzE3"
                "X291dHB1dF8wChYvQ29uc3RhbnRfMTA4X291dHB1dF8wEglyZXNoYXBlZDAiB1Jlc2hhcGUKNwoJcmVzaGFwZWQwEgpyZXNoYXBl"
                "ZDB0IglUcmFuc3Bvc2UqEwoEcGVybUAAQAFAA0ACQASgAQcKIAoKcmVzaGFwZWQwdBINb3V0X3NwZWNfcmVhbCIDQWJzCkMSFi9D"
                "b25zdGFudF8xMDlfb3V0cHV0XzAiCENvbnN0YW50Kh8KBXZhbHVlKhMIBRAHOgcBBIEIAqEGQgRkaW1zoAEECkEKEy9Db25jYXRf"
                "MTdfb3V0cHV0XzAKFi9Db25zdGFudF8xMDlfb3V0cHV0XzASCXJlc2hhcGVkMSIHUmVzaGFwZQo3CglyZXNoYXBlZDESCnJlc2hh"
                "cGVkMXQiCVRyYW5zcG9zZSoTCgRwZXJtQABAAUADQAJABKABBwogCgpyZXNoYXBlZDF0Eg1vdXRfc3BlY19pbWFnIgNOZWcSBHRl"
                "c3RaJAoEZGF0YRIcChoIARIWCgIIAQoCCAQKAggCCgMIgQgKAwihBmItCg1vdXRfc3BlY19yZWFsEhwKGggBEhYKAggBCgIIBAoC"
                "CAIKAwiBCAoDCKEGYi0KDW91dF9zcGVjX2ltYWcSHAoaCAESFgoCCAEKAggECgIIAgoDCIEICgMIoQZCBAoAEBE="),
            "decode WebGPU rhythm fixture");
    const std::string_view source{static_cast<const char*>(graph.getData()), graph.getDataSize()};
    const auto model =
        stems::detail::optimiseRoformerGraph(source, stems::RoformerPack::Rhythm, stems::RoformerGpu::WebGpu);
    require(model.find("unused") == std::string::npos, "drop operations reachable only from discarded masks");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "webgpu-rhythm");
    Ort::SessionOptions options;
    Ort::Session session(env, model.data(), model.size(), options);
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{1, 4, 2, 1025, 801};
    constexpr size_t samples = 2 * 1025 * 801;
    std::vector<float> data(samples * 4);
    data[0] = 1;
    data[samples] = 2;
    data[2 * samples - 1] = 3;
    const auto input = Ort::Value::CreateTensor<float>(memory, data.data(), data.size(), shape, 5);
    const char* x = "data";
    const char* names[]{"sd_drums_real", "sd_drums_imag", "sd_bass_real", "sd_bass_imag"};
    Ort::AllocatorWithDefaultOptions allocator;
    for (size_t i = 0; i < std::size(names); ++i)
        require(std::string_view(session.GetOutputNameAllocated(i, allocator).get()) == names[i],
                "session output order must match the rhythm fetch ranges");
    const auto drums = session.Run(Ort::RunOptions{}, &x, &input, 1, names, 2);
    require(drums[0].GetTensorData<float>()[0] == 1 && drums[1].GetTensorData<float>()[0] == -1,
            "drums-only fetch returns the first pair");
    const auto bass = session.Run(Ort::RunOptions{}, &x, &input, 1, names + 2, 2);
    require(bass[0].GetTensorTypeAndShapeInfo().GetElementCount() == samples &&
                bass[0].GetTensorData<float>()[0] == 2 && bass[1].GetTensorData<float>()[samples - 1] == -3,
            "bass-only fetch returns one real and imaginary pair without the other three stems");
    const auto both = session.Run(Ort::RunOptions{}, &x, &input, 1, names, 4);
    require(both[0].GetTensorData<float>()[0] == 1 && both[1].GetTensorData<float>()[0] == -1 &&
                both[2].GetTensorData<float>()[0] == 2 && both[3].GetTensorData<float>()[samples - 1] == -3,
            "shared rhythm keeps both pairs aligned");
}

void testTensorRtVocalGraph()
{
    StemOnnxProvider provider;
    provider.usesGpu = true;
    provider.windowsML = stems::nvidiaProvider;
    const auto gpu = provider.roformerRewrite(stems::RoformerPack::Vocals);
    require(gpu && !provider.roformerRewrite(stems::RoformerPack::Rhythm),
            "only the NVIDIA vocal export needs the standard graph");

    // The pinned export uses single-input com.microsoft::FastGelu (no bias).
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(graph,
        "CAo6WworCgF4EgF5GgpGYXN0R2VsdV8wIghGYXN0R2VsdToNY29tLm1pY3Jvc29mdBIKdm9jYWxfZ2VsdVoPCgF4EgoKCAgBEgQK"
        "AggGYg8KAXkSCgoICAESBAoCCAZCBAoAEBdCEQoNY29tLm1pY3Jvc29mdBAB"), "decode FastGelu fixture");
    const std::string_view source{static_cast<const char*>(graph.getData()), graph.getDataSize()};
    const auto model = stems::detail::optimiseRoformerGraph(source, stems::RoformerPack::Vocals, *gpu);
    require(model.find("FastGelu") == std::string::npos, "TensorRT must not need a FastGelu plugin");

    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "vocal-gelu");
    Ort::SessionOptions options;
    options.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{6};
    float data[]{-3.0f, -1.0f, -0.1f, 0.0f, 0.5f, 2.0f};
    const auto input = Ort::Value::CreateTensor<float>(memory, data, 6, shape, 1);
    const auto run = [&](std::string_view bytes)
    {
        Ort::Session session(env, bytes.data(), bytes.size(), options);
        const char* x = "x";
        const char* y = "y";
        const auto output = session.Run(Ort::RunOptions{}, &x, &input, 1, &y, 1);
        const auto* values = output[0].GetTensorData<float>();
        return std::vector<float>(values, values + 6);
    };
    const auto expected = run(source);
    const auto actual = run(model);
    for (size_t i = 0; i < actual.size(); ++i)
        requireNear(actual[i], expected[i], 1e-6, "preserve FastGelu's tanh approximation");
}

void testParallelProviderDownloads()
{
    StemProviderDownloads downloads;
    stems::WindowsMLProvider amd{stems::amdProvider, {}, false, {}};
    stems::WindowsMLProvider webGpu{stems::webGpuProvider, {}, false, {}};
    downloads.providers.rows = {amd, webGpu};
    const auto first = downloads.start(amd.name);
    const auto second = downloads.start(webGpu.name);
    require(first && second && !downloads.start(amd.name) && !downloads.start("OpenVINOExecutionProvider"),
            "allow concurrent offered providers but reject duplicates and unlisted providers");
    downloads.cancel(amd.name);
    require(first->load() && !second->load(), "cancel only the named download");
    downloads.finish(amd.name, std::nullopt);
    require(downloads.failed.isEmpty() && downloads.active.count(webGpu.name), "cancel is not a failure");
    require(downloads.start(amd.name) != nullptr, "a cancelled provider can restart while the other runs");
    webGpu.installed = true;
    downloads.finish(webGpu.name, webGpu);
    downloads.finish(amd.name, std::nullopt);
    require(downloads.failed.contains(amd.name) && !downloads.start(webGpu.name) &&
                downloads.providers.rows.front().name == webGpu.name && downloads.providers.rows.front().installed,
            "a later failure does not undo the other installation");
    require(downloads.start(amd.name) && downloads.failed.isEmpty(), "retry clears the row error");
    amd.installed = true;
    amd.version = "2.1.0";
    downloads.finish(amd.name, amd);
    require(downloads.active.empty() && downloads.providers.rows.front().name == amd.name &&
                downloads.providers.rows.back().installed, "completion order must not change automatic priority");

    amd.version.clear();
    downloads.refresh({{amd, webGpu}});
    require(downloads.providers.rows.front().version == "2.1.0" && downloads.providers.rows.back().version.isEmpty(),
            "reopening preferences keeps the installed version for that provider alone");
    amd.version = "2.2.0";
    downloads.refresh({{amd}});
    require(downloads.providers.rows.front().version == "2.2.0", "use the newly reported version");
    amd.installed = false;
    amd.version.clear();
    downloads.refresh({{amd}});
    amd.installed = true;
    downloads.refresh({{amd}});
    require(downloads.providers.rows.front().version.isEmpty(), "do not carry versions across uninstall");
}

void testWebGpuDiscovery()
{
    const stems::WindowsMLProvider vendor{stems::amdProvider, {}, true};
    stems::WindowsMLProvider webGpu{stems::webGpuProvider, {}, true};
    stems::WindowsMLProviderList missingPackage{{vendor, webGpu}};
    missingPackage.verifyWebGpuPackage(false);
    require(missingPackage.webGpuUnverified && !missingPackage.select(webGpu.name) && missingPackage.select("auto"),
            "an unverified package cannot be used or invalidate vendor discovery");
    stems::WindowsMLProviderList missingRow{{vendor}};
    missingRow.verifyWebGpuPackage(true);
    require(missingRow.webGpuUnverified, "a missing catalogue row alone cannot confirm removal");
    webGpu.installed = false;
    stems::WindowsMLProviderList removed{{vendor, webGpu}};
    removed.verifyWebGpuPackage(false);
    require(!removed.webGpuUnverified && removed.select(webGpu.name) && !removed.select(webGpu.name)->installed,
            "a confirmed uninstall keeps the download available");
    require(stems::matchWindowsMLProviders({webGpu}, {}).discoveryIncomplete,
            "missing adapter information cannot confirm removal");
}

void testWindowsMLProviderSelection()
{
    const stems::WindowsMLProvider npu{"QNNExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider webGpu{"WebGpuExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider missing{"NvTensorRtRtxExecutionProvider", {}, false, {}};
    const stems::WindowsMLProvider ready{"OpenVINOExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider amd{"AMDGPUExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider duplicate{"OpenVINOExecutionProvider", {}, false, {}};
    const auto list = stems::matchWindowsMLProviders({npu, missing, webGpu, duplicate, ready, amd},
                                                    {{0x1002, 1}, {0x8086, 2}, {0x10de, 3}});
    require(list.rows.size() == 4 && list.rows.front().name == amd.name, "list compatible providers once in priority order");
    const auto offer = list.select(missing.name);
    require(offer && !offer->installed, "offer a download even when another provider is installed");
    const auto chosen = list.select(ready.name);
    require(chosen && chosen->name == ready.name && chosen->installed, "use an installed provider before a download");
    const auto automatic = list.select("auto");
    require(automatic && automatic->name == amd.name, "automatic prefers installed providers");
    const auto explicitWebGpu = list.select(webGpu.name);
    require(explicitWebGpu && explicitWebGpu->installed && !stems::WindowsMLProviderList{{webGpu}}.select("auto"),
            "WebGPU is selectable alongside a vendor provider but never replaces Automatic's DirectML fallback");
    require(!stems::WindowsMLProviderList{{missing}}.select("auto") &&
            !stems::WindowsMLProviderList{{amd}}.select(ready.name) && !list.select("directml"),
            "do not substitute another Windows ML provider or trigger a download");
}

void testHybridGpuProviderSelection()
{
    const std::vector<stems::WindowsMLAdapter> adapters{{0x10de, 1, "NVIDIA GPU"}, {0x8086, 2, "Intel Graphics"}};
    const stems::WindowsMLProvider intel{"OpenVINOExecutionProvider", {}, true};
    stems::WindowsMLProvider nvidia{"NvTensorRTRTXExecutionProvider", {}, false};
    const auto missing = stems::matchWindowsMLProviders({intel}, adapters);
    require(missing.preferredAdapterName == "NVIDIA GPU", "keep the preferred adapter without a matching download");
    const auto sameVendor = stems::matchWindowsMLProviders({intel}, {{0x8086, 3, "Intel Arc"}, adapters.back()});
    require(sameVendor.preferredAdapterName == "Intel Arc", "distinguish two adapters from the same vendor");
    require(missing.preferredProvider == stems::nvidiaProvider && !missing.select("auto") &&
                !missing.select(stems::nvidiaProvider), "use DirectML without inventing an NVIDIA download");
    const auto available = stems::matchWindowsMLProviders({intel, nvidia}, adapters);
    const auto offer = available.select(stems::nvidiaProvider);
    require(offer && !offer->installed && offer->catalogName == nvidia.name && !available.select("auto"),
            "preserve the catalogue spelling for NVIDIA installation without choosing integrated graphics");
    nvidia.installed = true;
    const auto installed = stems::matchWindowsMLProviders({intel, nvidia, {stems::nvidiaProvider}}, adapters);
    const auto automatic = installed.select("auto");
    const auto manual = installed.select(intel.name);
    require(installed.rows.size() == 2 && automatic && automatic->name == stems::nvidiaProvider &&
                automatic->adapter.device == 1 && manual && manual->adapter.device == 2,
            "choose the high-performance adapter and keep explicit Intel selection available");
    const auto intelOnly = stems::matchWindowsMLProviders({intel, nvidia}, {adapters.back()});
    require(intelOnly.rows.size() == 1 && intelOnly.select("auto") && !intelOnly.select(stems::nvidiaProvider),
            "keep single-GPU selection and exclude providers with no matching adapter");
}
#endif

#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
void testAmdVocalMasks()
{
    // The export's final ten operators with three bins: [0], [1, 2], [3].
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(graph,
        "CAo6jwYKNgoHdmlld185NwoIdmFsXzQzMjMSDGluZGV4X3NlbGVjdCIGR2F0aGVyKgsKBGF4aXMYAaABAgo4Cgd2aWV3Xzk3Cgh2"
        "YWxfNDMyNhIOaW5kZXhfc2VsZWN0XzEiBkdhdGhlcioLCgRheGlzGAGgAQIKJAoMaW5kZXhfc2VsZWN0CgZ2YWxpZDASB211bF8z"
        "MTIiA011bAomCg5pbmRleF9zZWxlY3RfMQoGdmFsaWQxEgdtdWxfMzEzIgNNdWwKHwoHbXVsXzMxMgoHbXVsXzMxMxIGYWRkXzcy"
        "IgNBZGQKNAoGYWRkXzcyEhlub2RlX2Rpdl8xMjBfaW5wdXRfY2FzdF8wIgRDYXN0KgkKAnRvGAGgAQIKMwoFZGVub20SGW5vZGVf"
        "ZGl2XzEyMF9pbnB1dF9jYXN0XzEiBENhc3QqCQoCdG8YAaABAgpXChlub2RlX2Rpdl8xMjBfaW5wdXRfY2FzdF8wChlub2RlX2Rp"
        "dl8xMjBfaW5wdXRfY2FzdF8xEhpub2RlX2Rpdl8xMjBfb3V0cHV0X2Nhc3RfMCIDRGl2CkUKGm5vZGVfZGl2XzEyMF9vdXRwdXRf"
        "Y2FzdF8wEhZtYXNrc19wcmVfZmxvYXQzMl9jYXN0IgRDYXN0KgkKAnRvGAqgAQIKMAoWbWFza3NfcHJlX2Zsb2F0MzJfY2FzdBIF"
        "bWFza3MiBENhc3QqCQoCdG8YAaABAhIEbWFzayooCAMQB0IIdmFsXzQzMjNKGAAAAAAAAAAAAQAAAAAAAAADAAAAAAAAACooCAMQ"
        "B0IIdmFsXzQzMjZKGAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAACoaCAEIAwgBCAEQCkIGdmFsaWQwSgYAPAA8ADwqGggBCAMIAQgB"
        "EApCBnZhbGlkMUoGAAAAPAAAKhkIAQgDCAEIARAKQgVkZW5vbUoGADwAQAA8WiEKB3ZpZXdfOTcSFgoUCAoSEAoCCAEKAggECgII"
        "AQoCCAJiHwoFbWFza3MSFgoUCAESEAoCCAEKAggDCgIIAQoCCAJCBAoAEBc="), "decode vocal output fixture");
    const std::string_view source{static_cast<const char*>(graph.getData()), graph.getDataSize()};
    const auto rewrite = [&](stems::RoformerGpu gpu)
    {
        return stems::detail::optimiseRoformerGraph(source, stems::RoformerPack::Vocals, gpu);
    };
    const auto amd = rewrite(stems::RoformerGpu::AMD);
    const auto reference = rewrite(stems::RoformerGpu::OpenVINO);
    require(amd.find("valid1") == std::string::npos && amd.find("denom") == std::string::npos &&
                reference.find("valid1") != std::string::npos &&
                rewrite(stems::RoformerGpu::DirectML).find("valid1") != std::string::npos,
            "only AMD removes the broadcast mask weights");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "vocal-masks");
    Ort::SessionOptions options;
    options.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{1, 4, 1, 2};
    Ort::Float16_t data[8]{};
    const float samples[]{1, -2, 0.125f, 10, 0.0001f, -2, -7, 9};
    for (size_t i = 0; i < 8; ++i) data[i] = Ort::Float16_t(samples[i]);
    const auto input = Ort::Value::CreateTensor<Ort::Float16_t>(memory, data, 8, shape, 4);
    const auto run = [&](const std::string& model)
    {
        Ort::Session session(env, model.data(), model.size(), options);
        const char* x = "view_97";
        const char* y = "masks";
        const auto output = session.Run(Ort::RunOptions{}, &x, &input, 1, &y, 1);
        require(output[0].GetTensorTypeAndShapeInfo().GetShape() == std::vector<int64_t>{1, 3, 1, 2},
                "preserve the vocal mask dimensions");
        const auto* values = output[0].GetTensorData<float>();
        return std::vector<float>(values, values + 6);
    };
    require(run(amd) == run(reference), "preserve lone bins, overlapping bins and FP16 output rounding");
}
#endif
} // namespace

void addStemGpuTests(std::vector<TestCase>& tests)
{
    tests.push_back({"stem GPU session retention follows the active adapter", testStemGpuSessionRetention});
    tests.push_back({"stem DirectML preload failures affect the next job", testDirectMLPreloadRecovery});
    tests.push_back(
        {"stem DirectML memory pressure permits only one reduced-memory attempt", testDirectMLMemoryRecovery});
#ifdef SILVERDAW_WINDOWS_ML
    tests.push_back({"stem WebGPU checks dedicated GPU headroom", testWebGpuRetention});
    tests.push_back({"stem WebGPU device loss blocks GPU retries", testWebGpuDeviceLoss});
    tests.push_back({"stem WebGPU chunk recovery uses the original CPU model", testWebGpuChunkRecovery});
    tests.push_back({"stem WebGPU discovery distinguishes package errors from removal", testWebGpuDiscovery});
    tests.push_back({"stem WebGPU rhythm fetches only requested output pairs", testWebGpuRhythmOutputs});
    tests.push_back({"stem TensorRT vocal graph preserves FastGelu without a plugin", testTensorRtVocalGraph});
    tests.push_back({"stem Windows ML downloads finish and cancel independently", testParallelProviderDownloads});
    tests.push_back({"stem Windows ML selects an installed GPU provider before offering downloads", testWindowsMLProviderSelection});
    tests.push_back({"stem Windows ML hybrid GPUs follow the high-performance adapter", testHybridGpuProviderSelection});
#endif
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
    tests.push_back({"stem AMD vocal masks match single and overlapping predictions", testAmdVocalMasks});
#endif
}
} // namespace silverdaw::tests
#endif
