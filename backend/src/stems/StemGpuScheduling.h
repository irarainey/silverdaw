#pragma once

#include "StemOnnxProvider.h"
#include "StemSeparator.h"

#include <algorithm>
#include <chrono>
#include <thread>
#include <utility>

namespace silverdaw::stems
{
inline int gpuPauseMs(StemGpuPace pace, double inferenceMs)
{
    if (pace == StemGpuPace::Full) return 0;
    const auto pause = pace == StemGpuPace::Moderate ? inferenceMs / 3.0 : inferenceMs;
    return static_cast<int>(std::clamp(pause, 0.0, 1000.0));
}

inline void pauseBetweenChunks(int milliseconds, const StemCancelFn& cancel)
{
    while (milliseconds > 0)
    {
        throwIfStemCancelled(cancel);
        const int slice = std::min(25, milliseconds);
        std::this_thread::sleep_for(std::chrono::milliseconds(slice));
        milliseconds -= slice;
    }
    throwIfStemCancelled(cancel);
}

inline bool canOverlapSpectralWork(const StemOnnxProvider& provider, StemGpuPace pace)
{
    if (!provider.usesGpu || pace != StemGpuPace::Full || !provider.memoryHeadroom) return false;
    const auto free = provider.memoryHeadroom();
    constexpr auto reserveMiB = 2048u;
    return free.physicalMiB >= reserveMiB && free.commitMiB >= reserveMiB && free.localMiB >= reserveMiB;
}

inline bool canKeepWarm(const StemOnnxProvider& provider, StemGpuPace pace)
{
    return pace == StemGpuPace::Full && provider.usesGpu && provider.unifiedMemory &&
           !provider.isWebGpu() && provider.canPreloadRhythm();
}

// Only the expiry worker owns the idle sessions until the next job claims them.
template <typename Sessions>
class IdleStemSessions
{
  public:
    ~IdleStemSessions() { take(); }

    void park(Sessions sessions, const StemOnnxProvider& provider)
    {
        take();
        idle = std::move(sessions);
        try
        {
            worker = std::thread([this, provider]
            {
                for (int seconds = 0; seconds < 30; ++seconds)
                {
                    if (claimed.wait(1000)) return;
                    if (!provider.canPreloadRhythm()) break;
                }
                idle.clear();
            });
        }
        catch (const std::system_error&)
        {
            idle.clear();
        }
    }

    Sessions take() noexcept
    {
        if (worker.joinable())
        {
            claimed.signal();
            worker.join();
            claimed.reset();
        }
        return std::exchange(idle, {});
    }

  private:
    juce::WaitableEvent claimed;
    std::thread worker;
    Sessions idle;
};
} // namespace silverdaw::stems
