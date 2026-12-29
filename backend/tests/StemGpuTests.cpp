#include "TestRegistry.h"

#if defined(SILVERDAW_STEM_SEPARATION)
#include "OnnxStemSeparator.h"
#include "StemAudioFiles.h"
#include "StemOnnxSessions.h"
#include "RoformerPipeline.h"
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
juce::File writeTestModel(const juce::File& file, const char* encoded)
{
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(graph, encoded) &&
                file.replaceWithData(graph.getData(), graph.getDataSize()), "write synthetic ONNX model");
    return file;
}

StemSeparationRequest makeRoformerRequest(const juce::File& root)
{
    StemSeparationRequest request;
    // Expand a 0.25 + 0i vocal mask; multiply each rhythm spectrum by 0.25 and 0.5.
    request.roformerModelFile = writeTestModel(root.getChildFile("vocal.onnx"),
        "CAg6eQoNCgF4EgFzIgVTaGFwZQoRCgFtCgFzEgF5IgZFeHBhbmQSBHRlc3QqEQgCEAEiCAAAgD4AAAAAQgFtWh0KAXgS"
        "GAoWCAESEgoCCAEKAwiCEAoDCM0ICgIIAmIdCgF5EhgKFggBEhIKAggBCgMIghAKAwjNCAoCCAJCBAoAEAw=");
    request.rhythmModelFile = writeTestModel(root.getChildFile("rhythm.onnx"),
        "CAg6jQIKHwoBchICcngiCVVuc3F1ZWV6ZSoLCgRheGVzQAGgAQcKEAoCcngKAW0SAnJ5IgNNdWwKHwoBaRICaXgiCVVu"
        "c3F1ZWV6ZSoLCgRheGVzQAGgAQcKEAoCaXgKAW0SAml5IgNNdWwSBHRlc3QqGQgBCAIIAQgBCAEQASIIAACAPgAAAD9C"
        "AW1aHQoBchIYChYIARISCgIIAQoCCAIKAwiBCAoDCKEGWh0KAWkSGAoWCAESEgoCCAEKAggCCgMIgQgKAwihBmIiCgJy"
        "eRIcChoIARIWCgIIAQoCCAIKAggCCgMIgQgKAwihBmIiCgJpeRIcChoIARIWCgIIAQoCCAIKAggCCgMIgQgKAwihBkIECgAQDA==");
    request.sourceName = "mix";
    request.sourceFile = root.getChildFile("mix.wav");
    juce::AudioBuffer<float> source(2, 4410);
    source.clear();
    source.setSample(0, 2000, 0.5f);
    source.setSample(1, 2200, -0.75f);
    writeStemWav(request.sourceFile, source, {});
    return request;
}

void testPartialOther()
{
    const auto root = makeTempDir("stem-residual");
    auto request = makeRoformerRequest(root);
    auto separator = makeOnnxStemSeparator();
    const auto run = [&](const char* name, std::vector<juce::String> outputs)
    {
        request.stems = outputs;
        request.outputDir = root.getChildFile(name);
        require(request.outputDir.createDirectory().wasOk(), "create test output folder");
        std::vector<juce::String> published;
        const auto result = separator->separate(request, [](const StemProgress&) {},
            [&](const StemResultFile& file) { published.push_back(file.stem); }, [] { return false; });
        require(published == outputs && result.stems.size() == outputs.size() &&
                    request.outputDir.getNumberOfChildFiles(juce::File::findFiles, "*.wav") == static_cast<int>(outputs.size()),
                "write and publish only the selected outputs");
        return result.stems.back().file;
    };
    const auto full = run("full", {"vocals", "drums", "bass", "other"});
    require(full.hasIdenticalContentTo(run("other", {"other"})), "Other alone matches the full residual");
    require(full.hasIdenticalContentTo(run("pair", {"vocals", "other"})), "Vocals + Other matches the full residual");
}

void testOptionalVocalFailure()
{
    const auto root = makeTempDir("stem-optional-vocal");
    auto request = makeRoformerRequest(root);
    auto separator = makeOnnxStemSeparator();
    const auto run = [&](const char* name, std::vector<juce::String> stems)
    {
        request.stems = std::move(stems);
        request.outputDir = root.getChildFile(name);
        require(request.outputDir.createDirectory().wasOk(), "create test output folder");
        StemProgress last{};
        const auto result = separator->separate(request, [&](const StemProgress& tick) { last = tick; },
                                                [](const StemResultFile&) {}, [] { return false; });
        require(last.completedChunks == 1 && last.chunks.total == 1 && result.stems.size() == request.stems.size(),
                "only the rhythm pass counts when optional vocals fail");
        return result.stems;
    };
    request.roformerModelFile = root.getChildFile("removed.onnx");
    const auto dry = run("rhythm-only", {"drums", "bass"});
    require(request.roformerModelFile.replaceWithText("broken graph"), "create unreadable vocal model");
    require(dry[0].file.hasIdenticalContentTo(run("drums", {"drums"})[0].file) &&
                dry[1].file.hasIdenticalContentTo(run("bass", {"bass"})[0].file),
            "a vocal load failure leaves the original mix for either rhythm stem");

    // Same mask shape as the valid graph, but returns NaN during inference.
    request.roformerModelFile = writeTestModel(root.getChildFile("invalid.onnx"),
        "CAg6eQoNCgF4EgFzIgVTaGFwZQoRCgFtCgFzEgF5IgZFeHBhbmQSBHRlc3QqEQgCEAEiCAAAwH8AAAAAQgFtWh0KAXgS"
        "GAoWCAESEgoCCAEKAwiCEAoDCM0ICgIIAmIdCgF5EhgKFggBEhIKAggBCgMIghAKAwjNCAoCCAJCBAoAEAw=");
    const auto pair = run("pair", {"drums", "bass"});
    require(dry[0].file.hasIdenticalContentTo(pair[0].file) && dry[1].file.hasIdenticalContentTo(pair[1].file),
            "invalid optional vocals must not affect either rhythm output");
    for (const auto* required : {"vocals", "other"})
    {
        try
        {
            run(required, {required});
            require(false, "required vocal inference must not be skipped");
        }
        catch (const stems::InvalidStemOutput&) {}
    }
}

void testMissingDefaultModels()
{
    auto separator = makeOnnxStemSeparator();
    StemSeparationRequest request;
    request.modelDir = makeTempDir("stem-stale-pack");
    request.roformerModelFile = request.modelDir.getChildFile("removed-vocal.onnx");
    request.rhythmModelFile = request.modelDir.getChildFile("removed-rhythm.onnx");
    const auto expectMissing = [&](std::vector<juce::String> stems, const char* model)
    {
        request.stems = std::move(stems);
        try
        {
            separator->separate(request, [](const StemProgress&) {}, [](const StemResultFile&) {}, [] { return false; });
            require(false, "missing required model must stop separation");
        }
        catch (const StemSeparationError& error)
        {
            require(error.code == StemFailureCode::Model && juce::String(error.what()).contains(model),
                    "report the missing default model instead of trying an alternate specialist");
        }
    };
    expectMissing({"vocals"}, "vocal model");
    expectMissing({"drums", "bass"}, "rhythm model");
    expectMissing({"other"}, "vocal model");
    request.roformerModelFile = juce::File();
    request.rhythmModelFile = juce::File();
    expectMissing({"vocals"}, "vocal model");
    request.useBackupModel = true;
    require(request.modelDir.getChildFile("htdemucs_ft_vocals.onnx").replaceWithText("stub"), "seed one specialist");
    expectMissing({"vocals"}, "alternate model");
}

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
StemOnnxProvider simulateWindowsML(Ort::SessionOptions& options, bool gpu)
{
    options = Ort::SessionOptions{};
    StemOnnxProvider provider;
    provider.usesGpu = gpu;
    if (gpu)
        provider.windowsML = stems::nvidiaProvider;
    return provider;
}

void testVendorDeviceLoss()
{
    StemOnnxSessions sessions(simulateWindowsML);
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml"; // Inject the simulated provider without probing the Windows ML catalogue.
    require(sessions.configure(request), "start on simulated Windows ML");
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
    for (const auto* choice : {"directml", stems::nvidiaProvider, stems::intelProvider})
    {
        request.gpuProvider = choice;
        require(!sessions.configure(request), "do not reopen the lost GPU under another provider");
    }
    require(classifyStemGpuFault("DXGI_ERROR_INVALID_CALL 0x887A0001") == StemGpuFault::Other,
            "a generic DXGI error is not device loss");
}

void testAlternateProvider()
{
    StemOnnxSessions sessions;
    StemSeparationRequest request;
    request.useBackupModel = true;
    request.useGpu = true;
    for (const auto* choice : {stems::intelProvider, stems::nvidiaProvider, stems::amdHip})
    {
        request.gpuProvider = choice;
        require(!sessions.configure(request) && sessions.gpuProvider().isEmpty(),
                "alternate model bypasses Windows ML without trying another GPU provider");
    }
}

juce::File identityModel()
{
    juce::MemoryOutputStream graph;
    require(
        juce::Base64::convertFromBase64(
            graph, "CAg6PgoQCgF4EgF5IghJZGVudGl0eRIIaWRlbnRpdHlaDwoBeBIKCggIARIECgIIBGIPCgF5EgoKCAgBEgQKAggEQgQKABAR"),
        "decode identity model");
    const auto file = makeTempDir("vendor-retry").getChildFile("original.onnx");
    require(file.replaceWithData(graph.getData(), graph.getDataSize()), "write original model");
    return file;
}

void testCancelledPreloadDoesNotCancelNextLoad()
{
    const auto path = identityModel().getFullPathName();
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "preload-cancellation");
    Ort::SessionOptions provider;
    {
        auto preload = provider.Clone();
        preload.SetLoadCancellationFlag(true);
    }
    auto next = provider.Clone();
    const auto session = stems::loadCancellable(env, next, [] { return false; }, path.toWideCharPointer());
    require(session->GetOutputCount() == 1, "a cancelled preload must not cancel the next model load");
}

void testVendorChunkRecovery()
{
    const auto file = identityModel();
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "vendor-fallback");
    require(!stems::tryGpuRoformerSession(env, Ort::SessionOptions{}, file, stems::RoformerPack::Rhythm,
                                          stems::RoformerGpu::DirectML, {}, "unrecognised"),
            "unknown revisions must use the original output layout");
    StemOnnxSessions sessions(simulateWindowsML);
    StemSeparationRequest request;
    request.useGpu = true;
    request.gpuProvider = "directml";
    require(sessions.configure(request), "simulate Windows ML");
    int retries = 0;
    const StemModelStateFn fail = [&](StemModelState state, const juce::String& provider)
    {
        if (state == StemModelState::Loading && provider == stems::nvidiaProvider)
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
    request.gpuProvider = stems::nvidiaProvider;
    require(!sessions.configure(request), "manual selection cannot revive a lost device");
}

void testAmdHipPasses()
{
    StemOnnxProvider hip;
    hip.usesGpu = true;
    hip.windowsML = stems::amdHip;
    hip.memoryHeadroom = [] { return StemGpuHeadroom{16000, 16000, 16000}; };
    require(!hip.roformerRewrite(stems::RoformerPack::Vocals) &&
                hip.roformerRewrite(stems::RoformerPack::Rhythm) == stems::RoformerGpu::Hip,
            "run the original vocal model and the adapted rhythm graph on HIP");
    require(hip.releaseAfterPass() && !hip.canPreloadRhythm() && !hip.canPreloadRhythm(269'457'840),
            "unknown or original rhythm models use one HIP session at a time");
    require(hip.canPreloadRhythm(stems::compactRhythmBytes), "allow compact rhythm beside vocals on HIP");
    hip.unifiedMemory = true;
    require(!stems::canKeepWarm(hip, StemGpuPace::Full), "never park HIP on shared-memory GPUs");
    hip.memoryHeadroom = [] { return StemGpuHeadroom{16000, 16000, 3000}; };
    require(!hip.canPreloadRhythm(stems::compactRhythmBytes), "low GPU headroom still defers compact rhythm");

    StemOnnxProvider direct;
    direct.usesGpu = true;
    require(direct.roformerRewrite(stems::RoformerPack::Rhythm) == stems::RoformerGpu::DirectML,
            "DirectML must still use its own rhythm graph");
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
    stems::WindowsMLProvider nvidia{stems::nvidiaProvider, {}, false, {}};
    stems::WindowsMLProvider intel{stems::intelProvider, {}, false, {}};
    downloads.providers.rows = {nvidia, intel};
    const auto first = downloads.start(nvidia.name);
    const auto second = downloads.start(intel.name);
    require(first && second && !downloads.start(nvidia.name) && !downloads.start("AMDGPUExecutionProvider"),
            "allow concurrent offered providers but reject duplicates and unlisted providers");
    downloads.cancel(nvidia.name);
    require(first->load() && !second->load(), "cancel only the named download");
    downloads.finish(nvidia.name, std::nullopt);
    require(downloads.failed.isEmpty() && downloads.active.count(intel.name), "cancel is not a failure");
    require(downloads.start(nvidia.name) != nullptr, "a cancelled provider can restart while the other runs");
    intel.installed = true;
    downloads.finish(intel.name, intel);
    downloads.finish(nvidia.name, std::nullopt);
    require(downloads.failed.contains(nvidia.name) && !downloads.start(intel.name) &&
                downloads.providers.rows.front().name == intel.name && downloads.providers.rows.front().installed,
            "a later failure does not undo the other installation");
    require(downloads.start(nvidia.name) && downloads.failed.isEmpty(), "retry clears the row error");
    nvidia.installed = true;
    nvidia.version = "2.1.0";
    downloads.finish(nvidia.name, nvidia);
    require(downloads.active.empty() && downloads.providers.rows.front().name == nvidia.name &&
                downloads.providers.rows.back().installed, "completion order must not change catalogue order");

    nvidia.version.clear();
    downloads.refresh({{nvidia, intel}});
    require(downloads.providers.rows.front().version == "2.1.0" && downloads.providers.rows.back().version.isEmpty(),
            "reopening preferences keeps the installed version for that provider alone");
    nvidia.version = "2.2.0";
    downloads.refresh({{nvidia}});
    require(downloads.providers.rows.front().version == "2.2.0", "use the newly reported version");
    nvidia.installed = false;
    nvidia.version.clear();
    downloads.refresh({{nvidia}});
    nvidia.installed = true;
    downloads.refresh({{nvidia}});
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
    require(list.rows.size() == 3 && list.rows.front().name == ready.name && !list.select(amd.name) &&
                list.preferredProvider == stems::amdHip, "prefer the matching Radeon method over another GPU");
    const auto radeon = stems::matchWindowsMLProviders({amd, ready}, {{0x1002, 1}});
    const auto hip = radeon.select(stems::amdHip);
    require(radeon.rows.size() == 1 && hip && hip->catalogName == amd.name && hip->installed &&
                radeon.preferredProvider == stems::amdHip, "activate the AMD package under the HIP method");
    require(stems::matchWindowsMLProviders({ready}, {{0x1002, 1}}).preferredProvider == "directml" &&
                !stems::matchWindowsMLProviders({amd}, {{0x8086, 2}}).select(stems::amdHip),
            "require both a Radeon and an AMD catalogue entry");
    const auto offer = list.select(missing.name);
    require(offer && !offer->installed, "offer a download even when another provider is installed");
    const auto chosen = list.select(ready.name);
    require(chosen && chosen->name == ready.name && chosen->installed, "use an installed provider before a download");
    require(!list.select("auto") && !list.select(webGpu.name) &&
            !list.select("amd-directx") && !list.select("directml"),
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
    tests.push_back({"stem partial Other matches the full RoFormer residual", testPartialOther});
    tests.push_back({"stem rhythm jobs recover from broken optional vocals", testOptionalVocalFailure});
    tests.push_back({"stem missing default models never select alternate weights", testMissingDefaultModels});
    tests.push_back({"stem reduced GPU pace scales pauses and honours cancellation", testGpuPacing});
    tests.push_back({"stem RoFormer pipeline preserves window order and cancellation", testRoformerPipeline});
    tests.push_back({"stem GPU session retention follows the active adapter", testStemGpuSessionRetention});
    tests.push_back({"stem DirectML preload failures affect the next job", testDirectMLPreloadRecovery});
    tests.push_back(
        {"stem DirectML memory pressure permits only one reduced-memory attempt", testDirectMLMemoryRecovery});
#ifdef SILVERDAW_WINDOWS_ML
    tests.push_back({"stem cancelled preload does not cancel the next model load", testCancelledPreloadDoesNotCancelNextLoad});
    tests.push_back({"stem alternate model bypasses Windows ML", testAlternateProvider});
    tests.push_back({"stem Windows ML device loss blocks GPU retries", testVendorDeviceLoss});
    tests.push_back({"stem Windows ML chunk recovery uses the original CPU model", testVendorChunkRecovery});
    tests.push_back({"stem AMD HIP checks the rhythm export and memory before dual preload", testAmdHipPasses});
    tests.push_back({"stem TensorRT vocal graph preserves FastGelu without a plugin", testTensorRtVocalGraph});
    tests.push_back({"stem Windows ML downloads finish and cancel independently", testParallelProviderDownloads});
    tests.push_back({"stem Windows ML selects an installed GPU provider before offering downloads", testWindowsMLProviderSelection});
    tests.push_back({"stem Windows ML hybrid GPUs follow the high-performance adapter", testHybridGpuProviderSelection});
#endif
}
} // namespace silverdaw::tests
#endif
