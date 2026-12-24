# Git reports repository-relative paths with forward slashes. Each path
# contributes checks independently, so mixed PRs run the union of all tiers.
[CmdletBinding(DefaultParameterSetName = 'PullRequest')]
param(
    [Parameter(Mandatory, ParameterSetName = 'PullRequest')]
    [AllowEmptyCollection()]
    [string[]]$Paths,
    [Parameter(Mandatory, ParameterSetName = 'Manual')]
    [switch]$Full,
    [Parameter(ParameterSetName = 'Manual')]
    [switch]$SkipE2e
)

$checks = switch -Regex ($Paths) {
    '\.md$|^(docs|images|\.vscode)/|^(LICENSE|\.gitignore|\.editorconfig)$' { continue }

    # Standalone tooling and distribution assets aren't used by these gates.
    '^scripts/(Build-Release|Sign-Windows|Setup-Dev|Coverage)\.ps1$' { continue }
    '^scripts/((Build-InstallerArt|Generate-ClickTracks)\.py|Silverdaw\.iss)$' { continue }
    '^backend/(tools/roformer_export/|\.clang(d|-format)$)' { continue }
    '^frontend/(electron-builder\.yml|knip\.json|\.prettierrc\.json|resources/(appx|wizard-))' { continue }

    '^frontend/eslint\.config\.js$' { 'lint'; continue }
    '^frontend/tsconfig.*\.json$' { 'typecheck'; continue }
    '^frontend/(tests/|performance/|vitest\.config\.ts$)' { 'lint', 'typecheck', 'vitest'; continue }
    # Vitest's performance fixtures also import the Playwright helpers.
    '^frontend/e2e/helpers/(audioFixtures|projectDocument)\.ts$' { 'lint', 'typecheck', 'vitest', 'e2e'; continue }
    '^frontend/(e2e/.*\.ts|(playwright|electron\.vite)\.config\.ts)$' { 'lint', 'typecheck', 'e2e'; continue }
    '^frontend/e2e/' { 'e2e'; continue }
    '^frontend/(resources/|src/.*\.(css|html|svg|png)$)' { 'e2e'; continue }
    '^(frontend/|package\.json$|pnpm-lock\.yaml$)' { 'lint', 'typecheck', 'vitest', 'e2e'; continue }

    '^backend/\.clang-tidy$|^scripts/Invoke-ClangTidy\.ps1$' { 'tidy'; continue }
    '^backend/(tests/|cmake/SilverdawDiscoverTests\.cmake$)' { 'ctest'; continue }
    # The native probes are built behind SILVERDAW_BUILD_TESTS, but aren't CTest cases.
    '^backend/tools/' { 'probes'; continue }
    '^backend/resources/|^scripts/Install-VirtualAudioDevice\.ps1$' { 'ctest', 'e2e'; continue }
    '^backend/|^\.github/actions/setup-lame/|^scripts/(Fetch-Lame|Invoke-DevShell)\.ps1$' {
        'ctest', 'tidy', 'e2e'
        continue
    }

    # Changes to CI itself or unknown shared inputs must not silently lose coverage.
    default { 'all' }
}

$all = $Full -or $checks -contains 'all'
foreach ($check in 'lint', 'typecheck', 'vitest', 'ctest', 'tidy', 'e2e') {
    $enabled = $all -or $checks -contains $check
    if ($check -eq 'e2e' -and $SkipE2e) { $enabled = $false }
    "$check=$($enabled.ToString().ToLowerInvariant())"
}
$buildTests = $all -or $checks -contains 'ctest' -or $checks -contains 'probes'
"build_tests=$($buildTests.ToString().ToLowerInvariant())"
