#include "StemGpuFallback.h"

namespace silverdaw
{

bool isUnsafeStemGpuDriver(unsigned int vendorId, unsigned int deviceId, const juce::String& driverVersion)
{
    // This Intel Arc 140T driver can fault inside igd12um64xeh.dll before ONNX can report an error.
    return vendorId == 0x8086 && deviceId == 0x7D51 && driverVersion == "32.0.101.9150";
}

StemGpuFault classifyStemGpuFault(const juce::String& message)
{
    const auto lower = message.toLowerCase();
    const bool deviceLost = lower.contains("device removed") || lower.contains("device hung") ||
                            lower.contains("device reset") || lower.contains("device lost") ||
                            lower.contains("devicelost") || lower.contains("device was lost") ||
                            lower.contains("device is lost") || lower.contains("device has been lost") ||
                            lower.contains("dxgi_error_device") || lower.contains("887a0005") ||
                            lower.contains("887a0006") || lower.contains("887a0007") || lower.contains("887a0020");
    if (deviceLost) return StemGpuFault::DeviceLost;
    const bool outOfMemory = lower.contains("8007000e") || lower.contains("e_outofmemory") ||
                             lower.contains("not enough memory") || lower.contains("out of memory");
    return outOfMemory ? StemGpuFault::OutOfMemory : StemGpuFault::Other;
}

bool StemGpuFallbackState::shouldUseGpu(bool requested, bool windowsMLCandidate) const noexcept
{
    return requested && !deviceLost && (windowsMLCandidate || !quarantined);
}

bool StemGpuFallbackState::isQuarantined() const noexcept
{
    return quarantined;
}

void StemGpuFallbackState::quarantine() noexcept
{
    quarantined = true;
}

void StemGpuFallbackState::quarantineDevice() noexcept
{
    // WebGPU can expose a generic adapter. Another provider could reopen the same device.
    deviceLost = true;
    quarantine();
}

void StemGpuFallbackState::recordFault(StemGpuFault fault) noexcept
{
    if (fault == StemGpuFault::DeviceLost)
        quarantineDevice();
    else if (fault == StemGpuFault::OutOfMemory && lowMemory)
        quarantine();
    else if (fault == StemGpuFault::OutOfMemory)
        lowMemory = true;
}

} // namespace silverdaw
