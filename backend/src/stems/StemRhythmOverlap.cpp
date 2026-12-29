#include "StemRhythmOverlap.h"

#include <chrono>
#include <mutex>
#include <utility>
#include <vector>

namespace silverdaw
{
namespace
{
struct RhythmProgressEvent
{
    enum class Type
    {
        Separation,
        ModelLoad
    };

    Type type;
    double fraction = 0.0;
    StemModelState state = StemModelState::Ready;
    juce::String gpuProvider;
};

struct RhythmProgressQueue
{
    std::mutex mutex;
    std::vector<RhythmProgressEvent> events;
};
} // namespace

PendingStemVocalCleanup::PendingStemVocalCleanup(
    StemCancelFn shouldCancel, StemReadyFn onReady)
    : externalCancel(std::move(shouldCancel)), publish(std::move(onReady)),
      aborted(std::make_shared<std::atomic<bool>>(false))
{
}

PendingStemVocalCleanup::~PendingStemVocalCleanup()
{
    abort();
}

void PendingStemVocalCleanup::start(
    std::function<StemResultFile(const StemCancelFn&)> task)
{
    auto cancel = cancellation();
    future.emplace(std::async(
        std::launch::async,
        [task = std::move(task), cancel = std::move(cancel)]() mutable
        {
            return task(cancel);
        }));
}

bool PendingStemVocalCleanup::hasPending() const noexcept
{
    return future.has_value();
}

void PendingStemVocalCleanup::publishIfReady(bool wait, const std::function<void()>& drainProgress)
{
    if (! future) return;
    if (! wait &&
        future->wait_for(std::chrono::milliseconds(0)) != std::future_status::ready)
        return;

    if (drainProgress)
    {
        while (future->wait_for(std::chrono::milliseconds(100)) != std::future_status::ready)
            drainProgress();
        drainProgress();
    }
    auto resultFile = future->get();
    future.reset();
    publish(resultFile);
    for (const auto& file : deferred) publish(file);
    deferred.clear();
}

void PendingStemVocalCleanup::publishAfterVocals(const StemResultFile& file)
{
    publishIfReady(false);
    if (hasPending())
        deferred.push_back(file);
    else
        publish(file);
}

StemCancelFn PendingStemVocalCleanup::cancellation() const
{
    return [external = externalCancel, aborted = aborted]
    {
        return (external && external()) || aborted->load();
    };
}

void PendingStemVocalCleanup::abort() noexcept
{
    aborted->store(true);
}

BsRoformerRhythmStems runStemRhythmWithVocalOverlap(
    BsRoformerRhythm& separator, const StemSeparationRequest& request,
    const juce::AudioBuffer<float>& mixture, StemOnnxSessions& sessions, double overlap,
    PendingStemVocalCleanup& vocalCleanup,
    const StemRhythmOverlapCallbacks& callbacks)
{
    const auto runRhythm = [&](const std::function<void(double)>& onProgress,
                               const StemModelStateFn& onModelState)
    {
        return separator.separate(request.rhythmModelFile, mixture, sessions, overlap, onProgress,
                                  callbacks.shouldCancel, onModelState, request.jobId,
                                  {request.selects("drums") || request.selects("other"),
                                   request.selects("bass") || request.selects("other")});
    };

    if (! vocalCleanup.hasPending())
        return runRhythm(callbacks.onProgress, callbacks.onModelState);

    const auto progressQueue = std::make_shared<RhythmProgressQueue>();
    auto rhythmFuture = std::async(
        std::launch::async,
        [&, progressQueue]
        {
            return runRhythm(
                [progressQueue](double fraction)
                {
                    const std::scoped_lock lock(progressQueue->mutex);
                    progressQueue->events.push_back(
                        {RhythmProgressEvent::Type::Separation, fraction});
                },
                [progressQueue](StemModelState state, const juce::String& gpuProvider)
                {
                    const std::scoped_lock lock(progressQueue->mutex);
                    progressQueue->events.push_back(
                        {RhythmProgressEvent::Type::ModelLoad, 0.0, state, gpuProvider});
                });
        });

    const auto drainProgress = [&]
    {
        callbacks.drainVocalProgress();
        std::vector<RhythmProgressEvent> ready;
        {
            const std::scoped_lock lock(progressQueue->mutex);
            ready.swap(progressQueue->events);
        }
        for (const auto& event : ready)
        {
            if (event.type == RhythmProgressEvent::Type::Separation)
                callbacks.onProgress(event.fraction);
            else
                callbacks.onModelState(event.state, event.gpuProvider);
        }
    };

    try
    {
        while (rhythmFuture.wait_for(std::chrono::milliseconds(25)) !=
               std::future_status::ready)
        {
            drainProgress();
            vocalCleanup.publishIfReady(false);
        }
        drainProgress();
        auto result = rhythmFuture.get();
        vocalCleanup.publishIfReady(false, callbacks.drainVocalProgress);
        return result;
    }
    catch (...)
    {
        vocalCleanup.abort();
        throw;
    }
}

} // namespace silverdaw
