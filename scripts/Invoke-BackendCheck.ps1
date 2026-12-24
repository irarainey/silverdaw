param(
    [Parameter(Mandatory)]
    [ValidateSet('Build', 'Test', 'Lint')]
    [string]$Task
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')

if ($Task -eq 'Lint') {
    # Resolve the standalone linter before the developer shell prepends VS's LLVM.
    $env:SILVERDAW_CLANG_TIDY = (Get-Command clang-tidy -CommandType Application).Source
    $command = {
        if (-not (Test-Path 'backend\build-release\compile_commands.json')) {
            cmake -S backend -B backend\build-release -G Ninja `
                -DCMAKE_BUILD_TYPE=RelWithDebInfo -DCMAKE_EXPORT_COMPILE_COMMANDS=ON
            if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        }
        pwsh -NoProfile -File scripts\Invoke-ClangTidy.ps1 -Strict `
            -BuildDir backend\build-release -ClangTidyPath $env:SILVERDAW_CLANG_TIDY
    }
} else {
    $target = if ($Task -eq 'Test') { 'SilverdawBackendTests' } else { 'SilverdawBackend' }
    $command = @"
        cmake -S backend -B backend\build -G 'Visual Studio 17 2022' -DSILVERDAW_BUILD_TESTS=ON &&
        cmake --build backend\build --config Debug --target $target --parallel
"@
    if ($Task -eq 'Test') {
        $command += ' && ctest --test-dir backend\build -C Debug --output-on-failure --no-tests=error'
    }
}

& "$PSScriptRoot\Invoke-DevShell.ps1" $command.ToString()
exit $LASTEXITCODE
