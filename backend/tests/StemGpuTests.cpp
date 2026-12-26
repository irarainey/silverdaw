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
    provider.sharedHeadroom = [&] { return budget; };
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
