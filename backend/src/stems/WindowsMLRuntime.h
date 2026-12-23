#pragma once

#include <windows.h>

namespace silverdaw::stems
{
// Non-owning. The catalogue and ORT must come from the same framework version.
HMODULE windowsMLCatalogModule();
}
