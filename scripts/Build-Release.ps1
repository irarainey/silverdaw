<#
.SYNOPSIS
    End-to-end Release build of Silverdaw — backend (CMake / MSVC), frontend
    (electron-vite), unsigned Store AppX, signed portable app and signed installer.

.DESCRIPTION
    Runs the release phases in order, aborting on the first failure:

      1. Configure + build the JUCE backend in Release.
         Output: backend/build-release/SilverdawBackend_artefacts/Release/SilverdawBackend.exe

      2. Compile the Electron main / preload / renderer bundles.
         Output: frontend/out/{main,preload,renderer}

      3. Package the unsigned Microsoft Store AppX with electron-builder.
      4. Sign the unpacked executables with the Certum certificate selected by
         .local/signing-thumbprint.txt, then archive them and build Inno Setup.
         The installer and uninstaller use the same timestamped signature policy.

    Between phases 1 and 2 two guards run. A bundling guard verifies that
    every runtime binary (*.dll / *.exe) in the Release backend directory
    and the Windows ML notices are listed in the extraResources filter in
    frontend/electron-builder.yml. That filter is an allowlist, so a new
    dependency DLL would otherwise be silently dropped from the package
    and only fail at runtime on a clean machine — the guard turns that into
    a loud, early build failure. A version guard then checks that
    frontend/package.json, the project() version in backend/CMakeLists.txt,
    and the version the built backend exe reports are all the same, so a
    release can never ship mismatched version metadata.

    Run from the repository root (or any directory — paths resolve relative
    to this script).

.PARAMETER SkipBackend
    Skip the backend configure + build step (useful when only the frontend
    or installer config has changed).

.PARAMETER SkipFrontendInstall
    Skip the `pnpm install` step in `frontend/`.

.EXAMPLE
    pwsh -NoProfile -File scripts/Build-Release.ps1
#>
[CmdletBinding()]
param(
    [switch]$SkipBackend,
    [switch]$SkipFrontendInstall
)

$ErrorActionPreference = 'Stop'

$repoRoot   = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backendDir = Join-Path $repoRoot 'backend'
$frontendDir= Join-Path $repoRoot 'frontend'
$devShell   = Join-Path $PSScriptRoot 'Invoke-DevShell.ps1'

# Release builds get their own CMake build directory so we never clobber the
# Debug cache that VS Code's `backend: build` task relies on. Ninja is a
# single-config generator — sharing a build dir with Debug means whichever
# configure ran last wins, and the other config silently gets the wrong
# artefact. The Release artefacts land under `SilverdawBackend_artefacts/Release`.
$backendBuildDir     = Join-Path $backendDir 'build-release'
$backendArtefactsDir = Join-Path $backendBuildDir 'SilverdawBackend_artefacts\Release'

function Write-Section([string]$Title) {
    Write-Host ''
    Write-Host ('=' * 72) -ForegroundColor Cyan
    Write-Host ("  $Title") -ForegroundColor Cyan
    Write-Host ('=' * 72) -ForegroundColor Cyan
}

# Parse the backend extraResources `filter:` allowlist out of the
# electron-builder.yml so the guard below stays in sync with whatever the
# installer actually ships — no second hand-maintained list to drift.
function Get-BundledBackendFilter([string]$YmlPath) {
    $allow = New-Object System.Collections.Generic.List[string]
    $inBackendEntry = $false
    $inFilter = $false
    foreach ($line in (Get-Content -LiteralPath $YmlPath)) {
        if ($line -match '^\s*-\s*from:\s*(.+?)\s*$') {
            # A new extraResources list item — are we entering the backend one?
            $inBackendEntry = $matches[1] -like '*backend/build-release*'
            $inFilter = $false
            continue
        }
        if ($inBackendEntry -and $line -match '^\s*filter:\s*$') {
            $inFilter = $true
            continue
        }
        if ($inFilter) {
            if ($line -match '^\s*#') { continue }          # comment in the list
            elseif ($line -match '^\s*$') { continue }        # blank line
            elseif ($line -match '^\s*-\s*([^\s#]+)\s*$') { $allow.Add($matches[1]) }
            else { $inFilter = $false; $inBackendEntry = $false }  # dedent ends it
        }
    }
    return $allow
}

# Fail the build if the Release backend emitted any runtime binary the
# installer filter wouldn't carry.
function Assert-BackendArtefactsBundled([string]$ArtefactsDir, [string]$YmlPath) {
    if (-not (Test-Path $ArtefactsDir)) {
        throw "Bundling guard: backend Release artefacts not found at $ArtefactsDir (build the backend first, or drop -SkipBackend)."
    }
    if (-not (Test-Path $YmlPath)) {
        throw "Bundling guard: electron-builder config not found at $YmlPath."
    }
    $allow = Get-BundledBackendFilter -YmlPath $YmlPath
    if ($allow.Count -eq 0) {
        throw "Bundling guard: parsed zero filter entries from $YmlPath — the backend extraResources block may have moved. Fix the parser before shipping."
    }
    $shipped = @(Get-ChildItem -LiteralPath $ArtefactsDir -File -Recurse |
        ForEach-Object { [IO.Path]::GetRelativePath($ArtefactsDir, $_.FullName).Replace('\', '/') } |
        Where-Object { $_ -like 'winml/*' -or [IO.Path]::GetExtension($_) -in '.dll', '.exe' })
    if ($shipped -contains 'DirectML.dll' -or ($shipped -like 'winml/*')) {
        if ($shipped -notcontains 'DirectML.dll' -or $shipped -notcontains 'onnxruntime.dll') {
            throw "Bundling guard: missing the fallback DirectML or ONNX runtime."
        }
        foreach ($file in $allow | Where-Object { $_ -like 'winml/*' }) {
            if (-not (Test-Path -LiteralPath (Join-Path $ArtefactsDir $file) -PathType Leaf)) {
                throw "Bundling guard: missing $file. Rebuild the backend before packaging."
            }
        }
    }
    $unlisted = $shipped | Where-Object { $allow -notcontains $_ }
    if ($unlisted) {
        $names = $unlisted -join ', '
        throw @"
Bundling guard FAILED — the installer would ship an incomplete backend.

These files are in the backend directory but are NOT in the
extraResources filter in frontend/electron-builder.yml, so the packaged app
would be missing them on a clean machine:

    $names

Fix: add each filename to that filter (or, if it is genuinely not needed at
runtime, exclude it deliberately and note why).

  Artefacts : $ArtefactsDir
  Allowlist : $($allow -join ', ')
"@
    }
    $shippedNames = $shipped -join ', '
    Write-Host "Bundling guard OK — all $($shipped.Count) backend runtime files are covered by the installer filter ($shippedNames)." -ForegroundColor Green
}

# Guard against version drift across the app. `frontend/package.json` drives the
# package/installer version; `project(... VERSION)` in `backend/CMakeLists.txt`
# drives the backend's generated `kBackendVersion` and its Windows VERSIONINFO
# resource. Compare all three: the declared frontend version, the declared
# backend version, and what the built exe actually reports. The last of these
# matters because JUCE generates the VERSIONINFO `.rc` with a custom command
# that has no dependency on its input, so a stale resource can survive a
# version bump and ship the wrong metadata.
function Assert-VersionsMatch([string]$ArtefactsDir, [string]$FrontendDir, [string]$BackendDir) {
    $pkgPath = Join-Path $FrontendDir 'package.json'
    if (-not (Test-Path $pkgPath)) { throw "Version guard: $pkgPath not found." }
    $appVersion = (Get-Content -Raw $pkgPath | ConvertFrom-Json).version
    if (-not $appVersion) { throw "Version guard: no 'version' field in $pkgPath." }

    $cmakePath = Join-Path $BackendDir 'CMakeLists.txt'
    if (-not (Test-Path $cmakePath)) { throw "Version guard: $cmakePath not found." }
    $cmakeMatch = Select-String -Path $cmakePath -Pattern '^\s*VERSION\s+(\d+\.\d+\.\d+)' |
        Select-Object -First 1
    if (-not $cmakeMatch) { throw "Version guard: no project() VERSION found in $cmakePath." }
    $backendDeclared = $cmakeMatch.Matches[0].Groups[1].Value

    $exePath = Join-Path $ArtefactsDir 'SilverdawBackend.exe'
    if (-not (Test-Path $exePath)) { throw "Version guard: backend exe not found at $exePath." }
    $backendBuilt = (Get-Item $exePath).VersionInfo.FileVersion

    $mismatches = @()
    if ($backendDeclared -ne $appVersion) {
        $mismatches += "backend CMakeLists.txt declares $backendDeclared but frontend/package.json declares $appVersion"
    }
    if ($backendBuilt -ne $backendDeclared) {
        $mismatches += "the built SilverdawBackend.exe reports $backendBuilt but backend CMakeLists.txt declares $backendDeclared (stale generated VERSIONINFO — reconfigure the backend)"
    }
    if ($mismatches) {
        throw @"
Version guard FAILED — the release would ship inconsistent versions.

$(($mismatches | ForEach-Object { "    - $_" }) -join "`n")

Every version in the app must match. Fix the source that is behind, then
rebuild the backend so its embedded metadata is regenerated.
"@
    }
    Write-Host "Version guard OK — app, backend, and built backend exe all report $appVersion." -ForegroundColor Green
    return $appVersion
}

function Get-InnoCompiler {
    $candidates = if ($env:ISCC_PATH) {
        $env:ISCC_PATH
    } else {
        "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
    }
    foreach ($path in $candidates) {
        if (Test-Path -LiteralPath $path -PathType Leaf) { return $path }
    }
    throw 'Install Inno Setup 6.6 or later in the 6.x series, or set ISCC_PATH to ISCC.exe.'
}

function Assert-UnsignedStorePackage([string]$Path) {
    $archive = [System.IO.Compression.ZipFile]::OpenRead($Path)
    try {
        if ($archive.GetEntry('AppxSignature.p7x')) {
            throw 'The Store submission must not be signed locally.'
        }
        $manifest = [xml]::new()
        $stream = $archive.GetEntry('AppxManifest.xml').Open()
        try { $manifest.Load($stream) } finally { $stream.Dispose() }
        $identity = $manifest.Package.Identity
        Write-Host "Store identity: $($identity.Name), $($identity.Publisher), $($manifest.Package.Properties.PublisherDisplayName)"
    } finally { $archive.Dispose() }
}

function Assert-PackagingOutputIdle([string]$OutputDir) {
    $prefix = [System.IO.Path]::GetFullPath($OutputDir).TrimEnd('\') + '\'
    $running = @(Get-CimInstance Win32_Process | Where-Object {
        $_.ExecutablePath -and
        $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
    })
    if ($running.Count -gt 0) {
        throw "Packaging output is in use by process IDs $($running.ProcessId -join ', '). Close those app instances before rebuilding: $OutputDir"
    }
}

$compiler = Get-InnoCompiler
$signer = Join-Path $PSScriptRoot 'Sign-Windows.ps1'
$pinFile = Join-Path $repoRoot '.local\signing-thumbprint.txt'
if (-not (Test-Path -LiteralPath $pinFile -PathType Leaf)) {
    throw "Save the Certum signing certificate thumbprint in $pinFile."
}
$pin = [IO.File]::ReadAllText($pinFile).Trim()
$previousPin = $env:SILVERDAW_SIGNING_THUMBPRINT
try {
    $env:SILVERDAW_SIGNING_THUMBPRINT = $pin
    & $signer -CheckOnly
} finally {
    $env:SILVERDAW_SIGNING_THUMBPRINT = $previousPin
}

# 1. Backend ---------------------------------------------------------------
if (-not $SkipBackend) {
    Write-Section 'Backend: configure (Release)'
    & $devShell "cmake -S `"$backendDir`" -B `"$backendBuildDir`" -G Ninja -DCMAKE_BUILD_TYPE=Release"
    if ($LASTEXITCODE -ne 0) { throw "Backend configure failed (exit $LASTEXITCODE)" }

    Write-Section 'Backend: build (Release)'
    & $devShell "cmake --build `"$backendBuildDir`" --parallel"
    if ($LASTEXITCODE -ne 0) { throw "Backend build failed (exit $LASTEXITCODE)" }

    $backendExe = Join-Path $backendArtefactsDir 'SilverdawBackend.exe'
    if (-not (Test-Path $backendExe)) {
        throw "Backend exe not found at $backendExe after a successful build"
    }
    Write-Host "Backend exe: $backendExe"
} else {
    Write-Host 'Skipping backend build (--SkipBackend).' -ForegroundColor Yellow
}

# 1b. Bundling guard -------------------------------------------------------
# Verify every runtime binary the backend drops next to the exe is covered by
# the installer's extraResources allowlist before we spend time packaging.
Write-Section 'Verify: backend binaries covered by installer filter'
Assert-BackendArtefactsBundled $backendArtefactsDir (Join-Path $frontendDir 'electron-builder.yml')

# 1c. Version guard --------------------------------------------------------
# The app version everything is packaged under comes from frontend/package.json;
# the backend stamps its own from project() in backend/CMakeLists.txt. Those are
# separate sources, so they can drift silently — and a stale generated
# VERSIONINFO resource can make the built exe disagree with its own CMake
# version. Catch both here rather than shipping mismatched metadata.
Write-Section 'Verify: backend and app versions match'
$version = Assert-VersionsMatch $backendArtefactsDir $frontendDir $backendDir
$distDir = Join-Path $repoRoot 'dist'
$unpacked = Join-Path $distDir 'win-unpacked'
$artifact = "Silverdaw-$version"
$store = Join-Path $distDir "$artifact-store.appx"

# 2. Frontend deps + bundles ----------------------------------------------
Push-Location $frontendDir
try {
    if (-not $SkipFrontendInstall) {
        Write-Section 'Frontend: pnpm install'
        pnpm install
        if ($LASTEXITCODE -ne 0) { throw "pnpm install failed (exit $LASTEXITCODE)" }
    }

    Write-Section 'Frontend: verify packaging output is not in use'
    Assert-PackagingOutputIdle $unpacked
    Write-Host 'No processes are running from the packaging output.'

    if (Test-Path -LiteralPath $distDir) {
        Get-ChildItem -LiteralPath $distDir -File | Where-Object {
            $_.Name -match '^Silverdaw-\d+\.\d+\.\d+(-store\.appx|\.appx|\.zip|-setup\.exe)$' -or
            $_.Name -eq 'Silverdaw-PublicCert.cer'
        } | Remove-Item -Force
    }

    Write-Section 'Frontend: build Microsoft Store package (unsigned, Store identity)'
    pnpm dist:store --publish never
    if ($LASTEXITCODE -ne 0) { throw "pnpm dist:store failed (exit $LASTEXITCODE)" }
    Assert-UnsignedStorePackage $store
}
finally {
    Pop-Location
}

# Only the unpacked copy changes now. Stage both downloads until Setup verifies.
$stage = New-Item -ItemType Directory -Path (Join-Path $distDir ([IO.Path]::GetRandomFileName()))
try {
    Write-Section 'Sign and verify portable and installed executables'
    $env:SILVERDAW_SIGNING_THUMBPRINT = $pin
    & $signer -Files @(
        (Join-Path $unpacked 'Silverdaw.exe')
        (Join-Path $unpacked 'resources\backend\SilverdawBackend.exe')
        (Join-Path $unpacked 'resources\backend\lame.exe')
    )

    Write-Section 'Build portable ZIP'
    $portable = Join-Path $stage.FullName "$artifact.zip"
    [IO.Compression.ZipFile]::CreateFromDirectory($unpacked, $portable)

    Write-Section 'Build signed Inno Setup installer and uninstaller'
    # Inno expands $q to a quote and $f to the quoted path it needs signed.
    $signCommand = '/SSilverdawRelease=$q{0}$q -NoProfile -NonInteractive -File $q{1}$q -Files $f' -f `
        (Join-Path $PSHOME 'pwsh.exe').Replace('$', '$$'), $signer.Replace('$', '$$')
    & $compiler /Q "/O$($stage.FullName)" "/F$artifact-setup" "/DAppSource=$unpacked" `
        "/DProductVersion=$version" $signCommand (Join-Path $PSScriptRoot 'Silverdaw.iss')
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup compilation failed (exit $LASTEXITCODE)" }
    $setup = Join-Path $stage.FullName "$artifact-setup.exe"
    & $signer -VerifyOnly -Files $setup
    Move-Item -LiteralPath $portable, $setup -Destination $distDir
} finally {
    $env:SILVERDAW_SIGNING_THUMBPRINT = $previousPin
    Remove-Item -LiteralPath $stage.FullName -Recurse -Force
}

Write-Section 'Done'
Write-Host "Microsoft Store (unsigned): $store"
Write-Host "Portable (signed executables): $distDir\$artifact.zip"
Write-Host "Installer (signed): $distDir\$artifact-setup.exe"
