<#
.SYNOPSIS
    Install a virtual audio output device so playback can be exercised on a
    machine with no sound hardware (CI runners in particular).

.DESCRIPTION
    Silverdaw's playhead is advanced by `MasterClockSource` from inside the
    audio device callback. With no output device JUCE never opens one, the
    callback never fires, and the transport cannot move — the renderer knows
    this and disables Play with a "No audio output available" tooltip. That
    makes the end-to-end playback journey (J17) impossible on a stock
    GitHub-hosted Windows runner, which ships with no audio endpoint and with
    the Windows Audio service stopped.

    This script installs Scream, an open-source virtual sound card, which
    presents a normal WASAPI render endpoint that discards whatever it is
    given. That is enough for JUCE to open a device and start its callback.

    Kernel-mode drivers will not load unless they carry a valid signature and
    the machine trusts the publisher. Scream's own signature is intact: the
    signing certificate expired in 2023, but the signature is timestamped, so
    Windows still verifies it as valid. The script therefore keeps that
    signature and simply adds the driver's own signer certificate to
    `TrustedPublisher`, which is what makes the install non-interactive.

    Re-signing with a locally-minted certificate — the obvious-looking
    alternative — does not work on a hosted runner: it discards a valid
    signature and replaces it with one that chains to nothing Windows trusts,
    which Driver Signature Enforcement rejects unless Secure Boot is off and
    test-signing is on. Neither can be arranged on a GitHub-hosted image.

    This is intended for ephemeral, disposable machines. It installs an
    unattended kernel driver and trusts a third-party publisher, neither of
    which belongs on a developer workstation.

.PARAMETER Version
    Scream release to install. Default: 3.6, which is the release this recipe
    is proven against on `windows-2022` runners.

.PARAMETER Force
    Reinstall even when a working audio render endpoint is already present.

.PARAMETER AllowLocal
    Permit the script to run on a machine that is not a CI runner. Without it
    the script refuses outside CI, so it cannot be run against a workstation by
    accident.

.EXAMPLE
    pwsh -NoProfile -File scripts/Install-VirtualAudioDevice.ps1
#>
[CmdletBinding()]
param(
    [string] $Version = '3.6',
    [switch] $Force,
    [switch] $AllowLocal
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# This installs an unattended kernel-mode driver and trusts a third-party
# driver publisher machine-wide. That bargain is only acceptable on a machine
# that is destroyed at the end of the job, so refuse anywhere else rather than
# leaving it to whoever reads the documentation.
if ($env:CI -ne 'true' -and -not $AllowLocal) {
    # Write-Host plus an explicit exit rather than Write-Error: with
    # $ErrorActionPreference = 'Stop' the latter terminates the script before
    # `exit 1` runs, and pwsh then reports success — a refusal that CI would
    # read as a pass.
    Write-Host @'
Refusing to run: this installs a kernel-mode audio driver and trusts its
publisher machine-wide, which is only appropriate on a disposable CI runner.
GitHub Actions sets CI=true. Pass -AllowLocal to override.
'@ -ForegroundColor Red
    exit 1
}

function Write-Step { param([string] $Message) Write-Host "==> $Message" -ForegroundColor Cyan }

$audioServices = 'AudioEndpointBuilder', 'Audiosrv'

function Get-RenderEndpoint {
    # A healthy MEDIA driver can precede its endpoint. MMDevice 0.0.0 is
    # playback; a microphone (0.0.1) cannot drive the transport.
    Get-PnpDevice -Class AudioEndpoint -PresentOnly -Status OK -ErrorAction SilentlyContinue |
        Where-Object { $_.InstanceId -like 'SWD\MMDEVAPI\{0.0.0.*' }
}

function Wait-AudioReady([switch] $RequireEndpoint) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $restartAttempted = $false
    while ($timer.Elapsed.TotalSeconds -lt 60) {
        $running = $true
        foreach ($name in $audioServices) {
            $status = (Get-Service -Name $name).Status
            if ($status -eq 'Running') { continue }
            # Let pending transitions finish before issuing another command.
            if ($status -eq 'Stopped') {
                Start-Service -Name $name -ErrorAction SilentlyContinue -ErrorVariable startFailure
                if ($startFailure) { Write-Warning "Starting $name failed: $startFailure" }
            }
            $running = $false
            break
        }
        if ($running) {
            if (-not $RequireEndpoint -or (Get-RenderEndpoint)) { return }
            # Restarting during driver discovery can leave Windows Audio stopped.
            if (-not $restartAttempted -and $timer.Elapsed.TotalSeconds -ge 15) {
                $restartAttempted = $true
                Write-Step 'No playback endpoint yet; restarting Windows Audio once'
                Restart-Service -Name Audiosrv -ErrorAction SilentlyContinue -ErrorVariable restartFailure
                if ($restartFailure) { Write-Warning "Restarting Windows Audio failed: $restartFailure" }
            }
        }
        Start-Sleep -Seconds 2
    }

    Get-Service -Name $audioServices | Format-Table -AutoSize Name, Status
    Get-PnpDevice -Class MEDIA, AudioEndpoint -PresentOnly -ErrorAction SilentlyContinue |
        Format-Table -AutoSize Class, FriendlyName, Status, Problem
    throw 'Windows audio did not become ready within 60 seconds. See service and device states above.'
}

Write-Step 'Starting the Windows Audio services'
foreach ($name in $audioServices) {
    if ((Get-Service -Name $name).StartType -eq 'Disabled') {
        Set-Service -Name $name -StartupType Automatic
    }
}
Wait-AudioReady

if (-not $Force -and (Get-RenderEndpoint)) {
    Write-Step 'An audio device is already present and healthy; nothing to do.'
    exit 0
}

$workDir = Join-Path ([System.IO.Path]::GetTempPath()) 'silverdaw-virtual-audio'
if (Test-Path $workDir) { Remove-Item $workDir -Recurse -Force }
New-Item -ItemType Directory -Path $workDir | Out-Null

$archive = Join-Path $workDir 'Scream.zip'
$url = "https://github.com/duncanthrax/scream/releases/download/$Version/Scream$Version.zip"

Write-Step "Downloading Scream $Version"
Invoke-WebRequest -Uri $url -OutFile $archive -UseBasicParsing

Write-Step 'Extracting'
Expand-Archive -Path $archive -DestinationPath $workDir -Force

# Located by search rather than by a hard-coded path: the archive layout has
# changed between releases, and a wrong guess would surface as a confusing
# "file not found" rather than as an unsupported-layout error.
$inf = Get-ChildItem -Path $workDir -Filter 'Scream.inf' -Recurse |
    Where-Object { $_.FullName -match 'x64' } |
    Select-Object -First 1
if (-not $inf) { $inf = Get-ChildItem -Path $workDir -Filter 'Scream.inf' -Recurse | Select-Object -First 1 }
if (-not $inf) { throw "Scream.inf not found under $workDir — the archive layout has changed." }

$catalogue = Join-Path $inf.DirectoryName 'Scream.cat'
if (-not (Test-Path $catalogue)) { throw "Scream.cat not found next to $($inf.FullName)." }

$driver = Join-Path $inf.DirectoryName 'Scream.sys'
if (-not (Test-Path $driver)) { throw "Scream.sys not found next to $($inf.FullName)." }

# Trust the certificate the driver is already signed with, rather than
# re-signing it. The signature is timestamped, so it stays valid even though
# the certificate itself expired in 2023 — and keeping it is what lets the
# driver load at all under Driver Signature Enforcement.
Write-Step 'Trusting the driver publisher'
$signature = Get-AuthenticodeSignature -FilePath $driver
if ($signature.Status -ne 'Valid') {
    throw "Scream.sys signature is '$($signature.Status)': $($signature.StatusMessage)"
}
$store = [System.Security.Cryptography.X509Certificates.X509Store]::new('TrustedPublisher', 'LocalMachine')
$store.Open('ReadWrite')
try { $store.Add($signature.SignerCertificate) } finally { $store.Close() }

# The 3.6 archive ships a single, unsuffixed devcon.exe; other releases have
# used arch-suffixed names, so prefer an explicitly 64-bit one and fall back to
# whatever is there.
$devconCandidates = @(Get-ChildItem -Path $workDir -Filter 'devcon*.exe' -Recurse)
$devcon = $devconCandidates | Where-Object { $_.Name -match 'x64|amd64|64' } | Select-Object -First 1
if (-not $devcon) { $devcon = $devconCandidates | Select-Object -First 1 }
if (-not $devcon) { throw "devcon.exe not found under $workDir." }

Write-Step 'Installing the driver'
# Run from the driver directory. devcon resolves the .sys and .cat referenced
# by the .inf relative to its own working directory, so installing by absolute
# path from elsewhere can fail to find the payload it just verified.
Push-Location $inf.DirectoryName
try {
    & $devcon.FullName install $inf.Name '*Scream'
    if ($LASTEXITCODE -ne 0) { throw "devcon install failed with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
}

# The endpoint is published asynchronously once the audio service notices the
# new driver, so a bare check straight after install races it.
Write-Step 'Waiting for the endpoint to appear'
Wait-AudioReady -RequireEndpoint

Write-Step 'Virtual audio device ready'
Get-RenderEndpoint | Format-Table -AutoSize FriendlyName, Status
