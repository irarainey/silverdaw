#include "WindowsMLRuntime.h"

#include <appmodel.h>
#include <delayimp.h>
#include <onnxruntime_c_api.h>
#include <string>
#include <vector>

std::wstring silverdaw::stems::winml::trustedPackageDirectory(const wchar_t* family)
{
    UINT32 count = 0, length = 0;
    if (GetPackagesByPackageFamily(family, &count, nullptr, &length, nullptr) != ERROR_INSUFFICIENT_BUFFER)
        return {};
    std::vector<PWSTR> names(count);
    std::vector<wchar_t> buffer(length);
    if (GetPackagesByPackageFamily(family, &count, names.data(), &length, buffer.data()) != ERROR_SUCCESS)
        return {};

    UINT64 newest = 0;
    std::wstring directory;
    for (UINT32 i = 0; i < count; ++i)
    {
        const auto* name = names[i];
        PackageOrigin origin{};
        if (GetStagedPackageOrigin(name, &origin) != ERROR_SUCCESS ||
            (origin != PackageOrigin_Store && origin != PackageOrigin_Inbox))
            continue;
        UINT32 size = 0;
        if (PackageIdFromFullName(name, PACKAGE_INFORMATION_BASIC, &size, nullptr) != ERROR_INSUFFICIENT_BUFFER)
            continue;
        std::vector<BYTE> idBuffer(size);
        if (PackageIdFromFullName(name, PACKAGE_INFORMATION_BASIC, &size, idBuffer.data()) != ERROR_SUCCESS)
            continue;
        const auto& id = *reinterpret_cast<const PACKAGE_ID*>(idBuffer.data());
        if (id.processorArchitecture != PROCESSOR_ARCHITECTURE_AMD64 || id.version.Version <= newest)
            continue;
        UINT32 chars = 0;
        if (GetPackagePathByFullName(name, &chars, nullptr) != ERROR_INSUFFICIENT_BUFFER) continue;
        std::vector<wchar_t> path(chars);
        if (GetPackagePathByFullName(name, &chars, path.data()) != ERROR_SUCCESS) continue;
        newest = id.version.Version;
        directory = path.data();
    }
    return directory;
}

namespace
{
std::wstring bundledDirectory()
{
    // The self-contained runtime requires Windows 10 1903, independent of the exe manifest.
    using GetVersion = LONG(WINAPI*)(OSVERSIONINFOW*);
    const auto version = reinterpret_cast<GetVersion>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion"));
    OSVERSIONINFOW os{};
    os.dwOSVersionInfoSize = sizeof(os);
    if (!version || version(&os) != 0 || os.dwBuildNumber < 18362) return {};

    std::wstring path(32768, L'\0');
    const auto length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (length == 0 || length >= path.size()) return {};
    path.resize(length);
    const auto slash = path.rfind(L'\\');
    if (slash == std::wstring::npos) return {};
    return path.substr(0, slash) + L"\\winml";
}

struct Framework
{
    HMODULE runtime = nullptr;
    silverdaw::stems::winml::CatalogApi catalog;
};

Framework loadFramework(const std::wstring& directory, bool bundled)
{
    if (directory.empty()) return {};
    constexpr DWORD flags = LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32;
    auto* const runtime = LoadLibraryExW((directory + L"\\onnxruntime.dll").c_str(), nullptr, flags);
    if (!runtime) return {};
    const auto api = reinterpret_cast<decltype(&OrtGetApiBase)>(GetProcAddress(runtime, "OrtGetApiBase"));
    if (api && api()->GetApi(ORT_API_VERSION))
    {
        const silverdaw::stems::winml::CatalogApi catalog{
            LoadLibraryExW((directory + L"\\Microsoft.Windows.AI.MachineLearning.dll").c_str(), nullptr, flags)};
        // ORT delay-loads DirectML by name. Pin the matching copy before the
        // loader can pick up the legacy DLL beside the executable.
        if (catalog.available() && (!bundled || LoadLibraryExW((directory + L"\\DirectML.dll").c_str(), nullptr, flags)))
            return {runtime, catalog};
        if (catalog.module) FreeLibrary(catalog.module);
    }
    FreeLibrary(runtime);
    return {};
}

const Framework& framework()
{
    // ORT's C++ API caches its function table for the lifetime of the process.
    static const auto selected = []
    {
        const auto directory = silverdaw::stems::winml::trustedPackageDirectory(L"Microsoft.WindowsAppRuntime.2_8wekyb3d8bbwe");
        const auto installed = loadFramework(directory, false);
        return installed.runtime ? installed : loadFramework(bundledDirectory(), true);
    }();
    return selected;
}

FARPROC WINAPI selectRuntime(unsigned event, PDelayLoadInfo info)
{
    if (event != dliNotePreLoadLibrary || _stricmp(info->szDll, "onnxruntime.dll") != 0)
        return nullptr;
    return reinterpret_cast<FARPROC>(framework().runtime);
}
} // namespace

extern "C" const PfnDliHook __pfnDliNotifyHook2 = selectRuntime;

const silverdaw::stems::winml::CatalogApi& silverdaw::stems::winml::api()
{
    return framework().catalog;
}
