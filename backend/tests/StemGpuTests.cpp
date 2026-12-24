#include "TestRegistry.h"

#if defined(SILVERDAW_STEM_SEPARATION)
#include "StemOnnxProvider.h"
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
    require(provider.singleGpuModel(true), "DirectML memory pressure limits retention");
    provider.windowsML = "OpenVINOExecutionProvider";
    require(!provider.singleGpuModel(true), "a different discrete GPU does not inherit DirectML pressure");
    provider.unifiedMemory = true;
    require(!provider.canPreloadRhythm(false), "unknown headroom cannot authorise a second GPU session");
    StemGpuHeadroom budget{13000, 18000, 9000};
    provider.sharedHeadroom = [&] { return budget; };
    require(provider.canPreloadRhythm(false) && provider.singleGpuModel(false),
            "shared GPU can warm rhythm but still releases each completed pass");
    budget.localMiB = 1000;
    require(!provider.canPreloadRhythm(false), "a shrinking GPU budget overrides ample RAM");
    budget = {2000, 18000, 9000};
    require(!provider.canPreloadRhythm(false), "shared memory pressure defers rhythm");
    budget = {13000, 2000, 9000};
    require(!provider.canPreloadRhythm(false), "commit pressure defers rhythm");
    provider.windowsML.clear();
    budget = {13000, 18000, 9000};
    require(provider.canPreloadRhythm(false) && !provider.canPreloadRhythm(true),
            "DirectML never speculates during a low-memory retry");
}

#ifdef SILVERDAW_WINDOWS_ML
void testParallelProviderDownloads()
{
    StemProviderDownloads downloads;
    stems::WindowsMLProvider amd{stems::amdProvider, {}, false, {}};
    stems::WindowsMLProvider webGpu{stems::webGpuProvider, {}, false, {}};
    downloads.providers = {amd, webGpu};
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
                downloads.providers.front().name == webGpu.name && downloads.providers.front().installed,
            "a later failure does not undo the other installation");
    require(downloads.start(amd.name) && downloads.failed.isEmpty(), "retry clears the row error");
    amd.installed = true;
    downloads.finish(amd.name, amd);
    require(downloads.active.empty() && downloads.providers.front().name == amd.name &&
                downloads.providers.back().installed, "completion order must not change automatic priority");
}

void testWindowsMLProviderSelection()
{
    const stems::WindowsMLProvider npu{"QNNExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider webGpu{"WebGpuExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider missing{"NvTensorRtRtxExecutionProvider", {}, false, {}};
    const stems::WindowsMLProvider ready{"OpenVINOExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider amd{"AMDGPUExecutionProvider", {}, true, {}};
    const stems::WindowsMLProvider duplicate{"OpenVINOExecutionProvider", {}, false, {}};
    const auto rows = stems::orderWindowsMLProviders({npu, missing, webGpu, duplicate, ready, amd});
    require(rows.size() == 4 && rows.front().name == amd.name, "list compatible providers once in priority order");
    const auto offer = stems::selectWindowsMLProvider(rows, missing.name);
    require(offer && !offer->installed, "offer a download even when another provider is installed");
    const auto chosen = stems::selectWindowsMLProvider(rows, ready.name);
    require(chosen && chosen->name == ready.name && chosen->installed, "use an installed provider before a download");
    const auto automatic = stems::selectWindowsMLProvider(rows, "auto");
    require(automatic && automatic->name == amd.name, "automatic prefers installed providers");
    const auto explicitWebGpu = stems::selectWindowsMLProvider(rows, webGpu.name);
    require(explicitWebGpu && explicitWebGpu->installed && !stems::selectWindowsMLProvider({webGpu}, "auto"),
            "WebGPU is selectable alongside a vendor provider but never replaces Automatic's DirectML fallback");
    require(!stems::selectWindowsMLProvider({missing}, "auto") &&
            !stems::selectWindowsMLProvider({amd}, ready.name) && !stems::selectWindowsMLProvider(rows, "directml"),
            "do not substitute another Windows ML provider or trigger a download");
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
#ifdef SILVERDAW_WINDOWS_ML
    tests.push_back({"stem Windows ML downloads finish and cancel independently", testParallelProviderDownloads});
    tests.push_back({"stem Windows ML selects an installed GPU provider before offering downloads", testWindowsMLProviderSelection});
#endif
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
    tests.push_back({"stem AMD vocal masks match single and overlapping predictions", testAmdVocalMasks});
#endif
}
} // namespace silverdaw::tests
#endif
