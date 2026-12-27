#include "StemAmdValidation.h"

#include "StemMetrics.h"
#include "StemOnnxSessions.h"

namespace silverdaw::stems
{
namespace
{
bool hasSignal(const Ort::Value* inputs, size_t count)
{
    for (size_t i = 0; i < count; ++i)
    {
        const auto* values = inputs[i].GetTensorData<float>();
        const auto size = inputs[i].GetTensorTypeAndShapeInfo().GetElementCount();
        if (std::any_of(values, values + size, [](float value) { return value != 0.0f; })) return true;
    }
    return false;
}

double agreementDb(Ort::Value& reference, Ort::Value& actual)
{
    const auto shape = reference.GetTensorTypeAndShapeInfo();
    if (shape.GetShape() != actual.GetTensorTypeAndShapeInfo().GetShape() ||
        shape.GetElementCount() > static_cast<size_t>(std::numeric_limits<int>::max()))
        throw Ort::Exception("AMD DirectX returned an unexpected output shape", ORT_EP_FAIL);
    const auto samples = static_cast<int>(shape.GetElementCount());
    auto* cpu = reference.GetTensorMutableData<float>();
    auto* gpu = actual.GetTensorMutableData<float>();
    if (std::equal(cpu, cpu + samples, gpu)) return kStemMetricCeilingDb;
    return sdrDb({&cpu, 1, samples}, {&gpu, 1, samples});
}
} // namespace

bool validateAmdOutput(Ort::Env& env, const StemModelPass& pass, const Ort::Value* inputs, Ort::Value* outputs,
                       const std::vector<const char*>& inputNames, const std::vector<const char*>& outputNames)
{
    if (!hasSignal(inputs, inputNames.size())) return false;
    Ort::SessionOptions options;
    configureStemOnnxProvider(options, false);
    if (pass.roformer) options.DisableMemPattern();
    const auto file = pass.file.getFullPathName();
    const auto cpu = loadCancellable(env, options, pass.shouldCancel, file.toWideCharPointer());
    Ort::RunOptions run;
    const StemCancellationWatcher watcher(pass.shouldCancel, [&] { run.SetTerminate(); });
    auto reference = cpu->Run(run, inputNames.data(), inputs, inputNames.size(), outputNames.data(), outputNames.size());
    throwIfStemCancelled(pass.shouldCancel);
    // Catch gross, finite errors (over 20% relative RMS error), not ordinary FP16 rounding.
    constexpr double minimumAgreementDb = 14.0;
    for (size_t i = 0; i < reference.size(); ++i)
    {
        const double db = agreementDb(reference[i], outputs[i]);
        log::info("stem-perf", "amd-check job=" + pass.jobId + " model=" + pass.model +
                               " output=" + juce::String(static_cast<int>(i + 1)) + " agreementDb=" + juce::String(db, 2));
        if (!(db >= minimumAgreementDb))
            throw Ort::Exception("AMD DirectX output disagreed with the CPU reference", ORT_EP_FAIL);
    }
    return true;
}
} // namespace silverdaw::stems
