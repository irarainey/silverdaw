#include "WindowsMLRuntime.h"

#include <appmodel.h>
#include <delayimp.h>
#include <onnxruntime_c_api.h>
#include <string>
#include <vector>

namespace
{
std::wstring frameworkDirectory()
{
    constexpr auto family = L"Microsoft.WindowsAppRuntime.2_8wekyb3d8bbwe";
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

struct Framework
{
    HMODULE runtime = nullptr;
    HMODULE catalog = nullptr;
};

Framework loadFramework()
{
    const auto directory = frameworkDirectory();
    if (directory.empty()) return {};
    constexpr DWORD flags = LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32;
    auto* const runtime = LoadLibraryExW((directory + L"\\onnxruntime.dll").c_str(), nullptr, flags);
    if (!runtime) return {};
    const auto api = reinterpret_cast<decltype(&OrtGetApiBase)>(GetProcAddress(runtime, "OrtGetApiBase"));
    if (api && api()->GetApi(ORT_API_VERSION))
    {
        auto* const catalog = LoadLibraryExW((directory + L"\\Microsoft.Windows.AI.MachineLearning.dll").c_str(),
                                            nullptr, flags);
        if (catalog && GetProcAddress(catalog, "WinMLEpCatalogCreate"))
            return {runtime, catalog};
        if (catalog) FreeLibrary(catalog);
    }
    FreeLibrary(runtime);
    return {};
}

const Framework& framework()
{
    // ORT's C++ API caches its function table for the lifetime of the process.
    static const auto selected = loadFramework();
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

HMODULE silverdaw::stems::windowsMLCatalogModule()
{
    return framework().catalog;
}
