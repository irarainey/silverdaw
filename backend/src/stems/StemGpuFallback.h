#pragma once

#include <functional>
#include <juce_core/juce_core.h>

namespace silverdaw
{

class StemOnnxSessions;
enum class StemModelState { Loading, GpuRetry, CpuFallback, Ready };
using StemModelStateFn = std::function<void(StemModelState, const juce::String& gpuProvider)>;

bool isUnsafeStemGpuDriver(unsigned int vendorId, unsigned int deviceId, const juce::String& driverVersion);
enum class StemGpuFault { Other, DeviceLost, OutOfMemory };
StemGpuFault classifyStemGpuFault(const juce::String& message);

class StemGpuFallbackState
{
public:
    bool shouldUseGpu(bool requested, bool windowsMLCandidate = false) const noexcept;
    bool isQuarantined() const noexcept;
    void quarantine() noexcept;
    void quarantineDevice() noexcept;
    void recordFault(StemGpuFault fault) noexcept;
    bool lowMemoryMode() const noexcept
    {
        return lowMemory;
    }

private:
    bool quarantined = false;
    bool deviceLost = false;
    bool lowMemory = false;
};

} // namespace silverdaw
