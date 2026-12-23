#pragma once

#include <atomic>
#include <future>
#include <functional>
#include <memory>
#include <optional>
#include <vector>

#include "BsRoformerRhythm.h"
#include "StemSeparator.h"

namespace silverdaw
{

struct StemRhythmOverlapCallbacks
{
    std::function<void(double)> onProgress;
    StemModelStateFn onModelState;
    StemCancelFn shouldCancel;
    std::function<void()> drainVocalProgress;
};

class PendingStemVocalCleanup
{
public:
    PendingStemVocalCleanup(StemCancelFn shouldCancel, StemReadyFn onReady);
    ~PendingStemVocalCleanup();

    void start(std::function<StemResultFile(const StemCancelFn&)> task);
    bool hasPending() const noexcept;
    void publishIfReady(bool wait, const std::function<void()>& drainProgress = {});
    void publishAfterVocals(const StemResultFile& file);
    StemCancelFn cancellation() const;
    void abort() noexcept;

private:
    StemCancelFn externalCancel;
    StemReadyFn publish;
    std::shared_ptr<std::atomic<bool>> aborted;
    std::vector<StemResultFile> deferred;
    std::optional<std::future<StemResultFile>> future;
};

BsRoformerRhythmStems runStemRhythmWithVocalOverlap(
    BsRoformerRhythm& separator, const StemSeparationRequest& request,
    const juce::AudioBuffer<float>& mixture, StemOnnxSessions& sessions, double overlap,
    PendingStemVocalCleanup& vocalCleanup,
    const StemRhythmOverlapCallbacks& callbacks);

} // namespace silverdaw
