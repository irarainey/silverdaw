#include "StemSeparationEngine.h"

#include <algorithm>
#include <chrono>
#include <exception>
#include <map>
#include <new>
#include <optional>
#include <string>
#include <utility>

#include "Log.h"
#include "PendingStemAudio.h"
#include "StemBroadcast.h"
#include "StemJobWatchdog.h"
#include "StemProgressCoalescer.h"
#include "StemStepTimer.h"

namespace silverdaw
{
namespace
{
class StemPerformanceTrace
{
  public:
    explicit StemPerformanceTrace(const StemSeparationRequest& request)
        : jobId(request.jobId),
          requested(static_cast<int>(request.stems.empty() ? kStemNames.size() : request.stems.size()))
    {
        log::info("stem-perf", "start job=" + jobId + " requested=" + juce::String(requested));
    }

    void recordProgress(const StemProgress& progress, bool emitted)
    {
        ++progressUpdates;
        if (!emitted && completed == progress.completedChunks && total == progress.chunks.total) return;
        const auto now = Clock::now();
        const auto elapsed = elapsedMs(now);
        const juce::String stage = progress.stage;
        const juce::String detail = progress.detail;
        const auto phase = detail.isNotEmpty() ? stage + "/" + detail : stage;
        if (phase != currentPhase || completed != progress.completedChunks || total != progress.chunks.total)
        {
            accountPhase(now);
            currentPhase = phase;
            completed = progress.completedChunks;
            total = progress.chunks.total;
            phaseStarted = now;
            log::info("stem-perf", "progress job=" + jobId + " phase=" + phase + counts() +
                          " percent=" + juce::String(progress.percent, 1) +
                          " elapsedMs=" + juce::String(elapsed, 1));
        }
        if (!emitted) return;
        ++progressMessages;
        const auto bucket = static_cast<int>(elapsed / kBurstWindowMs);
        if (bucket != currentBurstBucket)
        {
            currentBurstBucket = bucket;
            currentBurstCount = 0;
        }
        maxProgressBurst = std::max(maxProgressBurst, ++currentBurstCount);
    }

    void recordPartial(const juce::String& stem)
    {
        ++partials;
        const auto elapsed = juce::String(elapsedMs(Clock::now()), 1);
        partialTimings.add(stem + "@" + elapsed);
        log::info("stem-perf", "partial job=" + jobId + " stem=" + stem + counts() +
                      " elapsedMs=" + elapsed);
    }

    void complete(const juce::String& outcome)
    {
        const auto now = Clock::now();
        accountPhase(now);

        juce::StringArray phases;
        for (const auto& [phase, duration] : phaseDurations)
            phases.add(juce::String(phase) + ":" + juce::String(duration, 1));

        silverdaw::log::info(
            "stem-perf",
            "summary job=" + jobId + " outcome=" + outcome + counts() +
                " totalMs=" + juce::String(elapsedMs(now), 1) +
                " progressUpdates=" + juce::String(progressUpdates) +
                " progressMessages=" + juce::String(progressMessages) +
                " maxProgressPer100ms=" + juce::String(maxProgressBurst) +
                " partialAtMs=" + partialTimings.joinIntoString(",") +
                " phaseMs=" + phases.joinIntoString(","));
    }

  private:
    using Clock = std::chrono::steady_clock;
    static constexpr double kBurstWindowMs = 100.0;

    juce::String counts() const
    {
        return " chunks=" + juce::String(completed) + "/" + juce::String(total) +
               " partials=" + juce::String(partials) + " requested=" + juce::String(requested);
    }

    double elapsedMs(Clock::time_point time) const
    {
        return std::chrono::duration<double, std::milli>(time - started).count();
    }

    void accountPhase(Clock::time_point now)
    {
        if (currentPhase.isNotEmpty())
        {
            const auto duration =
                std::chrono::duration<double, std::milli>(now - phaseStarted).count();
            phaseDurations[currentPhase.toStdString()] += duration;
        }
    }

    juce::String jobId;
    int requested;
    int completed = 0;
    int total = 0;
    const Clock::time_point started = Clock::now();
    Clock::time_point phaseStarted = started;
    juce::String currentPhase;
    std::map<std::string, double> phaseDurations;
    juce::StringArray partialTimings;
    int progressUpdates = 0;
    int progressMessages = 0;
    int partials = 0;
    int currentBurstBucket = -1;
    int currentBurstCount = 0;
    int maxProgressBurst = 0;
};
} // namespace

const char* stemFailureCodeToString(StemFailureCode code) noexcept
{
    switch (code)
    {
        case StemFailureCode::Cancelled: return "cancelled";
        case StemFailureCode::Model:     return "model";
        case StemFailureCode::Decode:    return "decode";
        case StemFailureCode::Inference: return "inference";
        case StemFailureCode::Io:        return "io";
        case StemFailureCode::Invalid:   return "invalid";
    }
    return "invalid";
}

struct StemSeparator::PreloadSelection
{
    StemSeparationRequest selected;
    bool claimed = false;
    bool abandoned = false;

    bool needed(const StemSeparationRequest& picker, StemPreloadModel model) const
    {
        if (abandoned || selected.useGpu != picker.useGpu ||
            (selected.useGpu && (selected.gpuProvider != picker.gpuProvider || selected.gpuPace != picker.gpuPace)))
            return false;
        if (model == StemPreloadModel::Rhythm)
            return selected.requestsRhythmPack() && selected.rhythmModelFile == picker.rhythmModelFile;
        if (model == StemPreloadModel::Vocals)
            return selected.requestsVocalPack() && selected.roformerModelFile == picker.roformerModelFile;
        return selected.useBackupModel && picker.useBackupModel && selected.modelDir == picker.modelDir &&
               selected.firstStem() == picker.firstStem();
    }
};

void StemSeparator::preloadAsync(StemSeparationRequest request, juce::ThreadPool& pool)
{
    const std::scoped_lock guard(selectionMutex);
    if (!pickerSelection || pickerSelection->selected.jobId != request.jobId)
    {
        if (pickerSelection) pickerSelection->abandoned = true;
        pickerSelection = std::make_shared<PreloadSelection>();
    }
    pickerSelection->selected = std::move(request);
    schedulePreload(pool);
}

void StemSeparator::cancelPreload(const juce::String& jobId, juce::ThreadPool& pool)
{
    const std::scoped_lock guard(selectionMutex);
    if (!pickerSelection || jobId.isEmpty() || jobId != pickerSelection->selected.jobId) return;
    pickerSelection->abandoned = true;
    pickerSelection.reset();
    schedulePreload(pool);
}

// Called under selectionMutex. Coalesce changes while a driver call cannot be interrupted.
void StemSeparator::schedulePreload(juce::ThreadPool& pool)
{
    preloadPending = true;
    if (preloadScheduled) return;
    preloadScheduled = true;
    pool.addJob([this] { runPreloadWorker(); });
}

void StemSeparator::runPreloadWorker()
{
    std::unique_lock sessions(preloadMutex);
    const auto* job = juce::ThreadPoolJob::getCurrentThreadPoolJob();
    for (;;)
    {
        std::shared_ptr<PreloadSelection> selection;
        StemSeparationRequest request;
        {
            const std::scoped_lock guard(selectionMutex);
            if (!preloadPending)
            {
                preloadScheduled = false;
                sessions.unlock();
                return;
            }
            preloadPending = false;
            selection = pickerSelection;
            if (selection) request = selection->selected;
        }
        if (!selection)
        {
            releasePreloadedModels();
            continue;
        }
        const auto stop = [&](StemPreloadModel model)
        {
            if (job && job->shouldExit()) return true;
            const std::scoped_lock guard(selectionMutex);
            if (model == StemPreloadModel::Next) return selection->claimed || selection->abandoned || preloadPending;
            return !selection->needed(request, model);
        };
        if (stop(StemPreloadModel::Next)) continue;
        const StemStepTimer timer(request.jobId, "preload", "gpu=" + juce::String(static_cast<int>(request.useGpu)));
        const auto failed = [&](const std::exception& error)
        {
            releasePreloadedModels();
            timer.finish("outcome=failed");
            log::warn("stems", "Preload failed; will load on demand job=" + request.jobId + " error=" + error.what());
        };
        try
        {
            const int count = preloadModels(request, stop);
            timer.finish("models=" + juce::String(count));
        }
        catch (const StemSeparationError& error)
        {
            if (error.code == StemFailureCode::Cancelled)
            {
                // Keep earlier successful loads for the job claiming this picker.
                timer.finish("outcome=cancelled");
            }
            else failed(error);
        }
        catch (const std::exception& error)
        {
            failed(error);
        }
        bool abandoned;
        {
            const std::scoped_lock guard(selectionMutex);
            abandoned = selection->abandoned;
        }
        if (abandoned) releasePreloadedModels();
    }
}

void StemSeparator::invalidateModelAsync(const juce::String& kind, juce::ThreadPool& pool)
{
    pool.addJob([this, kind]
    {
        const std::scoped_lock lock(preloadMutex);
        invalidateModel(kind);
    });
}

void StemSeparator::claimPreload(const StemSeparationRequest& request)
{
    const std::scoped_lock lock(selectionMutex);
    preloadPending = false;
    claimedSelection = std::move(pickerSelection);
    if (auto& selection = claimedSelection)
    {
        selection->selected = request;
        selection->claimed = true;
    }
}

std::unique_lock<std::timed_mutex> StemSeparator::waitForPreload(const StemProgressFn& report,
                                                               const StemCancelFn& shouldCancel)
{
    const auto selection = std::move(claimedSelection);
    std::unique_lock lock(preloadMutex, std::try_to_lock);
    if (lock.owns_lock()) return lock;
    if (report)
    {
        const auto model = loadingModel.load();
        const char* detail = "preload";
        if (selection)
        {
            const auto& job = selection->selected;
            const bool rhythm = job.requestsRhythmPack();
            if (model == StemPreloadModel::Rhythm && rhythm) detail = "preload-rhythm";
            if (model == StemPreloadModel::Vocals && rhythm && !job.selects("vocals")) detail = "vocal-removal";
            if ((model == StemPreloadModel::Vocals || model == StemPreloadModel::Backup) && job.selects("vocals"))
                detail = "preload-vocals";
        }
        report({"load-model", 0.0, detail});
    }
    while (!lock.try_lock_for(std::chrono::milliseconds(50)))
    {
        if (!shouldCancel || !shouldCancel()) continue;
        if (selection)
        {
            const std::scoped_lock guard(selectionMutex);
            selection->abandoned = true;
            if (preloadScheduled) preloadPending = true;
        }
        if (lock.try_lock()) releasePreloadedModels();
        throw StemSeparationError(StemFailureCode::Cancelled, "Cancelled");
    }
    return lock;
}

void runStemSeparationJob(StemSeparationRequest request, StemSeparator& separator, BridgeServer& bridge,
                          const DecodedCache& decodedCache, std::atomic<bool>& cancelFlag, std::atomic<bool>& busyFlag)
{
    const auto jobId = request.jobId;
    const auto clipId = request.clipId;
    const auto sourceName = request.sourceName;
    StemPerformanceTrace performance(request);
    StemProgressCoalescer progressCoalescer;
    juce::String outcome{"unknown"};

    // ONNX and cleanup may check cancellation from a different thread.
    const auto* poolJob = juce::ThreadPoolJob::getCurrentThreadPoolJob();
    const StemCancelFn shouldCancel = [&cancelFlag, poolJob]
    {
        return cancelFlag.load() || (poolJob != nullptr && poolJob->shouldExit());
    };

    // Release the single-slot busy flag on EVERY exit path — even if broadcasting or
    // logging a failure throws — so a stem failure can never wedge the engine into a
    // permanent "a separation is already in progress" state.
    struct BusyReset
    {
        std::atomic<bool>& flag;
        ~BusyReset() { flag.store(false); }
    } busyReset{busyFlag};
    const juce::ScopeGuard removeEmptyOutput{[&]
    {
        // Non-recursive deletion leaves partial results and any other files intact.
        if (outcome != "ready" && request.outputDir.isDirectory()) request.outputDir.deleteFile();
    }};
    struct PerformanceCompletion
    {
        StemPerformanceTrace& performance;
        juce::String& outcome;
        ~PerformanceCompletion() { performance.complete(outcome); }
    } performanceCompletion{performance, outcome};

    bool stalled = false;
    try
    {
        StemJobWatchdog watchdog(cancelFlag, [&](StemFailureCode code, const juce::String& message)
        {
            stalled = true;
            if (code == StemFailureCode::Cancelled)
                outcome = "cancelled";
            else
                outcome = code == StemFailureCode::Inference ? "inference-timeout" : "load-timeout";
            log::error("stems", "STEM_FAILED job=" + jobId + " outcome=" + outcome + " awaiting worker shutdown");
            stem_bridge::broadcastFailed(bridge, jobId, clipId, code, message);
        });
        const StemProgressFn onProgress = [&](const StemProgress& progress)
        {
            const auto guard = watchdog.beforeUpdate(&progress);
            const bool emit = progressCoalescer.shouldEmit(progress.stage, progress.percent, progress.detail);
            performance.recordProgress(progress, emit);
            if (emit) stem_bridge::broadcastProgress(bridge, jobId, clipId, progress);
        };
        const StemReadyFn onStemReady = [&](const StemResultFile& stem)
        {
            const auto guard = watchdog.beforeUpdate();
            performance.recordPartial(stem.stem);
            stem_bridge::broadcastPartial(bridge, jobId, clipId, sourceName, stem, request.attribution);
        };
        const StemProgress reading{"prepare", 0.0, request.sourceFile.hasFileExtension("mp3") ? "mp3" : ""};
        std::optional<PendingStemAudio> audio;
        if (request.useGpu)
        {
            onProgress(reading);
            audio.emplace(request, decodedCache, shouldCancel);
        }
        const auto preload = separator.acquirePreload(onProgress, shouldCancel);
        if (!audio)
        {
            onProgress(reading);
            request.sourceFile = resolveStemAudio(request, decodedCache, shouldCancel);
        }
        auto result = separator.separate(request, onProgress, onStemReady, shouldCancel,
                                         {&watchdog, audio ? &*audio : nullptr});
        if (!watchdog.finish()) return;
        throwIfStemCancelled(shouldCancel);
        stem_bridge::broadcastReady(bridge, jobId, clipId, sourceName, result.stems, request.attribution);
        outcome = "ready";
        silverdaw::log::info("stems", "STEM_READY job=" + jobId + " clip=" + clipId +
                                          " stems=" + juce::String(static_cast<int>(result.stems.size())));
    }
    catch (const StemSeparationError& e)
    {
        if (stalled) return;
        outcome = stemFailureCodeToString(e.code);
        stem_bridge::broadcastFailed(bridge, jobId, clipId, e.code, juce::String(e.what()));
        // Cancellation is a normal user action, not a failure — log it quietly. Every other
        // failure is logged at ERROR so it reaches stderr → the always-on diagnostics log,
        // making it visible even when the user hasn't enabled verbose logging.
        if (e.code == StemFailureCode::Cancelled)
            silverdaw::log::info("stems", "STEM cancelled job=" + jobId);
        else
            silverdaw::log::error("stems",
                                  "STEM_FAILED job=" + jobId + " code=" +
                                      juce::String(stemFailureCodeToString(e.code)) + " error=" + e.what());
    }
    catch (const std::bad_alloc&)
    {
        if (stalled) return;
        outcome = "out-of-memory";
        // Out of memory — by far the most likely cause of an intermittent failure on a
        // long song / low-RAM machine. Give the user an actionable message instead of a
        // raw "bad allocation", and log it distinctly so support can spot the pattern.
        const juce::String msg =
            "Ran out of memory during stem separation. Try a shorter clip, the Fast quality "
            "preset, or separating fewer stems at once.";
        stem_bridge::broadcastFailed(bridge, jobId, clipId, StemFailureCode::Inference, msg);
        silverdaw::log::error("stems", "STEM_FAILED job=" + jobId + " out-of-memory (bad_alloc)");
    }
    catch (const std::exception& e)
    {
        if (stalled) return;
        outcome = "unexpected";
        stem_bridge::broadcastFailed(bridge, jobId, clipId, StemFailureCode::Inference,
                                     juce::String(e.what()));
        silverdaw::log::error("stems", "STEM_FAILED job=" + jobId + " unexpected error=" + e.what());
    }
    catch (...)
    {
        if (stalled) return;
        outcome = "unknown-error";
        // A non-std throw would otherwise escape the worker and terminate the whole
        // backend process (a far worse outcome than a clean failure toast).
        stem_bridge::broadcastFailed(bridge, jobId, clipId, StemFailureCode::Inference,
                                     "Unknown fatal error during stem separation.");
        silverdaw::log::error("stems", "STEM_FAILED job=" + jobId + " unknown non-standard exception");
    }
}

void runStemSeparationAsync(StemSeparationRequest request,
                            StemSeparator& separator,
                            juce::ThreadPool& pool,
                            BridgeServer& bridge,
                            const DecodedCache& decodedCache,
                            std::atomic<bool>& cancelFlag,
                            std::atomic<bool>& busyFlag)
{
    busyFlag.store(true);
    cancelFlag.store(false);
    separator.claimPreload(request);

    pool.addJob([request = std::move(request), &separator, &bridge, &decodedCache, &cancelFlag, &busyFlag]() mutable
                { runStemSeparationJob(std::move(request), separator, bridge, decodedCache, cancelFlag, busyFlag); });
}

} // namespace silverdaw
