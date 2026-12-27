#include "TestRegistry.h"

#if defined(SILVERDAW_STEM_SEPARATION)
#include "StemOnnxSessions.h"
#include "RoformerPipeline.h"
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
#include "GpuRoformerGraph.h"
#endif
#ifdef SILVERDAW_WINDOWS_ML
#include <onnxruntime_session_options_config_keys.h>
#include "StemAmdValidation.h"
#include "StemGpuPriority.h"
#include "StemProviderCommands.h"
#include "WindowsMLProviders.h"
#endif

namespace silverdaw::tests
{
namespace
{
void testGpuPacing()
{
    require(stems::gpuPauseMs(StemGpuPace::Full, 900) == 0 &&
                stems::gpuPauseMs(StemGpuPace::Moderate, 900) == 300 &&
                stems::gpuPauseMs(StemGpuPace::Gentle, 900) == 900 &&
                stems::gpuPauseMs(StemGpuPace::Gentle, 6000) == 1000,
            "scale the gap to the preceding call without repeating a driver stall");
    int checks = 0;
    try
    {
        stems::pauseBetweenChunks(100, [&] { return ++checks == 2; });
        require(false, "a pacing pause must be cancellable");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled, "interrupt the worker between chunks");
    }
}

void testRoformerPipeline()
{
    struct Slot { int input = -1, output = -1; };
    const std::vector<int> starts{0, 100, 200, 300, 315};
    for (const auto pipeline : {false, true})
    {
        RoformerPerformance performance;
        std::vector<int> result;
        juce::WaitableEvent nextPrepared;
        runRoformerChunks<Slot>(starts, pipeline, performance, {}, {},
            [&](Slot& slot, int offset)
            {
                slot.input = offset;
                if (offset == starts[1]) nextPrepared.signal();
            },
            [&](Slot& slot, int index)
            {
                if (pipeline && index == 1)
                    require(nextPrepared.wait(5000), "the next input can be prepared during the current inference");
                require(slot.input == starts.at(static_cast<size_t>(index - 1)), "never overwrite an in-flight input");
                slot.output = slot.input + index;
                return 1.0;
            },
            [&](Slot& slot, int offset) { result.push_back(slot.output + offset); });
        require(result == std::vector<int>{1, 202, 403, 604, 635} && performance.chunks == 5,
                "reconstruct every window in order, including a pinned tail");
    }
    RoformerPerformance performance;
    bool cancelled = false;
    try
    {
        runRoformerChunks<Slot>(starts, true, performance, [&] { return cancelled; },
            [&](double) { cancelled = true; }, [](Slot&, int) {}, [](Slot&, int) { return 1.0; }, [](Slot&, int) {});
        require(false, "cancel before submitting the prefetched input");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled && performance.chunks == 1,
                "a prepared window must not count as completed work");
    }
}

void testStemGpuSessionRetention()
{
    StemOnnxProvider provider;
    provider.usesGpu = true;
    require(provider.releaseAfterPass() && !provider.canPreloadRhythm(),
            "discrete DirectML must not retain a completed pass or warm a second model");
    provider.windowsML = "OpenVINOExecutionProvider";
    require(!provider.releaseAfterPass() && !provider.canPreloadRhythm(),
            "discrete Windows ML can cache one model but needs a budget to preload a second");
    provider.unifiedMemory = true;
    require(!provider.canPreloadRhythm(), "unknown headroom cannot authorise a second GPU session");
    StemGpuHeadroom budget{13000, 18000, 9000};
    provider.memoryHeadroom = [&] { return budget; };
    require(provider.canPreloadRhythm() && provider.releaseAfterPass(),
            "shared GPU requires a budget check before warming or retaining a session");
    require(stems::canKeepWarm(provider, StemGpuPace::Full) &&
                stems::canOverlapSpectralWork(provider, StemGpuPace::Full) &&
                !stems::canKeepWarm(provider, StemGpuPace::Gentle) &&
                !stems::canOverlapSpectralWork(provider, StemGpuPace::Moderate),
            "reduced pacing avoids speculative residency and the second spectral buffer");
    stems::IdleStemSessions<std::vector<int>> idle;
    idle.park({1, 2}, provider);
    require(idle.take() == std::vector<int>{1, 2} && idle.take().empty(),
            "an immediate repeat claims warmed sessions exactly once");
    budget.localMiB = 1000;
    juce::WaitableEvent checked;
    auto pressured = provider;
    pressured.memoryHeadroom = [&] { checked.signal(); return budget; };
    idle.park({3}, pressured);
    require(checked.wait(5000) && idle.take().empty(), "drop parked sessions if the GPU budget shrinks");
    require(!provider.canPreloadRhythm() && !stems::canKeepWarm(provider, StemGpuPace::Full) &&
                !stems::canOverlapSpectralWork(provider, StemGpuPace::Full),
            "a shrinking GPU budget overrides ample RAM");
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
void testAmdDirectXProfile()
{
    constexpr auto profileKey = "ep.amdgpuexecutionprovider.profile";
    Ort::SessionOptions options;
    StemOnnxProvider provider;
    provider.configureWindowsMLProfile(options, stems::amdProvider);
    require(stems::windowsMLPackage(provider.name()) == stems::amdProvider && !stems::windowsMLGpuSpec(provider.name()),
            "DirectX uses AMD for assignment and discovery without adding a package");
    require(options.Clone().GetConfigEntry(profileKey) == "directx" && provider.name() == stems::amdDirectX,
            "session clones must request DirectX without consulting compiled AMD models");
    provider.memoryHeadroom = [] { return StemGpuHeadroom{16000, 16000, 8000}; };
    require(!provider.isDirectML() && provider.releaseAfterPass() && !provider.canPreloadRhythm(),
            "keep Windows ML recovery but load just one DirectX model at a time");
    for (const auto pack : {stems::RoformerPack::Vocals, stems::RoformerPack::Rhythm})
        require(provider.roformerRewrite(pack) == stems::RoformerGpu::DirectML,
                "reuse the DirectML graph and output layout for both passes");

    for (const auto* name : {stems::intelProvider, stems::nvidiaProvider})
    {
        Ort::SessionOptions fresh;
        provider.configureWindowsMLProfile(fresh, name);
        require(!fresh.HasConfigEntry(profileKey) && !provider.usesDirectMLBackend() && provider.name() == name,
                "other vendors must not inherit AMD routing");
    }
}

void testAmdDirectXPriority()
{
    const auto process = GetCurrentProcess();
    D3DKMT_SCHEDULINGPRIORITYCLASS initial{};
    if (D3DKMTGetProcessSchedulingPriorityClass(process, &initial) != 0) return;
    const auto current = [&]
    {
        D3DKMT_SCHEDULINGPRIORITYCLASS value{};
        require(D3DKMTGetProcessSchedulingPriorityClass(process, &value) == 0, "read GPU scheduling priority");
        return value;
    };
    StemOnnxProvider provider;
    provider.usesGpu = true;
    provider.windowsML = stems::intelProvider;
    {
        const stems::ScopedStemGpuPriority priority(provider);
        require(current() == initial, "leave other providers' scheduling unchanged");
    }
    provider.windowsML = stems::amdDirectX;
    {
        const stems::ScopedStemGpuPriority priority(provider);
        const auto expected = initial == D3DKMT_SCHEDULINGPRIORITYCLASS_NORMAL
            ? D3DKMT_SCHEDULINGPRIORITYCLASS_BELOW_NORMAL : initial;
        require(current() == expected, "yield GPU time to the desktop without raising an existing low priority");
    }
    require(current() == initial, "restore GPU scheduling before any other work");
}

StemOnnxProvider simulateAmdDirectX(Ort::SessionOptions& options, bool gpu)
{
    options = Ort::SessionOptions{};
    StemOnnxProvider provider;
    provider.usesGpu = gpu;
    if (gpu)
        provider.windowsML = stems::amdDirectX;
    return provider;
}

void testVendorDeviceLoss()
{
    StemOnnxSessions sessions(simulateAmdDirectX);
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml"; // Inject the simulated provider without probing the Windows ML catalogue.
    require(sessions.configure(request), "start on simulated AMD DirectX");
    const StemModelStateFn lost = [](StemModelState, const juce::String&)
    { throw Ort::Exception("DXGI_ERROR_DEVICE_RESET", ORT_EP_FAIL); };
    try
    {
        sessions.preload({"picker", "vocals", {}, 0, {}, lost, true}, 1);
        require(false, "a lost device must stop preload");
    }
    catch (const Ort::Exception&)
    {
        require(sessions.gpuProvider().isEmpty(), "drop the lost provider before the next job");
    }
    for (const auto* choice : {"directml", stems::amdDirectX, stems::intelProvider})
    {
        request.gpuProvider = choice;
        require(!sessions.configure(request), "do not reopen the lost GPU under another provider");
    }
    require(classifyStemGpuFault("DXGI_ERROR_INVALID_CALL 0x887A0001") == StemGpuFault::Other,
            "a generic DXGI error is not device loss");
}

juce::File identityModel()
{
    juce::MemoryOutputStream graph;
    require(
        juce::Base64::convertFromBase64(
            graph, "CAg6PgoQCgF4EgF5IghJZGVudGl0eRIIaWRlbnRpdHlaDwoBeBIKCggIARIECgIIBGIPCgF5EgoKCAgBEgQKAggEQgQKABAR"),
        "decode identity model");
    const auto file = makeTempDir("directx-retry").getChildFile("original.onnx");
    require(file.replaceWithData(graph.getData(), graph.getDataSize()), "write original model");
    return file;
}

void testAmdOutputValidation()
{
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "directx-validation");
    const juce::String job = "check";
    const StemCancelFn cancel;
    const StemModelStateFn state;
    const StemModelPass pass{job, "vocals", identityModel(), 1, cancel, state, true};
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{4};
    std::array<float, 4> data{}, output{};
    auto input = Ort::Value::CreateTensor<float>(memory, data.data(), data.size(), shape, 1);
    auto result = Ort::Value::CreateTensor<float>(memory, output.data(), output.size(), shape, 1);
    const auto check = [&] { return stems::validateAmdOutput(env, pass, &input, &result, {"x"}, {"y"}); };
    require(!check(), "silence cannot establish GPU correctness");
    data = {1, -2, 3, -4};
    output = {1.001f, -2, 3, -4};
    require(check(), "small numerical differences are acceptable");
    for (const auto gain : {1.30f, -1.0f})
    {
        std::transform(data.begin(), data.end(), output.begin(), [gain](float value) { return value * gain; });
        try
        {
            check();
            require(false, "reject finite but incorrect AMD output before synthesis");
        }
        catch (const Ort::Exception& error)
        {
            require(error.GetOrtErrorCode() == ORT_EP_FAIL, "use the Windows ML retry path");
        }
    }
}

void testAmdOutputRecovery()
{
    // Stand in for both GPU providers with a CPU graph so the retry runs without a GPU.
    StemOnnxSessions sessions([](Ort::SessionOptions& options, bool gpu)
    {
        auto provider = configureStemOnnxProvider(options, false);
        options.AddConfigEntry(kOrtSessionOptionsRecordEpGraphAssignmentInfo, "1");
        provider.usesGpu = gpu;
        if (gpu) provider.windowsML = "CPUExecutionProvider";
        return provider;
    });
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml";
    require(sessions.configure(request), "configure the simulated provider");

    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "directx-retry");
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{4};
    std::array<float, 4> data{1, 2, 3, 4}, output{-1, -2, -3, -4};
    auto input = Ort::Value::CreateTensor<float>(memory, data.data(), data.size(), shape, 1);
    auto result = Ort::Value::CreateTensor<float>(memory, output.data(), output.size(), shape, 1);
    int retries = 0;
    const StemCancelFn cancel;
    StemModelStateFn state;
    const StemModelPass pass{request.jobId, "vocals", identityModel(), 1, cancel, state, true};
    state = [&](StemModelState event, const juce::String&)
    {
        if (event == StemModelState::GpuRetry) ++retries;
        // Inject the actual validation failure only after the first session is loaded.
        if (event == StemModelState::Ready && retries == 0)
            stems::validateAmdOutput(env, pass, &input, &result, {"x"}, {"y"});
    };
    sessions.run(pass, 1, &input, &result, 1);
    require(retries == 1 && output == data, "replace rejected finite output before returning to synthesis");
}

void testVendorChunkRecovery()
{
    const auto file = identityModel();
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "directx-fallback");
    require(!stems::tryGpuRoformerSession(env, Ort::SessionOptions{}, file, stems::RoformerPack::Rhythm,
                                          stems::RoformerGpu::DirectML, {}, "unrecognised"),
            "unknown revisions must use the original output layout");
    StemOnnxSessions sessions(simulateAmdDirectX);
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml";
    require(sessions.configure(request), "simulate AMD DirectX");
    int retries = 0;
    const StemModelStateFn fail = [&](StemModelState state, const juce::String& provider)
    {
        if (state == StemModelState::Loading && provider == stems::amdDirectX)
            throw Ort::Exception("GPU device lost", ORT_EP_FAIL);
        if (state == StemModelState::CpuFallback)
            ++retries;
    };
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{4};
    std::array<float, 4> data{1, 2, 3, 4}, output{};
    auto input = Ort::Value::CreateTensor<float>(memory, data.data(), data.size(), shape, 1);
    auto result = Ort::Value::CreateTensor<float>(memory, output.data(), output.size(), shape, 1);
    sessions.run({"retry", "rhythm", file, 1, {}, fail, true}, 1, &input, &result, 1);
    require(retries == 1 && data == output, "retry on CPU using the original graph's complete output");
    request.gpuProvider = stems::amdDirectX;
    require(!sessions.configure(request), "manual selection cannot revive a lost device");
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
    stems::WindowsMLProvider intel{stems::intelProvider, {}, false, {}};
    downloads.providers.rows = {amd, intel};
    const auto first = downloads.start(amd.name);
    const auto second = downloads.start(intel.name);
    require(first && second && !downloads.start(amd.name) && !downloads.start(stems::nvidiaProvider),
            "allow concurrent offered providers but reject duplicates and unlisted providers");
    downloads.cancel(amd.name);
    require(first->load() && !second->load(), "cancel only the named download");
    downloads.finish(amd.name, std::nullopt);
    require(downloads.failed.isEmpty() && downloads.active.count(intel.name), "cancel is not a failure");
    require(downloads.start(amd.name) != nullptr, "a cancelled provider can restart while the other runs");
    intel.installed = true;
    downloads.finish(intel.name, intel);
    downloads.finish(amd.name, std::nullopt);
    require(downloads.failed.contains(amd.name) && !downloads.start(intel.name) &&
                downloads.providers.rows.front().name == intel.name && downloads.providers.rows.front().installed,
            "a later failure does not undo the other installation");
    require(downloads.start(amd.name) && downloads.failed.isEmpty(), "retry clears the row error");
    amd.installed = true;
    amd.version = "2.1.0";
    downloads.finish(amd.name, amd);
    require(downloads.active.empty() && downloads.providers.rows.front().name == amd.name &&
                downloads.providers.rows.back().installed, "completion order must not change catalogue order");

    amd.version.clear();
    downloads.refresh({{amd, intel}});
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
    require(list.rows.size() == 3 && list.rows.front().name == amd.name, "list compatible providers once in priority order");
    const auto offer = list.select(missing.name);
    require(offer && !offer->installed, "offer a download even when another provider is installed");
    const auto chosen = list.select(ready.name);
    require(chosen && chosen->name == ready.name && chosen->installed, "use an installed provider before a download");
    require(!list.select("auto") && !list.select(webGpu.name) &&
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
    const auto preferred = installed.select(installed.preferredProvider);
    const auto manual = installed.select(intel.name);
    require(installed.rows.size() == 2 && preferred && preferred->name == stems::nvidiaProvider &&
                preferred->adapter.device == 1 && manual && manual->adapter.device == 2,
            "choose the high-performance adapter and keep explicit Intel selection available");
    const auto intelOnly = stems::matchWindowsMLProviders({intel, nvidia}, {adapters.back()});
    require(intelOnly.rows.size() == 1 && intelOnly.select(intel.name) && !intelOnly.select(stems::nvidiaProvider),
            "keep single-GPU selection and exclude providers with no matching adapter");
}
#endif

} // namespace

void addStemGpuTests(std::vector<TestCase>& tests)
{
    tests.push_back({"stem reduced GPU pace scales pauses and honours cancellation", testGpuPacing});
    tests.push_back({"stem RoFormer pipeline preserves window order and cancellation", testRoformerPipeline});
    tests.push_back({"stem GPU session retention follows the active adapter", testStemGpuSessionRetention});
    tests.push_back({"stem DirectML preload failures affect the next job", testDirectMLPreloadRecovery});
    tests.push_back(
        {"stem DirectML memory pressure permits only one reduced-memory attempt", testDirectMLMemoryRecovery});
#ifdef SILVERDAW_WINDOWS_ML
    tests.push_back({"stem AMD DirectX uses Windows ML without compiled models", testAmdDirectXProfile});
    tests.push_back({"stem AMD DirectX scopes lower GPU scheduling priority to the worker call", testAmdDirectXPriority});
    tests.push_back({"stem AMD DirectX rejects finite output errors against CPU", testAmdOutputValidation});
    tests.push_back({"stem AMD DirectX replaces rejected output on retry", testAmdOutputRecovery});
    tests.push_back({"stem Windows ML device loss blocks GPU retries", testVendorDeviceLoss});
    tests.push_back({"stem Windows ML chunk recovery uses the original CPU model", testVendorChunkRecovery});
    tests.push_back({"stem TensorRT vocal graph preserves FastGelu without a plugin", testTensorRtVocalGraph});
    tests.push_back({"stem Windows ML downloads finish and cancel independently", testParallelProviderDownloads});
    tests.push_back({"stem Windows ML selects an installed GPU provider before offering downloads", testWindowsMLProviderSelection});
    tests.push_back({"stem Windows ML hybrid GPUs follow the high-performance adapter", testHybridGpuProviderSelection});
#endif
}
} // namespace silverdaw::tests
#endif
