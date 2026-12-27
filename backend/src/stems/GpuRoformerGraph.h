#pragma once

#include <functional>
#include <juce_core/juce_core.h>
#include <onnxruntime_cxx_api.h>
#include <optional>

namespace silverdaw::stems
{
class GpuGraphCache;
inline constexpr int compactRhythmBytes = 170'385'471;
enum class RoformerPack
{
    Vocals,
    Rhythm
};

enum class RoformerGpu
{
    DirectML,
    Hip,
    OpenVINO,
    TensorRT
};

// Size only identifies a candidate. The session loader verifies the full graph before rewriting.
std::optional<RoformerPack> roformerPackCandidate(const juce::File& file);

// DirectML can use the original graph if conversion is unavailable.
std::unique_ptr<Ort::Session> tryGpuRoformerSession(Ort::Env& env, const Ort::SessionOptions& options,
                                                   const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                                                   const std::function<bool()>& shouldCancel,
                                                   const juce::String& jobId, GpuGraphCache* cache = nullptr);

std::string prepareGpuGraph(const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                            const std::function<bool()>& shouldCancel, const juce::String& jobId);

namespace detail
{
// Only for verified exports.
std::string optimiseRoformerGraph(std::string_view model, RoformerPack pack, RoformerGpu gpu,
                                  const std::function<bool()>& shouldCancel = {});
} // namespace detail
} // namespace silverdaw::stems
