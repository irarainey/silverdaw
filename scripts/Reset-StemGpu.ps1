#Requires -Version 5.1
<#
.SYNOPSIS
    Reset a Windows ML execution provider and Silverdaw's compiled stem cache for testing.

.DESCRIPTION
    Close Silverdaw and run as the Windows account being tested. Select one
    installed x64 provider package, then confirm the reset. Windows ML packages
    can serve several devices or apps. Removing one for this account does not
    guarantee a new network download. DirectML, drivers, Windows App Runtime,
    model downloads and preferences are left alone. The cache location is for
    installer and portable builds.

.PARAMETER CacheOnly
    Back up the compiled models without changing any installed providers.

.EXAMPLE
    .\Reset-StemGpu.ps1 -WhatIf
.EXAMPLE
    .\Reset-StemGpu.ps1
.EXAMPLE
    .\Reset-StemGpu.ps1 -CacheOnly
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
param([switch]$CacheOnly)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (Get-Process -Name Silverdaw, SilverdawBackend -ErrorAction SilentlyContinue) {
    throw 'Close Silverdaw and wait for its backend to exit before running this script.'
}

$cache = Join-Path $env:APPDATA 'Silverdaw\stem-gpu-cache'
$hasCache = Test-Path -LiteralPath $cache -PathType Container
$backupName = 'stem-gpu-cache-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
$backup = Join-Path (Split-Path -Parent $cache) $backupName
if ($hasCache) {
    Write-Host "Compiled cache: $cache"
    Write-Host "Backup destination: $backup"
} else {
    Write-Host "No compiled cache found at $cache"
}

$provider = $null
if (-not $CacheOnly) {
    # Match Microsoft's execution-provider packages, not display drivers or the shared runtime.
    $packages = @(Get-AppxPackage -Name 'Microsoft.WinML.*' | Where-Object {
        $_.PublisherId -eq '8wekyb3d8bbwe' -and $_.Architecture -eq 'X64' -and
        $_.Name -match '^Microsoft\.WinML\..+\.EP(\.Framework)?(\.\d+)?$'
    } | Sort-Object PackageFullName)
    if (-not $packages.Count) {
        Write-Warning 'No matching Windows ML provider packages found. Nothing changed. Use -CacheOnly to reset just the cache.'
        return
    }

    Write-Host 'Windows ML execution providers for this user (not all are GPU providers):'
    for ($i = 0; $i -lt $packages.Count; $i++) {
        $status = if ($packages[$i].NonRemovable -ne $false) { ' [protected]' } else { '' }
        Write-Host "  $($i + 1). $($packages[$i].PackageFullName)$status"
    }
    Write-Host 'For Silverdaw, look for AMD GPU/MIGraphX, Intel OpenVINO or NVIDIA TensorRT RTX.'
    $choice = 1
    if ($packages.Count -gt 1) {
        if ($WhatIfPreference) {
            Write-Host 'Preview only. Running without -WhatIf will prompt for one provider.'
            return
        }
        $reply = Read-Host 'Provider number to remove (Enter to cancel)'
        if ([string]::IsNullOrWhiteSpace($reply)) { return }
        if (-not [int]::TryParse($reply, [ref]$choice) -or $choice -lt 1 -or $choice -gt $packages.Count) {
            throw 'Invalid provider number. Nothing changed.'
        }
    }
    $provider = $packages[$choice - 1]
    if ($provider.NonRemovable -ne $false) {
        throw 'Windows has not marked this provider as removable. Nothing changed.'
    }
    Write-Warning 'Removing this shared provider can affect other apps in the current Windows account.'
} elseif (-not $hasCache) {
    return
}

$actions = @(
    if ($provider) { "Remove $($provider.PackageFullName) for the current user" }
    if ($hasCache) { "Rename $cache to $backupName" }
)
if (-not $PSCmdlet.ShouldProcess('Silverdaw GPU test setup', ($actions -join '; '))) { return }

if ($provider) {
    Remove-AppxPackage -Package $provider.PackageFullName -Confirm:$false
    if (Get-AppxPackage -Name $provider.Name | Where-Object { $_.PackageFullName -eq $provider.PackageFullName }) {
        throw 'Windows still reports the selected package as installed. The cache was not changed.'
    }
    Write-Host "Removed $($provider.Name) for this account."
}
if ($hasCache) {
    Rename-Item -LiteralPath $cache -NewName $backupName -Confirm:$false
    Write-Host "Saved the old cache at $backup"
}

if ($provider) {
    Write-Host 'Open Silverdaw > Preferences > Stems. Enable GPU acceleration, install the desired provider, select it and save.'
}
Write-Host 'If Silverdaw prepares models, let it finish and restart the app to check cache reuse.'
