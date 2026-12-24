#pragma once

#include <array>
#include <functional>
#include <juce_core/juce_core.h>
#include <optional>
#include <vector>

namespace silverdaw::stems
{
struct GpuProviderSpec
{
    const char* name;
    std::optional<unsigned> vendor;
};

inline constexpr auto amdProvider = "AMDGPUExecutionProvider";
inline constexpr auto webGpuProvider = "WebGpuExecutionProvider";
inline constexpr std::array gpuProviders{GpuProviderSpec{"NvTensorRtRtxExecutionProvider", 0x10de},
                                         GpuProviderSpec{amdProvider, 0x1002},
                                         GpuProviderSpec{"OpenVINOExecutionProvider", 0x8086},
                                         GpuProviderSpec{webGpuProvider, std::nullopt}};

inline const GpuProviderSpec* windowsMLGpuSpec(const juce::String& name)
{
    for (const auto& candidate : gpuProviders)
        if (name == candidate.name) return &candidate;
    return nullptr;
}

struct WindowsMLProvider
{
    juce::String name;
    juce::String library;
    bool installed = false;
    juce::String family;
    juce::String version;
};

std::vector<WindowsMLProvider> orderWindowsMLProviders(const std::vector<WindowsMLProvider>& providers);
std::optional<WindowsMLProvider> selectWindowsMLProvider(const std::vector<WindowsMLProvider>& providers,
                                                       const juce::String& requested);
std::optional<std::vector<WindowsMLProvider>> findWindowsMLProviders();
std::optional<WindowsMLProvider> activateInstalledWindowsMLProvider(const juce::String& requested);
bool installWindowsMLProvider(const juce::String& requested, const std::function<bool()>& cancelled);
unsigned windowsMLGeneration() noexcept;
} // namespace silverdaw::stems
