#include "StemGpuFallback.h"

#include <algorithm>
#include <utility>

namespace silverdaw
{

bool isUnsafeStemGpuDriver(unsigned int vendorId, unsigned int deviceId, const juce::String& driverVersion)
{
    // This Intel Arc 140T driver can fault inside igd12um64xeh.dll before ONNX can report an error.
    return vendorId == 0x8086 && deviceId == 0x7D51 && driverVersion == "32.0.101.9150";
}

bool isRecoverableGpuFaultMessage(const juce::String& message)
{
    const auto lower = message.toLowerCase();
    const bool deviceLost = lower.contains("device removed") || lower.contains("device hung") ||
                            lower.contains("device reset") || lower.contains("device lost") ||
                            lower.contains("dxgi_error_device") || lower.contains("887a00");
    const bool outOfMemory = lower.contains("8007000e") || lower.contains("e_outofmemory") ||
                             lower.contains("not enough memory") || lower.contains("out of memory");
    return deviceLost || outOfMemory;
}

double mapStemRetryPercent(double completedPercent, double retryPercent) noexcept
{
    const double base = std::clamp(completedPercent, 0.0, 100.0);
    const double retry = std::clamp(retryPercent, 0.0, 100.0);
    return base + (100.0 - base) * retry / 100.0;
}

bool StemGpuFallbackState::shouldUseGpu(bool requested) const noexcept
{
    return requested && ! quarantined;
}

bool StemGpuFallbackState::isQuarantined() const noexcept
{
    return quarantined;
}

void StemGpuFallbackState::quarantine() noexcept
{
    quarantined = true;
}

StemReadyTransaction::StemReadyTransaction(StemReadyFn publishFn) : publish(std::move(publishFn)) {}

void StemReadyTransaction::stage(const StemResultFile& stem)
{
    staged.push_back(stem);
}

void StemReadyTransaction::commit()
{
    for (const auto& stem : staged)
        publish(stem);
    staged.clear();
}

} // namespace silverdaw
