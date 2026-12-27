<#
.SYNOPSIS
    Download and verify the standalone LAME MP3 encoder/decoder.

.DESCRIPTION
    Silverdaw ships an unmodified Windows build of the LAME MP3 encoder
    next to SilverdawBackend.exe for MP3 import and export. Its decoder
    is statically linked. The executable is not committed:

        backend/third_party/lame/lame.exe

    Setup-Dev.ps1 and CI run this before configuring the backend. An
    existing LAME 4.1 is retained unless -Force is given.

.PARAMETER Url
    ZIP archive containing standalone lame.exe. Defaults to RareWares LAME 4.1 x64.

.PARAMETER Sha256
    SHA-256 of the archive. Required for custom URLs; pinned for the default.

.PARAMETER Force
    Refresh the executable even when LAME 4.1 is present.

.PARAMETER ZipEntry
    When `-Url` points to a `.zip`, the path inside the archive to
    extract. Without this option exactly one lame.exe must exist in the
    archive.

.PARAMETER ArchivePath
    Reuse a cached ZIP or save a verified download here. The same SHA-256
    and staged runtime checks apply to both sources.

.EXAMPLE
    # Standard one-shot fetch.
    pwsh scripts\Fetch-Lame.ps1

.EXAMPLE
    # Refresh from a verified archive, downloading it if absent.
    pwsh scripts\Fetch-Lame.ps1 -ArchivePath "$env:TEMP\lame-4.1.zip" -Force

.NOTES
    LAME is LGPL-2.1-or-later; libmpg123 is LGPL-2.1.
    Silverdaw invokes LAME as a child process.
    See `THIRD_PARTY_LICENSES.md` and
    `backend/third_party/lame/README.md` for the full attribution and
    legal notes.
#>
[CmdletBinding()]
param(
    [string]$Url,
    [ValidatePattern('^[0-9a-fA-F]{64}$')]
    [string]$Sha256,
    [switch]$Force,
    [string]$ZipEntry,
    [string]$ArchivePath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Resolve repo paths relative to the script so the helper works from any cwd.
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot  = Split-Path -Parent $ScriptDir
$LameDir   = Join-Path $RepoRoot 'backend\third_party\lame'
$LameExe   = Join-Path $LameDir  'lame.exe'
$DefaultUrl = 'https://www.rarewares.org/files/mp3/lame-4.1-static-x64.zip'
$ExpectedVersionPattern = '^LAME\b.*\bversion 4\.1(?:\s|$)'

if (-not $Url) { $Url = $DefaultUrl }
if ($Url -notmatch '\.zip(\?|$)') {
    throw 'Expected a ZIP bundle containing standalone lame.exe.'
}
if (-not $Sha256) {
    if ($Url -ne $DefaultUrl) {
        throw 'A custom -Url requires -Sha256.'
    }
    $Sha256 = '05d38ffd2c618d398b7055c485c6f6f7c7d94342e42137b83cd439af51c750a8'
}

function Get-LameVersion([string]$Executable) {
    $global:LASTEXITCODE = 0
    $output = @(& $Executable --version 2>&1)
    if ($LASTEXITCODE -ne 0 -or $output.Count -eq 0) {
        throw "lame.exe version check failed (exit $LASTEXITCODE): $output"
    }
    $version = [string]$output[0]
    if ($version -notmatch '^LAME\b.*\bversion \d') {
        throw "Unrecognised LAME version output: $version"
    }
    return $version
}

if (-not (Test-Path -LiteralPath $LameDir)) {
    throw "Expected drop folder not found: $LameDir"
}

if (-not $Force -and (Test-Path -LiteralPath $LameExe -PathType Leaf)) {
    try {
        $version = Get-LameVersion $LameExe
    } catch {
        $version = 'unusable installation'
    }
    if ($version -match $ExpectedVersionPattern) {
        Write-Host "LAME bundle already present at $LameDir - use -Force to refresh." -ForegroundColor Yellow
        Write-Host $version -ForegroundColor Cyan
        return
    }
    Write-Host "Refreshing LAME: $version" -ForegroundColor Yellow
}

function Save-LameArchive([string]$Destination) {
    Write-Host "Downloading $Url" -ForegroundColor Cyan
    # Invoke-WebRequest honours $ProgressPreference; silence the verbose
    # progress bar so CI logs stay readable.
    $prev = $ProgressPreference
    $ProgressPreference = 'SilentlyContinue'
    try {
        # Invoke-WebRequest's built-in retries don't cover connection failures.
        $maxAttempts = 3
        for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
            try {
                Invoke-WebRequest -Uri $Url -OutFile $Destination -UseBasicParsing -TimeoutSec 60
                break
            } catch [System.Net.Http.HttpRequestException], [System.Threading.Tasks.TaskCanceledException] {
                if ($attempt -eq $maxAttempts) { throw }
                if ($_.Exception -is [Microsoft.PowerShell.Commands.HttpResponseException]) {
                    $status = [int]$_.Exception.Response.StatusCode
                    if ($status -lt 500 -and $status -notin 408, 429) { throw }
                }
                $delay = 3 * $attempt
                Write-Warning "LAME download attempt $attempt failed: $($_.Exception.Message) Retrying in $delay seconds."
                Start-Sleep -Seconds $delay
            }
        }
    } finally {
        $ProgressPreference = $prev
    }
}

# Validate the standalone executable before replacing the installed runtime.
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("silverdaw-lame-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempRoot | Out-Null
try {
    $dlPath = Join-Path $tempRoot 'lame-bundle.zip'
    $fromCache = $ArchivePath -and (Test-Path -LiteralPath $ArchivePath -PathType Leaf)
    if ($fromCache) {
        Write-Host "Verifying cached LAME archive: $ArchivePath" -ForegroundColor Cyan
        Copy-Item -LiteralPath $ArchivePath -Destination $dlPath
    } else {
        Save-LameArchive $dlPath
    }

    $actual = (Get-FileHash -LiteralPath $dlPath -Algorithm SHA256).Hash
    if ($actual -ine $Sha256) {
        throw "SHA-256 mismatch.`n  expected: $Sha256`n  actual:   $actual"
    }
    Write-Host "SHA-256 verified." -ForegroundColor Green

    $extractDir = Join-Path $tempRoot 'extracted'
    Expand-Archive -LiteralPath $dlPath -DestinationPath $extractDir -Force
    if ($ZipEntry) {
        $sourceExe = [System.IO.Path]::GetFullPath((Join-Path $extractDir $ZipEntry))
        if (-not $sourceExe.StartsWith("$extractDir\", [StringComparison]::OrdinalIgnoreCase) -or
            -not (Test-Path -LiteralPath $sourceExe -PathType Leaf) -or
            [System.IO.Path]::GetFileName($sourceExe) -ine 'lame.exe') {
            throw "Specified -ZipEntry '$ZipEntry' must name a lame.exe inside the archive."
        }
    } else {
        $executables = @(Get-ChildItem -LiteralPath $extractDir -Recurse -Filter 'lame.exe' -File)
        if ($executables.Count -ne 1) {
            throw "Archive must contain exactly one lame.exe; use -ZipEntry to select a build."
        }
        $sourceExe = $executables[0].FullName
    }

    $stagedExe = Join-Path $tempRoot 'lame.exe'
    Copy-Item -LiteralPath $sourceExe -Destination $stagedExe
    $version = Get-LameVersion $stagedExe
    if ($version -notmatch $ExpectedVersionPattern) {
        throw "Expected LAME 4.1; got: $version"
    }
    if ($ArchivePath -and -not $fromCache) {
        Copy-Item -LiteralPath $dlPath -Destination $ArchivePath
    }
    Copy-Item -LiteralPath $stagedExe -Destination $LameExe -Force
    Write-Host "Installed standalone LAME at $LameDir" -ForegroundColor Green
    Write-Host $version -ForegroundColor Cyan
}
finally {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force
}
