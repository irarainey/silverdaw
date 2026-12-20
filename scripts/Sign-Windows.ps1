[CmdletBinding(DefaultParameterSetName = 'Sign')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Check')]
    [switch]$CheckOnly,
    [Parameter(ParameterSetName = 'Sign')]
    [switch]$VerifyOnly,
    [Parameter(Mandatory, ParameterSetName = 'Sign')]
    [string[]]$Files
)

$ErrorActionPreference = 'Stop'
$pin = $env:SILVERDAW_SIGNING_THUMBPRINT
if ($pin -notmatch '^[0-9a-f]{40}$') {
    throw 'Expected a 40-digit hexadecimal release certificate thumbprint from Build-Release.ps1.'
}
$now = Get-Date
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object {
    $_.Thumbprint -eq $pin -and $_.Issuer -like 'CN=Certum Code Signing *' -and
    $_.HasPrivateKey -and $_.NotBefore -le $now -and $_.NotAfter -gt $now
}
if (-not $cert) {
    throw 'No matching, valid Certum code-signing certificate with a private key in CurrentUser\My.'
}

$roots = @("${env:ProgramFiles(x86)}\Windows Kits\10\bin", "$env:ProgramFiles\Windows Kits\10\bin")
$signTool = Get-ChildItem -LiteralPath $roots -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $signTool) { throw 'Install the Windows 10/11 SDK Signing Tools.' }
if ($CheckOnly) { return }

if (-not $VerifyOnly) {
    & $signTool sign /q /fd SHA256 /s My /sha1 $pin /tr http://time.certum.pl/ /td SHA256 @Files
    if ($LASTEXITCODE -ne 0) { throw 'SignTool signing or timestamping failed.' }
}
& $signTool verify /pa /tw /q @Files
if ($LASTEXITCODE -ne 0) { throw 'SignTool signature or timestamp verification failed.' }
foreach ($file in $Files) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid' -or -not $signature.TimeStamperCertificate -or
        $signature.SignerCertificate.Thumbprint -ne $pin) {
        throw "Expected a valid timestamped signature from the selected certificate on $file."
    }
}
