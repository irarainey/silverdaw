#include "TestRegistry.h"

#include <limits>

#include "StemAudioFiles.h"
#include "StemProgressPlan.h"
#include "StemSeparationCommands.h"
#if defined(SILVERDAW_STEM_SEPARATION)
#include "StemOnnxSessions.h"
#endif
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
#include "GpuRoformerGraph.h"
#endif
#ifdef SILVERDAW_WINDOWS_ML
#include "StemGpuCache.h"
#include <onnxruntime_session_options_config_keys.h>
#include <windows.h>
#endif

namespace silverdaw::tests
{
namespace
{
class PreloadProbe final : public StemSeparator
{
  public:
    juce::WaitableEvent started, resume, released, staged;
    juce::File stagedFile;
    juce::File loaded;
    bool stopped = false;
    bool cancelVocal = false;
    bool cancelRhythm = false;
    StemGpuPace pace = StemGpuPace::Full;
    int calls = 0;

    int preloadModels(const StemSeparationRequest& request, const StemPreloadStopFn& stop) override
    {
        ++calls;
        loaded = request.roformerModelFile;
        pace = request.gpuPace;
        started.signal();
        resume.wait(5000);
        stopped = stop(StemPreloadModel::Next);
        cancelVocal = stop(StemPreloadModel::Vocals);
        cancelRhythm = stop(StemPreloadModel::Rhythm);
        return 1;
    }

    void releasePreloadedModels() noexcept override
    {
        if (loaded == juce::File()) return;
        loaded = {};
        released.signal();
    }

    void stageRhythm(const juce::String&, const juce::File& file, const StemCancelFn&) override
    {
        stagedFile = file;
        staged.signal();
    }

    StemSeparationResult separate(const StemSeparationRequest&, const StemProgressFn&, const StemReadyFn&,
                                  const StemCancelFn&, StemJobContext) override
    {
        throw std::logic_error("preloading must not run inference");
    }
};

void testStemPreloadHandoff()
{
    PreloadProbe probe;
    juce::ThreadPool pool(1);
    const auto model = makeTempDir("stem-preload").getChildFile("vocals.onnx");
    juce::var payload(new juce::DynamicObject());
    payload.getDynamicObject()->setProperty("jobId", "picker");
    payload.getDynamicObject()->setProperty("useGpu", false);
    payload.getDynamicObject()->setProperty("roformerModelPath", "relative.onnx");
    handleStemPreload(payload, probe, pool);
    require(pool.getNumJobs() == 0, "reject relative paths before scheduling work");
    payload.getDynamicObject()->setProperty("roformerModelPath", model.getFullPathName());
    payload.getDynamicObject()->setProperty("gpuPace", "invalid");
    handleStemPreload(payload, probe, pool);
    require(pool.getNumJobs() == 0, "reject unknown GPU pacing before scheduling work");
    payload.getDynamicObject()->setProperty("gpuPace", "gentle");
    handleStemPreload(payload, probe, pool);
    require(probe.started.wait(5000), "a CPU preload must reach the worker");
    require(probe.pace == StemGpuPace::Gentle, "pass the saved GPU pace to the worker");
    StemSeparationRequest selected;
    selected.roformerModelFile = model;
    selected.stems = {"vocals"};
    probe.claimPreload(selected);
    bool waitingForPreload = false;
    {
        const auto preload = probe.acquirePreload([&](StemProgress progress)
        {
            waitingForPreload = juce::String(progress.stage) == "load-model" && juce::String(progress.detail) == "preload";
            probe.resume.signal();
        });
        require(waitingForPreload, "Start distinguishes an in-flight picker preload from a fresh load");
        require(probe.stopped && !probe.cancelVocal && probe.loaded == model,
                "Start stops further loads but keeps the in-flight model");
    }
    require(probe.released.wait(0), "unused sessions are released on job exit");
}

void testStemRhythmStaging()
{
    PreloadProbe probe;
    juce::ThreadPool pool(1);
    StemSeparationRequest request;
    request.jobId = "picker";
    request.useGpu = true;
    const auto dir = makeTempDir("stem-preload-rhythm");
    request.roformerModelFile = dir.getChildFile("vocals.onnx");
    probe.preloadAsync(request, pool);
    require(probe.started.wait(5000), "begin loading vocals");
    request.rhythmModelFile = dir.getChildFile("rhythm.onnx");
    probe.preloadAsync(request, pool);
    require(!probe.staged.wait(0), "an added rhythm pass must not compete with vocal loading");
    probe.resume.signal();
    require(probe.staged.wait(5000) && probe.stagedFile == request.rhythmModelFile,
            "stage the rhythm graph when the first model is ready");
    request.stems = {"bass"};
    probe.claimPreload(request);
    const auto preload = probe.acquirePreload();
    require(probe.calls == 1 && !probe.cancelVocal && probe.loaded == request.roformerModelFile,
            "selection updates must not restart or discard the internal vocal pass");
}

void testStemPreloadSelection()
{
    PreloadProbe probe;
    juce::ThreadPool pool(1);
    StemSeparationRequest request;
    request.jobId = "picker";
    const auto dir = makeTempDir("stem-preload-selection");
    request.roformerModelFile = dir.getChildFile("vocals.onnx");
    request.rhythmModelFile = dir.getChildFile("rhythm.onnx");
    const auto claim = [&](const char* stem)
    {
        probe.preloadAsync(request, pool);
        require(probe.started.wait(5000), "preload should be active");
        request.stems = {stem};
        probe.claimPreload(request);
    };
    for (const auto* stem : {"vocals", "drums"})
    {
        claim(stem);
        probe.resume.signal();
        const auto preload = probe.acquirePreload();
        require(!probe.cancelVocal && probe.cancelRhythm == request.selects("vocals"),
                "vocals stop rhythm, drums keep the internal vocal pass");
    }
    claim("bass");
    probe.released.reset();
    int checks = 0;
    try
    {
        const auto preload = probe.acquirePreload({}, [&] { return ++checks == 2; });
        require(false, "cancel must return before the blocked model load");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled && !probe.released.wait(0),
                "the waiter cannot dispose of the preload worker's session");
    }
    probe.resume.signal();
    require(probe.released.wait(5000), "the worker releases an abandoned session when the driver returns");
    require(probe.cancelVocal && probe.cancelRhythm, "job cancellation also interrupts claimed loads");
}

void testStemPreloadCancellation()
{
    PreloadProbe probe;
    juce::ThreadPool pool(1);
    StemSeparationRequest request;
    request.jobId = "first";
    request.roformerModelFile = makeTempDir("stem-preload-cancel").getChildFile("vocals.onnx");
    probe.preloadAsync(request, pool);
    require(probe.started.wait(5000), "first preload must be in flight");
    probe.cancelPreload("first", pool);
    request.jobId = "second";
    probe.preloadAsync(request, pool);
    probe.cancelPreload("first", pool);
    probe.resume.signal();
    require(probe.started.wait(5000), "a stale cancellation cannot stop the new picker");
    require(probe.released.wait(0), "the superseded preload is discarded");
    probe.cancelPreload("second", pool);
    probe.resume.signal();
    require(probe.released.wait(5000) && probe.calls == 2, "closing releases the active preload");
}

#if defined(SILVERDAW_STEM_SEPARATION)
void testStemCancellationWatcher()
{
    juce::WaitableEvent polling, interrupted;
    std::atomic<bool> cancelled{false};
    const stems::StemCancellationWatcher watcher([&]
    {
        polling.signal();
        return cancelled.load();
    }, [&] { interrupted.signal(); });
    require(polling.wait(5000), "watcher starts without waiting for the first interval");
    cancelled.store(true);
    require(interrupted.wait(5000), "cancellation interrupts in-flight ONNX work");
}

void testFailedChunkOnly()
{
    StemGpuFallbackState fallback;
    std::vector<int> attempts;
    for (int chunk = 1; chunk <= 3; ++chunk)
    {
        runWithStemRetry(
            fallback.shouldUseGpu(true), fallback, {},
            [&]
            {
                const bool gpu = fallback.shouldUseGpu(true);
                attempts.push_back(gpu ? chunk : -chunk);
                if (gpu && chunk == 2)
                    throw Ort::Exception("8007000E Not enough memory", ORT_FAIL);
            },
            [](bool retryGpu, const juce::String&) { return retryGpu; });
    }

    require(attempts == std::vector<int>{1, 2, 2, -2, -3}, "only the failed chunk repeats, then CPU stays selected");
}

void testGpuMemoryRetry()
{
    int attempts = 0;
    StemGpuFallbackState fallback;
    runWithStemRetry(
        true, fallback, {},
        [&]
        {
            ++attempts;
            if (!fallback.lowMemoryMode())
                throw Ort::Exception("8007000E Not enough memory", ORT_FAIL);
        },
        [](bool retryGpu, const juce::String&)
        {
            require(retryGpu, "the first memory failure should keep the GPU");
            return true;
        });
    require(attempts == 2, "a successful lower-memory attempt needs no CPU run");
}

void testChunkRetryLimits()
{
    const auto check = [](bool gpu, const char* error, int expectedAttempts)
    {
        int attempts = 0;
        StemGpuFallbackState fallback;
        try
        {
            runWithStemRetry(
                gpu, fallback, {},
                [&]
                {
                    ++attempts;
                    throw Ort::Exception(error, ORT_FAIL);
                },
                [](bool retryGpu, const juce::String&) { return retryGpu; });
        }
        catch (const Ort::Exception&)
        {
            require(attempts == expectedAttempts, "retry only recoverable GPU faults, exactly once");
            if (classifyStemGpuFault(error) == StemGpuFault::DeviceLost)
                require(!fallback.shouldUseGpu(true, true), "a later Windows ML choice must not reopen a lost device");
            return;
        }
        require(false, "a failed CPU retry must surface");
    };
    check(true, "DXGI_ERROR_DEVICE_REMOVED", 2);
    check(true, "E_OUTOFMEMORY", 3);
    check(false, "E_OUTOFMEMORY", 1);
    check(true, "Invalid model input", 1);

    bool cancelled = false;
    try
    {
        StemGpuFallbackState fallback;
        runWithStemRetry(
            true, fallback, [&] { return cancelled; },
            [&]
            {
                cancelled = true;
                throw Ort::Exception("E_OUTOFMEMORY", ORT_FAIL);
            },
            [](bool, const juce::String&)
            {
                require(false, "cancelled jobs must not retry");
                return false;
            });
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled, "cancellation wins over fallback");
        return;
    }
    require(false, "cancellation must propagate");
}

void testChunkDiagnostics()
{
    const auto dir = makeTempDir("stem-chunk-trace");
    log::initialise(dir.getFullPathName());
    juce::ScopeGuard closeLog{[] { log::shutdown(); }};
    const auto file = dir.getChildFile("backend.log");
    const juce::String jobId{"job-2"};
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    float sample = 0.0f;
    const int64_t shape = 1;
    const auto output = Ort::Value::CreateTensor<float>(memory, &sample, 1, &shape, 1);
    stems::runCancellable({jobId, "rhythm", false, 2, 3}, {}, {&output, &output, 1}, [&](Ort::RunOptions&)
    {
        const auto trace = file.loadFileAsString();
        require(trace.contains("inference-start job=job-2 model=rhythm provider=cpu chunk=2/3"),
                "a stalled inference must leave its chunk number on disk");
        require(trace.contains("chunk=2/3 input=1 values=1 zeros=1 nan=0 inf=0"),
                "a stalled inference leaves its input summary");
        sample = -0.5f;
    });
    const auto trace = file.loadFileAsString();
    require(trace.contains("chunk=2/3 outcome=complete durationMs="), "completed chunk has its own timing");
    require(trace.contains("output=1 values=1 zeros=0 nan=0 inf=0 finitePeak=0.5 finiteRms=0.5"),
            "output levels are measured after inference");
    require(!trace.contains("gpu-sample"), "CPU inference does not collect GPU memory samples");
    stems::runCancellable({jobId, "vocals", true, 2, 3}, {}, {&output, &output, 1},
                          [&](Ort::RunOptions&) { sample = 0.0f; },
                          [&] { return juce::String(sample == 0.0f ? " localUsageMiB=20" : " localUsageMiB=10"); });
    const auto gpuTrace = file.loadFileAsString();
    require(gpuTrace.contains("gpu-sample job=job-2 model=vocals provider=directml chunk=2/3 phase=before localUsageMiB=10") &&
                gpuTrace.contains("chunk=2/3 phase=after localUsageMiB=20"),
            "GPU memory samples bracket later chunks and identify the job");

    std::array<float, 4> corrupt{1.0f, std::numeric_limits<float>::infinity(),
                                 std::numeric_limits<float>::quiet_NaN(), -std::numeric_limits<float>::infinity()};
    const int64_t length = static_cast<int64_t>(corrupt.size());
    const auto badOutput = Ort::Value::CreateTensor<float>(memory, corrupt.data(), corrupt.size(), &length, 1);
    try
    {
        stems::runCancellable({jobId, "vocals", true, 1, 1}, {}, {&badOutput, &output, 1},
                              [](Ort::RunOptions&) { require(false, "invalid inputs must not reach ONNX"); });
        require(false, "invalid input must fail");
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Inference, "corrupt inputs are inference failures");
    }
    const auto invalid = file.loadFileAsString();
    require(invalid.contains("input=1 values=4 zeros=0 nan=1 inf=2") &&
                invalid.contains("firstInvalidIndex=1"), "log the extent and first position of corruption");
}

void testInvalidChunkOutput()
{
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    std::array<float, 3> real{}, imaginary{};
    const int64_t shape = 3;
    const std::array<Ort::Value, 2> outputs{
        Ort::Value::CreateTensor<float>(memory, real.data(), real.size(), &shape, 1),
        Ort::Value::CreateTensor<float>(memory, imaginary.data(), imaginary.size(), &shape, 1)};
    const std::array<Ort::Value, 2> inputs{
        Ort::Value::CreateTensor<float>(memory, real.data(), real.size(), &shape, 1),
        Ort::Value::CreateTensor<float>(memory, real.data(), real.size(), &shape, 1)};
    const juce::String jobId{"job-invalid"};
    bool gpu = true;
    StemGpuFallbackState fallback;
    int attempts = 0;
    const auto run = [&](float cpuSample)
    {
        runWithStemRetry(
            gpu, fallback, {},
            [&]
            {
                stems::runCancellable({jobId, "rhythm", gpu, 2, 3}, {}, {inputs.data(), outputs.data(), outputs.size()},
                                      [&](Ort::RunOptions&)
                                      {
                                          ++attempts;
                                          imaginary.back() = gpu ? std::numeric_limits<float>::quiet_NaN() : cpuSample;
                                      });
            },
            [&](bool retryGpu, const juce::String& reason)
            {
                require(!retryGpu && reason.contains("output 2") && reason.contains("chunk 2"),
                        "a bad second tensor must go straight to CPU with diagnostics");
                gpu = false;
                return false;
            });
    };
    run(0.0f);
    require(!gpu && attempts == 2 && imaginary.back() == 0.0f, "a silent CPU result is valid");
    try
    {
        run(std::numeric_limits<float>::infinity());
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Inference && attempts == 3, "bad CPU output fails without retry");
        return;
    }
    require(false, "non-finite CPU output must not reach synthesis");
}
#endif

#ifdef SILVERDAW_WINDOWS_ML
std::string vocalGraphFixture();

void testStemGpuCache()
{
    const auto root = makeTempDir("stem-gpu-cache");
    const auto graph = root.getChildFile("test.onnx");
    const auto model = vocalGraphFixture();
    require(graph.replaceWithData(model.data(), model.size()), "create test graph");
    const auto cache = stems::stemGpuCache(root.getChildFile("cache"), graph, "gpu:driver");
    require(cache.directory.createDirectory().wasOk() && !cache.approve(), "empty caches cannot be approved");
    const auto artifact = cache.directory.getChildFile("model.mxr");
    require(artifact.replaceWithText("compiled"), "create test cache");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "cache");
    Ort::SessionOptions options;
    bool rejected = false;
    try { cache.loadReady(env, options, {}, "test"); }
    catch (const StemSeparationError& error) { rejected = error.code == StemFailureCode::Model; }
    require(rejected, "unverified AMD caches must block loading, not trigger provider recovery");
    require(cache.approve() && cache.ready(), "a verified cache survives a new lookup");
    const auto marker = cache.directory.getChildFile("ready");
    const auto legacy = marker.loadFileAsString().fromFirstOccurrenceOf("\n", false, false);
    require(marker.replaceWithText(legacy) && cache.ready(), "pre-digest approvals remain valid in place");
    const auto managed = root.getChildFile("Models").getChildFile("vocal").getChildFile("AMD Cache");
    const auto oldRoot = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_CACHE", {});
    const auto oldGraph = juce::SystemStats::getEnvironmentVariable("SILVERDAW_STEM_CACHE_test.onnx", {});
    const juce::ScopeGuard restore{[&]
    {
        SetEnvironmentVariableW(L"SILVERDAW_STEM_CACHE", oldRoot.isEmpty() ? nullptr : oldRoot.toWideCharPointer());
        SetEnvironmentVariableW(L"SILVERDAW_STEM_CACHE_test.onnx", oldGraph.isEmpty() ? nullptr : oldGraph.toWideCharPointer());
    }};
    require(SetEnvironmentVariableW(L"SILVERDAW_STEM_CACHE", root.getChildFile("cache").getFullPathName().toWideCharPointer()) &&
            SetEnvironmentVariableW(L"SILVERDAW_STEM_CACHE_test.onnx", managed.getFullPathName().toWideCharPointer()),
            "set the managed and legacy cache locations");
    require(stems::configuredStemGpuCache(graph, "gpu:driver").directory == cache.directory,
            "an approved legacy cache stays usable without moving it");
    require(stems::configuredStemGpuCache(graph, "gpu:new-driver").directory.isAChildOf(managed),
            "new setup writes inside the managed model's AMD Cache");
    require(cache.loadReady(env, options, {}, "test")->GetOpset("") == 23,
            "unrelated models use the original graph, not the quality pack rewrite");
    require(!stems::stemGpuCache(root.getChildFile("cache"), graph, "gpu:new-driver").ready(),
            "a new driver needs a separate cache");
    require(root.getChildFile("test.onnx.data").replaceWithText("weights") &&
                !stems::stemGpuCache(root.getChildFile("cache"), graph, "gpu:driver").ready(),
            "external weights are part of the cache key");
    require(artifact.replaceWithText("changed artifact") && !cache.ready(), "reject a changed cache file");
}

#endif

#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
std::string vocalGraphFixture()
{
    // A 2x2 FP32 opset-23 RMSNormalization with scale [2, -1] and the pack's epsilon.
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(
                graph,
                "CAo6mgEKTgoBeAoFc2NhbGUSAXkaBG5vcm0iEFJNU05vcm1hbGl6YXRpb24qFAoEYXhpcxj///////////8BoAECKhEKB2Vw"
                "c2lsb24VzLyMK6ABARIHZml4dHVyZSoVCAIQASIIAAAAQAAAgL9CBXNjYWxlWhMKAXgSDgoMCAESCAoCCAIKAggCYhMKAXkS"
                "DgoMCAESCAoCCAIKAggCQgQKABAXQhEKDWNvbS5taWNyb3NvZnQQAQ=="),
            "decode vocal graph fixture");
    return {static_cast<const char*>(graph.getData()), graph.getDataSize()};
}

void testStemGraphCancellation()
{
    int checks = 0;
    try
    {
        stems::detail::optimiseRoformerGraph(vocalGraphFixture(), stems::RoformerPack::Vocals,
                                             stems::RoformerGpu::DirectML, [&] { return ++checks == 3; });
    }
    catch (const StemSeparationError& error)
    {
        require(error.code == StemFailureCode::Cancelled, "graph rewrite propagates cancellation");
        return;
    }
    require(false, "cancel during the graph rewrite, before ONNX session creation");
}

void testStemSessionInvalidation()
{
    const auto model = stems::detail::optimiseRoformerGraph(vocalGraphFixture(), stems::RoformerPack::Vocals,
                                                            stems::RoformerGpu::DirectML);
    const auto file = makeTempDir("stem-session").getChildFile("test.onnx");
    const auto data = file.getSiblingFile("test.onnx.data");
    require(file.replaceWithData(model.data(), model.size()) && data.replaceWithText("v1"), "seed session files");
    StemOnnxSessions sessions;
    sessions.configure(StemSeparationRequest{});
    int loads = 0;
    const StemModelStateFn count = [&](StemModelState state, const juce::String&)
    {
        if (state == StemModelState::Ready) ++loads;
    };
    const auto warm = [&] { sessions.preload({"picker", "vocals", file, 0, {}, count, true}, 1); };
    warm();
    sessions.prepareFirst({"picker", "vocals", file, 0, {}, count, true}, 1);
    sessions.invalidate("rhythmPack");
    warm();
    require(loads == 1, "unrelated removal preserves a warmed session");
    require(data.replaceWithText("changed"), "replace external weights");
    warm();
    require(loads == 2, "changed external weights invalidate a same-path session");
    sessions.invalidate("vocalPack");
    warm();
    require(loads == 3, "explicit removal evicts matching sessions even at the same path");
}

void testVocalGraphConversion()
{
    const auto model = stems::detail::optimiseRoformerGraph(vocalGraphFixture(), stems::RoformerPack::Vocals,
                                                            stems::RoformerGpu::DirectML);
    require(model.find("RMSNormalization") == std::string::npos, "the unsupported operator must be removed");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "vocal-graph");
    Ort::SessionOptions options;
#ifdef SILVERDAW_WINDOWS_ML
    options.AddConfigEntry(kOrtSessionOptionsRecordEpGraphAssignmentInfo, "1");
#endif
    Ort::Session session(env, model.data(), model.size(), options);
#ifdef SILVERDAW_WINDOWS_ML
    for (const auto* provider : {"OpenVINOExecutionProvider", "WebGpuExecutionProvider"})
    {
        bool rejected = false;
        try
        {
            checkWindowsMLAssignment(session, "vocals", provider);
        }
        catch (const Ort::Exception& error)
        {
            rejected = error.GetOrtErrorCode() == ORT_EP_FAIL;
        }
        require(rejected, "a CPU-only graph must not count as a Windows ML GPU session");
    }
#endif
    require(session.GetOpset("") == 21 && session.GetOpset("com.microsoft") == 1,
            "lower the default opset only, preserving the Microsoft domain");
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    std::array<float, 4> samples{3, 4, 0, 1.0e-6f};
    const int64_t shape[] = {2, 2};
    const auto input = Ort::Value::CreateTensor<float>(memory, samples.data(), samples.size(), shape, 2);
    const char* x = "x";
    const char* y = "y";
    const auto output = session.Run(Ort::RunOptions{}, &x, &input, 1, &y, 1);
    const auto* values = output[0].GetTensorData<float>();
    requireNear(values[0], 6.0 / std::sqrt(12.5), 1e-5, "normalise over the last axis");
    requireNear(values[1], -4.0 / std::sqrt(12.5), 1e-5, "preserve per-bin scale");
    requireNear(values[2], 0.0, 1e-5, "zero input stays zero");
    requireNear(values[3], -1.0 / std::sqrt(1.5), 1e-5, "preserve the vocal pack epsilon near silence");
}

std::string standardGpuGraph(stems::RoformerPack pack, const char* fixture)
{
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(graph, fixture), "decode GPU graph fixture");
    const std::string_view source{static_cast<const char*>(graph.getData()), graph.getDataSize()};
    const auto gpu = pack == stems::RoformerPack::Rhythm ? stems::RoformerGpu::AmdLegacyRhythm : stems::RoformerGpu::AMD;
    auto model = stems::detail::optimiseRoformerGraph(source, pack, gpu);
    require(model == stems::detail::optimiseRoformerGraph(source, pack, stems::RoformerGpu::OpenVINO),
            "AMD and OpenVINO share the attention and normalisation rewrites");
    return model;
}

void testStandardGpuRhythmFloor()
{
    // ReduceL2 -> Clip(min=1e-12) -> Div, two independent vectors.
    const auto model = standardGpuGraph(stems::RoformerPack::Rhythm,
        "CAo6qQEKOgoBeBIEbm9ybSIIUmVkdWNlTDIqFAoEYXhlc0D///////////8BoAEHKg8KCGtlZXBkaW1zGAGgAQIKGAoEbm9ybQoD"
        "ZXBzEgVmbG9vciIEQ2xpcAoSCgF4CgVmbG9vchIBeSIDRGl2EgRub3JtKg0QASIEzLyMK0IDZXBzWhMKAXgSDgoMCAESCAoCCAIK"
        "AggCYhMKAXkSDgoMCAESCAoCCAIKAggCQgQKABAR");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "rhythm-floor");
    Ort::Session session(env, model.data(), model.size(), Ort::SessionOptions{});
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{2, 2};
    const char* x = "x";
    const char* y = "y";
    for (float quiet : {0.0f, 0x1p-17f})
    {
        std::array<float, 4> samples{3, 4, quiet, 0};
        const auto input = Ort::Value::CreateTensor<float>(memory, samples.data(), samples.size(), shape, 2);
        const auto output = session.Run(Ort::RunOptions{}, &x, &input, 1, &y, 1);
        const auto* values = output[0].GetTensorData<float>();
        requireNear(values[0], 0.6, 1e-5, "normal input retains unit norm");
        requireNear(values[1], 0.8, 1e-5, "normal input retains direction");
        requireNear(values[2], quiet == 0 ? 0 : 0.125, 1e-5, "a tiny denominator cannot overflow an FP16 reciprocal");
        requireNear(values[3], 0, 1e-5, "silence stays silent");
    }
}

void testStandardGpuVocalAttention()
{
    // Two FP16 heads, two frames, with the export's explicit attention scale.
    const auto model = standardGpuGraph(stems::RoformerPack::Vocals,
        "CAo6lgQKKwoBcRIIYV9xX2JuaGQiCVRyYW5zcG9zZSoRCgRwZXJtQABAAkABQAOgAQcKHQoIYV9xX2JuaGQKBGZsYXQSAnFmIgdS"
        "ZXNoYXBlCisKAWsSCGFfa19ibmhkIglUcmFuc3Bvc2UqEQoEcGVybUAAQAJAAUADoAEHCh0KCGFfa19ibmhkCgRmbGF0EgJrZiIH"
        "UmVzaGFwZQorCgF2EghhX3ZfYm5oZCIJVHJhbnNwb3NlKhEKBHBlcm1AAEACQAFAA6ABBwodCghhX3ZfYm5oZAoEZmxhdBICdmYi"
        "B1Jlc2hhcGUKVwoCcWYKAmtmCgJ2ZhIDYXR0IhJNdWx0aUhlYWRBdHRlbnRpb24qEAoJbnVtX2hlYWRzGAKgAQIqDwoFc2NhbGUV"
        "AAAAPqABAToNY29tLm1pY3Jvc29mdAoXCgNhdHQKBGJhY2sSAWEiB1Jlc2hhcGUKJAoBYRIBeSIJVHJhbnNwb3NlKhEKBHBlcm1A"
        "AEACQAFAA6ABBxIBdioPCAMQBzoDAQIEQgRmbGF0KhAIBBAHOgQBAgICQgRiYWNrWhsKAXESFgoUCAoSEAoCCAEKAggCCgIIAgoC"
        "CAJaGwoBaxIWChQIChIQCgIIAQoCCAIKAggCCgIIAlobCgF2EhYKFAgKEhAKAggBCgIIAgoCCAIKAggCYhsKAXkSFgoUCAoSEAoC"
        "CAEKAggCCgIIAgoCCAJCBAoAEBdCEQoNY29tLm1pY3Jvc29mdBAB");
    require(model.find("MultiHeadAttention") == std::string::npos, "remove the partitioning operator");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "vocal-attention");
    Ort::Session session(env, model.data(), model.size(), Ort::SessionOptions{});
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    const int64_t shape[]{1, 2, 2, 2};
    const float data[][8]{{8, 0, 0, 8}, {1, 0, 0, 1}, {1, 0, 0, 1, 2, 6, 6, 10}};
    Ort::Float16_t values[3][8]{};
    std::vector<Ort::Value> inputs;
    for (size_t i = 0; i < 3; ++i)
    {
        for (size_t j = 0; j < 8; ++j) values[i][j] = Ort::Float16_t(data[i][j]);
        inputs.push_back(Ort::Value::CreateTensor<Ort::Float16_t>(memory, values[i], 8, shape, 4));
    }
    const char* names[]{"q", "k", "v"};
    const char* y = "y";
    const auto output = session.Run(Ort::RunOptions{}, names, inputs.data(), inputs.size(), &y, 1);
    const double p = 1.0 / (1.0 + std::exp(-1.0));
    const double expected[]{p, 1 - p, 1 - p, p, 4, 8, 4, 8};
    for (size_t i = 0; i < 8; ++i)
        requireNear(output[0].GetTensorData<Ort::Float16_t>()[i].ToFloat(), expected[i], 1e-3,
                    "keep heads separate and normalise over frames");
}

void checkGroupedAttention(stems::RoformerPack pack, const char* fixture)
{
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(graph, fixture), "decode attention graph fixture");
    const std::string_view original{static_cast<const char*>(graph.getData()), graph.getDataSize()};
    const auto grouped = stems::detail::optimiseRoformerGraph(original, pack, stems::RoformerGpu::DirectML);
    require(grouped.find("Split") != std::string::npos, "the temporal attention must run in smaller groups");

    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "attention");
    Ort::SessionOptions options;
    options.SetIntraOpNumThreads(1);
    Ort::Session reference(env, original.data(), original.size(), options);
    Ort::Session converted(env, grouped.data(), grouped.size(), options);
    const auto shape = reference.GetInputTypeInfo(0).GetTensorTypeAndShapeInfo().GetShape();
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    std::array<std::array<float, 32>, 3> data{};
    std::vector<Ort::Value> inputs;
    for (size_t i = 0; i < data.size(); ++i)
    {
        auto& samples = data[i];
        for (size_t j = 0; j < samples.size(); ++j)
            samples[j] = static_cast<float>((j * (i + 3)) % 17) - 8.0f;
        inputs.push_back(
            Ort::Value::CreateTensor<float>(memory, samples.data(), samples.size(), shape.data(), shape.size()));
    }
    const char* names[] = {"q", "k", "v"};
    const char* result = "y";
    const auto run = [&](Ort::Session& session)
    { return session.Run(Ort::RunOptions{}, names, inputs.data(), inputs.size(), &result, 1); };
    const auto expected = run(reference);
    const auto actual = run(converted);
    require(actual[0].GetTensorTypeAndShapeInfo().GetShape() == shape, "restore the original attention shape");
    for (size_t i = 0; i < data.front().size(); ++i)
        requireNear(actual[0].GetTensorData<float>()[i], expected[0].GetTensorData<float>()[i], 1e-5,
                    "grouping must preserve attention, scale and output order");
}

void testGroupedAttention()
{
    // FP32 MultiHeadAttention [4 bands, 2 frames, 4 features], two heads per band.
    checkGroupedAttention(
        stems::RoformerPack::Vocals,
        "CAo6ywEKXAoBcQoBawoBdhIBeRoIbWhhMF9taGEiEk11bHRpSGVhZEF0dGVudGlvbioQCgludW1faGVhZHMYAqABAioPCgVz"
        "Y2FsZRUAAAA+oAEBOg1jb20ubWljcm9zb2Z0Egdncm91cGVkWhcKAXESEgoQCAESDAoCCAQKAggCCgIIBFoXCgFrEhIKEAgB"
        "EgwKAggECgIIAgoCCARaFwoBdhISChAIARIMCgIIBAoCCAIKAggEYhcKAXkSEgoQCAESDAoCCAQKAggCCgIIBEIECgAQF0IR"
        "Cg1jb20ubWljcm9zb2Z0EAE=");
    // Einsum -> scalar multiply -> Softmax -> Einsum [1 band, 4 heads, 2 frames, 2 features].
    checkGroupedAttention(
        stems::RoformerPack::Rhythm,
        "CAo65QIKYwoBcQoBaxIBcBokL2xheWVycy4wLjAvbGF5ZXJzLjAuMC9hdHRlbmQvRWluc3VtIgZFaW5zdW0qKgoIZXF1YXRp"
        "b24iG2IgaCBpIGQsIGIgaCBqIGQgLT4gYiBoIGkgaqABAwoOCgFwCgFzEgFyIgNNdWwKJQoBchIBYSIHU29mdG1heCoUCgRh"
        "eGlzGP///////////wGgAQIKPQoBYQoBdhIBeSIGRWluc3VtKioKCGVxdWF0aW9uIhtiIGggaSBqLCBiIGggaiBkIC0+IGIg"
        "aCBpIGSgAQMSB2dyb3VwZWQqCxABIgQAAAA+QgFzWhsKAXESFgoUCAESEAoCCAEKAggECgIIAgoCCAJaGwoBaxIWChQIARIQ"
        "CgIIAQoCCAQKAggCCgIIAlobCgF2EhYKFAgBEhAKAggBCgIIBAoCCAIKAggCYhsKAXkSFgoUCAESEAoCCAEKAggECgIIAgoC"
        "CAJCBAoAEBE=");
}
#endif

void testSharedPasses()
{
    StemSeparationRequest request;
    request.vocalEnhance.enabled = request.drumEnhance.enabled = true;
    request.bassEnhance.enabled = request.otherEnhance.enabled = true;
    const auto plan = [&] { return makeStemProgressPlan(request, 26 * kModelSampleRate, 300000, 0.1, true, true); };
    const auto all = plan();
    const auto& [vocals, drums, bass, other] = all.bands;
    require(all.chunks.total == 7 && vocals.chunks == 3 && drums.chunks == 4,
            "count real windows, not output stems");
    require(all.chunks.sharedRhythm && all.chunks.byStem == std::array<int, 4>{3, 4, 4, 0},
            "both rhythm rows show the shared windows and the residual has no extra chunks");
    require(vocals.cleanup == 0 && drums.overlapsVocals && bass.chunks == 0 && other.chunks == 0,
            "overlapped cleanup, cached bass and residual add no inference work");
    require(drums.base + drums.separation < other.base && other.cleanup > 0,
            "reserve separate cleanup time after the shared pass");
    request.stems = {"bass"};
    const auto bassOnly = plan();
    require(bassOnly.chunks.total == 7 && bassOnly.bands[2].vocalLead == 3 &&
                !bassOnly.chunks.sharedRhythm && bassOnly.chunks.byStem == std::array<int, 4>{0, 0, 7, 0},
            "bass alone includes the internal vocal pass");
    request.stems = {"vocals"};
    const auto vocalsOnly = plan();
    require(vocalsOnly.chunks.total == 3 && vocalsOnly.bands[0].cleanup > 0,
            "standalone vocal cleanup has its own progress");
}

void testModelWeightedProgress()
{
    StemChunkTimings timings;
    StemSeparationRequest request;
    constexpr int fullTrackSamples = 12'589'679;
    const auto cold = makeStemProgressPlan(request, fullTrackSamples, 300000, 0.1, true, true, timings, true);
    const auto vocalEnd = cold.bands[0].percentAtChunk(cold.bands[0].chunks);
    require(cold.chunks.total == 69 && vocalEnd > 43.0 && vocalEnd < 50.0,
            "the optimised GPU vocal pass should take just under half the first job");

    timings.record(true, "vocals", 18000);
    timings.record(true, "vocals", 24000);
    timings.record(true, "rhythm", 7000);
    timings.record(false, "vocals", 10000);
    timings.record(false, "rhythm", 20000);
    const auto plan = [&](bool gpu)
    {
        return makeStemProgressPlan(request, 26 * kModelSampleRate, 300000, 0.1, true, true, timings, gpu);
    };
    const auto gpu = plan(true);
    const auto cpu = plan(false);
    require(gpu.chunks.total == 7 && gpu.chunks.byStem == cpu.chunks.byStem,
            "changing the model pace must not change the displayed chunk counts");
    requireNear(gpu.bands[0].separation / gpu.bands[1].separation, 9.0 / 4.0, 1e-6,
                "three vocal windows take nine rhythm windows' worth of time");
    requireNear(cpu.bands[0].separation / cpu.bands[1].separation, 1.5 / 4.0, 1e-6,
                "CPU timings are independent of the GPU");

    request.stems = {"bass"};
    const auto bass = plan(true).bands[2];
    requireNear(bass.percentAtChunk(3), gpu.bands[1].base, 1e-6,
                "internal vocal removal takes the same share as a requested vocal pass");
    requireNear(bass.percentAtChunk(4), gpu.bands[1].percentAtChunk(1), 1e-6,
                "the first rhythm window advances at the rhythm rate");
    requireNear(bass.percentAtChunk(7), bass.base + bass.separation, 1e-6,
                "the last chunk reaches the cleanup boundary");
}

void testColdCpuCleanupProgress()
{
    StemSeparationRequest request;
    request.vocalEnhance.enabled = request.otherEnhance.enabled = true;
    request.drumEnhance.enabled = request.bassEnhance.enabled = true;
    constexpr int samples = 12'589'679;
    StemChunkTimings timings;
    const auto afterInference = [&]
    {
        const auto plan =
            makeStemProgressPlan(request, samples, 300000, overlapForStemQuality("fast"), true, true, timings, false);
        const auto& rhythm = plan.bands[1];
        return rhythm.percentAtChunk(rhythm.chunks, 100);
    };
    const auto cold = afterInference();
    require(cold > 98 && cold < 99, "a long CPU separation leaves a short but visible cleanup tail");
    timings.record(false, "rhythm", 10000);
    timings.recordCleanup(false, request, samples, {30000, 1000, 1000, 20000});
    require(afterInference() < cold, "measured slower cleanup replaces the CPU estimate");
}

void testOverlappingCleanupProgress()
{
    StemSeparationRequest request;
    request.vocalEnhance.enabled = request.otherEnhance.enabled = true;
    request.drumEnhance.enabled = request.bassEnhance.enabled = true;
    constexpr int samples = 12'589'679;
    StemChunkTimings timings;
    timings.record(true, "vocals", 71'600, 28);
    timings.record(true, "rhythm", 121'500, 38);
    timings.recordCleanup(true, request, samples, {176'000, 1'900, 1'800, 19'600});
    const auto plan = makeStemProgressPlan(request, samples, 300000, request.overlap, true, true, timings, true);
    const auto& [vocals, rhythm, bass, other] = plan.bands;
    require(plan.chunks.total == 73 && vocals.chunks == 31 && rhythm.chunks == 42,
            "cleanup cannot add model chunks to a balanced job");
    const auto lastChunk = rhythm.percentAtChunk(42, 75);
    require(lastChunk > 72 && lastChunk < 80 && other.cleanup > 6,
            "when vocals outlast rhythm, the last chunk leaves time for both cleanup steps");
    require(rhythm.percentAtChunk(42, 90) > lastChunk, "cleanup alone advances the bar");
    requireNear(rhythm.percentAfterRhythm(bass.base, 75), lastChunk + rhythm.cleanup, 1e-6,
                "drums can finish without counting unfinished vocals");
    requireNear(rhythm.percentAfterRhythm(other.base, 100), other.base, 1e-6,
                "finishing vocals after bass rejoins the residual boundary");
    requireNear(rhythm.percentAtChunk(42, 100), rhythm.base + rhythm.separation, 1e-6,
                "the shared interval ends only when both workers finish");
    requireNear(rhythm.percentAtChunk(21, 100), rhythm.base + rhythm.separation / 2, 1e-6,
                "faster cleanup cannot get ahead of a slow model");
    requireNear(other.base + other.cleanup, 99.0, 1e-6, "reserve completion for publication");
    request.vocalEnhance.enabled = false;
    const auto dry = makeStemProgressPlan(request, samples, 300000, request.overlap, true, true, timings, true);
    require(!dry.bands[1].overlapsVocals && dry.bands[1].percentAtChunk(42) > lastChunk,
            "disabled cleanup never holds the bar back");
}

void testBackupWindows()
{
    StemSeparationRequest request;
    request.stems = {"vocals", "other"};
    request.shifts = 2;
    const auto plan = makeStemProgressPlan(request, 300000, 300000, 0.1, false, false);
    require(plan.chunks.byStem == std::array<int, 4>{3, 0, 0, 1} && plan.chunks.total == 4,
            "only the shifted vocal pass adds a tail, and partial other needs its own specialist");
    request.stems = {"drums", "bass"};
    const auto rhythm = makeStemProgressPlan(request, 300000, 300000, 0.1, false, false);
    require(!rhythm.chunks.sharedRhythm && rhythm.chunks.total == 2 &&
                rhythm.chunks.byStem == std::array<int, 4>{0, 1, 1, 0},
            "the backup models run separate passes even when both have the same chunk count");
}
} // namespace

void addStemChunkTests(std::vector<TestCase>& tests)
{
    tests.push_back({"stem preload hands an in-flight model to Start", testStemPreloadHandoff});
    tests.push_back({"stem preload stages rhythm without restarting vocals", testStemRhythmStaging});
    tests.push_back({"stem preload cancels only unneeded sessions at Start", testStemPreloadSelection});
    tests.push_back({"stem preload cancellation only releases the matching picker", testStemPreloadCancellation});
#ifdef SILVERDAW_WINDOWS_ML
    tests.push_back({"stem AMD GPU cache requires verified matching artifacts", testStemGpuCache});
#endif
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
    tests.push_back({"stem graph rewrite honours cancellation", testStemGraphCancellation});
    tests.push_back({"stem warmed sessions follow model replacement and removal", testStemSessionInvalidation});
    tests.push_back({"stem DirectML vocal graph preserves scaled normalisation", testVocalGraphConversion});
    tests.push_back({"stem AMD and OpenVINO rhythm normalisation protects quiet bands", testStandardGpuRhythmFloor});
    tests.push_back({"stem AMD and OpenVINO vocal attention preserves heads and scale", testStandardGpuVocalAttention});
    tests.push_back({"stem DirectML grouped attention preserves vocal and rhythm outputs", testGroupedAttention});
#endif
#if defined(SILVERDAW_STEM_SEPARATION)
    tests.push_back({"stem watcher interrupts active ONNX work", testStemCancellationWatcher});
    tests.push_back({"stem GPU fallback retries only the failed chunk", testFailedChunkOnly});
    tests.push_back({"stem GPU memory retry can stay on the GPU", testGpuMemoryRetry});
    tests.push_back({"stem chunk retry honours cancellation and propagates errors", testChunkRetryLimits});
    tests.push_back({"stem chunk diagnostics flush before inference", testChunkDiagnostics});
    tests.push_back({"stem chunk rejects non-finite model output before synthesis", testInvalidChunkOutput});
#endif
    tests.push_back({"stem progress counts shared passes once", testSharedPasses});
    tests.push_back({"stem progress weights chunks by model and provider", testModelWeightedProgress});
    tests.push_back({"stem CPU progress reserves a realistic cleanup tail", testColdCpuCleanupProgress});
    tests.push_back({"stem progress follows the slower overlapping worker", testOverlappingCleanupProgress});
    tests.push_back({"stem progress accounts for shifted backup windows", testBackupWindows});
}
} // namespace silverdaw::tests
