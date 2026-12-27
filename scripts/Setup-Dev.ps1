<#
.SYNOPSIS
    One-shot developer environment setup for Silverdaw (Windows).

.DESCRIPTION
    Brings a fresh Windows machine to a buildable Silverdaw checkout in a
    single command. Idempotent — re-running is safe and only acts on what
    is missing.

    Phases (each can be skipped via a switch):

      1. Prerequisites — verifies (and optionally installs via winget) the
         tools the rest of the build assumes are on PATH:
           - MSVC Build Tools for Visual Studio 2022 (C++ workload)
           - CMake (>= 3.22)
           - Ninja
           - Node.js 24 LTS (install first, matching CI)
         Corepack activates the project's pinned pnpm. If it is missing
         (Node.js 25 and later no longer bundle it), setup offers to
         install it via npm.

      2. Frontend — runs `pnpm install` in `frontend/`.

      3. Backend — fetches LAME if missing or outdated, then configures
         the Debug CMake cache in `backend/build/`
         (via scripts/Invoke-DevShell.ps1 so cl.exe is on PATH). CMake
         creates the build directory itself; no manual mkdir needed.
         Pass -BuildBackend to also compile the Debug binary.

    After this script completes, F5 in VS Code (or the `dev: all` task)
    will run end-to-end.

.PARAMETER SkipPrereqs
    Skip tool detection and prerequisite installs.

.PARAMETER SkipFrontend
    Skip `pnpm install` in `frontend/`.

.PARAMETER SkipBackend
    Skip the CMake configure step.

.PARAMETER BuildBackend
    After configuring, also compile the Debug backend (equivalent to the
    VS Code `backend: build` task).

.PARAMETER Yes
    Auto-accept prerequisite installs, including Corepack via npm. For winget
    this passes --silent --accept-package-agreements --accept-source-agreements.

.EXAMPLE
    pwsh -NoProfile -File scripts/Setup-Dev.ps1

.EXAMPLE
    pwsh -NoProfile -File scripts/Setup-Dev.ps1 -Yes -BuildBackend
#>
[CmdletBinding()]
param(
    [switch]$SkipPrereqs,
    [switch]$SkipFrontend,
    [switch]$SkipBackend,
    [switch]$BuildBackend,
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'

$repoRoot    = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$frontendDir = Join-Path $repoRoot 'frontend'
$devShell    = Join-Path $PSScriptRoot 'Invoke-DevShell.ps1'

function Write-Section([string]$Title) {
    Write-Host ''
    Write-Host ('=' * 72) -ForegroundColor Cyan
    Write-Host ("  $Title") -ForegroundColor Cyan
    Write-Host ('=' * 72) -ForegroundColor Cyan
}

function Write-Step([string]$Message) {
    Write-Host "  -> $Message" -ForegroundColor Gray
}

function Write-Ok([string]$Message) {
    Write-Host "  OK  $Message" -ForegroundColor Green
}

function Write-Warn2([string]$Message) {
    Write-Host "  !!  $Message" -ForegroundColor Yellow
}

function Test-CommandOnPath([string]$Name) {
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Confirm-Action([string]$Message) {
    if ($Yes) { return $true }
    $reply = Read-Host "$Message [Y/n]"
    return ($reply -eq '' -or $reply -match '^(y|yes)$')
}

function Invoke-Winget {
    param(
        [Parameter(Mandatory)] [string]$Id,
        [string]$Override
    )

    if (-not (Test-CommandOnPath 'winget')) {
        throw "winget is not available. Install 'App Installer' from the Microsoft Store, then re-run this script."
    }

    $wingetArgs = @('install', '--id', $Id, '--source', 'winget')
    if ($Yes) {
        $wingetArgs += @('--silent', '--accept-package-agreements', '--accept-source-agreements')
    }
    if ($Override) {
        $wingetArgs += @('--override', $Override)
    }

    Write-Step "winget $($wingetArgs -join ' ')"
    & winget @wingetArgs
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) {
        # -1978335189 = APPINSTALLER_CLI_ERROR_UPDATE_NOT_APPLICABLE (already installed, latest)
        throw "winget install '$Id' failed with exit code $LASTEXITCODE."
    }
}

function Update-PathFromMachine {
    # winget installs update Machine PATH but not the current process; merge
    # both scopes so newly installed tools are reachable without a new shell.
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user    = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (@($machine, $user, $env:Path) | Where-Object { $_ }) -join ';'
}

function Test-MsvcInstalled {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (-not (Test-Path $vswhere)) { return $false }
    $vsPath = & $vswhere -latest -products * `
        -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 `
        -property installationPath 2>$null
    return [bool]$vsPath
}

# 1. Prerequisites ---------------------------------------------------------
if (-not $SkipPrereqs) {
    Write-Section '1. Prerequisites'

    # MSVC ----------------------------------------------------------------
    if (Test-MsvcInstalled) {
        Write-Ok "MSVC Build Tools (C++ workload) detected via vswhere."
    } else {
        Write-Warn2 "MSVC Build Tools with the C++ workload not found."
        if (Confirm-Action '    Install Microsoft.VisualStudio.2022.BuildTools (C++ workload) via winget now?') {
            Invoke-Winget -Id 'Microsoft.VisualStudio.2022.BuildTools' `
                -Override '--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
            if (-not (Test-MsvcInstalled)) {
                throw "MSVC still not detected after install. Open 'Visual Studio Installer' and verify the 'C++ build tools' workload is selected."
            }
            Write-Ok "MSVC Build Tools installed."
        } else {
            throw "MSVC is required. Re-run with -Yes or install manually, then re-run this script."
        }
    }

    # CMake ---------------------------------------------------------------
    if (Test-CommandOnPath 'cmake') {
        $cmakeVersion = (& cmake --version | Select-Object -First 1)
        Write-Ok "CMake found: $cmakeVersion"
    } else {
        Write-Warn2 "CMake not on PATH."
        if (Confirm-Action '    Install Kitware.CMake via winget now?') {
            Invoke-Winget -Id 'Kitware.CMake'
            Update-PathFromMachine
            if (-not (Test-CommandOnPath 'cmake')) {
                throw "CMake still not on PATH. Open a new shell and re-run, or install manually."
            }
            Write-Ok "CMake installed."
        } else {
            throw "CMake is required. Install it and re-run."
        }
    }

    # Ninja ---------------------------------------------------------------
    if (Test-CommandOnPath 'ninja') {
        Write-Ok "Ninja found: $(& ninja --version)"
    } else {
        Write-Warn2 "Ninja not on PATH."
        if (Confirm-Action '    Install Ninja-build.Ninja via winget now?') {
            Invoke-Winget -Id 'Ninja-build.Ninja'
            Update-PathFromMachine
            if (-not (Test-CommandOnPath 'ninja')) {
                throw "Ninja still not on PATH. Open a new shell and re-run, or install manually."
            }
            Write-Ok "Ninja installed."
        } else {
            throw "Ninja is required. Install it and re-run."
        }
    }

    # Node.js -------------------------------------------------------------
    if (Test-CommandOnPath 'node') {
        $nodeVersion = & node --version
        Write-Ok "Node.js found: $nodeVersion"
        $major = [int](($nodeVersion -replace '^v','') -split '\.' | Select-Object -First 1)
        if ($major -lt 24) {
            Write-Warn2 "Node $nodeVersion may not meet all tool requirements. Use Node.js 24 LTS to match CI."
        }
    } else {
        Write-Warn2 "Node.js not on PATH."
        if (Confirm-Action '    Install OpenJS.NodeJS.LTS via winget now?') {
            Invoke-Winget -Id 'OpenJS.NodeJS.LTS'
            Update-PathFromMachine
            if (-not (Test-CommandOnPath 'node')) {
                throw "Node.js still not on PATH. Open a new shell and re-run, or install manually."
            }
            Write-Ok "Node.js installed: $(& node --version)"
        } else {
            throw "Node.js is required. Install it and re-run."
        }
    }

    # pnpm (via corepack) -------------------------------------------------
    if (-not (Test-CommandOnPath 'corepack')) {
        Write-Warn2 'Corepack not on PATH. Node.js 25 and later no longer bundle it.'
        if (-not (Test-CommandOnPath 'npm.cmd')) {
            throw 'Neither Corepack nor npm was found. Install Node.js 24 LTS with Corepack, then re-run setup.'
        }
        if (-not (Confirm-Action '    Install Corepack globally via npm now?')) {
            throw "Corepack is required. Run 'npm install --global corepack' and re-run setup."
        }
        Write-Step 'npm install --global corepack'
        & npm.cmd install --global corepack
        if ($LASTEXITCODE -ne 0) {
            throw "Corepack installation failed with exit code $LASTEXITCODE. Check the npm error above."
        }
        Update-PathFromMachine
        if (-not (Test-CommandOnPath 'corepack')) {
            throw "Corepack installed but not on PATH. Add the directory printed by 'npm prefix -g' to PATH and re-run setup."
        }
        Write-Ok 'Corepack installed.'
    }
    Write-Step 'corepack enable pnpm'
    & corepack enable pnpm
    if ($LASTEXITCODE -ne 0) {
        throw "Corepack could not enable pnpm (exit code $LASTEXITCODE)."
    }
    $packageManager = (Get-Content (Join-Path $frontendDir 'package.json') -Raw |
        ConvertFrom-Json).packageManager
    if ($packageManager -notmatch '^pnpm@') {
        throw "frontend/package.json must declare pnpm in its packageManager field."
    }
    Update-PathFromMachine
    if (-not (Test-CommandOnPath 'pnpm')) {
        throw "pnpm still not on PATH after corepack activation. Open a new shell and re-run."
    }

    Push-Location $frontendDir
    try {
        Write-Step "corepack install ($packageManager)"
        & corepack install
        if ($LASTEXITCODE -ne 0) {
            throw "corepack could not install $packageManager."
        }
        $pnpmVersion = & pnpm --version
        if ($LASTEXITCODE -ne 0) {
            throw "pnpm could not start after Corepack installation."
        }
        Write-Ok "pnpm activated: $pnpmVersion"
    } finally {
        Pop-Location
    }
} else {
    Write-Section '1. Prerequisites (skipped)'
}

# 2. Frontend --------------------------------------------------------------
if (-not $SkipFrontend) {
    Write-Section '2. Frontend dependencies (pnpm install)'
    Push-Location $frontendDir
    try {
        & pnpm install
        if ($LASTEXITCODE -ne 0) {
            throw "pnpm install failed with exit code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }
    Write-Ok "Frontend dependencies installed."
} else {
    Write-Section '2. Frontend dependencies (skipped)'
}

# 3. Backend ---------------------------------------------------------------
if (-not $SkipBackend) {
    Write-Section '3. Check bundled LAME'
    & pwsh -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repoRoot 'scripts/Fetch-Lame.ps1')
    if ($LASTEXITCODE -ne 0) {
        throw "Fetch-Lame.ps1 failed with exit code $LASTEXITCODE. LAME is required for MP3 import/export and CMake configuration."
    }

    Write-Section '3a. Backend CMake configure'
    # Visual Studio 17 2022, NOT Ninja: `.vscode/tasks.json` (`backend: configure`)
    # and `.vscode/settings.json` (`cmake.generator`) both use this generator for
    # `backend/build`. CMake refuses to reconfigure a tree with a different
    # generator, so a Ninja cache here would make the first `backend: configure`
    # fail and leave the CMake Tools Testing panel with no backend tests. The
    # Ninja tree lives at `backend/build-release` (see scripts/Build-Release.ps1).
    # SILVERDAW_BUILD_TESTS defaults to OFF, so it is set explicitly here or a
    # fresh checkout configures with no tests to discover at all.
    & pwsh -NoProfile -ExecutionPolicy Bypass -File $devShell `
        "cmake -S '$repoRoot/backend' -B '$repoRoot/backend/build' -G 'Visual Studio 17 2022' -DSILVERDAW_BUILD_TESTS=ON"
    if ($LASTEXITCODE -ne 0) {
        throw "CMake configure failed with exit code $LASTEXITCODE."
    }
    Write-Ok "Backend configured in backend/build."

    if ($BuildBackend) {
        Write-Section '3b. Backend build (Debug)'
        & pwsh -NoProfile -ExecutionPolicy Bypass -File $devShell `
            "cmake --build '$repoRoot/backend/build' --config Debug --parallel"
        if ($LASTEXITCODE -ne 0) {
            throw "Backend build failed with exit code $LASTEXITCODE."
        }
        Write-Ok "Backend built (Debug)."
    }
} else {
    Write-Section '3. Backend CMake configure (skipped)'
}

Write-Section 'Done'
Write-Host '  Next steps:' -ForegroundColor Cyan
Write-Host '    - Open the workspace in VS Code and press F5, or' -ForegroundColor Gray
Write-Host '    - Run the "dev: all" task, or' -ForegroundColor Gray
Write-Host '    - From frontend/: pnpm dev' -ForegroundColor Gray
