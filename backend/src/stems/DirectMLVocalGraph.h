#pragma once

#include <juce_core/juce_core.h>
#include <onnxruntime_cxx_api.h>

namespace silverdaw::stems
{
// Returns null for other graph revisions or if the adapter rejects the conversion.
std::unique_ptr<Ort::Session> tryDirectMLVocalSession(Ort::Env& env, const Ort::SessionOptions& options,
                                                      const juce::File& file);

namespace detail
{
// Only for the verified Mel-Band export (FP32, last axis, epsilon 1e-12).
std::string lowerVocalGraphToOpset21(std::string_view model);
} // namespace detail
} // namespace silverdaw::stems
