#pragma once

#include <windows.h>
#include <WinMLEpCatalog.h>
#include <string>

namespace silverdaw::stems::winml
{
struct CatalogApi
{
    const HMODULE module = nullptr;
    template <typename T>
    T resolve(const char* name) const
    {
        return module ? reinterpret_cast<T>(GetProcAddress(module, name)) : nullptr;
    }

    const decltype(&WinMLEpCatalogCreate) create = resolve<decltype(create)>("WinMLEpCatalogCreate");
    const decltype(&WinMLEpCatalogRelease) release = resolve<decltype(release)>("WinMLEpCatalogRelease");
    const decltype(&WinMLEpCatalogEnumProviders) enumerate = resolve<decltype(enumerate)>("WinMLEpCatalogEnumProviders");
    const decltype(&WinMLEpCatalogFindProvider) find = resolve<decltype(find)>("WinMLEpCatalogFindProvider");
    const decltype(&WinMLEpGetReadyState) state = resolve<decltype(state)>("WinMLEpGetReadyState");
    const decltype(&WinMLEpGetVersionSize) versionSize = resolve<decltype(versionSize)>("WinMLEpGetVersionSize");
    const decltype(&WinMLEpGetVersion) version = resolve<decltype(version)>("WinMLEpGetVersion");
    const decltype(&WinMLEpEnsureReady) activate = resolve<decltype(activate)>("WinMLEpEnsureReady");
    const decltype(&WinMLEpEnsureReadyAsync) install = resolve<decltype(install)>("WinMLEpEnsureReadyAsync");
    const decltype(&WinMLAsyncGetStatus) status = resolve<decltype(status)>("WinMLAsyncGetStatus");
    const decltype(&WinMLAsyncCancel) cancel = resolve<decltype(cancel)>("WinMLAsyncCancel");
    const decltype(&WinMLAsyncClose) close = resolve<decltype(close)>("WinMLAsyncClose");
    const decltype(&WinMLEpGetLibraryPathSize) pathSize = resolve<decltype(pathSize)>("WinMLEpGetLibraryPathSize");
    const decltype(&WinMLEpGetLibraryPath) path = resolve<decltype(path)>("WinMLEpGetLibraryPath");

    bool available() const
    {
        return create && release && enumerate && find && state && activate && install && status && cancel && close &&
               pathSize && path;
    }
};

const CatalogApi& api();
std::wstring trustedPackageDirectory(const wchar_t* family);
}
