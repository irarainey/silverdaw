#pragma once

#include "GpuRoformerGraph.h"
#include "StemModelStamp.h"

#include <atomic>
#include <future>

namespace silverdaw::stems
{
// The session owner alone touches entries. The staging worker only returns verified bytes.
class GpuGraphCache
{
  public:
    using Graph = std::shared_ptr<const std::string>;
    ~GpuGraphCache();
    void stageRhythm(const juce::File& file, RoformerGpu gpu, const juce::String& jobId);
    Graph get(const juce::File& file, RoformerPack pack, RoformerGpu gpu,
              const std::function<bool()>& shouldCancel, const juce::String& jobId);
    void cancelStage() noexcept;
    void invalidate(RoformerPack pack) noexcept;

  private:
    struct Entry
    {
        StemModelStamp stamp;
        RoformerGpu gpu{};
        Graph graph;
    };
    Entry vocal, rhythm;
    std::atomic<bool> stop{false};
    std::future<std::string> staging;
};
} // namespace silverdaw::stems
