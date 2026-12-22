#include "TestRegistry.h"

#include <limits>

#include "StemAudioFiles.h"
#include "StemProgressPlan.h"
#include "StemSeparationCommands.h"
#if defined(SILVERDAW_STEM_SEPARATION)
#include "StemOnnxSessions.h"
#endif
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
#include "DirectMLVocalGraph.h"
#endif

namespace silverdaw::tests
{
namespace
{
class PreloadProbe final : public StemSeparator
{
  public:
    juce::WaitableEvent started, resume, released;
    juce::File loaded;
    bool stopped = false;
    int calls = 0;

    int preloadModels(const StemSeparationRequest& request, const StemCancelFn& stop) override
    {
        ++calls;
        loaded = request.roformerModelFile;
        started.signal();
        resume.wait(5000);
        stopped = stop();
        return 1;
    }

    void releasePreloadedModels() noexcept override
    {
        if (loaded == juce::File()) return;
        loaded = {};
        released.signal();
    }

    StemSeparationResult separate(const StemSeparationRequest&, const StemProgressFn&,
                                  const StemReadyFn&, const StemCancelFn&) override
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
    handleStemPreload(payload, probe, pool);
    require(probe.started.wait(5000), "a CPU preload must reach the worker");
    probe.claimPreload();
    probe.resume.signal();
    {
        const auto preload = probe.acquirePreload();
        require(probe.stopped && probe.loaded == model, "Start stops further loads but keeps the in-flight model");
    }
    require(probe.released.wait(0), "unused sessions are released on job exit");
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
void testFailedChunkOnly()
{
    StemGpuFallbackState fallback;
    std::vector<int> attempts;
    for (int chunk = 1; chunk <= 3; ++chunk)
    {
        runWithStemRetry(fallback.shouldUseGpu(true), {}, [&]
        {
            const bool gpu = fallback.shouldUseGpu(true);
            attempts.push_back(gpu ? chunk : -chunk);
            if (gpu && chunk == 2) throw Ort::Exception("8007000E Not enough memory", ORT_FAIL);
        }, [&](bool retryGpu, const juce::String&)
        {
            if (!retryGpu) fallback.quarantine();
            return retryGpu;
        });
    }

    require(attempts == std::vector<int>{1, 2, 2, -2, -3}, "only the failed chunk repeats, then CPU stays selected");
}

void testGpuMemoryRetry()
{
    int attempts = 0;
    bool reducedMemory = false;
    runWithStemRetry(true, {}, [&]
    {
        ++attempts;
        if (!reducedMemory) throw Ort::Exception("8007000E Not enough memory", ORT_FAIL);
    }, [&](bool retryGpu, const juce::String&)
    {
        require(retryGpu, "the first memory failure should keep the GPU");
        reducedMemory = true;
        return true;
    });
    require(attempts == 2, "a successful lower-memory attempt needs no CPU run");
}

void testChunkRetryLimits()
{
    const auto check = [](bool gpu, const char* error, int expectedAttempts)
    {
        int attempts = 0;
        try
        {
            runWithStemRetry(gpu, {}, [&]
            {
                ++attempts;
                throw Ort::Exception(error, ORT_FAIL);
            }, [](bool retryGpu, const juce::String&) { return retryGpu; });
        }
        catch (const Ort::Exception&)
        {
            require(attempts == expectedAttempts, "retry only recoverable GPU faults, exactly once");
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
        runWithStemRetry(true, [&] { return cancelled; }, [&]
        {
            cancelled = true;
            throw Ort::Exception("E_OUTOFMEMORY", ORT_FAIL);
        }, [](bool, const juce::String&)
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
    int attempts = 0;
    const auto run = [&](float cpuSample)
    {
        runWithStemRetry(gpu, {}, [&]
        {
            stems::runCancellable({jobId, "rhythm", gpu, 2, 3}, {}, {inputs.data(), outputs.data(), outputs.size()},
                [&](Ort::RunOptions&)
                {
                    ++attempts;
                    imaginary.back() = gpu ? std::numeric_limits<float>::quiet_NaN() : cpuSample;
                });
        }, [&](bool retryGpu, const juce::String& reason)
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

#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
void testVocalGraphConversion()
{
    // A 2x2 FP32 opset-23 RMSNormalization with scale [2, -1] and the pack's epsilon.
    juce::MemoryOutputStream graph;
    require(juce::Base64::convertFromBase64(
                graph,
                "CAo6mgEKTgoBeAoFc2NhbGUSAXkaBG5vcm0iEFJNU05vcm1hbGl6YXRpb24qFAoEYXhpcxj///////////8BoAECKhEKB2Vw"
                "c2lsb24VzLyMK6ABARIHZml4dHVyZSoVCAIQASIIAAAAQAAAgL9CBXNjYWxlWhMKAXgSDgoMCAESCAoCCAIKAggCYhMKAXkS"
                "DgoMCAESCAoCCAIKAggCQgQKABAXQhEKDWNvbS5taWNyb3NvZnQQAQ=="),
            "decode vocal graph fixture");
    const auto model =
        stems::detail::lowerVocalGraphToOpset21({static_cast<const char*>(graph.getData()), graph.getDataSize()});
    require(model.find("RMSNormalization") == std::string::npos, "the unsupported operator must be removed");
    Ort::Env env(ORT_LOGGING_LEVEL_ERROR, "vocal-graph");
    Ort::SessionOptions options;
    Ort::Session session(env, model.data(), model.size(), options);
    require(session.GetOpset("") == 21 && session.GetOpset("com.microsoft") == 1,
            "lower the default opset only, leaving the attention operators unchanged");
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
    require(vocals.cleanup == 0 && bass.chunks == 0 && other.chunks == 0,
            "overlapped cleanup, cached bass and residual add no inference work");
    require(drums.base + drums.separation > 97 && other.base + other.cleanup < 100,
            "leave only a small tail after inference and finish on write");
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
    const auto cold = makeStemProgressPlan(request, fullTrackSamples, 300000, 0.1, true, true, timings.vocalWeight(true));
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
        return makeStemProgressPlan(request, 26 * kModelSampleRate, 300000, 0.1, true, true,
                                    timings.vocalWeight(gpu));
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
    tests.push_back({"stem preload cancellation only releases the matching picker", testStemPreloadCancellation});
#if defined(SILVERDAW_ONNXRUNTIME_DIRECTML)
    tests.push_back({"stem DirectML vocal graph preserves scaled normalisation", testVocalGraphConversion});
#endif
#if defined(SILVERDAW_STEM_SEPARATION)
    tests.push_back({"stem GPU fallback retries only the failed chunk", testFailedChunkOnly});
    tests.push_back({"stem GPU memory retry can stay on the GPU", testGpuMemoryRetry});
    tests.push_back({"stem chunk retry honours cancellation and propagates errors", testChunkRetryLimits});
    tests.push_back({"stem chunk diagnostics flush before inference", testChunkDiagnostics});
    tests.push_back({"stem chunk rejects non-finite model output before synthesis", testInvalidChunkOutput});
#endif
    tests.push_back({"stem progress counts shared passes once", testSharedPasses});
    tests.push_back({"stem progress weights chunks by model and provider", testModelWeightedProgress});
    tests.push_back({"stem progress accounts for shifted backup windows", testBackupWindows});
}
} // namespace silverdaw::tests
