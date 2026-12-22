#pragma once

#include <onnxruntime_cxx_api.h>

namespace silverdaw
{

struct StemOnnxProvider
{
    bool usesGpu = false;
    bool unifiedMemory = false;
};

StemOnnxProvider configureStemOnnxProvider(Ort::SessionOptions& options, bool useGpu);

} // namespace silverdaw
