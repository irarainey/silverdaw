#pragma once

#include "Log.h"
#include "RoformerPerformance.h"
#include "StemSeparator.h"

#include <future>

namespace silverdaw
{
// The GPU owns one slot. A single CPU task consumes the previous result, then
// reuses that slot for the next input. Only the caller touches ONNX or reports progress.
template <typename Slot, typename Prepare, typename Infer, typename Synthesize, typename... SlotArgs>
void runRoformerChunks(const std::vector<int>& starts, bool pipeline, RoformerPerformance& performance,
                       const StemCancelFn& cancel, const std::function<void(double)>& progress,
                       Prepare prepare, Infer infer, Synthesize synthesize, SlotArgs... slotArgs)
{
    if (starts.empty()) return;
    throwIfStemCancelled(cancel);
    Slot first{slotArgs...};
    std::unique_ptr<Slot> second;
    if (pipeline && starts.size() > 1)
    {
        try { second = std::make_unique<Slot>(slotArgs...); }
        catch (const std::bad_alloc&) { log::warn("stems", "Not enough memory for parallel spectral work."); }
    }
    auto* current = &first;
    auto* adjacent = second.get();
    if (second) prepare(*current, starts.front());
    for (size_t i = 0; i < starts.size(); ++i)
    {
        throwIfStemCancelled(cancel);
        if (!second)
        {
            prepare(first, starts[i]);
            performance.inferenceMs += infer(first, static_cast<int>(i + 1));
            synthesize(first, starts[i]);
        }
        else
        {
            const auto host = [&]
            {
                if (i > 0) synthesize(*adjacent, starts[i - 1]);
                if (i + 1 < starts.size()) prepare(*adjacent, starts[i + 1]);
            };
            const auto before = performance.hostMs();
            std::future<void> pending;
            try { pending = std::async(std::launch::async, host); }
            catch (const std::system_error&) { host(); }
            const auto inference = infer(*current, static_cast<int>(i + 1));
            performance.inferenceMs += inference;
            if (pending.valid())
            {
                pending.get();
                performance.overlappedMs += std::min(inference, performance.hostMs() - before);
            }
            if (i + 1 == starts.size()) synthesize(*current, starts[i]);
            std::swap(current, adjacent);
        }
        ++performance.chunks;
        if (progress) progress(static_cast<double>(performance.chunks) / static_cast<double>(starts.size()));
    }
}
} // namespace silverdaw
