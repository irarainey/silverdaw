#pragma once

#include <functional>
#include <juce_core/juce_core.h>
#include <optional>
#include <vector>

namespace silverdaw::stems
{
struct WindowsMLProvider
{
    juce::String name;
    juce::String library;
    bool installed = false;
    juce::String family;
};

std::optional<WindowsMLProvider> selectWindowsMLProvider(const std::vector<WindowsMLProvider>& providers);
std::optional<WindowsMLProvider> findWindowsMLProvider();
std::optional<WindowsMLProvider> activateInstalledWindowsMLProvider();
bool installWindowsMLProvider(const juce::String& requested, const std::function<bool()>& cancelled);
unsigned windowsMLGeneration() noexcept;
} // namespace silverdaw::stems
