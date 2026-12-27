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
    unsigned vendor;
};

inline constexpr auto nvidiaProvider = "NvTensorRtRtxExecutionProvider";
inline constexpr auto intelProvider = "OpenVINOExecutionProvider";
inline constexpr auto amdProvider = "AMDGPUExecutionProvider";
inline constexpr auto amdDirectX = "amd-directx";
inline constexpr std::array gpuProviders{GpuProviderSpec{nvidiaProvider, 0x10de},
                                         GpuProviderSpec{amdProvider, 0x1002},
                                         GpuProviderSpec{intelProvider, 0x8086}};

// Profiles are selectable for inference, never separate catalogue or install targets.
inline juce::String windowsMLPackage(const juce::String& choice)
{
    return choice == amdDirectX ? juce::String(amdProvider) : choice;
}

inline const GpuProviderSpec* windowsMLGpuSpec(const juce::String& name)
{
    for (const auto& candidate : gpuProviders)
        if (name == candidate.name) return &candidate;
    return nullptr;
}

struct WindowsMLAdapter
{
    unsigned vendor;
    unsigned device;
    juce::String description;
};

struct WindowsMLProvider
{
    juce::String name;
    juce::String library;
    bool installed = false;
    juce::String family;
    juce::String version;
    juce::String catalogName;
    WindowsMLAdapter adapter{};
};

struct WindowsMLProviderList
{
    std::vector<WindowsMLProvider> rows;
    juce::String preferredProvider;
    juce::String preferredAdapterName;
    bool discoveryIncomplete = false;
    std::optional<WindowsMLProvider> select(const juce::String& requested) const;
};

juce::String canonicalProviderName(const juce::String& name);
WindowsMLProviderList matchWindowsMLProviders(const std::vector<WindowsMLProvider>& providers,
                                             const std::vector<WindowsMLAdapter>& adapters);
std::vector<WindowsMLProvider> orderWindowsMLProviders(const std::vector<WindowsMLProvider>& providers);
std::optional<WindowsMLProviderList> findWindowsMLProviders();
std::optional<WindowsMLProvider> activateInstalledWindowsMLProvider(const juce::String& requested);
bool installWindowsMLProvider(const juce::String& requested, const std::function<bool()>& cancelled);
unsigned windowsMLGeneration() noexcept;
} // namespace silverdaw::stems
