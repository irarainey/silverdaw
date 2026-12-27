#Requires -Version 5.1
<#
.SYNOPSIS
    Reset a Windows ML execution provider or back up Silverdaw's legacy AMD cache.

.DESCRIPTION
    Close Silverdaw and run as the Windows account being tested. Select one
    installed x64 provider package, then confirm the reset. Windows ML packages
    can serve several devices or apps. Removing one for this account does not
    guarantee a new network download. DirectML, drivers, Windows App Runtime,
    model downloads and preferences are left alone. Only -CacheOnly moves
    the old roaming cache. Current builds do not use compiled AMD models.

.PARAMETER CacheOnly
    Back up the legacy roaming cache without changing any installed providers.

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

if ($CacheOnly) {
    $cache = Join-Path $env:APPDATA 'Silverdaw\stem-gpu-cache'
    if (-not (Test-Path -LiteralPath $cache -PathType Container)) {
        Write-Host "No legacy cache found at $cache"
        return
    }
    $backupName = 'stem-gpu-cache-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff')
    if ($PSCmdlet.ShouldProcess($cache, "Rename to $backupName")) {
        Rename-Item -LiteralPath $cache -NewName $backupName -Confirm:$false
        Write-Host "Saved the old cache at $(Join-Path (Split-Path -Parent $cache) $backupName)"
    }
    return
} else {
    # Match Microsoft's execution-provider packages, not display drivers or the shared runtime.
    $packages = @(Get-AppxPackage -Name 'Microsoft.WinML.*' | Where-Object {
        $_.PublisherId -eq '8wekyb3d8bbwe' -and $_.Architecture -eq 'X64' -and
        $_.Name -match '^Microsoft\.WinML\..+\.EP(\.Framework)?(\.\d+)?$'
    } | Sort-Object PackageFullName)
    if (-not $packages.Count) {
        Write-Warning 'No matching Windows ML provider packages found. Nothing changed.'
        return
    }

    Write-Host 'Windows ML execution providers for this user (not all are GPU providers):'
    for ($i = 0; $i -lt $packages.Count; $i++) {
        $status = if ($packages[$i].NonRemovable -ne $false) { ' [protected]' } else { '' }
        Write-Host "  $($i + 1). $($packages[$i].PackageFullName)$status"
    }
    Write-Host 'For Silverdaw, look for Intel OpenVINO or NVIDIA TensorRT RTX. Radeon uses built-in DirectML.'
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
}

if ($PSCmdlet.ShouldProcess($provider.PackageFullName, 'Remove for the current user')) {
    Remove-AppxPackage -Package $provider.PackageFullName -Confirm:$false
    if (Get-AppxPackage -Name $provider.Name | Where-Object { $_.PackageFullName -eq $provider.PackageFullName }) {
        throw 'Windows still reports the selected package as installed.'
    }
    Write-Host "Removed $($provider.Name) for this account."
    Write-Host 'Open Silverdaw > Preferences > Stems. Install and select the desired separation method, then save.'
}
