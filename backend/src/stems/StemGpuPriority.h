#pragma once

#include "Log.h"
#include "StemOnnxProvider.h"
#include "WindowsMLProviders.h"

#include <windows.h>
#include <d3dkmthk.h>

namespace silverdaw::stems
{
// AMD owns its command queues. WDDM exposes a process-wide GPU priority, so
// only hold it around the serial worker's model load or inference call.
class ScopedStemGpuPriority
{
  public:
    explicit ScopedStemGpuPriority(const StemOnnxProvider& provider)
    {
        if (provider.windowsML != amdDirectX) return;
        auto* const process = GetCurrentProcess();
        D3DKMT_SCHEDULINGPRIORITYCLASS previous{};
        const auto status = D3DKMTGetProcessSchedulingPriorityClass(process, &previous);
        if (status != 0)
        {
            log::debug("stem-perf", "AMD DirectX GPU priority unavailable: " + juce::String(status));
            return;
        }
        if (previous != D3DKMT_SCHEDULINGPRIORITYCLASS_NORMAL) return;
        const auto result = D3DKMTSetProcessSchedulingPriorityClass(process, D3DKMT_SCHEDULINGPRIORITYCLASS_BELOW_NORMAL);
        changed = result == 0;
        log::debug("stem-perf", changed ? "AMD DirectX GPU priority=below-normal"
                                       : "AMD DirectX GPU priority unchanged: " + juce::String(result));
    }

    ~ScopedStemGpuPriority()
    {
        if (changed && D3DKMTSetProcessSchedulingPriorityClass(GetCurrentProcess(),
                                                                D3DKMT_SCHEDULINGPRIORITYCLASS_NORMAL) != 0)
            log::warn("stems", "Could not restore the engine's GPU priority.");
    }

  private:
    bool changed = false;
    JUCE_DECLARE_NON_COPYABLE(ScopedStemGpuPriority)
};
} // namespace silverdaw::stems
