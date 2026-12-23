#pragma once

#include <functional>
#include <juce_core/juce_core.h>
#include <onnxruntime_cxx_api.h>

namespace silverdaw::stems
{
enum class RoformerPack
{
    Vocals,
    Rhythm
};

enum class RoformerGpu { DirectML, OpenVINO };

// DirectML can retry the original file; OpenVINO must fall back to DirectML.
std::unique_ptr<Ort::Session> tryGpuRoformerSession(Ort::Env& env, const Ort::SessionOptions& options,
                                                   const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                                                   const std::function<bool()>& shouldCancel,
                                                   const juce::String& jobId);

namespace detail
{
// Only for the two verified exports.
std::string optimiseRoformerGraph(std::string_view model, RoformerPack pack, RoformerGpu gpu,
                                  const std::function<bool()>& shouldCancel = {});
} // namespace detail
} // namespace silverdaw::stems
