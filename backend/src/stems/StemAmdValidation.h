#pragma once

#include <onnxruntime_cxx_api.h>
#include <vector>

namespace silverdaw
{
struct StemModelPass;

namespace stems
{
// False defers the check past leading silence. A mismatch triggers the normal Windows ML retry.
bool validateAmdOutput(Ort::Env& env, const StemModelPass& pass, const Ort::Value* inputs, Ort::Value* outputs,
                       const std::vector<const char*>& inputNames, const std::vector<const char*>& outputNames);
}
} // namespace silverdaw
