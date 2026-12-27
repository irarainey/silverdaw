#pragma once

#include <functional>
#include <juce_core/juce_core.h>
#include <onnxruntime_cxx_api.h>
#include <optional>

namespace silverdaw::stems
{
class GpuGraphCache;
enum class RoformerPack
{
    Vocals,
    Rhythm
};

enum class RoformerGpu
{
    DirectML,
    OpenVINO,
    AMD,
    AmdLegacyRhythm,
    TensorRT,
    WebGpu
};

// Size only identifies a candidate. The session loader verifies the full graph before rewriting.
std::optional<RoformerPack> roformerPackCandidate(const juce::File& file);
juce::String modelFileSha256(const juce::File& file);

// DirectML and the optional WebGPU output projection can use the original graph.
std::unique_ptr<Ort::Session> tryGpuRoformerSession(Ort::Env& env, const Ort::SessionOptions& options,
                                                   const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                                                   const std::function<bool()>& shouldCancel,
                                                   const juce::String& jobId, GpuGraphCache* cache = nullptr);

std::string prepareGpuGraph(const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                            const std::function<bool()>& shouldCancel, const juce::String& jobId);

namespace detail
{
// Only for the two verified exports.
std::string optimiseRoformerGraph(std::string_view model, RoformerPack pack, RoformerGpu gpu,
                                  const std::function<bool()>& shouldCancel = {});
} // namespace detail
} // namespace silverdaw::stems
