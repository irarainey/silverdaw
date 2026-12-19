# Silverdaw — Technical Design & Implementation Plan

Latest release: **[1.14.0](#release-acceptance-1140)**.

## Release acceptance (1.14.0)

The maintainer designated **1.14.0** as the current release on 2026-12-19.
The [1.14.0 changelog](../CHANGELOG.md#1140) covers clip selection, project
saving and recovery, warping, waveform rendering, effects, automation and
export. Track faders now adjust volume after effects in new projects.
Existing projects retain their original pre-effects fader position.

## Release acceptance (1.13.0)

The maintainer designated **1.13.0** as the latest release on 2026-12-04. The
[timeline zoom and ruler guide](developer-guide.md#timeline-zoom-and-ruler)
covers proportional zoom, fitting long arrangements, fractional status bar
entry and elapsed-time labels. See the [1.13.0 changelog](../CHANGELOG.md#1130)
for the full change list.

The frontend lockfile resolves the affected development-tool dependencies to
`minimatch` 11.0.10, `tar` 8.1.0 and `cross-spawn` 7.1.2. The
[pnpm workspace configuration](../frontend/pnpm-workspace.yaml) scopes the
overrides and applies the node-gyp patch for `tar` 8's streaming API. This
resolves the minimatch finding recorded for 1.10.0 without changing that
release's historical audit.

On 2026-12-04, **Help ▸ Keyboard Shortcuts** for 1.13 returned HTTP 404.
The [keyboard and mouse reference](developer-guide.md#keyboard--mouse-reference)
is available in the repository.

## Release acceptance (1.12.1)

The maintainer designated **1.12.1** as the released version on 2026-11-22.
See the [1.12.1 changelog](../CHANGELOG.md#1121) for the Clip Editor, Scratch
Editor and Audio Sample Report fixes.

Frontend lint and typechecking passed. Strict clang-tidy reported no warnings.
All 2,544 frontend tests, 545 backend tests and 48 Electron journeys passed.
The signed sideload AppX, public certificate, portable ZIP and unsigned Store
AppX were rebuilt and verified locally. This is not a publication record for
GitHub or the Microsoft Store.

## Release acceptance (1.12.0)

The maintainer designated **1.12.0** as the released version on 2026-11-22.
It adds the [Audio Sample Report](developer-guide.md#audio-sample-report)
and supports independently editable track automation points at the same time.
See the [1.12.0 changelog](../CHANGELOG.md#1120) for details. This designation
does not establish package verification or publication to GitHub or the
Microsoft Store.

## Release acceptance (1.11.0)

The maintainer designated **1.11.0** as the latest release on 2026-11-19.
It adds [individual track and selected-range export](../CHANGELOG.md#1110).
The local release build produced the signed sideload AppX, portable zip,
unsigned Store AppX and public signing certificate in `dist/`.

No tests ran as part of that build. Full-suite and manual acceptance of the
rebuilt assets are not recorded here. The designation is not a publication
record for GitHub or the Microsoft Store.

The build predates the [third-party notice correction](../THIRD_PARTY_LICENSES.md)
distinguishing the DirectML redistributable's terms from ONNX Runtime's MIT
licence. The packages need that correction before distribution.

At review on 2026-11-19, **Help ▸ Keyboard Shortcuts** pointed at the 1.11
hosted guide, but that page returned HTTP 404. The
[keyboard and mouse reference](developer-guide.md#keyboard--mouse-reference)
is available in this repository.

## Release acceptance (1.10.1)

**Release: 1.10.1.** On 2026-11-16 the maintainer designated 1.10.1 as the
release version. The patch changes are recorded in the
[changelog](../CHANGELOG.md#1101).

Before rebuilding the local release assets on 2026-11-16, frontend lint and
type-checking and strict backend clang-tidy 22.1.8 passed, with zero warnings
across all 163 backend translation units. All **3,065 tests** passed without failures
or skips: **527 native Debug tests**, **2,501 frontend tests across 203 files**,
and **37 end-to-end journeys** against the freshly built Debug backend.

Only after those gates passed, `scripts\Build-Release.ps1 -SkipFrontendInstall`
rebuilt the Release backend, frontend and all local distribution assets:
`dist\Silverdaw-1.10.1.appx` (signed sideload),
`dist\Silverdaw-1.10.1.zip` (portable),
`dist\Silverdaw-1.10.1-store.appx` (intentionally unsigned Store package), and
`dist\Silverdaw-PublicCert.cer` (public certificate only).

Package versions, identities, runtime DLL hashes, current application bundles,
MIDI mappings, licences and intended signatures were verified. The sideload and
portable executable payloads match; the unsigned Store backend matches the
Release build. Nothing was installed or published, certificate trust was not
changed, and no commits or tags were created.

These automated and package checks do not establish new manual/listening,
full GPU/device or installed/Store-upgrade acceptance for 1.10.1. The
[historical 1.10.0 record](#release-acceptance-1100) retains its separate manual
sign-off and limitations; this designation does not resolve its documented
security-risk disposition.

## Release acceptance (1.10.0)

**Release: 1.10.0.** On 2026-11-06 the maintainer confirmed manual testing
and satisfactory audio and requested that 1.10.0 be marked as the release
version. Manual application/listening acceptance is therefore recorded as
confirmed. This documentation decision does not publish or upload assets,
install an application, change certificate trust, create commits or tags.

The confirmation did not itemise a device/sample-rate/plugin/recording matrix,
native-dialog or installed/Store-upgrade coverage. Those specific checks are
not newly claimed as passed. Complete-callback/device-xrun measurements and the
incomplete comparative benchmarks remain evidence gaps; the documented moderate
development-tooling minimatch finding had no separate release-risk disposition
at that checkpoint. The [1.13.0 release](#release-acceptance-1130)
addresses it in the current dependency tree.

Preparation decision agreed earlier on 2026-11-06: freeze the
dependency/performance optimisation scope and perform bounded release-candidate
testing rather than extend an open-ended profiling programme. That scope remains
frozen; further runtime work requires concrete regressions.

Preparation sequence (retained as the record preceding the release designation):

1. Run the existing automated regression gates and a small read-only diagnostics
   sanity review. Confirm detailed tracing is opt-in and file/string logging
   stays off the audio callback. Existing timing collection and off-thread
   formatting have unquantified overhead; do not claim they are cost-free or
   start a new instrumentation framework.
2. Build the signed sideload AppX, portable ZIP, unsigned Store AppX, unpacked
   application and public certificate through the existing release tooling.
   Verify versions, payloads, signatures and an isolated extracted-portable
   smoke test. Building local assets does not publish them.
3. Perform hardware/listening acceptance with real projects, warped and
   pitch-shifted audio, plugins, differing sample rates, recording, and repeated
   play/seek/stop. Manual testing/listening was subsequently confirmed above;
   complete-callback/device-xrun measurements were not supplied.
4. Exercise dense-project scrolling and zooming in normal workflows, native
   dialogs, old projects/preferences, and installed/Store-upgrade behaviour.
   Investigate disruptive stalls or a consistently worse candidate before
   release; otherwise retain the measured tails as an explicit limitation.

Reproducible audio faults, crashes, data loss, compatibility failures,
meaningful regressions and unresolved security release-risk decisions remain
blocking acceptance issues; the version designation does not waive them.
The historical chopped-reference failure and incomplete attribution limit
comparative performance claims; they are not alone proof of a product
defect or a requirement to repeat every benchmark before testing the candidate.
Preserve all original failures, guards and evidence. The documented minimatch
technical deferral was unresolved for 1.10.0.

Preparation checkpoint on 2026-11-06: frontend lint/typecheck and coverage passed
with **2,472 unit tests across 198 files**; all **36 e2e journeys** passed
against the freshly built Release backend without retries, and **527 native
Release tests** passed. A fresh production-only audit reports zero findings;
the full audit retains the one documented moderate development-tooling
minimatch finding. Its release-risk disposition is still outstanding.

The bounded read-only diagnostics review confirmed that verbose logging
defaults off and project-phase file tracing is opt-in. Performance log
formatting/writes run on the message thread, not inside the measured audio
callback. Existing callback clock/counter data also supports recording and
liveness, so it must not be stripped wholesale. Timing collection and discarded
log formatting, locking and redaction still have unquantified cost. No new
runtime instrumentation, profiling programme or speculative logging cleanup
was introduced for this candidate.

Local asset checkpoint on 2026-11-06: the current Release backend was configured
and rebuilt before running the canonical release script with
`-SkipBackend -SkipFrontendInstall`; no dependency restoration was needed.
The script now explicitly passes `--publish never` to both packaging commands.
The bundling/version guards passed, and at that checkpoint `dist/` contained the
1.10.0 signed sideload AppX, portable ZIP, unsigned Store AppX, public certificate
and unpacked app. Previous local outputs were preserved rather than deleted.

All three archives have identical application ASARs and the expected native
payloads, MIDI mappings and licences. Their versions, x64 package identities,
capabilities and associations were verified; signed native payload code matches
the Release binaries, and the sideload/package executable signatures passed
Windows and SDK verification. The Store package is deliberately unsigned and
not locally installable. Project benchmark/e2e/test/cache directories and the
checked development tools are absent from the application ASAR.

The actual signed executable extracted from the portable ZIP passed an
isolated-profile smoke test using its own bundled backend, with Electron
45.2.2, sandboxed renderer, no renderer Node globals and working WebGL.
A copy of the frozen released project opened and saved as 1.10.0; WAV/MP3
mixdowns contained about two seconds of audio and the MP3 reimported.
The original project fixture was unchanged. This is not hardware/listening,
native-dialog or installed/Store-upgrade acceptance; the final Store pass
leaves `dist/win-unpacked` unsigned, so the signed portable ZIP is the preferred
local smoke-test artefact.

Build, gate, audit, signature, ASAR and portable-smoke evidence is preserved at
repository-root `.cache\release-testing\20261106T134329`, with prior assets in
its `previous-dist` subdirectory. Only the existing signing certificate was
reused. No application was installed, no certificate trust was changed, and
nothing was published/uploaded, committed or tagged.

Subsequent local acceptance found that Windows treated the menu buttons as
window-drag regions even though browser-driven menu clicks passed. The title
overlay geometry and drag-spacer paint ordering were corrected. A new
Windows-native hit-test journey covers menus, project-name controls, window
buttons and retained drag areas in restored and maximised windows.
Lint/typecheck, 35 focused menu unit tests and four related e2e journeys passed.
All local assets were refreshed, and the extracted signed portable passed the
same native hit-region checks plus project open/save and WAV/MP3 export/reimport.
Evidence and the superseded local assets are preserved under
`.cache\release-testing\20261106-menu-fix`. At that checkpoint, manual acceptance
was still pending; the later sign-off is recorded above.

## Dependency maintenance (1.10.0)

Plan established on 2026-11-04 and implemented for the then-current 1.10.0
release. The stage statuses below preserve their dated checkpoints; the 1.10.0
release record above supersedes their then-pending manual acceptance. Deferred
upgrades remain deferred. Recheck version availability and advisories before any
future update; this historical plan does not authorise new builds, publication
or tags.

**Status reviewed 2026-11-06:** the accepted migrations below are implemented.
The dated checkpoints preserve the state at each stage, not the current
dependency tree; current pins live in `frontend/package.json`,
`frontend/pnpm-lock.yaml` and `backend/CMakeLists.txt`. Local distribution builds
and an extracted-portable smoke test passed again on 2026-11-06; the earlier
2026-11-04 checkpoint is retained below. Manual testing/listening is now confirmed;
the unconfirmed checks and security-risk disposition are recorded above.
RNNoise/ONNX Runtime and vue-tsc deferrals remain as recorded. The fresh audit
is recorded in the release-acceptance checkpoint above; earlier dated findings
remain historical.

Release-age cleanup completed 2026-11-06: removed the expired exact-version
`electron@45.2.2` acknowledgement from `frontend/pnpm-workspace.yaml`.
`pnpm install --frozen-lockfile` passed the supply-chain policy check without
the exception. The lockfile SHA-256 is unchanged and installed Electron remains
45.2.2; no dependency upgrade or release was performed by that cleanup.

### Sequence and checkpoints

Each numbered stage is a separate dependency diff. Substeps run and pass their
gate independently; do not combine them into a blanket update. A failing gate
stops that stage before the next dependency changes.

| Stage | Change | Regression gate | Status |
| --- | --- | --- | --- |
| 0 | Establish the unchanged lockfile baseline; rebuild the Debug backend and test executable. | Frontend gate F and backend CTest gate B. Record existing audit findings separately from test failures. | Passed 2026-11-04 |
| 1 | Playwright 1.62.1 to 1.64.1 only; keep Electron and the backend unchanged. | F; confirm the lockfile changes only the Playwright package family and removes its unused optional dependency. | Passed 2026-11-04 |
| 2 | Update music-metadata to 11.16.1, then Zod to 4.6.7, then Vue and its matching subpackages to 3.5.44, one substep at a time. | F after each substep; metadata/cover-art parsing, rejected bridge payloads, project/store state and saved-project round trips must remain covered. | Passed 2026-11-04 |
| 3 | Vite 7.3.6 to 7.3.7, then Vitest and coverage-v8 together to 4.1.12. Keep electron-vite 5 and TypeScript 5.9. | F after each substep; remove the unsupported coverage.all option, retain explicit coverage includes and compare coverage scope rather than accepting a smaller report. | Passed 2026-11-04 |
| 4 | Electron 42.8.1 to policy-eligible 45.2.1, then 45.2.2 as a separate patch with explicitly approved early adoption. If a demonstrated regression blocks 45, evaluate supported 44.10.2 separately instead of reverting to unsupported 42 for release. | F plus sandbox/preload, GPU/WebGL, native-dialog, file-association and startup/recovery checks; packaged acceptance P remains outstanding until authorised. | Development gates passed 2026-11-04, including 45.2.2; manual/packaged acceptance pending |
| 5 | JUCE 8.0.12 to 8.0.17-security; explicitly update the cached CMake pin. Do not combine with JUCE 9. | B, native lint and F against the rebuilt engine; audio/device/plugin acceptance A. Reopen the frozen released project fixture unchanged. | Development gates passed 2026-11-04; audio/device/plugin acceptance pending |
| 6 | Update electron-builder within stable 26, then refresh remaining vulnerable transitives through their parents or narrowly scoped compatible overrides. | F, dependency-path/advisory review and P when authorised. Preserve hoisted linking and build-script permissions. | Development gates passed 2026-11-04; minimatch technical deferral documented, release-risk decision and packaged acceptance pending |
| 7 | LAME 3.100.1 to a verified 4.0 Windows bundle, carrying its libmpg123 decoder DLL through download, native copy and packaging filters. | B and F; MP3 decode/encode, metadata, duration and truncated-input checks; inspect DLL dependencies and licences, then P when authorised. | Development gates passed 2026-11-04; listening and packaged acceptance pending |
| 8 | PixiJS 8.19.0 to 8.22.0, IXWebSocket 11.4.5 to 12.1.0 and Rubber Band 3.3.0 to 4.0.0 separately, in that order. | F for PixiJS; B and F for native changes; rendering measurements for PixiJS, reconnect/shutdown checks for IXWebSocket and A for Rubber Band. | Development gates passed 2026-11-04; manual/audio and packaged acceptance pending |
| 9 | Consider RNNoise 0.2 and CPU-only ONNX Runtime 1.31.1 independently, only with reproducible models and measured benefit. | B, F and A; preserve fixed model weights, numerical parity, CPU fallback and GPU availability. | Evaluated 2026-11-04; both upgrades deferred, existing model/runtime pins retained |
| 10 | Consider Pinia 4, vue-tsc 3, ESLint 10, Vite 8/electron-vite 6, Vitest 5 and pnpm 12 as separate migrations. | F after each migration and P for build/packaging changes. TypeScript 7 waits for compatible lint/type tooling. | Development gates passed 2026-11-04 for five migrations; vue-tsc 3 deferred; manual/packaged acceptance pending |

Baseline on 2026-11-04: lint and typecheck passed; all 2,449 frontend unit
tests across 195 files passed with coverage; all 35 e2e journeys and all 513
backend CTest cases passed. No assertions, timeouts or fixtures were changed.

Stage 1 checkpoint on 2026-11-04: Playwright, playwright-core and
@playwright/test resolve to 1.64.1. Lint and typecheck passed again; the same
2,449 unit tests across 195 files and all 35 e2e journeys passed. Coverage
scope and aggregate percentages are unchanged. Electron, Vite, Vitest, Vue,
Zod and the backend remain at their baseline versions. The only other lockfile
removal is Playwright's now-unused optional fsevents 2.3.2. The audit still
reports the same 72 findings; the security updates in later stages remain
outstanding. No distribution assets were built.

Stage 2 checkpoint on 2026-11-04: each substep passed F before the next
dependency changed. Each run passed lint, typecheck, all 2,449 unit tests
across 195 files and all 35 e2e journeys. Coverage scope and aggregate
percentages are unchanged; no assertions, timeouts or fixtures were changed.

| Substep | Resolved version | Remaining audit findings |
| --- | --- | --- |
| music-metadata | 11.16.1 | 69; three metadata-parser advisory matches removed. |
| Zod | 4.6.7 | 68; the collection-validation memory-exhaustion advisory match removed. |
| Vue runtime and its compiler/server-renderer dependencies | 3.5.44 | 67; the server-renderer attribute-name advisory match removed. |

The final audit still has two critical, 24 high, 31 moderate and ten low
findings. These remain for later stages; passing tests does not clear them.
Vue's runtime dependency tree is aligned at 3.5.44, while vue-tsc 2.2.12
retains its separate 3.5.41 compiler-core/compiler-dom/shared tooling tree.
Its migration and the remaining vulnerable transitive paths are not part of
this stage. The lockfile also updates music-metadata's content-type dependency
and Vue's Babel/PostCSS/source-map dependencies. No application-source changes
were needed. Application versions remain 1.10.0; Electron, Vite, Vitest and
native dependencies are unchanged. No distribution assets were built.

Stage 3 checkpoint on 2026-11-04: Vite passed F before Vitest changed;
Vitest and coverage-v8 then passed F together. Each substep passed lint,
typecheck, all 2,449 unit tests across 195 files and all 35 e2e journeys.
Vitest 4 required four callback declarations in two test harnesses to use
their existing production types rather than the widened mock return type.
No application code, test assertions, timeouts or fixtures were changed.

| Substep | Resolved version | Remaining audit findings |
| --- | --- | --- |
| Vite | 7.3.7 | 62; five Vite advisory matches removed. |
| Vitest and coverage-v8 | 4.1.12 | 56; six more advisory matches removed, including both critical tinypool findings. |

Tinypool is absent from the lockfile. No new advisory IDs appeared; the final
audit has zero critical, 23 high, 24 moderate and nine low findings.
electron-vite remains 5.0.0 and TypeScript remains 5.9.3. Application versions
remain 1.10.0; Electron and native dependencies are unchanged. No distribution
assets were built.

Vite preserved the exact coverage scope and metrics. For Vitest 4, only the
removed `coverage.all` option was deleted; explicit includes and excludes
remain intact. Both providers report the same 272 source paths, including
all 38 previously uncovered files. The new AST remapper counts 801 actual
functions in those uncovered files instead of 38 file-level entries,
and removes line-coverage credit for imports, re-exports and uncalled
function declarations. Checked LCOV examples include `laneLayout.ts`,
`inboundValidation.ts` and the bridge facade. This is a measurement change,
not a smaller test suite or omitted source files; percentages are rebaselined
below, with no threshold relaxation.
See the [Vitest 4 coverage migration](https://v4.vitest.dev/guide/migration#v8-code-coverage-major-changes).

| Coverage metric | Vitest 3.2.7 | Vitest 4.1.12 |
| --- | --- | --- |
| Statements | 63.29% | 55.67% |
| Branches | 80.30% | 51.76% |
| Functions | 75.47% | 56.09% |
| Lines | 63.29% | 58.05% |

Stage 4 development checkpoint on 2026-11-04: Electron resolves to 45.2.1,
with Chromium 156.0.8078.75 and Node 24.22.1 confirmed in the running
application. Application versions remain 1.10.0. Only Electron changes in
the dependency lockfile; native dependencies and build tooling are unchanged.
Lint, typecheck, all 2,449 unit tests across 195 files and all 35 e2e
journeys passed. All 272 coverage source paths and aggregate metrics match
Stage 3 exactly. The cold-launch journey now checks the renderer's actual
Windows sandbox state through the public process-metrics API; this assertion
passed both before and after the upgrade. No assertions were weakened and
no timeouts, fixtures or application source code changed.

The planned 45.2.2 was published at 2026-11-03T21:43:24.912Z and was still
inside pnpm's release-age gate. Installation initially generated an exception;
it was removed, and the original lockfile was restored before resolving the
eligible 45.2.1 instead. No release-age exceptions or other security-policy
changes remain. Revisit 45.2.2 after it becomes eligible and repeat F as a
separate patch checkpoint; its Chromium and Node updates are not included here.
See the [45.2.1](https://releases.electronjs.org/release/v45.2.1) and
[45.2.2](https://releases.electronjs.org/release/v45.2.2) release notes.

Electron 45.2.2 eligibility rechecked at 2026-11-04T20:17Z: its npm
publication age was approximately 1,354 minutes, still below pnpm's
[default 1,440-minute minimum](https://pnpm.io/settings/dependency-resolution#minimumreleaseage).
The earliest eligible time is **2026-11-04T21:43:24.912Z**, based on the
package publication time, not the earlier GitHub release timestamp.
At that check, 45.2.1 was retained without manifest, lockfile or policy changes,
and no candidate regression result was claimed. The 45.2.2 notes list
Chromium 156.0.8078.80, Node 24.22.2 and a removeInsertedCSS correction,
but do not enumerate CVEs. The later follow-up checkpoint below records the
user-approved early adoption and its separate regression results.

The audit fell from 56 to 44 findings: zero critical, 18 high, 20 moderate
and six low. All 12 removed advisory IDs belonged to Electron; none were
added, and no Electron advisory matches remain in this report. Outstanding
transitive findings still require the later maintenance stages.

The [Electron breaking-change review](https://www.electronjs.org/docs/latest/breaking-changes)
covered versions 43 through 45, particularly removed sandbox-preload Node
shims, native IPC event emitters, Windows ANGLE packaging and ASAR descriptor
restrictions. The built CommonJS preload requires only `electron` and uses
none of the removed Buffer/timer globals. Existing sandbox, context isolation,
navigation restrictions, permission denial and CSP are unchanged. Three
normal application-root launches per version also confirmed preload
`getAppInfo()` agrees with the main process, no renderer Node globals are
exposed, and a real WebGL context is available and not lost.

Those observations reused one isolated probe profile, rather than a fresh
profile for every sample. Median first contentful paint was 248 ms before
and 196 ms after; median observed launch-to-ready was 2,183 ms before and
2,134 ms after. These are exploratory observations, not a controlled benchmark
or a claim of improved performance. Visual/scroll/zoom and real native-dialog
acceptance remain outstanding; e2e dialogs are stubbed. Installed upgrade,
ASAR and project-file-association checks remain under P. No distribution
assets were built, and this checkpoint is not full release acceptance.

Stage 5 development checkpoint on 2026-11-04: JUCE is pinned to
8.0.17-security, not JUCE 9. Both the normal Debug build cache and the
standard Ninja lint cache were explicitly repinned; changing the CMake default
alone would have left them on 8.0.12. A separate test-enabled Ninja validation
tree was configured at `backend\build-release\stage5-juce`, and strict
clang-tidy 22.1.8 passed all 160 backend source files against the new headers
with no warnings. The rebuilt Debug backend and its Windows version metadata
remain 1.10.0.

The [upstream security release](https://github.com/juce-framework/JUCE/releases/tag/8.0.17-security)
hardens WAV/AIFF channel counts and metadata, JSON/XML/ValueTree parsing,
ZIP extraction, image decoding and OSC nesting. JSON, XML elements and streamed
ValueTrees now have a 256-level nesting limit; XML external entities require an
explicit input source. These upstream protections are retained, not bypassed.
The release also includes intervening JUCE 8 fixes such as the VST3 scan-context
leak fix; no measured performance improvement is claimed.

Two plugin call sites required migration: editor creation now uses
`createEditorAndMakeActive()`, preserving active-editor tracking, and the scan
worker transfers format ownership with `std::unique_ptr`, matching the existing
catalogue code. No audio-graph, bridge, project-schema, driver or model changes
were made.

All 514 native CTest cases passed, including one new malformed-WAV regression
that first failed on 8.0.12. After the final format-ownership migration, its
13 plugin/scanner and WAV regression cases passed again. Frontend lint,
typecheck, all 2,449 unit tests across 195 files and all 35 e2e journeys passed
against the rebuilt engine. All 272 frontend coverage source paths and aggregate
metrics match Stage 4 exactly. The frozen released-project journey passed;
fixture hashes are unchanged. No assertions, timeouts or existing fixtures
were weakened or regenerated.

The JavaScript audit remains at 44 findings with the same advisory IDs and
severity counts as Stage 4; it does not scan JUCE. Application versions and all
other dependency pins are unchanged. No distribution assets were built.

Audio/device/plugin acceptance A remains outstanding, including listening,
dropout/headroom measurements, real MIDI devices and third-party VST3 editor
and state restoration. In particular, upstream WASAPI shared mode now
advertises only the OS-default buffer size; check saved buffer preferences and
reported latency on target devices. Existing automated playback/export and
recording tests do not replace that hardware acceptance or packaged gate P.

Stage 6 development checkpoint on 2026-11-04: electron-builder was updated
from 26.15.3 to 26.18.0 and passed F before any further dependency changes.
A separate compatible transitive refresh then passed F again. Both substeps
passed lint, typecheck, all 2,449 unit tests across 195 files and all 35 e2e
journeys. All 272 coverage source paths and their individual metrics match
Stage 5 exactly. Application versions remain 1.10.0; no application/native
source, assertions, timeouts or fixtures changed.

The builder review covered Windows pnpm workspace detection, pnpm 11 dependency
collection, ASAR path containment and AppX XML escaping. Upstream deliberately
keeps builder-util at 26.16.0 and changes its blockmap hash dependency from
@noble/hashes 2.3.0 to 1.8.0; its packages were not forced onto matching
versions. @electron/rebuild is now 4.2.1 and requires Node 22.12 or later;
the development and CI Node 24 environments satisfy that requirement.

| Transitive family | Resolved patched versions |
| --- | --- |
| undici | 6.29.1 and 7.30.1 |
| brace-expansion | 1.1.21, 2.1.7 and 5.0.12 |
| fast-uri | 3.1.9 |
| js-yaml | 4.3.2 |
| postcss-selector-parser | 6.1.5 for the affected major 6 consumers |
| source-map-js | 1.2.2 throughout; the remaining 1.2.1 copy was removed |

Existing security floors were raised without forcing incompatible majors;
js-yaml and fast-uri overrides now explicitly target their existing majors
4 and 3. Hoisted linking, build-script permissions and release-age policy
are unchanged, with no release-age exclusions. Frozen installation passed.
These undici updates affect npm installer/build dependencies, not Electron's
embedded Node runtime.

The audit fell from 44 to **one moderate finding**, with zero critical, high
or low findings and no new advisory IDs. The remaining
[GHSA-g3hv-75wg-m249 / CVE-2026-118764](https://github.com/advisories/GHSA-g3hv-75wg-m249)
concerns glob-pattern amplification in minimatch. Its current GitHub range is
`>=7.0.0 <11.0.1`, fixed in 11.0.1. The affected installed paths are:

| minimatch | Parent paths |
| --- | --- |
| 10.2.6 | electron-builder → app-builder-lib, including the dmg-builder route; the ESLint plugin/parser trees → @typescript-eslint/typescript-estree |
| 9.0.9 | electron-builder → app-builder-lib → @electron/universal; vue-tsc → @vue/language-core |

Those parents require major 9 or 10, not the patched major 11. A blanket
override would also break legacy callable-export consumers such as ASAR.
Disposition: defer remediation to compatible upstream fixes or separately
reviewed parent migrations; do not suppress the finding or claim security
release acceptance. The registry still reports `<11.0.1`, also listing
3.1.5 and 5.1.9 below GitHub's updated lower bound; that metadata discrepancy
does not clear the affected 9/10 paths. All reported paths are development
dependencies, and minimatch is absent from the collected production closure.

Both sideload and Store configurations passed the builder's real loader and
schema validator without configuration changes. Its pnpm collector returned
the same 53 production module names after remediation, with installed package
names/versions and declared production dependency ranges verified. These checks
did not create an ASAR, sign, publish or build distribution assets. Packaged
acceptance P, including installed upgrades and AppX/ZIP contents, remains
outstanding; development validation is not full release acceptance.

Stage 7 development checkpoint on 2026-11-04: the standard RareWares LAME
4.0 x64 bundle replaces 3.100.1, with mpg123 1.33.7 as its decoder.
The separately patched q4 variant was not selected, and encoding presets
are unchanged. The [released upstream notes](https://svn.code.sf.net/p/lame/svn/trunk/lame/doc/html/history.html)
cover intervening encoder bounds fixes and AIFF-parser hardening; the
unreleased 4.1 hardening and speed changes are not included.

The [fetch helper](../scripts/Fetch-Lame.ps1) now pins the archive hash,
validates both staged runtime files before installation and refreshes old
standalone or incomplete installations. Custom downloads require a ZIP and
an explicit SHA-256; standalone EXE downloads are no longer supported.
Focused checks passed for refresh/idempotency, forced refresh, bad hashes,
missing DLLs, wrong versions and explicit archive-entry selection.
The [bundle README](../backend/third_party/lame/README.md) records the pin
and developer workflow changes.

The archive's actual DLL name is `libmpg123-0.dll`, not the underscore spelling
on the download page. CMake requires it beside `lame.exe` and copies both files
beside the backend and test executable; a real configure with the DLL missing
failed as intended. PE inspection confirms x64 binaries: LAME imports the
decoder and KERNEL32; the decoder imports only KERNEL32, msvcrt and SHLWAPI.
Source, Debug-backend and test-directory runtime hashes match the verified
bundle. Both packaging configurations validate and include the exact DLL name.
The unchanged upstream mpg123 `COPYING`, including the LGPL 2.1 text, is now
tracked and included by the packaging rules; attribution and source links are
updated. No unused `lame_enc.dll` is installed or packaged.

Decode-cache generation 4 lazily replaces output from the old decoder.
A new regression first demonstrated stale generation-3 reuse, then passed
after the bump; it checks replacement and successful old-entry cleanup.
Another new native regression exercises production MP3 export and the bundled
decoder at 128/192/320 kbps with no JUCE fallback. All **516 CTest cases**
passed against the rebuilt Debug engine, and strict clang-tidy 22.1.8 passed
the changed production source with no warnings.

Ten synthesized old/new decode comparisons covered CBR, VBR, missing Xing
headers, 44.1/48 kHz and stereo/mono. Sample counts and gapless timing matched;
PCM samples differed by at most one 16-bit unit. Unicode and shell-metacharacter
filenames encoded and decoded successfully. The application metadata parser
preserved title, artist, bitrate and its existing frame-based duration estimate;
that estimate is not the decoded WAV's exact sample duration.

One compatibility limitation is recorded rather than hidden: music-metadata
11.16.1's extended-LAME-tag version guard skips ReplayGain for version 4.0.
The new file still contains the same ReplayGain value, verified with its
existing tag decoder, and Silverdaw does not consume that field. No vendor
parser patch or music-metadata major migration was folded into this stage.
Garbage MP3 input failed explicitly without hanging. A half-truncated MP3
produced the same partial decode with exit zero in both old and new LAME;
this stage does not claim to add strict truncated-MP3 rejection.

Frontend lint, typecheck, all 2,449 unit tests across 195 files and all 35 e2e
journeys passed against the rebuilt engine. All 272 coverage reports match
Stage 6 exactly. The frozen released-project fixture, assertions and timeouts
are unchanged. Application versions remain 1.10.0; no project/preferences,
tempo/beat-marker or model changes were made. JavaScript dependencies and the
audit remain unchanged at one moderate development-tooling minimatch finding;
that audit does not scan these native binaries.

Listening acceptance and packaged gate P remain outstanding, including clean
machine DLL loading, installed upgrades and AppX/ZIP contents. No distribution
assets were built, and no speed or subjective audio-quality improvement is
claimed from these development checks.

Stage 8 development checkpoint on 2026-11-04: PixiJS 8.22.0,
IXWebSocket 12.1.0 and Rubber Band 4.0.0 passed their independent checkpoints
in that order. Each substep passed F: lint, typecheck, all 2,449 unit tests
across 195 files and all 35 e2e journeys. All 272 coverage reports match
Stage 7 exactly. Both native upgrades passed all **517 CTest cases** and
strict clang-tidy 22.1.8 on all 160 production sources against the new
dependency headers. Debug and Ninja lint caches were explicitly repinned;
their actual warp compile flags retain KissFFT, libsamplerate and static
linkage. Application versions remain 1.10.0.

PixiJS's [8.20](https://github.com/pixijs/pixijs/releases/tag/v8.20.0),
[8.21](https://github.com/pixijs/pixijs/releases/tag/v8.21.0) and
[8.22](https://github.com/pixijs/pixijs/releases/tag/v8.22.0) notes cover
geometry/resource teardown, multi-renderer text/graphics, WebGL text recovery
and draw-loop fixes. Only PixiJS changes in the JavaScript lockfile; no
application-source migration or release-age exception was needed. The
CSP-safe shader patch and explicit WebGL preference are unchanged.

Three isolated Electron runs per version used copies of the unchanged released
fixture, populated through the UI with eight tracks, plus 48 zoom gestures,
three Clip Editor open/close cycles and a forced WebGL context loss per run.
Both versions recovered on a fresh timeline canvas without renderer errors.
RAF frame-interval medians stayed at 16.7 ms; per-run sampled scene-rebuild
medians were 1.9-2.3 ms before and 2.1-2.3 ms after. Pixi/WebGL initialisation
was 67-76 ms before and 52-63 ms after. Slower project-open observations
coincided with longer Windows audio-device opens, which were logged separately.
These small development samples are not a controlled GPU benchmark or proof
of an application-wide speed improvement.

The [IXWebSocket release](https://github.com/machinezone/IXWebSocket/releases/tag/v12.1.0)
fixes a reconnect/shutdown race and improves MSVC type compatibility. Its
HTTP-server path-traversal fix is included, but Silverdaw does not use that
file handler. Loopback-only binding, per-session AUTH, text control messages
and disabled TLS/zlib are unchanged. The new permanent bridge regression
passed on 11.4.5 before the update, then passed 20 repeated runs on 12.1.0.
It authenticates a real client, restarts the server three times and stops the
live server and automatically reconnecting client. The full e2e suite also
passed actual engine-crash recovery and saved-project restoration.

Rubber Band's [4.0 changelog](https://github.com/breakfastquay/rubberband/blob/v4.0.0/CHANGELOG)
keeps the existing stretcher API binary-compatible and adds a separate
pitch-only API, which this update does not adopt. The reviewed R2
stack-overflow fix is confined to offline study. The existing source list,
warp modes, transient/pitch policy, ratio mapping and latency/padding handling
are unchanged. CMake now supplies upstream's `RUBBERBAND_STATIC` definition;
the include-path shim is still needed in 4.0 and was retained without patching
fetched source.

Development-only production exports compared the same two-second fixture
before and after Rubber Band across `rhythmic`, `tonal` and `complex`,
tempo ratios 0.6/1.25, pitch shifts -5/0/+5 semitones and 44.1/48 kHz.
All **36 stereo 32-bit-float exports** had identical PCM hashes, frame counts,
RMS and peak levels. This supplements the existing live-pitch, extreme-ratio,
seek/window and warped-export regressions; it is not listening acceptance
for arbitrary material or a real-time headroom measurement.

Existing assertions, e2e timeouts and the frozen fixture are unchanged.
No project/preferences, tempo/beat-marker or model changes were made.
The JavaScript audit remains at one moderate development-tooling minimatch
finding; it does not scan the native libraries. Manual visual, listening,
device/MIDI/plugin and performance acceptance A, plus packaged acceptance P,
remain outstanding. No distribution assets were built, and no release,
subjective quality or overall performance acceptance is claimed.

Stage 9 evaluation checkpoint on 2026-11-04: **no dependency versions changed**.
RNNoise and ONNX Runtime were reviewed independently; neither candidate
cleared the model/provider and measured-benefit prerequisites for an upgrade.
This is a recorded deferral, not a passed candidate regression gate.

RNNoise's latest tagged release is
[0.2](https://github.com/xiph/rnnoise/tree/v0.2). Its
[README](https://github.com/xiph/rnnoise/blob/v0.2/README) explicitly describes
the changed model format and separately downloaded model sources. Comparing
the inference source also shows a convolutional frontend and a different
recurrent-network layout, rather than the existing model's dense frontend
and VAD/noise/denoise layout. A hash-pinned model archive could make a 0.2
build reproducible, but would not preserve the trained model currently
compiled from 0.1.1's `src/rnn_data.c`. Retain 0.1.1 and the existing
`rnnoise_create(nullptr)` behaviour. A new-model cleanup migration requires
separate quality/listening acceptance, not just a FetchContent tag bump.

ONNX Runtime's latest CPU release is
[1.31.1](https://github.com/microsoft/onnxruntime/releases/tag/v1.31.1).
However, the default Windows build and both validation caches use
**Microsoft.ML.OnnxRuntime.DirectML 1.24.4**, not the optional CPU-only 1.26.0
branch. The [NuGet version index](https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/index.json)
still ends at stable 1.24.4; its package declares DirectML 1.15.4, matching
the pinned companion package. The default DLL supplies both GPU execution
and CPU fallback. Substituting the CPU-only archive would remove GPU support,
while changing only the optional CPU pin would not update the shipped
DirectML runtime or its CPU fallback.

The [DirectML guidance](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html)
now describes sustained engineering and points to WinML. A newer
DirectML-capable source build or a WinML/provider migration needs a separate
proposal against ADR 0009, with reproducible runtime dependencies, supported
Windows versions, GPU/CPU recovery and packaging checks. Neither migration
was attempted here. Later ORT releases report model-loader and kernel
validation hardening; retaining the current runtime is **not security
clearance** or a claim that those fixes are present in the shipped DLL.

The managed Mel-Band and BS-RoFormer files match every manifest size and
SHA-256. All four htdemucs backup specialists are absent from that managed
root; user-located override directories were not searched. No model files
were changed or downloaded. A candidate comparison must cover the unchanged
quality and backup weights, with declared numerical tolerances, cold/warm
load and inference timings, memory, CPU fallback and GPU availability.
Include the intervening releases' FP16 execution and telemetry/build-default
changes in the compatibility review, rather than relying on API compilation.
The existing RoFormer/rhythm probes and `SilverdawStemEval` provide the
development harnesses; no candidate benchmark or inference-parity result is
claimed from this evaluation.

All **31 selected existing native regressions** passed on the unchanged
baseline, including RNNoise determinism/noise reduction, stem cancellation,
GPU-fallback quarantine/progress/publication and both spectral adapters.
Backend, runtime DLL and embedded-model hashes were recorded for comparison.
These checks do not replace candidate B/F/A gates or real GPU validation.
Application versions remain 1.10.0; no provider options, project/preferences,
model manifests, security controls or distribution assets were changed.

Stage 10 checkpoint on 2026-11-04: the frontend majors were evaluated in the
agreed order, independently. Each accepted migration passed F before the next
dependency changed: lint, typecheck, all **2,449 tests across 195 files** and
all **35 e2e journeys**. The backend and application versions are unchanged.

| Substep | Result |
| --- | --- |
| Pinia 2.3.1 to 4.1.0 | Accepted with its required @vue/devtools-api 8.2.1 peer; existing ID-first stores and Vue 3 APIs remain compatible. |
| vue-tsc 2.2.12 to 3 | Deferred after both 3.3.14 and 3.1.8 rejected live template refs; 2.2.12 restored and revalidated. |
| ESLint 9.39.5 to 10.14.0 | Accepted with @eslint/js 10.0.1 and eslint-plugin-vue 10.12.0. |
| Vite 7.3.7 to 8.3.5 and electron-vite 5.0.0 to 6.0.0 | Accepted together, retaining compatible Vue/Tailwind plugins and production bundle boundaries. |
| Vitest and coverage-v8 4.1.12 to 5.1.0 | Accepted as a matching pair with unchanged test discovery, isolation and assertions. |
| pnpm 11.15.0 to 12.16.1 | Accepted through the single packageManager pin; repeated frozen installs and the production collector passed. |

Pinia's ESM-only distribution is compatible with the renderer build. Its new
production dependencies have MIT licences. No store ownership, persistence
or project semantics changed.

The checker candidates reported seven TS6133 errors on refs used by string
template bindings in five components, including refs owned by composables.
The upstream reports
[vuejs/language-tools#6147](https://github.com/vuejs/language-tools/issues/6147)
and [vuejs/language-tools#5981](https://github.com/vuejs/language-tools/issues/5981)
describe these cases. No live refs were removed, no dummy uses or casts were
added, and unused-variable checking was not weakened. Revisit with a verified
checker fix or a separately scoped template-ref ownership migration.
TypeScript remains 5.9.3.

ESLint's new recommended checks found ten dead assignments in nine files.
Only redundant initialisers, a loop-local temporary and unused final index
increments changed; control flow and audio arithmetic are preserved. The
flat config and explicit browser/Node globals remain intact. Effective-rule
comparisons retained existing severities; the removed Vue
component-tags-order rule is replaced by block-order at the same severity.
No rules were disabled.

The [Vite 8 migration](https://vite.dev/guide/migration) changes the bundler
and transforms to Rolldown/Oxc. The config now uses rolldownOptions and
electron-vite's build.externalizeDeps API. All metadata parsers and their
pure-JS dependencies remain bundled; an emitted-bundle probe found no bare
third-party runtime imports across the 20 main/preload bundles. The preload
remains index.cjs, and the actual renderer sandbox assertion passed.
Three additional real Electron/WebGL runs exercised eight imported tracks,
zoom, repeated Clip Editor opening/teardown and context loss/rebuild without
renderer errors. This is development compatibility evidence, not packaged
acceptance or an overall performance claim.

The [Vitest 5 migration](https://vitest.dev/guide/migration/)
changes default mock clearing and coverage matching/reporting. Explicit
clearMocks: false preserves the previous mock-history policy; no test mocks,
assertions or timeouts changed. The config uses import.meta.dirname instead
of a loader-provided __dirname. Coverage includes/excludes are unchanged,
and every checkpoint retains exactly **272 source paths**.

Coverage changes were reviewed rather than accepted as a smaller report.
ESLint cleanup removes three covered line/statement initialisers; functions
and branches are unchanged. Vite/Oxc changes line mapping in 13 sources,
with identical statement, function and branch totals and coverage in every
file. Vitest's updated AST mapping and Istanbul reporting change counters in
ten sources; a second run reproduced every metric exactly. These are new
reporting baselines, not claimed coverage gains. pnpm 12 preserves the final
report exactly:

| Metric | Covered / total | Percentage |
| --- | --- | --- |
| Statements | 10,947 / 19,664 | 55.67% |
| Branches | 6,476 / 12,521 | 51.72% |
| Functions | 1,891 / 3,371 | 56.09% |
| Lines | 9,881 / 17,025 | 58.03% |

pnpm 12 adds a separate generated package-manager document to the YAML
lockfile. The application dependency-graph document is byte-identical to
the preceding checkpoint; repeated frozen installs leave the complete
lockfile unchanged. Existing hoisted linking, build permissions, security
overrides and release-age policy are retained, with no age exceptions.
Node 24 remains compatible, and CI/setup already resolve the packageManager
pin dynamically. The actual electron-builder 26.18.0 production collector
returned the same dependency set under pnpm 11 and 12; both packaging configs
passed schema validation without building distribution assets.

Every accepted substep's JavaScript audit still reports one moderate
development-tooling minimatch finding, GHSA-g3hv-75wg-m249 /
CVE-2026-118764. The final production-only audit reports zero findings;
neither result scans native libraries. No incompatible minimatch override or
advisory suppression was added. Native executable/runtime hashes and the
frozen released-project fixture are unchanged. Manual/audio/device/plugin
acceptance A and packaged acceptance P remain outstanding. No commits,
tags, distribution assets or releases were created.

Minimatch security close-out review on 2026-11-04 (before the
[1.13.0 release](#release-acceptance-1130)): **no compatible dependency
fix was available at that checkpoint**. The official
[GHSA-g3hv-75wg-m249 / CVE-2026-118764](https://github.com/advisories/GHSA-g3hv-75wg-m249)
and the current registry audit now agree on the affected range
`>=7.0.0 <11.0.1`. The previously recorded registry-range discrepancy is
resolved, not the vulnerability. The remaining finding is moderate severity.

The advisory describes CPU/memory denial of service when an attacker supplies
a glob pattern to first-phase preprocessing with optimizationLevel >= 2.
This is a dependency advisory, not a demonstrated exploit in Silverdaw.
The installed affected paths are:

| minimatch | Current parent paths |
| --- | --- |
| 10.2.6 | ESLint directly and through @eslint/config-array; @typescript-eslint/typescript-estree; electron-builder through app-builder-lib. |
| 9.0.9 | vue-tsc through @vue/language-core; electron-builder through app-builder-lib and @electron/universal. |

Registry metadata was checked for the latest relevant parents. ESLint
10.14.0, @eslint/config-array 0.23.5 and even the newer typescript-estree
8.72.1 still require minimatch 10. app-builder-lib 26.18.1 retains both its
major-10 dependency and @electron/universal 2.0.3's major-9 path; its
27.0.0-alpha.14 prerelease still requires major 10. Neither builder version
was installed. The latest published minimatch 9 and 10 releases remain
9.0.9 and 10.2.6. The first fixed release is 11.0.1, with 11.0.4 now latest,
but that major is outside these parents' supported ranges. The newer Vue
checker removes its minimatch dependency, but its Stage 10 compatibility
failures remain a separate blocker, and it would not fix the other paths.

No direct minimatch imports or optimizationLevel settings were found in
frontend application source. The current production-only audit reports zero
findings, and the actual electron-builder production collector excludes
minimatch. Both builder configurations still pass schema validation.
These checks support a development/build-tooling exposure boundary; they do
not prove that all transitive tooling call sites are unreachable with
malicious input, or validate the contents of an unbuilt distribution.

**Disposition: defer technical remediation; release-risk acceptance remains
pending.** Do not force a cross-major override, locally fork the matcher just
to obtain a clean audit, or suppress the advisory. Treat untrusted changes to
build/lint configuration and glob patterns as code-review inputs, and do not
run untrusted builds with elevated privileges or release credentials. This
review does not itself grant a security waiver or change CI permissions.

Recheck for a patched 9/10 backport or parent releases that officially adopt
a fixed matcher before release and at the next dependency-maintenance pass.
Any candidate must retain release-age policy and pass F, preserve coverage
scope, and pass the real production-collector/configuration probes. Packaging
changes also require P when authorised. If a fix remains unavailable, the
release owner must explicitly decide whether to accept this bounded residual
risk or hold the release. Manifests, lockfile, overrides and runtime code are
unchanged by this review, so no dependency regression run is claimed.

Electron 45.2.2 follow-up checkpoint on 2026-11-04, after Stage 10: the user
explicitly approved using this already-released patch before the 24-hour
cooling-off cutoff, for then-unreleased Silverdaw 1.10.0. pnpm recorded one
exact-version acknowledgement, minimumReleaseAgeExclude: electron@45.2.2.
No other package or Electron version is exempted; build permissions, hoisted
linking and security overrides are unchanged. Remove this acknowledgement
after 2026-11-04T21:43:24.912Z and verify a frozen install without it.

The manifest and generated lockfile change only Electron from 45.2.1 to
45.2.2. The normal pnpm install encountered a Windows staging error while
preserving Vite's generated nested dependencies. Moving that specific folder
into a temporary session backup let pnpm restore it normally; no ACL changes,
user-process termination or package-manager downgrade was needed. The
Electron launcher downloaded its runtime on first execution. Frozen install
and the full frontend gate then passed.

Lint, typecheck, all **2,449 unit tests across 195 files** and all **35 e2e
journeys** passed. Coverage is identical to the final Stage 10 report across
all **272 source paths**. Three actual-runtime launches confirmed Electron
45.2.2, Chromium 156.0.8078.80 and Node 24.22.2, matching main/preload app info,
an actually sandboxed renderer, no exposed require/process/Buffer globals
and a live WebGL context. Three further eight-track runs passed zoom, repeated
Clip Editor teardown and WebGL context loss/rebuild without renderer errors.

The real production collector and both builder configuration probes are
unchanged. The full JavaScript audit still reports one moderate minimatch
finding; the production-only audit reports zero. Neither is native security
clearance. Application versions remain 1.10.0; native executable/runtime hashes,
application source, tests and frozen fixtures are unchanged. Temporary
recovery/profile directories were removed. Manual acceptance A and packaged
acceptance P remain outstanding; no distribution assets, commits, tags or
releases were created.

Local release-build checkpoint on 2026-11-04: the user explicitly authorised
rerunning all linting/tests and building every configured distribution for
local installation testing. The full frontend gate passed again: lint,
typecheck, **2,449 unit tests across 195 files**, **35 e2e journeys**, and
identical coverage across **272 source paths**. All **517 native tests**
passed in both Debug and Release. Strict clang-tidy 22.1.8 covered all
**160 production sources** without warnings.

The Release cache still held IXWebSocket 11.4.5 and Rubber Band 3.3.0; it was
explicitly repinned to 12.1.0 and 4.0.0 before configuring and rebuilding.
Actual fetched revisions were checked alongside JUCE 8.0.17-security and
RNNoise 0.1.1. The native build used four parallel jobs. A frozen pnpm install
passed before packaging. The previous 1.9.0 outputs were preserved in a named
session archive rather than deleted.

The canonical release script produced the signed sideload AppX, portable ZIP,
unsigned Store AppX, unpacked application and public certificate for 1.10.0.
Its existing bundling and version guards passed. The script now refuses to
overwrite packaging output used by running processes instead of terminating
apps by name; PowerShell parsing and six focused output-path guard cases
passed. Installed instances elsewhere are not blocked or terminated.

All three archives contain identical application ASARs and the expected nine
native binaries, MIDI mappings and licence notices. Store native payloads and
all bundled DLLs match the Release build byte-for-byte; locally signed native
executable payloads match after excluding only PE signing fields and
certificate data. The portable and sideload executable signatures match, and
Windows verified the portable app, backend and LAME signatures. SDK signtool
verified the sideload AppX without warnings or errors. Both AppX manifests
have version 1.10.0.0, x64, the correct distinct identities, microphone
capability and project association. The Store package is intentionally
unsigned and is not a local installation candidate. Only the existing
certificate was reused; no trust settings were changed. The final Store pass
left `dist/win-unpacked` unsigned; the smoke test used the signed portable ZIP.

An actual executable extracted from the portable ZIP passed an isolated-profile
smoke test using its own bundled backend, not a source-tree fallback. It
reported Silverdaw 1.10.0 and Electron 45.2.2, loaded the packaged main/CJS
preload, retained the renderer sandbox and exposed no Node globals. WebGL was
live. A copy of the frozen 1.4.1 project opened and saved as 1.10.0; WAV and MP3
mixdowns contained roughly two seconds of audio, and the MP3 reimported onto a
track. The original fixture was unchanged. The production-only audit reports
zero findings; the full audit retains the documented moderate minimatch risk.

Manual listening, hardware/performance acceptance and installed/upgrade
acceptance remain outstanding. The sideload identity differs from the Store
identity, so a sideload install alone cannot establish Store-upgrade behaviour.
No application was installed, no certificate was trusted, and no assets were
published or uploaded; no commits or tags were created.

### Regression gates

**F - frontend:** from `frontend`, run `pnpm lint`, `pnpm typecheck`,
`pnpm test:coverage` and `pnpm test:e2e`. Coverage executes the full Vitest
suite; a second plain unit run is unnecessary. The e2e command builds the
application bundles, not distribution assets, and runs all journeys against a
real backend with isolated test profiles. Use the existing audio device; do
not install or replace drivers automatically. Keep assertions, timeouts and
the frozen released-project fixture intact. Details:
[quality gates](developer-guide.md#quality-gates) and
[e2e harness](../frontend/e2e/README.md).

**B - backend:** from the repository root, use the MSVC developer environment:

```powershell
pwsh -NoProfile -File scripts\Invoke-DevShell.ps1 `
  "cmake --build backend\build --target SilverdawBackend SilverdawBackendTests --config Debug --parallel 4 && ctest --test-dir backend\build --build-config Debug --output-on-failure"
```

For native dependency changes, configure a dedicated test tree with explicit
new pins and `SILVERDAW_BUILD_TESTS=ON`; changing a CMake default alone does not
replace a cached value. Run the existing strict clang-tidy gate against the
new dependency headers using the pinned linter. Do not reuse stale binaries.

**A - audio and performance acceptance:** use identical input files, projects,
sample rates, block sizes, hardware and settings before and after the change.
Check playback/export agreement, warped and pitch-shifted clip length and
tails, loop boundaries, mute/solo skipping, recording alignment, device
recovery, MIDI and VST3 scan/editor/state restoration. Compare callback
headroom/dropouts, memory and elapsed import/export/separation time. Audition
audio changes; automated timing tests alone do not prove sound quality.
Compare renderer startup/first-paint latency and scroll/zoom responsiveness
when Electron or PixiJS changes. Hardware-dependent results must be recorded
as outstanding if the relevant devices are unavailable, never as passed.

**P - packaged acceptance:** only after explicit authorisation to build
distribution assets, verify the installed Windows x64 application and an
upgrade from a released installation. Check ASAR/main/preload loading,
backend/runtime/decoder DLLs, project-file associations, preferences, autosave
and old-project compatibility. A development launch is not a substitute.
Building local assets does not authorise publishing, tagging or releasing them,
installing the app, or changing certificate trust.

### Security and rollback rules

The initial audit reports 72 version-range matches: two critical, 26 high,
34 moderate and ten low. These include development dependencies and do not
establish exploitability. Electron is a shipped runtime despite being listed
in devDependencies, so production-only auditing is insufficient.

Capture `pnpm audit --json` and resolved dependency paths at each security
checkpoint. Prefer parent updates over overrides; do not force incompatible
minimatch/glob majors across consumers. A stage may leave documented baseline
findings, but final acceptance requires a disposition for every remaining
finding, not suppressed audit output.

Keep the previous manifest/lockfile diff and gate results for comparison.
If a stage fails, isolate its dependency change or revert only that stage's
owned edits; never overwrite unrelated work. Do not weaken sandboxing, CSP,
input validation, tests or persisted-state compatibility to pass an upgrade.
Model re-exports, algorithm changes, driver changes and release-version bumps
are outside these dependency stages.

## Performance maintenance (1.10.0)

Status reviewed 2026-11-06. Four focused changes are implemented and measured
on preserved packaged builds; five subsequent backend changes were measured
on source-built native runtimes:

| Stage | Implemented change | Evidence and limits |
| --- | --- | --- |
| C1 | Event-driven JUCE source preparation, preserving the deep-prefill barrier. | Large opening gains; the initial corpus screen still had a failure per arm. Later R1/R2/S1 screens are separate evidence, not replacements for those failures. |
| R1 | Share concurrent reads of one waveform-cache path without a persistent file cache. | Reduced retained waveform backing storage and sampled memory; no universal one-buffer-per-source guarantee. |
| R2 | Explicit transient scene ownership, retained clip pools and owned geometry disposal. | Reduced sampled private memory across the corpus; no clear FPS gain. |
| S1 | Serialize effective timing from the existing clip node instead of rescanning by ID. | Reduced dense-project post-Save As snapshot time; not a general disk-write or Ctrl+S speed claim. |
| Stress follow-up | Fixed five-pair A/A and five-pair A/B memory attribution study. | All 20 trials qualified and ten snapshot pairs matched. The initial +7.7% difference did not reproduce consistently; no exact original allocation cause or absence of all regressions was proved. No runtime change was justified. |
| Combined reference screen | Fixed five-pair M1/S1 comparison across all six projects, containing all four optimisations together. | Candidate 30/30, reference 29/30; reference no-PONG restart excludes chopped comparisons. Eligible large/stress/extreme opening and memory improved; two extreme candidate scroll tails slowed. No clear combined Save As gain. Full-corpus comparative acceptance remains incomplete. |
| Renderer follow-up | Ten ordinary R1/R2 extreme pairs followed by three separate profiled pairs. | Ordinary 20/20 passed; candidate-only scroll tails remain. Paired p95 +0.58%, descriptive interval -0.19% to +41.39%; only 3/6 profiles completed and CPU timestamp anomalies limit attribution. No new runtime fix justified. |
| Watchdog follow-up | Ten native-traced M1/S1 chopped pairs with passive heartbeat/guard observations. | Reference 4/10, final 10/10. All six failed reference traces remain in synchronous rebuilding, with incomplete serial preparation dominating completed-span time. No C1-only or universal-reliability claim; guards remain unchanged. |
| Silent native follow-up | Three fixed S1 playback/seek attempts per case, reusing existing scope timing without a renderer. | Functional 18/18, but chopped exceeds the 10 ms nominal scope budget in 13/15 steady drain windows, peaking at 15.972 ms. Extreme reaches 9.337 ms. Not complete-callback, xrun, acoustic or real-time acceptance; no speculative audio-path rewrite. |
| Native budget fixes | Settled transport-fade/EQ fast paths, bulk dry compensation history, ordered priming compaction and parity-preserving JUCE unity resampling. | Separate source-built three-pair comparison qualified 36/36. Dense-case median worst scopes fell 25–36%; chopped 9.105 → 6.584 ms, candidate peak 7.848 ms. Neither paired arm exceeded 10 ms; this does not prove historical overruns eliminated or complete-callback acceptance. Debug/Release native gates and scalar differential/patch checks passed. |

Measurements, confidence limits, original failures, complete workload/capture
provenance and preservation checks are in
[performance benchmarks](../frontend/performance/README.md). Stage-local
percentages must not be added or presented as a final cumulative speedup.
The inherited native trace lint warning was fixed separately after S1. The
native-budget fixes also passed the affected strict lint gate; frozen packaged
benchmark inputs remain unchanged. Five backend changes were measured separately
from the four packaged stages, not added to their speedup percentages.

The [release decision](#release-acceptance-1100) supersedes
the earlier investigation-first sequence. No further speculative optimisation
or broad profiling is scheduled following the manual testing/listening sign-off.

- Retain the original combined-screen and candidate-only scroll tails in the
  [follow-up](../frontend/performance/README.md#remaining-work-investigation-2026-11-06).
  Partial profiles and median parity do not prove smoother rendering. Reopen
  targeted CPU/GPU/allocation attribution only for a disruptive or reproducibly
  worse acceptance result.
- Retain the maintainer's manual testing/listening confirmation separately from
  complete-callback/device-xrun evidence and unconfirmed device/native-dialog/
  installed-upgrade coverage. Silent partial scopes and bridge-observed
  play/seek response do not establish absence of dropouts.
  Neither arm overran in the final paired native screen; historical overruns
  remain retained findings, not proved universally eliminated.
- Preserve the failed no-PONG traces and chopped reference exclusion. The
  historical expiry overlaps synchronous rebuilding and serial preparation;
  final bounded passes are not universal reliability proof. Do not relax
  watchdog/readiness guards, replace failed trials or claim full-corpus
  comparative acceptance from the incomplete reference.

Graph batching, shared readers, voice pooling and a broader diagnostics
overhead study are deferred unless concrete acceptance evidence justifies them.
The 1.10.0 release designation does not authorise further builds, publication,
installation, certificate-trust changes, commits or tags.

## 1. Product Scope

A Windows desktop DAW with an Electron frontend and a JUCE audio backend, aimed
at bedroom DJs, producers, and mixers who want to create mixes and mashups
easily. It is a studio creation tool, not a live-performance instrument. Focused
on:

- Remixing and mashup production
- Sample and loop-based workflows
- Stem separation and harmonic matching
- Fast import-to-arrangement pipeline

**Explicitly out of scope (permanently):** macOS/Linux or any cross-platform
port, and any hosted/web version — Silverdaw is a Windows desktop application
only. Also deprioritised: notation and live DJ performance.

---

## 2. UX Principles

The target is radical, beginner-friendly simplicity. These principles govern every feature and UI decision:

- **No unnecessary questions** — sensible defaults throughout; BPM and key detected automatically, warp applied on drop. Users adjust after the fact, not before.
- **Obvious affordances** — if a core action requires reading documentation, the UI has failed.
- **No modal dialogs for common actions** — inline editing, contextual panels, and right-click menus over popups wherever possible.
- **Progressive disclosure** — basic controls always visible; advanced options (warp mode, slice settings, routing) revealed on demand without cluttering the default view.
- **Immediate feedback** — waveforms render as files load, analysis results appear as they complete. Nothing blocks the UI.
- **Drag and drop everywhere** — from browser to timeline, between tracks, for reordering clips. Drag is the primary way to place and move audio.

---

## 3. Technology Stack

### Application Architecture

Silverdaw is split into two processes that communicate over a local WebSocket connection:

| Process               | Role                                                                   |
| --------------------- | ---------------------------------------------------------------------- |
| **Electron frontend** | All UI rendering, user interaction, drag and drop                      |
| **JUCE backend**      | Audio engine, DSP, file I/O, project state; no Silverdaw UI, but owns hosted VST3 editor windows |

The Electron process launches the JUCE backend as a child process on startup and terminates it on close.

### Frontend Stack

| Layer              | Choice                 | Rationale                                                                           |
| ------------------ | ---------------------- | ----------------------------------------------------------------------------------- |
| Shell              | Electron               | Native desktop integration, file system access, process management                  |
| Build tool         | electron-vite          | Electron + Vite + Vue preconfigured, HMR in development                             |
| UI framework       | Vue 3 + TypeScript     | Approachable, Composition API suits reactive audio state                            |
| State management   | Pinia                  | Vue's official store; clean API, TypeScript-first                                   |
| Timeline rendering | PixiJS                 | WebGL-accelerated; handles many clips and 60fps playhead without performance issues |
| Waveform display   | Custom PixiJS renderer | Draws peaks data supplied by backend; no additional library needed                  |
| Styling            | TailwindCSS            | Utility-first; fast to build consistent dark UI                                     |

### Backend Stack

| Layer           | Choice                      | Rationale                                                       |
| --------------- | --------------------------- | --------------------------------------------------------------- |
| Language        | C++17                       | Performance, JUCE compatibility                                 |
| Framework       | JUCE                       | Audio I/O, plugin hosting, project state; GUI module only for native plugin editors |
| Communication   | IXWebSocket loopback server | Low-latency local IPC                                           |
| Target platform | Windows (x64) only          | Permanent scope — Windows desktop only; no macOS/Linux port, no hosted/web version |

### Backend External Libraries

| Need                         | Library / approach                    | Status and notes                                                                                                                                              |
| ---------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Beat / tempo detection       | BTrack + MiniBPM                      | BTrack estimates beats and tempo offline. When its tempo is uncertain, an independent MiniBPM estimate helps resolve it (ADR 0028). |
| Audio resampling             | libsamplerate 0.2.2                   | Implemented via CMake `FetchContent`; used to convert analysis audio to BTrack's expected 44.1 kHz input.                                                     |
| Key detection                | Renderer Web Audio analysis           | Implemented. The renderer decodes audio, builds a chroma profile and stores detected keys on library items.                                                   |
| FFT                          | KISS FFT                              | Implemented as part of the BTrack vendor copy. No FFTW dependency.                                                                                            |
| Time-stretch / pitch shift   | Rubber Band Library                   | Implemented for real-time per-clip warp / pitch-shift playback.                                                                                               |
| Stem separation              | RoFormer quality models (default) + htdemucs-ft backup, via ONNX Runtime | Implemented; see Section 6. Primary engine is the MIT RoFormer quality models (Mel-Band RoFormer vocals + 4-stem BS-RoFormer drums/bass), used automatically once downloaded; htdemucs-ft is the backup, fetched on demand and used per stem when a pack is absent. CPU by default, optional DirectML GPU (auto CPU fallback). Weights downloaded on demand. Fast/Balanced/Best drives overlap on both engines. |
| Vocal-stem cleanup           | RNNoise (xiph, v0.1.1) + de-bleed     | Optional, model-aware post-separation vocal cleanup: htdemucs vocals get a cross-stem STFT Wiener de-bleed + RNNoise broadband denoise (BSD-2-Clause) + sub-bass high-pass/expander; the high-SDR RoFormer vocal skips the de-bleed and runs gentler denoise/expander. RNNoise is fetched and statically linked via CMake `FetchContent`. A separate per-run **Remove Reverb & Echo** option (`Dereverberator` STFT late-reverb subtraction + `VocalRestorer` level/presence restoration) is offered in the dialog, independent of the saved cleanup prefs. |
| Decoding unsupported formats | Renderer Web Audio + temp WAV | Web Audio covers many formats JUCE can't decode natively; the decoded WAV is cached for the backend to load. |

> **Note:** All Silverdaw interface rendering is handled by Electron. The
> backend links `juce_gui_basics` only for hosted plugins' native editor windows
> (ADR 0025); it does not draw the arrangement or application dialogs.

---

## 4. Communication Layer

### Transport

WebSocket on `ws://127.0.0.1:<port>` (loopback only). Electron main picks a free
port in `[8765, 8784]`, starts the JUCE backend with `--port`, and exposes the
chosen port plus a per-session AUTH token to the renderer over IPC. The renderer
connects directly; the backend gates every connection on the AUTH token.

The bridge is **text-only**: every envelope is a JSON `{ type, payload }`
frame. There is no binary frame plane. Bulk waveform, stem, recording, scratch
and mixdown data goes via disk — the backend writes a file and sends a small
notification pointing at its path; the renderer reads permitted files via
main's IPC. Bulk transfer is already implemented, not a future socket feature.

### Message Protocol

The wire-protocol contract lives in
[`frontend/src/shared/bridge-protocol.ts`](../frontend/src/shared/bridge-protocol.ts).
Inbound (backend → renderer) payloads are defined as `zod` schemas with the
TypeScript types derived via `z.infer<typeof XPayloadSchema>` so the schema is
the single source of truth; each `isXxxPayload` guard is a one-line
`safeParse(value).success` wrapper. Outbound (renderer → backend) payloads
are typed at each `send<K>()` call.
The facade re-exports the inbound and outbound contracts and shared schemas
such as `TrackExportStartSchema`, which also validates the export dialog.
The catalogue below illustrates the shape — see the TS file for the canonical,
type-checked list of every currently-defined envelope.

```jsonc
// Renderer → Backend (commands)
{ "type": "AUTH", "payload": { "token": "<hex>" } }
{ "type": "TRANSPORT_PLAY" }
{ "type": "TRANSPORT_SEEK", "payload": { "positionMs": 4000 } }
{ "type": "TRACK_ADD", "payload": { "trackId": "t1", "name": "Track 1" } }
{ "type": "TRACK_GAIN", "payload": { "trackId": "t1", "gain": 0.8 } }
{ "type": "CLIP_ADD", "payload": { "trackId": "t1", "clipId": "c1", "libraryItemId": "l1", "positionMs": 0, "inMs": 0, "durationMs": 8000, "colorIndex": 3 } }
{ "type": "CLIP_MOVE", "payload": { "clipId": "c1", "positionMs": 2000, "trackId": "t2" } }
{ "type": "CLIP_TRIM", "payload": { "clipId": "c1", "startMs": 1000, "inMs": 500, "durationMs": 4000 } }
{ "type": "CLIP_SET_BEAT_OFFSET", "payload": { "clipId": "c1", "beatOffsetMs": 15.0 } }
{ "type": "CLIP_COLOR", "payload": { "clipId": "c1", "colorIndex": 5 } }
{ "type": "CLIP_REBIND", "payload": { "clipId": "c1", "libraryItemId": "l2" } }
{ "type": "LIBRARY_ITEM_RELINK", "payload": { "itemId": "l1", "filePath": "..." } }
{ "type": "TRACK_SET_HEIGHT", "payload": { "trackId": "t1", "heightPx": 180 } }
{ "type": "TRACK_SET_AUTOMATION_LANE_VIEW", "payload": { "trackId": "t1", "lanes": [{ "paramId": "filter", "heightPx": 80 }] } }
{ "type": "TRACK_REORDER", "payload": { "trackId": "t1", "newIndex": 2 } }
{ "type": "LIBRARY_ADD", "payload": { "itemId": "l1", "filePath": "...", "key": "Bb minor" } }
{ "type": "LIBRARY_REANALYSE", "payload": { "itemId": "l1", "filePath": "..." } }
{ "type": "PROJECT_MARKER_ADD", "payload": { "markerId": "m1", "positionMs": 4000 } }
{ "type": "WAVEFORM_REQUEST", "payload": { "clipId": "c1" } }
{ "type": "CLIP_EDITOR_PEAKS_REQUEST", "payload": { "libraryItemId": "l1", "peaksPerSecond": 2000 } }
{ "type": "PROJECT_SAVE_AS", "payload": { "filePath": "..." } }
{ "type": "PROJECT_SET_VIEW", "payload": { "pxPerSecond": 80.0, "scrollX": 1240 } }

// Backend → Renderer (state updates and events)
{ "type": "READY", "payload": { "version": "1.14.0" } }
{ "type": "PROJECT_STATE", "payload": { "filePath": null, "name": "Untitled",
  "bpm": 100, "projectLengthMs": 0, "viewPxPerSecond": 60,
  "viewScrollX": 0, "playheadMs": 0,
  "library": [{ "id": "l1", "filePath": "...", "key": "Bb minor", "bpm": 124.37, "beats": [0.487, 0.972], "variableTempo": false }],
  "markers": [{ "id": "m1", "positionMs": 4000 }],
  "tracks": [{ "id": "t1", "name": "Track 1", "gain": 1.0, "heightPx": 180,
    "clips": [{ "id": "c1", "libraryItemId": "l1", "offsetMs": 0, "inMs": 0, "durationMs": 8000, "colorIndex": 3, "unresolved": false }] }] } }
{ "type": "PLAYHEAD_UPDATE", "payload": { "positionMs": 4250, "isPlaying": true } }
{ "type": "CLIP_ADDED", "payload": { "trackId": "t1", "clipId": "c1", "libraryItemId": "l1", "ok": true } }
{ "type": "LIBRARY_ITEM_ANALYSIS", "payload": { "itemId": "l1", "bpm": 124.37, "beats": [0.487, 0.972], "beatAnchorSec": 0.487, "variableTempo": false, "playbackFilePath": "..." } }
{ "type": "LIBRARY_ITEM_ATTRIBUTION", "payload": { "itemId": "l1", "attribution": { "recordingId": "media-1", "fileName": "Song.wav" } } }
{ "type": "WAVEFORM_READY", "payload": { "clipId": "c1", "cachePath": "C:/Users/.../Silverdaw/peaks/<hash>.peaks", "peakCount": 158310, "peaksPerSecond": 501.13, "sampleRate": 44100, "laneCount": 3 } }
{ "type": "CLIP_EDITOR_PEAKS_READY", "payload": { "libraryItemId": "l1", "cachePath": "C:/Users/.../Silverdaw/peaks/<hash>.peaks", "peakCount": 633240, "peaksPerSecond": 2004.54, "sampleRate": 44100, "laneCount": 3 } }
{ "type": "PROJECT_SAVED", "payload": { "filePath": "...", "ok": true } }
{ "type": "PROJECT_DIRTY", "payload": { "dirty": true } }
```

### Data over WebSocket vs disk

**WebSocket carries:** commands, state updates, metadata, progress events, and `*_READY` notifications pointing at on-disk artefacts.

**Disk only:** audio files, peak caches, rendered stems, exported mixdowns, project files. The backend writes them to a stable location and sends the path; the renderer reads them via main-process IPC. No bulk bytes ever cross the WebSocket.

`CLIP_ADD.requestWaveform` is optional and defaults to `true`. Split, duplicate,
and paste operations set it to `false` only when the renderer has complete
inherited waveform data; missing, incomplete, and older payloads continue to
request peaks.

`WAVEFORM_READY` / `CLIP_EDITOR_PEAKS_READY` include the actual peak rate used
for the cached peak array. This can differ slightly from the requested nominal
rate (for example 500 peaks/sec) because waveform buckets contain a whole
number of source samples. The renderer uses the reported rate for timeline
waveform indexing so transients stay aligned with beat markers over long clips.
They also carry `laneCount`: stereo sources cache three channel-major lanes
(`[summary, left, right]`, `laneCount = 3`); mono / >2-channel sources cache the
summary lane only (`laneCount = 1`). The **Waveform display** preference selects
whether the renderer draws the single summary lane or the stacked L/R lanes.

### Responsibility split

| Concern                                     | Owner                                           |
| ------------------------------------------- | ----------------------------------------------- |
| Timeline layout and clip positions (visual) | Electron / Pinia store                          |
| Playhead position display                   | Electron (driven by `PLAYHEAD_UPDATE` at ~60Hz) |
| Waveform drawing                            | PixiJS (using peaks arrays from backend)        |
| Drag and drop                               | Electron / Vue                                  |
| Audio playback                              | JUCE backend                                    |
| Per-track FX, mixer routing                 | JUCE backend (Tone, Filter, Compressor, Punch, Saturation, Bit Crusher, sends, pan, and Beat Repeat shipped) |
| Warping and pitch shift                     | JUCE backend (Rubber Band)                      |
| BPM / beat detection                        | JUCE backend (BTrack; MiniBPM tempo cross-check) |
| Key detection                               | Electron renderer (Web Audio chroma analysis)   |
| Stem separation                             | JUCE backend (ONNX Runtime / RoFormer + htdemucs backup), model download in Electron main |
| File reading / writing                      | JUCE backend                                    |
| Project state (source of truth)             | JUCE backend (ValueTree)                        |
| Persisted view state (zoom, scroll, selected track, timeline range) | JUCE ValueTree; renderer mirrors it through PROJECT_SET_VIEW / PROJECT_STATE |
| Transient UI state (hover, in-flight gestures) | Electron / Pinia |

---

## 5. System Architecture

### Backend

```text
JUCEBackend (headless)
│
├── BridgeServer                — IXWebSocket loopback + AUTH gate; text-only JSON
│
├── AudioEngine
│   ├── topMixer                — project, preview, scratch/backing, input monitor, calibration
│   │   ├── master              — project transport (mixer → per-track clip sources)
│   │   └── previewVoice        — independent Clip Editor preview voice
│   ├── per-track clip sources  — non-destructive source windows
│   ├── master transport clock  — play / pause / seek / playhead position
│   └── AudioDeviceManager      — output device + lazy first scan via callAsync
│
├── PeaksCache                  — disk-backed waveform peak cache
│
├── BpmDetector                 — resampling, BTrack beat analysis, MiniBPM tempo arbitration
│
├── DecodedCache                — decoded playback WAV cache for analysis/import reuse
│                                  (non-WAV sources only; WAV sources play directly)
│
└── ProjectState
    ├── ValueTree               — all clip, track, library, marker data
    └── UndoManager             — undo/redo stack, surfaced via EDIT_UNDO / EDIT_REDO
```

### Frontend

```text
Electron Shell
│
├── Main process
│   ├── Launches SilverdawBackend (port via --port, AUTH token via env)
│   ├── Native file dialogs, menu action routing, preferences.json persistence,
│   │   metadata + peaks-cache IPC, autosave directory management,
│   │   recent-projects MRU
│   └── App lifecycle (quit → terminate backend cleanly,
│       single-instance lock with cold-launch file-path hand-off)
│
└── Renderer process (Vue 3 app)
    │
    ├── Pinia stores
    │   ├── projectStore        — tracks, clips, markers, project identity (mirrors backend state)
    │   ├── transportStore      — playhead position, play/pause state, bridge status
    │   ├── uiStore             — zoom, scroll, panel sizes, clip-editor-open
    │   ├── libraryStore        — project-scoped source / stem / sample / clip library
    │   ├── previewStore        — Clip Editor preview voice state + endedCount
    │   ├── audioDeviceStore    — current output device + scanInProgress flag
    │   ├── appStore            — startup flow state + recents MRU mirror
    │   └── notificationsStore  — transient toast queue
    │
    ├── Bridge service          — sends commands, dispatches events to stores
    │
    └── Vue components
        ├── StartupScreen       — unified boot+landing overlay (no separate splash)
        ├── TimelineView        — PixiJS canvas (tracks, clips, playhead, grid)
        ├── LibraryPanel        — source / stem / sample / clip tiles, metadata, drag source
        ├── ClipEditorDialog    — full-waveform clip editor with preview voice
        ├── TransportBar        — play/pause, BPM, position, audio-device chip
        ├── PreferencesDialog   — General / Timeline / Project / Audio / MIDI / Effects / Stems / Developer tabs
        ├── RecoveryDialog      — autosave restore picker on launch
        └── ClipContextMenu     — edit actions, relink entry and colour swatches
```

---

## 6. Stem Separation

**Engines:** The primary separation engine is a pair of optional MIT-licensed
**RoFormer quality models** — a Mel-Band RoFormer for **vocals** and a 4-stem
BS-RoFormer for **drums + bass** — downloaded once and then used automatically
(see the quality-pack subsections below). The **backup** model is htdemucs
fine-tuned (Demucs v4), **4-stem** — the MIT-licensed community ONNX export
`StemSplitio/htdemucs-ft-onnx` (a "bag" of four specialist models, one per
source). htdemucs is used per stem only when that stem's quality pack is absent,
or for every stem when the user enables "Always use the backup model", or when a
partial selection includes `other` without the full four-stem set. On first use
the default download fetches the two RoFormer packs; htdemucs is fetched on
demand only when a run needs it. A fully pack-covered run needs **no** htdemucs
weights on disk —
`OnnxStemSeparator.cpp` validates only the htdemucs files for the stems it will
actually produce with the backup.

**Integration:** ONNX Runtime C++ API. The runtime dependencies that ship beside
`SilverdawBackend.exe` are `onnxruntime.dll` and — for the default DirectML
build — `DirectML.dll`. The model **weights are not shipped**: htdemucs and both
RoFormer packs are downloaded on demand into `%USERPROFILE%\Silverdaw\Models`
in both development and packaged builds, or located in a user-selected
directory. GPU acceleration via the DirectML
execution provider on Windows is **implemented**: the bundled ONNX Runtime is a
DirectML build (a CPU+GPU superset — a single `onnxruntime.dll` serves both EPs),
and the renderer threads a `useGpu` flag through to the backend's session options
so the DirectML EP is appended when the user opts in. The GPU runtime is bundled
by default, but **using** the GPU is opt-in: the `stems.useGpu` preference
defaults off and is honoured only when a compatible adapter is detected (gated in
the renderer and surfaced in Preferences ▸ Stems).

| Approach          | Pros                                      | Cons                                  |
| ----------------- | ----------------------------------------- | ------------------------------------- |
| ONNX Runtime ✓    | Self-contained, no Python, ships as a DLL | Requires ONNX model export            |
| Python subprocess | Quick to prototype                        | Fragile, slow to invoke, hard to ship |
| LibTorch          | Faithful to original weights              | ~500MB, complex build                 |

**Dependency acquisition (implemented):** ONNX Runtime is pulled in entirely
through CMake — no DLL is vendored into the source tree. By default
(`SILVERDAW_ONNXRUNTIME_DIRECTML=ON`) `backend/CMakeLists.txt` fetches the
DirectML-capable ONNX Runtime from NuGet (the DirectML EP is not in the GitHub CPU
release) plus the `Microsoft.AI.DirectML` package it depends on; setting that
option `OFF` falls back to the official prebuilt `onnxruntime-win-x64` GitHub
archive (CPU-only). Either way the fetch is at configure time via `FetchContent`
(pinned versions + SHA-256 integrity checks, behind the
`SILVERDAW_ENABLE_STEM_SEPARATION` option, default `ON`), exposed as an `IMPORTED`
target, with `SILVERDAW_STEM_SEPARATION=1` defined for the backend core. This
mirrors how JUCE, IXWebSocket and Rubber Band are already obtained.

**Packaging (implemented):** A CMake `POST_BUILD` step copies `onnxruntime.dll`
(and, for the DirectML build, `DirectML.dll`) next to `SilverdawBackend.exe`, and
`frontend/electron-builder.yml` ships them as `extraResources`. ONNX Runtime
is MIT-licensed; the separate Microsoft DirectML redistributable has its own
terms. See the [third-party notices](../THIRD_PARTY_LICENSES.md). Model
weights are not part of the installer.

**Model store (implemented):** Electron main handles model downloads.
`frontend/src/main/stems/` holds
three pinned manifests — `htdemucsModel.ts` (backup), `melBandRoformerModel.ts`
(vocal pack) and `bsRoformerRhythmModel.ts` (rhythm pack) — and a
dependency-injected `ModelStore` (`modelStore.ts`) that checks presence,
downloads missing files with progress, verifies each file's SHA-256 + byte size,
commits atomically, and records the manifest revision in an `.installed`
sentinel so later launches skip re-hashing. Each model can also be **located**
from an existing on-disk copy (an override directory per model: `stemModelDir`,
`vocalPackDir`, `rhythmPackDir`). The backend loads the ONNX sessions from the
resolved model directories.

**Target UX:** Separation runs on a background thread and never touches the audio
callback. Progress is emitted as `STEM_PROGRESS` events and shown in a
non-blocking progress dialog; the audio engine keeps playing during separation.
ONNX inference runs on one thread per physical core (bounded by `logical − 2`),
dropping the hyperthread siblings that slow hybrid CPUs down rather than
oversubscribing every logical processor — and it leaves headroom so the progress
bar keeps repainting. Cancel terminates the in-flight ONNX run immediately, and
the progress bar is weighted by each stem's real compute cost and creeps at the
observed pace, so it never looks stuck or stalls partway on slow machines. The
dialog stays open through
a final "Writing files…" phase until the stems have been placed, so it never
vanishes before the new clips appear.
Stems appear **incrementally**: the backend emits a `STEM_PARTIAL` envelope the
instant each stem's WAV is written, so its track lands on the timeline while the
remaining stems are still separating — the user sees steady progress rather than
a single batch at the end. The final `STEM_READY` lists every stem and backfills
any not already placed (a per-job set dedupes the two paths). Each of the four
stems is added to its own new track beneath the
source clip's track, non-destructively — the original clip and its source file
are left untouched. Each stem is **also** added to the library as a new top-level
`stem` item, so the library mirrors the timeline; stem rows carry a distinct
marker and source groups only collapse their saved clips. Stem
library items persist with the project (kind `stem` + a `derivedFrom` pointer to
the source) and reload like standalone files, and a stem cannot be removed from
the library while its timeline clip is still present.

**Inference — htdemucs backup path (implemented):** Each htdemucs specialist
`.onnx` takes a fixed-length 7.8 s (343 980-sample) stereo segment and emits all
four demucs sources (`[1, 4, 2, segment]`, source order drums/bass/other/vocals);
the backend keeps only the source each model is fine-tuned for. A full track is
processed demucs-style — per-track mean/standard-deviation normalisation, fixed
segments with a quality-selectable window overlap, and triangular-window weighted
overlap-add reconstruction (`OnnxStemSeparator.cpp`). The stem dialog exposes a
**Fast / Balanced / Best** quality preset that the renderer sends as
`quality` on `STEM_SEPARATE`; the backend maps it to the inference overlap
(0.10 / 0.25 / 0.50, balanced being the default and the fallback for an absent
value). The **same preset overlap also drives the RoFormer packs' chunk stride**
(threaded into the `MelRoformerVocals` / `BsRoformerRhythm` runners), so the
speed/quality knob is meaningful on either engine. **Best** additionally applies
vocal **test-time augmentation** on the htdemucs vocal path — the demucs `shifts`
trick, four deterministic time-shifts of the input averaged after realignment,
applied to the **vocals** specialist only (so the cost is ~2× the whole job, not
4×) — which cancels the translation-variance phase artefacts ("watery"/"metallic"
swirl) on the vocal. The segmentation, layout and source-index handling were
validated against the real htdemucs-ft weights. When all four stems are produced
the backend skips the `other` model run and synthesises
`other = mixture − (vocals + drums + bass)` (a mixture-consistency residual that
captures any energy the specialists miss and runs faster) — this is also what
lets a fully pack-covered run need no htdemucs at all.

**Optional vocal cleanup (implemented, opt-in, vocals only):** after the vocal
stem is produced it can be run through a small cleanup chain — a **cross-stem
de-bleed** (`VocalDebleeder`: a conservative STFT Wiener soft mask that uses
`instrumental = mixture − vocal` as a *measured* interferer reference to attenuate
pitched instrument bleed, far less artefact-prone than blind spectral
subtraction), then RNNoise broadband denoise, then a sub-bass high-pass + gentle
downward expander. It is gated by `stems.enhanceVocals` with a light/medium/strong
intensity; the `other` residual stays consistent because it is accumulated from
the *unprocessed* vocal. **The chain is model-aware:** it was tuned for the dirtier
htdemucs vocal, so for the high-SDR RoFormer vocal the **de-bleed is skipped
entirely** (against a clean stem the mixture-relative mask over-cuts the vocal on
dense mixes) and the denoise + expander run far gentler — each enhancer carries a
`cleanModel` flag the separator sets per stem. A dev tool `SilverdawStemEval`
reports objective SI-SDR / SDR against a reference stem for tuning.

**Optional vocal de-reverb (implemented, per-run, vocals only):** a separate
opt-in — the **Remove Reverb & Echo** tick in the Separate Stems dialog (Light /
Medium / Strong), a per-run choice rather than a saved preference. `Dereverberator`
runs a conservative statistical late-reverb soft-mask in the STFT domain (a
Lebart/Habets-style estimator: a recursively-accumulated, room-decayed estimate of
the signal's own power, spectrally over-subtracted with a floor and cap so a steady
note is never crushed), before the denoise and, when de-bleed is active, after it.
Because subtraction strips broadband energy — dulling and quietening the vocal — a
final `VocalRestorer` stage then matches the loud-frame **level** back to a
reference captured before de-reverb (so gaps/tails aren't re-inflated) and lifts
**presence/air** with gentle high-shelves. It is resolved from the `STEM_SEPARATE`
payload (`dereverb` / `dereverbStrength`) independently of `enhanceVocals`.

**Engine selection (implemented):** the two RoFormer quality models below are the
**primary** separation engine. When a pack is installed the renderer passes its
`.onnx` path and the backend uses it automatically; htdemucs is the **backup**,
used per stem only when that stem's pack is absent — or for every stem when the
user ticks **Always use the backup model** (`stems.useBackupModel`, which makes
the renderer withhold the pack paths). A fully pack-covered run requires no
htdemucs weights on disk: the backend validates only the htdemucs files for stems
it will actually produce with the backup, and `other` is the residual whenever
all four stems are produced. The **Fast / Balanced / Best** preset overlap now
also sets the RoFormer packs' chunk stride, so it is a real speed/quality knob on
both engines.

**Vocal Quality Pack (implemented, primary vocal engine, downloaded on demand):** a
higher-quality **Mel-Band RoFormer** vocal model (Kim Vocal 2 / SYHFT, MIT —
`huggingface.co/musetric/vocal-separation-roformer-onnx`). It is **not** bundled:
a second pinned manifest (`melBandRoformerModel.ts`) + the same `ModelStore`
downloads its ~746 MB on demand. When installed it is used automatically (unless
the backup is forced); the renderer passes the pack's `.onnx` path as
`roformerModelPath` and the backend produces **vocals** with it (`MelRoformerVocals`
+ the host-side STFT/iSTFT engine `MelRoformerSpectral`, run through the same ONNX
Runtime); **drums and bass come from the rhythm pack** and `other` stays the
residual — with htdemucs fallback when the pack is absent. The host pipeline
(n_fft 2048 / hop 441, complex-mask multiply, iSTFT, preset-driven chunk overlap)
is unit-tested by an identity-mask round-trip and was validated end-to-end against
a numpy reference of the model's reference WebGPU host, matching on Silverdaw's
own ONNX Runtime.

**Rhythm Quality Pack (implemented, primary drums/bass engine, downloaded on demand):** a
higher-quality 4-stem **BS-RoFormer** model (MIT — an export of ZFTurbo's
MUSDB18-HQ checkpoint, `model_bs_roformer_ep_17_sdr_9.6568`). Like the vocal
pack it is **not** bundled: a third pinned manifest (`bsRoformerRhythmModel.ts`)
+ the same `ModelStore` downloads its ~257 MB (single fp16 `.onnx`) on demand.
When installed it is used automatically (unless the backup is forced); the
renderer passes the pack's `.onnx` path as `rhythmModelPath` and the backend
produces **drums and bass** with it (`BsRoformerRhythm` + the host-side STFT/iSTFT
engine `BsRoformerSpectral`): the model runs **once** and both stems are extracted
(the model's own vocals/other outputs are discarded — vocals come from the vocal
pack, `other` stays the residual). It composes with the vocal pack into a full
RoFormer hybrid, with htdemucs fallback per stem when the pack is absent.
**Cascaded vocal pre-removal:** when both quality packs are active the rhythm
pack is fed `mixture − vocal` (using the dedicated vocal pack's high-SDR estimate)
rather than the raw mixture, so residual vocal energy can no longer bleed into
drums / bass. The vocal estimate is the one already produced for the vocals stem;
if the user did not select vocals, one internal vocal pass is run purely for the
cancellation. Residual `other` stays mixture-consistent
(`mixture − (vocals + drums + bass)`). The
model applies its mask in-graph and returns the masked per-stem spectrogram; the
host runs the STFT (n_fft 2048 / hop 441) and a per-stem iSTFT with preset-driven
chunk overlap. It is exported at an 8 s window (T=801) — the largest that stays
within a modest GPU's VRAM (11 s OOMs DirectML on integrated GPUs because the
graph uses unfused attention) — and the runner transparently **retries on the CPU
provider** on any recoverable DirectML fault (out-of-memory *or* a device-reset /
TDR). GPU use is opt-in and best-effort: the Preferences toggle is enabled unless
the adapter probe positively reports software-only rendering, and because the
fixed-shape models may simply not fit a shared-memory integrated GPU, a run that
can't fit falls back to the CPU rather than failing. The host pipeline is unit-tested by an
identity round-trip, and the full C++ runner was validated end-to-end against a
numpy reference on Silverdaw's own ONNX Runtime (drums/bass RMS matched to four
decimals on both CPU and DirectML).

**On-disk layout & media store (implemented):** Each separation writes its WAVs into a
folder named after the source's **original file name** — `stems\<sourceFileName>-stems`
beside the saved project
file (or the temporary workspace `<temp>/Silverdaw/stems` when the project has not
been saved yet, migrated into the project folder on the first save), with a `-2`/`-3`…
suffix when a folder for that source already
exists, so repeat separations never collide. Keeping stems inside the project folder
lets the whole project travel with them when the folder is moved or synced. Because
separated WAVs carry no tags and the original source can later be removed from the
library, each stem **inherits the source's media GUID** and resolves the source's
tags + cover art from the project's central media store
(`<projectDir>/metadata/<guid>.json` + `<projectDir>/covers/<guid>.<ext>`, written
through guarded main-process IPC). On reload the stem items re-read the store by that
GUID, so they keep the source's tags and artwork even after the source item is
gone — the metadata is **shared by reference to one store entry, not copied per item**.

**Naming & analysis reuse:** Stem WAV files and their tracks are named from the
source's friendly library name (e.g. "Song - Vocals" / "Vocals — Song"), never the
internal decoded-cache hash — the renderer sends `sourceName` in `STEM_SEPARATE`
and the backend prefers it (falling back to the clip name, then the raw source
basename); the enclosing folder, however, is always named from the original source
**file** name so it matches the `samples/<sourceFileName>/` grouping. Because each
stem is sample-aligned with its source, stems **inherit**
the source's analysis (BPM, beat grid, anchor, key, variable-tempo flag)
instead of being re-analysed — applied on both the renderer (so the stem clip
auto-warps to the project grid the moment it is placed) and the backend (so its
persisted/playback state matches). This is instant and avoids the sparse-stem
mis-detection a fresh analysis would produce. A stem does **not** carry its own
low-confidence hint: it has no independent confidence measurement, so its
automatic classification defers to the source via `derivedFrom`. Marking the stem
as **Treat as Music** reveals the beat grid on every clip using that stem.

**Future:** an optional experimental 6-stem model (adds guitar + piano) and an
fp16 GPU compute path. *(Keeping vocal energy out of drums/bass — once a "future"
idea here as a cross-stem de-bleed on the rhythm stems — now ships as the
**cascaded vocal pre-removal**: the rhythm pack is fed `mixture − vocal` using the
high-SDR vocal split, see §6.)*

---

## 7. Core Feature Areas

### 7.1 Warp Engine
The warp engine is implemented as per-clip Rubber Band processors managed by
the backend and driven from the shared master transport clock.

- **Modes:** rhythmic (drums/percussion), tonal (melodic material), complex (mixed)
- **One engine serves both time-stretch and pitch shift,** so the mode governs
  the stretcher whenever it runs — including a clip that is pitch shifted with
  no tempo warp. Within a mode, the Rubber Band transient and pitch options are
  derived from the pitch shift itself rather than from the mode alone
  ([ADR 0031](adr/0031-pitch-shift-quality.md))
- **Real-time mode** for playback; the same non-destructive warp is applied offline during mixdown export
- Pitch and tempo adjusted independently, non-destructively (per-clip semitone + cents)
- Warp settings stored in `ValueTree`; never baked into audio files
- Auto-warp matches newly dropped/imported music to the current project BPM by
  default, including variable-tempo sources via their representative detected
  BPM and late activation after analysis. A Timeline preference disables it.
- Multi-track sync via shared master transport clock with per-track latency compensation

### 7.2 Sample Creation from Clip
Users turn a timeline clip or a library clip item into a reusable sample in one
action:

- Select a timeline clip → **Library ▸ Save as Sample…**, then choose
  **Music** or **Simple** in the **Save as Sample** dialog
- Select a library clip tile → right-click → **Save as Sample (Music)** or
  **Save as Sample (Simple)**
- Backend writes a WAV slice to a per-source subfolder of `samples` under the project directory
  (or the temporary workspace for unsaved projects, migrated on first save)
- Browser updates immediately on receipt of `SAMPLE_SAVED` event
- Non-warped clips: sliced directly from source file, no render required
- Warped **simple** (non-music) clips: offline Rubber Band render before write so the WAV matches the
  clip's tempo/pitch state. **Music** samples are written at the source tempo/pitch so they re-warp on drop
- File names use `<base>-sample-001.wav`, incrementing for duplicate base names
- Phase 8 alternative flow: drag a selected region from the timeline directly into the sample browser panel

### 7.2.1 Region Selection on a Clip
In the Clip Editor, drag across the waveform or use `Shift`+`←`/`→` to extend
a selection. It bounds preview playback. For a source file, **Save Selection
to Library** creates a clip without changing the source. When editing a
clip, **Trim** narrows the working view; **Save** commits the edit. This
selection is local to the editor, not the timeline ruler range used for export.

### 7.3 Drag and Drop
The primary interaction model for placing and organising audio:

- **Browser → timeline:** creates a clip at the drop position; dropping on empty space auto-creates a new track
- **Clip reordering:** drag clips along the timeline or between tracks
- **Region → browser:** Phase 8 shortcut for dragging a selected region into the browser to save it as a sample
- Clips snap to beat grid by default; modifier key overrides snapping
- All drag operations handled in Electron; resulting state changes sent to backend as commands

### 7.4 Beat & Key Detection
For imported source audio:

- BTrack: BPM and beat-position markers, refined by a least-squares period+anchor
  fit and an onset-detection-function (ODF) autocorrelation pass. A guarded,
  robust phase-correction step then nudges the beat anchor onto the true onsets
  (median offset to nearby ODF peaks, applied only when consistent, plausible,
  significant and enough beats match) so the rigid grid lands on the beats rather
  than inheriting BTrack's causal lag.
- Renderer Web Audio analysis: root note and mode
- The library item records the probed source sample rate, falling back to the
  decoded rate when the probe fails.
- Results are merged into library metadata and stored in `ValueTree`
- **Confidence ≠ sample.** Low tempo confidence no longer reclassifies a track as
  a non-musical "sample" — the grid stays **visible and warpable**, with no separate
  amber "unverified" marker (the classification control still notes the low-confidence
  tempo in words). The classification choices are **Auto**, **Music** and
  **Simple**; a simple sample has no BPM grid.
- **Edit BPM** corrects the source tempo (`LIBRARY_ITEM_CORRECT_TEMPO`).
  Sliding the beat grid for a timeline clip changes only that clip's phase
  (`CLIP_SET_BEAT_OFFSET`). Neither operation changes the project tempo.
- With **Set project tempo from first clip** enabled, the first musical clip
  can seed a new project's tempo once. A library-only import does not seed it.

### 7.5 Clip Editing Primitives
Non-destructive clip operations on the timeline. Each operation mutates the `ValueTree` (so undoable) but never touches the underlying audio file — they're just changes to in/out points and clip references.

**Nested clip context menu.** The single-clip menu groups commands under
**Open** (Clip Editor, Scratch Editor, information), **Edit** (cut, copy, paste,
duplicate, lock, split), **Transform** (Chop to Grid, Warp, Pitch, Separate
Stems, Split Stereo Channels), **Effects** (Beat Repeat, Reverse, Brake,
Backspin), **Crossfade** (recipes and removal when applicable), and **Library**
(save, unlink, bake a sample). The **Colour** picker and **Delete** remain direct
entries; **Relink** is also direct when the clip is unresolved. Multi-selection
and empty-track menus intentionally show only the actions that apply to them.

- **Trim** — drag a clip edge to change its source window without rewriting
  the file.
- **Split** — split at the playhead; the resulting clips reference the same
  library item. Use **Chop to Grid** or the Clip Editor's **Slice** mode to
  make multiple slices (§7.6).
- **Duplicate** — `D` or **Edit ▸ Duplicate Clip** appends a copy after the
  original or its last duplicate, if it fits. `Alt`-drag moves without grid
  snapping; it does not duplicate.
- **Lock / Unlock** — `Ctrl+L` or **Edit ▸ Lock** freezes a single clip against
  accidental move / trim / split. Locked clips show a padlock badge on the title
  strip, refuse drag-move and edge-trim gestures silently, and surface a toast if
  Split-at-playhead is invoked on them. Double-click still opens the Clip Editor
  so warp / pitch / crop remain editable via that surface. The lock is per-clip —
  linked saved clip siblings stay independently lockable — and persisted on the
  clip's `locked` ValueTree property (absent == unlocked).
- **Reverse** — **Effects ▸ Reverse** (a checkmarked toggle) or the
  **Reverse** toggle in the Clip Editor toolbar plays the clip's source window
  back-to-front. It is non-destructive: the source file is never rewritten —
  the audio engine reads the clip window in reverse. From the context menu the
  toggle propagates to every linked saved clip sibling; in the Clip Editor it is
  part of the transactional draft, previewed live, and committed on **Save**
  following the same scope as the other draft edits. Persisted on the clip's
  `reversed` ValueTree property (absent == forward) via `CLIP_SET_REVERSED` /
  `PREVIEW_SET_REVERSED`.

### 7.6 Loop Slicing

Chop a clip into evenly-gridded or hand-placed slices and either lay them back on
the timeline as adjacent clips or harvest them as individual library samples.
Non-destructive throughout — the source file is never modified: timeline slices
are sub-windows of the parent clip, while slice-to-samples exports derived WAVs.
Design converged via rubber-duck across Gemini 3.1 Pro, MAI-Code, and GPT-5.5.

- **Surface.** The primary home is the **Clip Editor** as a **Slice** mode toggle
  (mirroring the Volume Shape overlay): full-source waveform, zoom, and looped
  audition. A thin **Transform ▸ Chop to Grid** submenu (1 bar · 1/2 bar ·
  1/4 · 1/8 · 1/16) is a cheap wrapper over the same commit path for the common
  "chop a loop" case.
- **Slice points (source-absolute draft).** Markers are held in **source-time ms**
  — the Clip Editor's native coordinate space — and only converted to timeline
  positions at commit (`timelineAt = clip.startMs + (markerSourceMs − clip.inMs) /
  effectiveTempoRatio`). Two v1 sources, both freely editable after generation:
  - **Grid** — derived client-side from the clip's resolved beat grid
    (`resolveClipBeatGrid`: the source `bpm` plus the clip's own phase) and a
    subdivision (1 bar / 1/2 bar / 1/4 / 1/8 / 1/16 / 1/32), reusing the
    existing beat-grid math (`envelopeBeatSnap.ts`). No backend call.
  - **Manual** — click the waveform to add, drag to move, Alt/right-click to
    remove (reuse the `volumeOverlay.ts` interaction pattern).
  - *Transient detection is deferred to v2* — the BpmDetector ODF is beat-phase
    tuned (~5.8 ms hop), unfit for crisp slice points; a sample-accurate onset
    pass is a later job.
- **Slice to timeline.** Client-side reuse of the proven `splitClipAt` path:
  convert all markers up front, then split the original clip **right→left**
  (descending) so each peel leaves the remaining left coordinates valid — O(N),
  not the O(N²) / N-file-open storm a left→right roll would cause. One
  `runInUndoGroup('Slice clip')`. Reuses `splitClipAt`, which rejects **locked**
  and **linked** clips with a toast (no auto-unlink in v1); Slice mode is only
  offered for a placed timeline clip. Warp-aware via the clip's effective tempo
  ratio.
- **Slice to samples.** A new
  `CLIP_SLICE_TO_SAMPLES { clipId, audioType?, slices: [{ itemId, inMs, durationMs }] }`
  whose backend handler writes one WAV per slice through the existing sample
  writer (`saveWindowAsSampleAsync`, default `simple` one-shots), reusing the §7.2
  naming/folder convention. Each slice emits a `SAMPLE_SAVED` carrying optional
  `batchIndex` / `batchTotal` so the renderer shows a single summary toast instead
  of N. Undo is per-sample (one transaction each); a single grouped transaction is
  a follow-up. No throwaway timeline clips.
- **Guards.** Hard cap (≤128 slices), minimum slice length (~20 ms), head/tail are
  implicit boundaries (never zero-length siblings). Boundary declick (a short
  auto edge-fade reusing the transitions `EdgeFadeSnapshot`) is a v1.1 polish —
  zero-crossing snap is intentionally **not** forced, as it would push cuts off
  the musical grid; butted slices are sample-continuous until rearranged.

### 7.7 Stem Separation
- Triggered from the clip context menu (**Transform ▸ Separate Stems**) or from a source or
  sample library item's context menu; it is hidden for stems, and a one-time
  model download is offered on first use
- When the required models are missing, the one-time download prompt is shown **first**; the stem picker (vocals / drums / bass / other, nothing ticked by default so you pick only what you need) opens once the download completes — or immediately when the models are already installed. Only the chosen stems are separated, which proportionally shortens the run. The picker also carries an optional per-run **Remove Reverb & Echo** tick nested under Vocals (Light / Medium / Strong), a fresh choice each run rather than a saved preference
- A **Fast / Balanced / Best** speed control (drives the inference/chunk overlap on both the RoFormer packs and the htdemucs backup; Best also adds vocal shifts on the htdemucs vocal path); **Preferences ▸ Stems** offers a single combined **Download models** action (the RoFormer vocal + rhythm models, ~1 GB, used automatically once installed), an **Always use the backup model** override (forces htdemucs), and optional, model-aware per-stem cleanup/enhancement (vocal de-bleed/denoise/expander on htdemucs vocals — de-bleed skipped and gentled for the RoFormer vocal — plus purpose-built drum / bass / other enhancers, themselves gentled for the RoFormer rhythm stems)
- Progress shown in a non-blocking dialog driven by `STEM_PROGRESS` events; the counter reflects the selected stems
- Stems are imported to the library as top-level **stem** items. When started
  from a timeline clip they are also placed on new tracks (one per stem), each
  aligned to the source clip's start. When started from a source or sample library
  item they are imported to the library only — adding them to the timeline is a manual step
- Source preserved untouched (non-destructive); stems inherit the source's beat grid, key, and audio-type classification

### 7.8 Harmonic Matching
- Detected key displayed on every clip in the timeline
- Clip-level pitch shift via Rubber Band, applied non-destructively (controlled
  from the clip inspector or **Transform ▸ Pitch** — semitone field + cents trim)
- Phase 8 visual indicators can flag harmonically compatible clip pairs once
  the core key display and pitch controls are stable

### 7.9 Mixer & Routing

Silverdaw's mixing surface is deliberately **not** a traditional channel-strip
mixer view. The product audience is the non-pro remixer, and "open the mixer"
is a friction step that beginner-friendly tools avoid. The
sound-shaping surfaces are instead split across three locations that match
how a beginner actually thinks about the work:

- **Per clip** — "fix this one bit" → the Volume Shape envelope on the clip
  itself, which also covers fade-in / fade-out (see §7.11).
- **Per track** — "shape this instrument" → a small set of always-the-same
  controls (Tone, Filter, Compressor, Punch, Saturation, Bit Crusher, Reverb amount,
  Delay amount) in the **Track FX** tab of the bottom panel (see §7.12). These
  same parameters — plus a post-FX **Gain** — can also be automated over the
  timeline (see §7.11.1).
- **Per project** — "the song's space" → one shared Reverb and one shared
  Delay for the whole project, a one-control Glue Compressor across the
  completed mix, plus a fixed-ceiling Safety Limiter on the final output.

User-facing language favours familiar, DAW-standard terms — **Reverb**,
**Delay**, **Pan**, **Bass / Mid / Treble**, **Compressor** — so the app reads
the way users expect across tools, while still avoiding the most technical jargon
(no "low shelf / parametric peak / high shelf", and **Volume Shape** rather than
"automation/envelope" for the per-clip volume tailoring). Track effect
automation lanes (§7.11.1) do use the word **automation**, since they are an
explicit timeline-absolute draw-a-curve surface. The implementation names inside
the codebase keep the matching technical terms (`reverb*`, `delay*`, and
`leveler*` for the Compressor).

#### 7.9.1 Engine architecture (shipped in Phase 5)

> **Historical context.** Before the Phase 5 engine refactor,
> `AudioEngine::tracks` was keyed by **clip id** with one
> `AudioTransportSource` per clip mixed straight into a
> `MixerAudioSource`. That topology could not support per-track DSP —
> adjacent clips on the same UI track would each get their own
> Leveler/Tone state, causing detector resets mid-track. The refactor
> below replaced it.

The engine topology uses two runtime objects:

- **`TrackRuntime`** — one per UI track, **independent of clip count**.
  Owns a stable per-track output buffer at the engine's nominal block
  size + channel count, the per-track **`TrackChain`** of DSP processors
  (Tone/Filter, Compressor, Punch, Saturation, Bit Crusher, gain/mute/solo),
  equal-power pan, and the per-track send scalars
  (`reverbSend`, `delaySend`). Clips on this track feed their pre-FX
  audio into this buffer. Defined as `BusGraph::TrackRuntime` in
  `backend/src/engine/BusGraph.h`.
- **`BusGraph`** — one per engine. The root pull source (replaced the
  former `MixerAudioSource`). Owns block lifecycle deterministically and runs the
  signal flow in a strict order each block (see §7.9.2 below). Pulls
  each audible `TrackRuntime` exactly once per block; muted and solo-excluded
  runtimes are omitted from the immutable render snapshot. Pulls the shared
  Reverb and Delay processors exactly once per block; sums into the master bus;
  hands off to `MeteringSource`.

This deliberately avoids the full `juce::AudioProcessorGraph` migration
(Phase 8) — `BusGraph` is a small purpose-built custom mixer, not a
general routing engine. It handles every Phase 5 effect including
shared sends, and the canonical `TrackChain` abstraction (in
`backend/src/dsp/TrackChain.h`) is consumed
identically by `AudioEngine` and `MixdownEngine` so live and offline
render share one DSP path.

**`BusGraph` invariants (must hold every block, audio-thread):**

- All scratch buffers (per-`TrackRuntime` output, shared Reverb input,
  shared Delay input, master accumulator) are owned by `BusGraph` and
  **preallocated in `prepareToPlay`** sized for the prepared
  `maxExpectedBlock × maxExpectedChannels`. **No allocation, no
  resize, no lock acquisition** inside `getNextAudioBlock`. If the
  device requests a larger block than prepared, `BusGraph` **chunks**
  the callback through the preallocated max-size scratch (running
  the full graph N times for N = `ceil(requestedBlock / preparedMax)`
  sub-blocks) so audio output is uninterrupted; the host triggers a
  re-prepare on the message thread to right-size for subsequent
  callbacks. Zero-fill is a last-resort hard failure, only used when
  the chunked path itself faults, and is logged once.
- Every scratch buffer is **cleared at the start of the block** before
  any pull, so a stale tail from the previous block can never sneak
  into a fresh dry sum.
- Each included `TrackRuntime` is pulled **exactly once** per block; muted and
  solo-excluded runtimes are not pulled. Each shared FX is pulled **exactly
  once** per block; nothing is pulled twice.
- Processor state on the shared FX **resets on transport stop and on
  `setNextReadPosition` seeks** (live or mixdown). A reverb tail is
  only valid relative to the dry input that fed it; seeking into the
  middle of a tail would synthesise audio with no real input history
  and is not reconstructible, so the policy is "seeks flush FX state;
  tails are only generated from future dry input". Live and mixdown
  follow the identical rule.
- Channel handling: every track runs as stereo internally (mono clips
  pan-law spread). Multichannel ≥3 is deferred to Phase 8.

**Preview routing preserved.** The engine has a `topMixer`
(`juce::MixerAudioSource`) combining project playback with Clip Editor /
Library **preview** audio before metering. The Phase 5 refactor **replaced
the former inner `MixerAudioSource` child of `MasterClockSource` with
`BusGraph`** but **kept the existing `topMixer`** as the
project+preview summing seam before `MeteringSource`. Preview audio
does not flow through `BusGraph` — it remains a fully independent
top-mixer input that bypasses track FX, project FX, and sends. This
preserves "click a sample in the Library, hear it instantly"
behaviour and avoids preview audio accidentally ringing the shared
Reverb.

#### 7.9.2 Signal order

The signal path for every block, top-down:

```text
clips[clipId]
  → OffsetSource (per clip: warp, in/out window, volume-shape envelope §7.11)
  → AudioTransportSource (read-ahead in live; direct read in mixdown)
  → TrackRuntime.preBuffer  (sum of all clips on this track)
  → TrackChain:
      Tone (3-band EQ)
      Filter (bipolar LPF↔HPF sweep)
      Leveler (Compressor)
      Saturation (soft clipping)
      Bit Crusher (sample-rate and bit-depth reduction)
      Punch (transient boost)
      gain
      mute / solo gate
  → SEND TAP (pre-pan, post everything above)
      → wet ⊕= reverbSend × signal  → shared Reverb input bus
      → wet ⊕= delaySend  × signal  → shared Delay   input bus
  → pan (equal-power)
  → BusGraph.dryBus
  ┌───────────────────────────────────────┐
  │ Shared Reverb (pulled once)           │
  │ Shared Delay   (pulled once, BPM-sync) │
  └───────────────────────────────────────┘
  → wet returns ⊕= dryBus → project mix
  → Glue Compressor (project bus only)
  → topMixer (adds preview and scratch sources during live playback)
  → master gain
  → Safety Limiter
  → peak meter
  → device output  /  mixdown writer
```

Sends are taken **pre-pan** so the shared FX see the centred, gain-
normalised, gated signal: this is a deliberate "simple cohesive room"
choice, **not** a claim that pre-pan is technically more correct than
post-pan. A pre-pan send means a hard-left guitar and a hard-right
synth both contribute to a centred Reverb — the room itself stays
spatially neutral and acts as glue across the whole mix. A post-pan
send would preserve each source's pan in the wet image, which can
sound more "realistic" but tends to muddy beginner mixes (the wet
chases the dry around the stereo field). The pre-pan choice is the
beginner-friendly default. Post-pan / per-track-insert reverb is
deferred to Phase 8 if users ask for it. Sends are **post-mute/solo
gate** so muting a track also kills its contribution to Reverb/Delay,
which is what users expect.

#### 7.9.3 Per-track controls (Phase 5 scope)

- `gain` (shipped) — linear, presented in dB via `lib/audio/db.ts`, range
  `-∞..+6 dB`.
- **Tone** — 3-band fixed-frequency shelving / bell EQ (Bass low-shelf,
  Mid peak, Treble high-shelf). Each band is `-15..+15 dB` with a 0 dB detent.
  No sweepable Q, no band count toggle.
- **Filter** — a single bipolar DJ-style sweep in `[-1, +1]` (0 = off /
  centre detent). Left of centre engages a 4th-order (24 dB/oct) low-pass
  (High Cut) gliding its corner down to ~250 Hz; right of centre engages a
  4th-order high-pass (Low Cut) gliding its corner up to ~2 kHz. A single
  continuous drag performs the classic LPF→HPF transition. Implemented by the
  same `ToneEq` cut stages, driven from one control.
- **Leveler** — single "Amount" knob (0..100 %) driving a curated path
  through a hand-rolled stereo-linked soft-knee compressor, with a
  deterministic static makeup-gain map (no live loudness analysis — see §7.10).
- **Punch** — a stereo-linked transient boost with one Amount control. Amount
  `0` is an exact bypass.
- **Saturation** — Drive and Mix controls for per-track soft clipping. Drive
  `0` is an exact bypass.
- **Bit Crusher** — Rate, Bits, Boost, and Mix controls for per-track
  sample-rate and bit-depth reduction. Mix `0` is an exact bypass.
- **Reverb amount** — send into the one shared project reverb (0..100 %).
- **Delay amount** — send into the one shared project delay (0..100 %).
- **mute** / **solo** — surfaced on the track header.
- **pan** — equal-power, surfaced in the track header below the gain fader. In
  the **stereo** waveform display the timeline reflects pan per channel: each channel's
  lane height and opacity scale with its normalised equal-power pan gain,
  so a hard-panned channel collapses to a faint near-flat lane while the
  other stays full (a centred track leaves both lanes full).

#### 7.9.4 Project-level shared effects (Phase 5 scope)

- **Reverb** — `juce::Reverb` (the Freeverb implementation in
  `juce_audio_basics`, used directly for the simple shared-room effect).
  Project-level parameters: Size, Decay, Tone, Mix.
- **Delay** — a hand-rolled integer-sample stereo delay
  (independent L/R lines, one-pole tone filter in the feedback path). Time set
  as a note value (1/4, 1/8, 1/8T,
  1/16) plus feedback amount; resolves to milliseconds via project BPM.
  **BPM-change policy:** the new delay time is staged on a parameter
  change but does **not** mutate the live delay line; it takes effect at
  the next transport start. This is deliberately the cheapest correct
  behaviour — live time changes would either cause pitch glides
  (single-head ramp) or require dual-head crossfading, neither of which
  is worth the implementation cost for a Phase 5 effect that's almost
  always set once per project. If real usage shows users sweeping BPM
  during playback we'll revisit in Phase 8.
- **Safety Limiter** — a final, stereo-linked sample-peak guard with a fixed
  `-1 dBFS` ceiling. It protects playback and mixdown output but is not a
  true-peak or mastering limiter.
- **Glue Compressor** — a one-control, stereo-linked project-bus compressor applied
  after the shared Reverb / Delay returns and before master gain. Amount 0 is
  a bit-exact bypass.

Putting reverb/delay on a **shared instance with per-track send amounts**
(rather than per-track inserts) is a deliberate ethos call:

- One reverb of CPU instead of one per track.
- Coherent mix — every track is in the same room by default, which is how
  beginner-made mixes actually want to sound.
- Two-level mental model — "the song's room" is one thing you tweak once;
  "how wet each instrument is" is per-track.
- "Reverb on only the vocals" remains trivially achievable: set every
  other track's reverb send to 0.

The cost is that you cannot have **two genuinely different reverbs** at the
same time (e.g. cathedral on vocals + tight room on drums). That use case
is deferred to **Phase 8 per-track insert reverb / delay** if and when users
ask for it.

#### 7.9.5 Master bus

Stereo peak meter + dB fader in the transport bar (range `-∞..0 dB`, no
boost) backed by `PROJECT.masterVolume` / `PROJECT_SET_MASTER_VOLUME`;
same gain is applied to live playback and the mixdown render so the
exported file matches what the user hears. The fixed-ceiling **Safety Limiter**
runs after master gain and before peak metering. LUFS / RMS readouts and an
advanced mastering limiter are deferred to Phase 8.

#### 7.9.6 Live / mixdown render parity

The doc previously claimed "byte-equivalent". That overstates what is
achievable across live vs offline render (different read-ahead, device
resampling, encoder paths). The accurate guarantee, with all five
conditions met, is **sample-equivalent at the internal master float
bus**:

1. Both paths use the same `TrackChain` / `BusGraph` instances of the
   canonical chain, with identical parameter snapshots captured at
   render start.
2. Identical reset state — every DSP processor (shared Reverb, shared
   Delay, per-track Tone filters, per-track Leveler detector, master
   meter smoother) is reset to its prepared/initial state before the
   first block on both paths.
3. Smoothed parameters (master gain, Tone coefficients, pan law) have
   already settled to their targets before block 0 — at render start
   the smoother's current value is forced equal to its target, so
   first-block ramp state is not a divergence source.
4. Identical block partitioning — same `samplesPerBlock`, same
   alignment to the project timeline, no resampler read-ahead
   priming difference (live `AudioTransportSource` is allowed
   read-ahead in steady state but block 0 is forced to start from a
   primed-then-drained state matching mixdown's direct read).
5. No time-varying parameter edits during the render, no encoder, no
   dither randomness, no live device path.

When any condition is violated, the paths diverge in a bounded,
documented way (e.g. parameter edit mid-render is allowed in live but
not in mixdown; the encoded export is post-encoder, not master-bus).

**Regression harness:** pre/post-refactor mixdown of fixed test
projects must be sample-equivalent (tolerance `< 0.5 LSB at 32-bit
float`). Test matrix explicitly covers:

- First block (initialisation state divergence).
- Non-4096 block sizes — 256, 512, 4096.
- Projects that exercise smoothed parameters (master gain ≠ unity,
  non-flat Tone, panned tracks).
- Render starting at a **non-zero timeline position** that lands
  **mid-block** (not just at a block boundary).
- **Clips that start and end mid-block** (no alignment to block grid).
- **Envelope ramp crossing a block boundary** — a breakpoint segment
  split across two callbacks.
- **Breakpoints exactly at clip start and clip end**
  (boundary-of-segment math).
- **Adjacent clips on the same track** — back-to-back, no gap.
- **Overlapping clips on the same track** — both contributing
  simultaneously to `TrackRuntime.preBuffer`.

Without all of the above the harness can pass while live still
diverges from mixdown in real conditions.

#### 7.9.7 Deferred to Phase 8

- `juce::AudioProcessorGraph` migration of the engine core.
- Mixer view in the traditional sense (vertical channel strips).
- Bus / send routing UI as a first-class surface.
- Sidechain routing: any track can feed a sidechain input to any Leveler.
- Per-track insert reverb / delay (alternative to the shared sends above).
- Utility (gain / phase / mono) effects — only added if real
  usage shows the need; the simple ethos is to ship fewer, well-explained
  effects.
- Master Limiter + LUFS / RMS readouts.
- Live delay-time changes during playback (BPM sweep).

**Status (shipped):** Per-track linear `gain`, master meter + fader, mixdown
export, the engine refactor (`BusGraph::TrackRuntime` + `BusGraph` + canonical
`TrackChain`), Tone + Filter, Compressor, Punch, Saturation, Bit Crusher,
shared Reverb / Delay with per-track sends, Glue Compressor, Safety Limiter, Beat
Repeat, pan, mute / solo, per-clip Volume Shape, and track effect automation
(§7.11.1) are all shipped.

### 7.10 Effects (Built-in)

Minimum viable set, all implemented in the JUCE backend, intentionally small
and tuned to the non-pro audience. User-facing labels in **bold**, internal
DSP class in `code`.

**Per-track (one of each, baked into every Track):**

- **Tone** — 3-band fixed-frequency EQ: Bass (low shelf @ ~250 Hz),
  Mid (peak @ ~1 kHz, fixed Q), Treble (high shelf @ ~4 kHz), each
  `-15..+15 dB`.
- **Filter** — one bipolar DJ-style sweep in `[-1, +1]` (0 = off). Left of
  centre is a 4th-order **low-pass** (High Cut, 24 dB/oct) whose corner
  glides down to ~250 Hz; right of centre is a 4th-order **high-pass**
  (Low Cut, 24 dB/oct) whose corner glides up to ~2 kHz. Implementation:
  three biquad sections per channel for the shelves/peak + two cascaded
  biquads each for the high-pass and low-pass; the single Filter control maps
  exponentially to whichever corner is active while the other parks at
  identity. Coefficient updates use smoothed parameter changes on the audio
  thread to avoid zipper noise.
- **Compressor** — gentle dynamics control with one user-facing **Amount**
  knob (0..100 %) that drives a curated path through a hand-rolled
  stereo-linked soft-knee compressor (the purpose-built internal DSP class is
  `Leveler`) plus
  a **deterministic static makeup gain map** keyed off Amount only (no
  live loudness analysis, no perceived-loudness promise — the map is
  tuned by ear so the perceived level stays roughly comparable across
  the knob range, but it is not measured-and-compensated at run time).
  At 0 % the effect is bypassed entirely (a bit-exact passthrough); at
  100 % it is obviously squashed but remains clean. A planned **Advanced**
  disclosure would expose the four classic knobs (threshold,
  ratio, attack, release) plus an explicit makeup-gain field for users
  who know what they want; the shipped control is Amount-only. Detector
  state lives on the `TrackRuntime`
  (one per UI track), runs continuously during playback and resets only
  on transport stop — **never** at clip boundaries, which would cause
  audible thumps on adjacent clips on the same track. This is only
  achievable because `TrackRuntime` is decoupled from clips (§7.9.1).
- **Punch** — one Amount control (`0..100 %`) drives a stereo-linked transient
  boost after the Compressor. Amount 0 is a bit-exact bypass. The detector
  follows a track's mixed signal so both channels receive the same gain,
  preserving the stereo image.
- **Saturation** — Drive and Mix controls for soft clipping. Drive 0 is a
  bit-exact bypass regardless of Mix.
- **Bit Crusher** — Rate, Bits, Boost, and Mix controls for sample-rate and
  bit-depth reduction. Mix 0 is a bit-exact bypass.

**Project-level (one of each, shared by every track):**

- **Reverb** — `juce::Reverb` (Freeverb, `juce_audio_basics`). Parameters: Size,
  Decay, Tone, Mix. Each track contributes via its **Reverb amount** send (§7.9).
- **Delay** — hand-rolled integer-sample stereo delay (independent L/R lines +
  feedback + one-pole tone filter). Time uses direct 1/4, 1/8, 1/8T, and 1/16
  beat-division buttons, backed by the same persisted note values; feedback,
  tone, and overall mix are independent. Each track contributes via its
  **Delay amount** send (§7.9).
- **Glue Compressor** — a one-control stereo-linked compressor for the completed
  project bus. It runs after the shared Reverb and Delay returns and before
  master gain; Amount 0 is a bit-exact bypass.
- **Safety Limiter** — a fixed `-1 dBFS` stereo-linked sample-peak guard at
  final output. It protects playback and mixdown but is not a true-peak or
  mastering limiter.

**Per-clip (one of each, per Clip — see §7.11):**

- **Volume Shape** — breakpoint gain envelope edited on top of the clip
  waveform in the Clip Editor. Fade-in / fade-out are expressed by
  dragging the end breakpoints down to silence (there is no separate
  fade feature).

**Timeline (per track):**

- **Beat Repeat** — an `Effects ▸ Beat Repeat` region captures the first
  selected division of a beat-snapped region and repeats it until that region
  ends. The duration choices are 1/2 beat, 1 beat, 2 beats, or 1 bar; divisions
  are 1/4, 1/8, or 1/16. Regions are non-destructive, survive tempo changes,
  and apply identically during playback and mixdown.

**Tail-render policy.** After every dry track has gone silent the
`BusGraph` keeps pulling the shared Reverb and Delay processors with zero
dry input so their tails ring out. The two FX use **different
termination detectors** because their tail shapes are fundamentally
different — a single rule cannot serve both without either truncating
Delay between repeats or running Reverb far past audibility.

- **Reverb** — monotonically-decaying dense tail. Independent
  safety cap **8 s**. Early termination when **post-processor stereo
  RMS** is below `-60 dBFS` for `N` consecutive blocks
  (`N = ceil(50 ms / blockMs)`), with **+3 dB hysteresis** (a tail that
  rose above `-57 dBFS` after starting to terminate restarts the
  count). RMS is computed once per block as
  `sqrt(mean((L² + R²) / 2))` over the whole block, stored in a small
  per-FX accumulator on `BusGraph`.
- **Delay** — sparse, repeating, gaps between hits routinely
  ≥250 ms and can exceed 1 s on long synced times. A 50 ms RMS rule
  would cut between repeats. Independent safety cap **4 s**.
  Feedback is **clamped to `[0, 0.95]`** in both the UI and the
  backend setter so the loop gain is always strictly less than unity
  (no self-oscillation; `log(feedback)` is always strictly negative
  and finite). Termination is **repeat-aware**:
  - **Hold window** = `delayTimeMs + 50 ms`. RMS-below-threshold must
    persist for the hold window (not just `N` blocks) before the FX
    can terminate. This guarantees the next repeat has had time to
    arrive.
  - **Analytic floor** (belt-and-braces) — at render start the engine
    computes the number of repeats `n` needed for the loop gain to
    fall below the linear amplitude threshold `T = 10^(-60/20) =
    0.001` from a reference initial repeat amplitude of `1.0`:
    `n = ceil(log(T) / log(feedback))` (with feedback clamped as
    above). The analytic tail length is `tailLenMs = n × delayTimeMs`.
    The FX cannot terminate before `tailLenMs` has elapsed since the
    last dry input, even if RMS reads silent (covers the case where
    a single quiet repeat dips below threshold mid-pattern). For
    stereo cross-fed delay topologies the implementation uses the
    spectral-radius / max-loop-gain of the feedback matrix instead of
    the scalar feedback in the same formula — never a per-channel
    scalar that ignores cross-feed.
  - The 4 s safety cap is a minimum fallback. The effective cap is never
    shorter than the analytic repeat duration, so long delays retain every
    audible feedback repeat while still terminating deterministically.

**Transport-aware behaviour.** Tail rendering kicks in only when the
dry input has actually gone silent. Live transport rules:

- **Playing past the last clip:** the transport keeps running and the
  shared FX tails ring out under the same termination rule used in
  mixdown. Once both FX have terminated, `BusGraph` outputs digital
  silence — the transport does not auto-stop.
- **Pause:** processors are **not reset**. Pulling stops mid-block,
  resume continues from the same processor state. Tails do not ring
  out during pause (no blocks are being pulled).
- **Stop:** processors **are reset** (Reverb reverb tank cleared, Delay
  delay line zeroed, Leveler detector zeroed). A subsequent Play
  starts from cold state.
- **Seek (`setNextReadPosition`)** in live or mixdown: processors are
  reset for the same reason — a tail is only valid relative to the
  dry history that fed it, and a seek invalidates that history.

**Export boundaries.** In an ordinary mixdown, the tail control extends
the minimum render duration. Reverb and delay can still sound during that
time; it does not promise extra silence *after* the effects decay. The
render can continue for a bounded shared-effects tail. Track export instead
uses one common end for every file, including the requested tail. In either
dialog, **Export selected range only** overrides these rules: earlier audio
can feed effects already ringing at the selection start, but the file
contains only the selected interval, with no added tail.

**UI surfaces.** Where each effect lives in the renderer:

- **Per-clip Volume Shape** — a breakpoint gain envelope edited directly on
  the clip waveform in the **Clip Editor**, toggled by the canvas toolbar's
  **Volume** button (see §7.11). There is no separate fade control, no
  timeline drag handles, and no standalone dialog; on the timeline the
  envelope is reflected in the waveform's height rather than as an overlay.
- **Per-track Tone / Filter / Compressor / Punch / Saturation / Bit Crusher /
  Reverb amount / Delay amount** — surfaced in a **Track FX** tab of the
  bottom panel (shares its space with the Library; one-at-a-time tab switch —
  see §7.12). Five equal-width responsive columns keep Tone, Filter above
  Reverb & Delay, Compressor above Punch, Saturation, and Bit Crusher together
  without horizontal scrolling.
- **Project Reverb / Delay / Glue Compressor / Safety Limiter** — a **Project FX**
  tab within the same bottom panel area, clearly separated from the per-track
  controls. Each Track FX and Project FX module header has an info icon with a
  short hover explanation.
- **Beat Repeat** — per-track, tempo-aligned regions added from the timeline
  **Effects** menu rather than a continuous Track FX control.

**Deferred to Phase 8** (and explicitly NOT in Phase 5):

- Per-track insert reverb / delay (so a single track can have its own
  unique room without the shared one).
- Sidechain compression.
- Utility (gain / phase / mono).
- Master Limiter.

VST3 plugin hosting was also deferred here and has since been implemented in
1.7.0 as per-track inserts (ADR 0025); see §1.7.0.

### 7.11 Clip Volume Shape

Per-clip volume tailoring via the **Volume Shape** breakpoint envelope —
the **single** per-clip volume mechanism. The word "automation" never
appears in the UI. (A previously separate Fade In / Fade Out feature was
removed entirely; a fade-in / fade-out is now made by dragging the first /
last breakpoint down to silence. All `fadeInMs` / `fadeOutMs` storage, the
`CLIP_SET_FADES` / `PREVIEW_SET_FADES` / `CLIP_FADES_APPLIED` bridge
messages, the backend fade DSP, and the fade overlays are gone; legacy
project files load cleanly because the fade attributes are stripped on
load.)

Coordinates are in **timeline milliseconds relative to clip start** at
the project rate (post-warp, post-resample), not source-file time — so
the visible shape on a warped clip matches what the user hears. The
envelope is a list of `(clipTimeMs, gainDb)` breakpoints on the clip,
with the first and last breakpoints pinned to clip start / end. The
default envelope is two endpoints at 0 dB (unity). Interpolation is
**linear in dB** between adjacent breakpoints (linear in dB ≈ exponential
in gain, which is what "ramp down to silence" looks musically right), with
a smooth ramp into a true-silence breakpoint.

**Edit surface.** The envelope is edited directly on the clip waveform in
the **Clip Editor** (§7.14), in the cropped Clip view:

- A faint envelope line is **always drawn** over the waveform as read-only
  context.
- The canvas toolbar's **Volume** toggle turns that line into a breakpoint
  editor: click the curve to add a breakpoint, drag a breakpoint to move it,
  and `Alt`-click or right-click a breakpoint to remove it. The pinned start
  / end breakpoints keep their times and cannot be removed.
- Breakpoint placement is **freehand by default** so the shape can be as
  gradual or as sharp as the user wants; holding `Shift` while adding or
  dragging snaps the breakpoint to the nearest source beat.
- The **Silence** and **Full** toolbar buttons act as a **region gate**:
  with a sub-selection active they flatten that range to silence or full
  volume with **hard step edges**, leaving the rest of the shape untouched.
  This is the quickest way to chop a clean, non-fading section. The **S** and
  **F** keys are shortcuts for the same gate, so a selection can be silenced or
  restored without drawing the envelope.
- The breakpoint time axis spans the whole (cropped) clip, so it is obvious
  which part of the audio each breakpoint affects.
- In the **stereo** waveform display the single envelope line is mirrored
  and kept in sync across both channel lanes — editing a breakpoint in
  either lane edits the one shared shape, which the engine applies equally
  to both channels.

Edits commit transactionally on the Clip Editor's **Save** alongside the
other clip drafts (trim / warp / pitch); **Cancel** discards them. There is
no separate fades control and no standalone volume dialog — the on-waveform
editor is the only surface. While previewing inside the Clip Editor, draft
edits are auditioned live via a throttled `PREVIEW_SET_ENVELOPE` message so
the change is heard immediately.

**Backend (audio-thread data model).** The renderer holds the editable
breakpoint list; the backend stores it on the clip's `ValueTree` and
compiles it into an immutable **`EnvelopeSnapshot`**
(`backend/src/dsp/EnvelopeSnapshot.h`): a sorted flat array of
`(timeMs, gainLinear, gainDb)` points, built off the audio thread whenever
the points change. A snapshot with fewer than two points is treated as "no
envelope", so the common no-shape path is bit-identical to pre-envelope
output.

**Publication is a lock-free raw-pointer swap, not
`std::atomic<std::shared_ptr<…>>`** (which on MSVC may fall back to a mutex
and does refcount work on `load()` — both real-time violations). The owning
`Track` keeps the live `std::unique_ptr<EnvelopeSnapshot>`; the clip's
`OffsetSource` holds a non-owning `std::atomic<const EnvelopeSnapshot*>`.
The message thread builds the new snapshot, stores the pointer with
`std::memory_order_release`, and the audio thread loads it with
`std::memory_order_acquire` inside `applyEnvelopeGain`.

**Reclamation mirrors the `WarpProcessor` retire discipline.** A replaced
snapshot is pushed onto a per-track `retiredEnvelopes` vector rather than
freed inline — the audio thread may have just loaded the old raw pointer.
That vector is drained only at **quiescent windows** (transport pause / stop
and clip unload), when the audio thread is guaranteed not to be inside the
source, so no snapshot is freed while a callback could still be reading it.
There is no refcount, lock, or allocation / free on the audio thread.

The envelope gain is applied **inside `OffsetSource`** — the per-clip stage
that already owns the warp / offset read — using **clip-local post-warp
milliseconds**, so the breakpoint times line up with what the user sees and
hears on a warped clip. `applyEnvelopeGain` multiplies the same gain into
every channel and bails immediately when no snapshot is installed. Mixdown
applies the identical stage so live and offline outputs match.

**Bridge envelopes:** `CLIP_SET_ENVELOPE { clipId, points: [{timeMs, gain}] }`
(`gain` is linear in `[0, 4]`, `1.0` = unity). _(The historical
`CLIP_SET_FADES` envelope was removed along with the fade feature.)_

- **Drag-time granularity.** While the user is dragging a handle or
  breakpoint, the renderer emits throttled updates at **~25 Hz** (and
  always on the final pointer-up) so live audio scrubs continuously
  without melting the bridge. The renderer mints a fresh
  **`gestureId`** on pointer-down and tags every message in the
  gesture with it; pointer-up sends a final message with a
  `gestureEnd: true` flag. The backend coalesce key is
  `(messageType, targetId, gestureId)`: while a gesture is open all
  messages with that key fold into a single
  `UndoManager::beginNewTransaction` block; the `gestureEnd` message
  closes the transaction. **Recovery from lost `gestureEnd`:** if no
  message for an open `gestureId` arrives for **1 s**, the backend
  auto-closes the transaction (covers dropped IPC frames). On bridge
  disconnect / session reset, all open gestures are force-closed.
  When `gestureId` is absent (e.g. a numeric field commit in the
  dialog) the backend falls back to the existing time-window
  coalescing in `BridgeDispatch.cpp` for backward compatibility — one undo
  step per gesture, regardless of how many intermediate messages
  flowed.
- `CLIP_SET_ENVELOPE` is registered in the hardcoded undoable type list
  and the coalesce-key map. `PREVIEW_SET_ENVELOPE` is preview-only —
  applied directly to the Clip Editor preview voice, never undoable and
  never persisted.

**Persistence.** The envelope is suppressed from the saved `.silverdaw`
JSON when at its default (two pinned end points at unity gain) so
existing project files remain bit-clean. The
`ProjectStateClipSchema` (`bridge-protocol.ts`) and
`ProjectState::tracksAsJson` are explicitly extended to round-trip the
`envelopePoints` field — without this, undo/redo soft-replace and
reconnect would silently drop it.

**PixiJS rendering.** There is no always-on per-clip envelope overlay on
the timeline (no polyline, no breakpoint handles). Instead the clip's
volume envelope is **reflected in the waveform itself**: each rendered
column's height is scaled by the envelope gain sampled at that column's
point in time (clip-local post-warp ms), so a fade-out visibly tapers
toward nothing and a dip shows as a notch. This applies to both the single
summary lane and the stereo lanes (composing on top of the per-channel pan
scaling — see §7.9.3), and to mono and stereo sources alike. Unity gain
renders identically to an unenveloped clip, and greater-than-unity boosts
are clamped to the lane so the waveform never spills outside the clip
block; the clamped excursion maths is the pure, unit-tested
`waveformColumnExcursion` helper
(`frontend/src/renderer/src/lib/timeline/waveformColumn.ts`).
No extra Pixi children are mounted for this — the existing per-column
min/max scan is scaled in place — so it stays cheap at zoomed-out views
with many clips. The editable envelope line and breakpoint handles live
only in the **Clip Editor**, drawn over its waveform.

Track-wide parameter automation (Pan, Tone, sends, Compressor, Filter, Gain) is a
separate feature — see **§7.11.1**, distinct from this clip-relative Volume Shape.

### 7.11.1 Track Effect Automation

Each track has a collapsible **automation stack** (toggled by the **A** button
in the track header) anchored to the timeline below its clips. Opening the
stack shows one Filter lane by default; **Add automation lane** can show any
other distinct parameter at the same time. Every lane has its own picker and
height, and removing a lane hides it without deleting its curve. The ordered
visible descriptors (`{ paramId, heightPx }`) persist as `automationLaneView`
on the track, separate from the curves; old projects without the field remain
collapsed. A lane edits **Filter**, **Pan**, **Bass / Mid / Treble**,
**Reverb Send**, **Delay Send**, **Compressor**, **Punch**, **Saturation**,
**Bit Crusher**, or **Gain** (a post-FX track level in dB, distinct from the
header volume fader and per-clip Volume Shape). Curves are stored in real units
per parameter and shown by descriptor.

Editing reuses the clip-volume breakpoint primitives: click-add, drag-move,
right-click or Alt-click to delete, Shift snap-to-beat; a selected point
nudges with arrow keys (Up/Down value, Left/Right time, Alt = fine, snapping to
the default so 0 / centre is reachable). Lane header controls raise/lower the
whole curve, set the value at the playhead, copy/paste a curve, and reset to
default; pasting maps values to the target parameter range to preserve the
curve shape. The value scale shows min / current / max with a hover tooltip on
points. The A button reads muted-blue when a collapsed track still has
automation.

**Static control relationship (resting value + overlay).** Each parameter has a
static Track FX value (the slider in the Track FX rack, or the header Pan). With
no curve that static value plays flat; the lane shows it as a faint baseline
line and seeds the first point from it. Drawing a curve overlays the same
parameter and overrides the static value, so the static control is disabled,
dimmed, and tagged **AUTO**, with a small **A** button on each control to open
its lane. While automated, the disabled control is **read-only but live**: its
slider and readout follow the curve's value at the playhead, so during playback
(or scrub) you can watch each FX slider move to reflect the current automated
value. Flattening a curve back to the static value auto-clears the lane, and
clearing always restores the static value (sound-preserving). This is
per-parameter — a track can be part static, part automated. Track **Gain** is
lane-only (the header fader stays the overall trim).

Backend: `AutomationParam`/`TrackAutomationSnapshot` carry a `BreakpointCurve`
per param, published lock-free with a retire queue; `BusGraph` samples them at a
fixed 256-frame control quantum and drives the runtime targets (filter, tone,
sends, pan, Compressor, level), snapping on a seek/loop/play discontinuity and
restoring neutral when a lane clears. Mixdown samples the same curves for parity.
Wire: `TRACK_SET_AUTOMATION { trackId, paramId, points }` +
`TRACK_AUTOMATION_APPLIED`; `TRACK_SET_AUTOMATION_LANE_VIEW { trackId, lanes }`
persists the open lane order and heights.

### 7.12 Sample Browser & Library
- Current implementation is a project-scoped **LibraryPanel** of source, stem, sample, and clip items, plus a user-scoped **file browser** on its own tab
- **File browser (Files tab):** browses folders of audio on disk, so a track can
  be found, auditioned and imported without leaving the app. Folders are added
  through the native directory picker — the pick is the consent step and the
  only way a path becomes readable — persist in `preferences.json`
  (`ui.fileBrowserFolders`), and are re-trusted at startup. Rows show cover art,
  tagged title / artist / album, file type, live playhead and duration; a file
  auditions through the shared preview voice (`PREVIEW_LOAD` with an explicit
  `filePath`) and imports through the ordinary import path. A now-playing bar
  above the tree keeps the audition visible through scrolling and filtering, the
  filter matches tags as well as names, and the tree is fully keyboard-driven.
  Tag filtering, sorting, and preview-at-project-BPM remain Phase 8.
- **Library filter:** a field beside **Import** filters displayed names, artists,
  and BPM values; its circled clear button or **Escape** while focused restores
  the full Library.
- Preview playback through the Clip Editor preview voice is implemented for any library tile; preview-at-project-BPM is deferred to Phase 8
- Displays duration, detected key, stable/variable BPM badges and coloured key badges per file
- **Drag-to-timeline** creates a clip at the drop position; default-on auto-warp
  matches eligible music to the project BPM, including variable-tempo sources
  via their representative detected BPM. The Timeline preference can disable it.
- **Saved clips** — **Library ▸ Save Clip to Library** on a timeline clip turns its trim window into a reusable library entry. Saved clips are non-destructive references back into their source file (same audio, same WAV cache, same BPM/key) and preserve the clip's warp defaults, grouped underneath the source they came from with a disclosure chevron whose tooltip is **Show saved clips** or **Hide saved clips**. Dragging a saved clip tile onto a track creates a **linked timeline clip**: it stores the saved clip's library id, shows a small chain badge in its title strip and is blocked from edge-resize on the timeline. The Clip Editor's **Apply trim** propagates the new window to every linked timeline instance atomically (collision-checked per track). **Library ▸ Unlink from Library** rebinds the instance to the underlying source item, preserving its current window. Saved clip removal silently unlinks every dependent timeline clip first — the audio plays on as an independent clip referencing the underlying source file. The Clip Editor's **Save Selection to Library** is the second producer of saved clips.
- **Tile images:** library tiles can show embedded cover art or a fallback icon; this is toggleable via the persisted `uiStore.showLibraryTileImages` preference. The fallback is styled **per kind** when no cover shows (an original source: sky music-note on a sky tint; a stem: teal layers icon on a teal tint; a saved sample: indigo bars icon on an indigo tint), plus the persistent stem / sample corner badge. A tile's right-click menu manages its cover art: **Update Image…** (pick a new image, copied into the project's `covers/` dir as a per-item `coverArtOverride` shown on that tile only), **Remove Image** / **Restore Image** (a per-item `coverArtHidden` display flag that suppresses the cover without deleting the shared media-store image). Both are per-item, persisted in the project, and never mutate the GUID-keyed shared media store. List view is deferred to Phase 8.
- **Inline rename:** single-click the name on any library tile (or pick **Rename…** from the right-click menu) edits it inline. Saved clips inherit a sensible default name from their source + offset.
- **Vertical scroll:** virtualised list once item count exceeds visible height; library never overflows the panel.
- **Tags:** Phase 8 chip-input on each card, stored on library items.
- **Future library browsing:** Phase 8 adds tag filtering and sorting by name,
  BPM, duration, or date added.
- **Library item information dialog:** pick **Show information** from a library tile's right-click context menu (double-clicking the tile opens the Clip Editor instead) → opens a non-blocking dialog with file path, decoded cache path, sample rate, channel count, duration, detected BPM / key, embedded metadata (artist / title / cover art), the item type (source / stem / sample / clip), provenance labels (**Separated from** for stems, **Saved from** for samples, **Source** for clips / other items), and a list of every track on the timeline where this file is currently placed. Tag editing and jump-to-clip links are Phase 8 polish.
- Rendered in Vue (panel) + Pixi (waveform thumbnails); no Pixi for the list cards.

### 7.13 Project Save / Load

Projects are persistent on disk as a single `.silverdaw` JSON file. The current
implementation round-trips the backend-owned project tree plus selected view
state; user preferences such as panel sizes remain in `preferences.json`.

- **Format:** versioned JSON serialisation of the backend's `ValueTree`.
  Each node maps to an object such as
  `{ "$type": "TRACK", "id": "...", "$children": [] }`. Saves are atomic:
  the backend writes a sibling `.tmp` file and renames it into place.
  Imported audio is referenced by absolute path, but **generated artifacts are
  project-local**: stems, samples, split channels, scratch renders and audio
  takes live in `stems/`, `samples/`, `channels/`, `scratches/` and
  `recordings/` beside the project file (or in a temporary workspace while
  the project is unsaved, migrated into the project folder on first save — see
  `projectArtifactsBaseDir()` and `migrateTempArtifactsIntoProject()` in
  `backend/src/project/ProjectSession.h`).
- **What is saved:**
  - **Project metadata** — schema version, app version, saved-at timestamp,
    project name, BPM and project length.
  - **Tracks** — id, name, gain, `heightPx` (when explicitly set) and ordering.
  - **Clips** — id, `libraryItemId` (clips reference their audio via the
    library, not a raw file path), timeline `offsetMs`, source `inMs`,
    `durationMs`, optional per-clip `colorIndex`, optional `clipName`
    override, optional `locked` flag (per-clip — see §7.5), and owning
    track by placement in the `TRACK` node.
  - **Master volume** — linear gain in `[0, 1]` on the PROJECT root as
    `masterVolume`; absent == unity (and suppressed from save when at
    unity to keep older projects bit-clean). UI presents it in dB via
    the shared `lib/audio/db.ts` taper.
  - **Export settings** — `PROJECT.exportSettingsJson` holds the mixdown
    settings and a separate `trackExport` object for the track format, bit
    depth or MP3 bitrate, destination folder and batch selection. On an
    existing project, saving export preferences does not save unrelated
    edits, advance the file's recovery timestamp, mark the project dirty or
    enter the undo history. Range-only export is a fresh choice each time.
  - **Transport / view state** — playhead position, horizontal zoom and
    horizontal scroll, plus optional timeline-range boundaries and Loop
    Selection state. View-state-only saves do not mark the project dirty.
  - **Library catalogue** — every library item with id, kind
    (`source` / `stem` / `sample` / `clip`), name, source path, detected BPM/key,
    beat positions, beat anchor, variable-tempo flag, decoded playback
    cache path, duration, channel count, sample rate, a **media GUID**
    (`mediaId`), and — for derived items (saved clips, stems, samples) —
    `sourceItemId` / `derivedFrom` source pointers. An optional `attribution`
    snapshot keeps selected recording credits and known passage bounds inline.
    Full tags and cover art are separate: each item resolves them from the
    project media store by GUID on load, falling back to the source file's
    embedded metadata via `audio:readMetadata` when it has no GUID.
  - **Timeline markers** — marker id and absolute project position.
- **What is NOT saved:** undo history (always empty on load),
  `PROJECT_STATE` reconnect tokens, audio engine caches (peaks cache lives
  in `%APPDATA%`), cover art, in-flight import progress, clip-group selection
  state, library search / sort state.
- **Missing files on load:** unresolved clips stay in the arrangement but do
  not play. The renderer reports the number of missing paths and opens
  **Missing Audio Files**. Each **Locate file…** action relinks all library
  items that used that path.
- **Dirty tracking:** the backend tracks unsaved edits; the renderer mirrors
  this state with a leading `•` beside the project name. View changes and
  export preferences are not arrangement edits.
- **Autosave / crash recovery:** by default, a dirty project is snapshotted
  every 30 s under `autosave/<projectId>/` in Electron's user-data folder.
  The interval is configurable in **Preferences ▸ Project ▸ Autosave**.
  On launch, recovery offers completed snapshots whose backing file is
  missing or unset, or whose timestamp is more than 500 ms newer than the
  backing file. Choosing **Don't save** in the unsaved-changes prompt
  clears the project's autosave bucket before the app exits so a
  conscious discard isn't resurrected as crash recovery on the next
  launch.
- **Recent projects:** implemented as an MRU list of `{ path, name }` entries
  (max 10, case-insensitive dedupe by path) persisted in `preferences.json`,
  surfaced under `File ▸ Recent Projects ▸` and on the Start Screen list. The
  stored name is refreshed on each save so a renamed project shows its new name;
  legacy path-only entries are migrated on load.
- **Unsaved-changes guard:** `File > New`, `File > Open…`, and quit all
  prompt to save the current project if `isDirty`.
- **New project flow:** `File > New Project` creates an empty in-memory
  project with the default `Untitled` name; it isn't bound to a file path
  until first save.
- **Bridge envelopes:** `PROJECT_NEW`, `PROJECT_SAVE { filePath? }` (no
  path = save to current), `PROJECT_SAVE_AS { filePath }`, `PROJECT_LOAD
  { filePath }`, plus acks `PROJECT_SAVED { filePath, ok }`,
  `PROJECT_LOAD_FAILED { error }`, and a `PROJECT_DIRTY { dirty }`
  notification driven by `ValueTree` listener callbacks.

### 7.14 Clip Editor Window

Implemented. Opens from any library tile via double-click or right-click
→ **Open in editor…**. Wired up via a backend **preview voice** that
sits in its own branch of `AudioEngine.topMixer`, independent of the
project transport.

- Full-source waveform at the renderer's px-per-second scale for
  source, stem, and sample items, zoomed-to-fit for library clip items. Adaptive
  time ruler with relative-to-clip minute-and-second labels, retaining fractional
  seconds at close zoom.
- Beat lines extrapolated from the source's detected BPM + beat
  anchor across the whole view (so split / trim sub-clips stay in
  lockstep).
- Zoom (1×–64×) + horizontal scroll: `+` / `-` / `0`, mouse-wheel
  anchored at the pointer, `Shift+wheel` to pan, plus a click-and-drag
  scrubbable scrollbar. The dialog opportunistically requests a
  hi-res (2000 peaks/sec) peaks rendering for the active library item
  via `CLIP_EDITOR_PEAKS_REQUEST` / `CLIP_EDITOR_PEAKS_READY` once the
  user zooms past where the default 500 peaks/sec cache stops looking
  crisp; the hi-res cache is keyed on `(filePath, peaksPerSecond)`
  so it sits alongside the default cache on disk rather than evicting
  it.
- Independent transport (Skip-to-start / Play-Pause / Skip-to-end),
  `Space` scoped to the dialog while it's open.
- Click on waveform → seek the preview playhead. Drag → mark a
  sub-selection. Selection-bounded playback: with a selection set,
  Play starts from the selection start and stops (or loops) at the
  selection end. The selection edges carry triangular handles for
  fine-tuning that drag just the matching edge.
- **Source / Clip view toggle** lets the user widen the working range
  beyond a saved clip's current bounds (Source) or narrow back to the
  cropped range (Clip). Switching back from Source carries the
  current selection across so a coarse range painted on the full
  source can be tightened at clip-level zoom.
- **Trim** narrows the in-dialog view to the current selection
  non-destructively (no project mutation). Ctrl+Z / Ctrl+Y inside the
  dialog walk a Crop-only undo stack scoped to the dialog itself —
  the project-level undo history is untouched until the user
  explicitly commits via **Save** or **Save Selection to Library**.
- Keyboard selection via Shift+Arrow uses a text-editor-style
  anchor model: first press anchors at the playhead (or the opposite
  edge of an existing narrowing selection); subsequent presses move
  the playhead and grow / shrink the selection. `Alt` modifier swaps
  beat-snap for 1 ms steps. Any non-shift seek clears the anchor.
- Loop toggle (`L`): loops the current selection — or the whole
  saved clip if no selection is set. Source files only loop when an
  explicit selection is set (the source file itself is immutable).
- **Clip metronome** (`K`, or the toolbar tick — shown for existing saved /
  timeline clips, hidden in the read-only source preview): when the clip's
  source has a BPM grid it plays an audible click on that grid during preview
  playback, independent of the main timeline metronome. Only the enabled flag is
  persisted with the project; the grid BPM / anchor are sent transiently via
  `PREVIEW_SET_METRONOME`.
- Smooth ease-in catch-up follow during playback, matching the main
  timeline's behaviour.
- **Volume Shape editor.** In the cropped **Clip** view a faint volume
  envelope is always drawn over the waveform; the canvas toolbar's
  **Volume** toggle makes it editable — click the curve to add a
  breakpoint, drag to move one, `Alt`-click / right-click to remove
  (pinned start / end breakpoints stay). Placement is freehand by
  default; hold `Shift` to snap to the nearest source beat. The
  **Silence** / **Full** buttons gate the current selection to a flat
  level with hard edges. In the **stereo** waveform
  display the single shape is mirrored and kept in sync across both
  channel lanes. Edits commit on **Save** with the other drafts and are
  auditioned live in the preview voice via `PREVIEW_SET_ENVELOPE` (see
  §7.11).
- **Waveform display** honours the `ui.waveformDisplayMode` preference:
  a single summary waveform or stacked left / right lanes for stereo
  sources, matching the timeline.
- **Save Selection to Library** writes a new saved clip entry to the library.
- **Apply trim** (saved clips only) updates the saved clip's
  `derivedFrom` window in place AND propagates the new window to
  every linked timeline clip atomically. The push is collision-
  checked against each linked clip's track — refused with a toast
  naming the offending track(s) if the new range would clash with a
  neighbour, leaving the user to resolve (or unlink) before retrying.
- Linked-clip model: clips dropped from a saved clip tile remember
  the link via `clip.libraryItemId === savedClipItemId`. Linked
  clips show a chain badge on the timeline title strip and are
  blocked from edge-resize (`hitTestClipEdge` returns null when the
  clip is linked) so an in-place trim can't desync a sibling. Right-
  click ▸ **Unlink from library** rebinds the instance to the
  underlying source item — the trim window is preserved exactly
  by the rebind — so the user can freely resize a single instance.
  Saved clips can also be removed from the library while still in
  use: the remove silently unlinks every dependent timeline clip via
  the same rebind, no destructive prompt needed.
- Bridge envelopes: outbound `PREVIEW_LOAD` / `PREVIEW_PLAY` /
  `PREVIEW_PAUSE` / `PREVIEW_STOP` / `PREVIEW_SEEK` / `PREVIEW_UNLOAD`
  / `PREVIEW_SET_ENVELOPE` / `PREVIEW_SET_REVERSED` / `PREVIEW_SET_BRAKE` /
  `PREVIEW_SET_BACKSPIN` / `PREVIEW_SET_METRONOME` / `CLIP_EDITOR_PEAKS_REQUEST` / `CLIP_REBIND`
  / `CLIP_SET_ENVELOPE`; inbound
  `PREVIEW_STATE` / `PREVIEW_POSITION` / `PREVIEW_ENDED` /
  `CLIP_EDITOR_PEAKS_READY`. A monotonic `generation` counter on the
  preview voice silently drops stale events for a preview the user
  has already closed.
- The Clip Editor opens from a timeline clip too — double-click a clip
  body (off the title strip) on the timeline (see the keyboard & mouse
  reference in the developer guide). Trim / warp / pitch / volume-shape /
  reverse / brake / backspin edits are held as a draft until **Save**, whose
  scope follows the clip's linked / unlinked state.

### 7.15 Audio Format Support
- The backend reads WAV, AIFF, FLAC and WMA. For MP3 it decodes to the
  playback cache with the bundled LAME, with a JUCE fallback (ADR 0029).
- Unsupported formats that Web Audio can decode route through the renderer's
  Web Audio + temp-WAV detour, producing a WAV in the cache that the backend
  loads.

### 7.16 DJ Performance Effects (turntable brake + backspin)
Emulates a vinyl record-stop as a **non-destructive per-clip** on/off effect. At
the clip's end, playback decelerates to a stop: a varispeed ramp where the
source-read rate goes 1 → 0, coupling pitch and tempo so the audio pitches down
and grinds to a halt.
- **Physical model (Technics SL-1210)**: hitting the stop button applies a
  roughly **constant brake torque** to the platter flywheel, so angular velocity
  (and thus the playback rate) decays **linearly** to zero over a **fixed
  wall-clock platter-stop time** (~0.6 s for a punchy DJ stop; factory ~0.7–1.0 s
  for 33⅓ → 0). Because the stop time is fixed in *seconds*, a faster track spans
  more *beats* while braking, not fewer — the opposite of a beat-quantised model,
  and the reason a fixed duration sounds authentic. The linear rate ramp gives the
  recognisable accelerating downward pitch glide (pitch is the log of rate).
- **DSP core** (`backend/src/dsp/BrakeSnapshot.h`): an immutable snapshot
  published to the audio thread by pointer (mirrors `EnvelopeSnapshot` /
  `EdgeFadeSnapshot`). The source-distance-consumed mapping is **stateless and
  analytic** (`S(u) = T/(p+1)·(1−(1−u/T)^(p+1))` for rate curve `(1−u/T)^p`,
  default power 2 = a curved record-stop that drops fast then eases), so live
  playback and offline mixdown match regardless of block size, and seeks/scrubs/loops cannot desync it. The
  varispeed read uses **4-point Catmull-Rom (cubic) interpolation** (exact for
  linear data, low grain for audio), and a **rate-keyed raised-cosine end fade**
  takes the tail to silence once the rate drops below an audible threshold — so
  the slowdown stays smooth and the stop is clean instead of grinding through
  sub-audio mush. The backend keeps the built-in `kPlatterStopSeconds` only as
  the fallback default — the active platter-stop time is set by the **Effects**
  preference (short ~0.4 s / medium ~0.6 s / long ~0.9 s), pushed live via
  `BRAKE_SETTINGS_SET`.
- **Placement** (`OffsetSource`): integrated upstream of the read-ahead buffer,
  so it composes with trim / envelope / warp (see "Composes with warp" below) and
  is shared by live playback and mixdown export — parity for free.
- **Persistence**: stored as a boolean `brake` flag on the clip (propagated across
  linked saved-clip siblings, like reverse), suppressed on
  disk/wire when off. The duration + curve are an **application preference**
  (Effects tab: Duration short/medium/long, Curve linear/curved/steep), held as
  engine-global defaults the renderer pushes over the bridge (`BRAKE_SETTINGS_SET`)
  on Preferences Save and on every (re)connect — the keep-awake pattern. Changing it
  re-applies live to all braked clips and to mixdown export; the backend keeps the
  built-in `kPlatterStopSeconds` / `kDefaultCurvePower` as the fallback default.
- **UI**: an **Effects ▸ Brake** toggle in the timeline menu and the Clip
  Editor toolbar (the latter auditions it live on the preview voice via
  `PREVIEW_SET_BRAKE` and draws the same tail overlay on the editor waveform).
  Reverse, Brake and Backspin form a **mutually-exclusive group** — in both surfaces
  each control stays visible but is disabled while another in the group is set. A
  `BRAKE` clip-header badge plus a red **tail overlay on the waveform** (the curved
  speed ramp + groove ticks that bunch at full speed and spread apart as it stops,
  tracking the configured duration/curve) show the effect over the affected region.
  Toggling brake on a linked saved clip propagates to every linked instance (like
  reverse), routed through `library.updateLibraryClipBrake`.
- **Composes with warp**: a record-stop is pitch-*changing*, so it cannot go
  through the pitch-*preserving* stretcher (unlike reverse, which is rate-neutral
  and passes through fine). Instead the clip is warped normally up to the effect
  trigger, then the tail is read straight from the source as a varispeed; the warp
  tempo ratio only positions the tail's start and scales its rate so it's
  continuous. The clip's length is untouched (the tail lives in the timeline
  domain). **v1 scope**: forward clips only — reverse is still excluded.

#### Turntable backspin (reverse rewind)
The companion DJ effect: at the clip's end the audio **rewinds backwards** at a
high speed that decays to a stop, like a DJ yanking the platter back — the
recognisable reverse "rewind" whoosh (pitched up and fast at first, dropping as
the spin slows). It shares the brake's architecture and is **mutually exclusive**
with the brake (toggling one clears the other, enforced in the store, the engine,
and on disk; the UI additionally makes reverse part of the exclusive group).
- **DSP** (`backend/src/dsp/BackspinSnapshot.h`): the reverse-rate magnitude decays
  as `spinSpeed·(1−u/T)^p`; the source position rewinds backward from the trigger
  by the analytic `Rewound(u) = spinSpeed·T/(p+1)·(1−(1−u/T)^(p+1))` (stateless, so
  live/offline match). Source position is continuous at the trigger (only the
  velocity flips), so there is no pop. Cubic interpolation + the same rate-keyed end
  fade as the brake; integrated in `OffsetSource` next to the brake (backspin wins
  if both are somehow set), shared by live/preview/mixdown. The render **scales the
  rewind to fit the source available before the clip start**, so the spin always
  spans the full duration (rewinding gentler on short clips) instead of slamming
  into the clip start and freezing — otherwise a long backspin sounded short.
- **Preference** (Effects tab): **Duration** short/medium/long + **Intensity**
  gentle/medium/wild (peak reverse speed 4×/6×/8×), pushed as `BACKSPIN_SETTINGS_SET`
  exactly like the brake settings.
- **UI**: an **Effects ▸ Backspin** toggle in the timeline menu and the Clip
  Editor toolbar (same live-preview + editor-overlay treatment as the brake, and the
  same linked-sibling propagation via `library.updateLibraryClipBackspin`), a violet
  `SPIN` clip-header badge, and a
  violet **tail overlay** (back-pointing chevrons that thin out as the spin slows +
  the decaying rate curve) to read clearly as "reverse" and distinct from the brake.

---

## 8. Implementation Plan

### Agreed near-term sequence

Phases 1–7 are complete: the Phase 5 mixing/effects/automation work
(engine refactor, Volume Shape, Tone + Filter, Compressor, Punch, Saturation,
Bit Crusher, shared Reverb + Delay, Glue Compressor, Safety Limiter, Beat Repeat, pan,
master metering, mixdown), the Phase 6 stem engine (RoFormer-first quality
packs with the htdemucs backup, DirectML, vocal cleanup) plus the **Loop Slicer**
(§7.6), the Phase 7 polish / performance / packaging pass, Track FX automation
(§7.11.1), transition crossfades (§11.1 steps A–E), and MIDI deck controller
input (§11.7) have all shipped.

### 1.4.0 - Timeline Precision & Range Auditioning *(released)*

**Goal:** make arrangement edits more deliberate and let a user quickly
audition one part of a mix, without turning the timeline into a dense advanced
editor. The implemented work is:

1. [x] **Selectable timeline snap grid.** *(delivered in 1.5.0.)* A compact
   timeline snap-grid dropdown offers **Bar**, **Beat**, **Half beat**,
   **Quarter beat**, and **Free**.
   Quarter beat remains the default, preserving the current behaviour. It drives
   grid-line density and all timeline-time snapping: clip placement,
   move, trim, marker movement, playhead movement, range boundaries, and
   automation-point snap gestures. `Alt` remains a temporary 1 ms free-placement
   override when snapping is enabled. Beat-aware clips continue to align their
   first source beat, rather than merely their left edge, to the selected grid
   line. The interval is persisted as additive project view state; old projects
   default to Quarter beat.
2. [x] **Multiple visible automation lanes per track.** One lane remains the default.
   An explicit **Add lane** action can reveal another lane for a different
   parameter on the same track, so multiple curves can be viewed and edited together.
   Each lane keeps its own parameter picker and height, and either can be
   removed without changing its stored curve. Visibility, order, and heights
   persist with the project separately from the automation curves. Duplicate
   parameter lanes are disallowed, and no new DSP or mixdown behaviour is
   introduced because the engine already evaluates multiple parameter curves per
   track.
3. [x] **Timeline range selection, playback, and looping.** Dragging across the
   timeline ruler away from the playhead creates one project-wide time range;
   dragging the playhead keeps its normal repositioning behavior. The region is
   visibly shaded across all tracks with ruler boundary lines; its boundaries
   snap to the timeline grid, with `Alt` for 1 ms precision. Play starts at the
   range start and pauses at its exclusive end. The transport's **Loop
   Selection** control returns to the start at that boundary while preserving
   shared FX tails. `Escape` clears the range and loop state. There is one range
   only; it is distinct from clip selection and is saved as non-undoable project
   view state.
4. [x] **Import assets from another project.** **Import from Project…** lists
   saved projects in the configured project folder, then inspects the selected
   `.silverdaw` project read-only. It lists only its **Stems** and **Samples**.
   A selected scratch sample imports its linked Scratch pattern. The source
   project's tracks, timeline clips, markers, automation, transitions, settings,
   and other project state are not imported.

**Range loop behaviour:** Reverb and Delay tails continue through a loop wrap;
the transport seeks back to the range start without clearing shared-effect
state. This preserves a natural audition rather than cutting tails on every
repeat. A cleared range disables the range commands; it does not fall back to
looping the whole project. Range boundaries are clamped to project length;
shortening the project truncates a crossing range or clears a range whose start
is no longer within the project.

**Project asset import boundaries:** Import copies media rather than linking to
the source project. Every selected stem or sample is copied into the destination
project's managed artifact tree with a fresh library-item ID. Valid name, kind,
duration, key, and tempo analysis are retained, while foreign source-item,
source-clip, and scratch-origin references are removed. Relevant project
metadata and cover art are copied with their media IDs. Each selected Scratch
pattern is validated against the current protocol, receives a fresh pattern ID,
and has foreign provenance removed. A selected scratch sample also copies its
required source-audio snapshot and links it to the imported pattern, so the Scratch
Editor draws and auditions the original source rather than the rendered sample.
This makes imported assets independent of the source project and prevents either
project from changing the other.

The importer accepts only a project file the current backend can read and only
media files confined to that project's managed `stems`, `samples`, or scratch
artifact trees. Missing, unreadable, or out-of-tree media is unavailable and
cannot be selected; a scratch sample also requires its
`scratches/<pattern-id>/source.wav` snapshot. It stages copies in the
destination and records the added library items and patterns in one undo
transaction. Undo and redo remove and restore the imported project state while
retaining the copied managed artifacts for redo. The source project is never
opened for write or modified.

**Implementation order and release gates:**

1. Add the range control-plane messages to `bridge-protocol.ts`, then implement
   validated transient range state on the backend message thread and lock-free
   audio-thread publication. Loop wraps must respect the exact `[start, end)`
   boundary, reset every affected clip transport correctly, and retain shared FX
   state.
2. Add ruler range-selection rendering, handles, clear behaviour, transport
   commands, and keyboard/menu affordances. Test normal playback, one-shot range
   playback, looping, seeking, end-of-project clamping, and engine recovery.
3. Centralise the selected snap interval in the timeline geometry and route
   every listed timeline gesture through it. Test every interval, the `Alt`
   override, source-beat alignment, and old-project defaulting.
4. Change the automation-lane view state from one parameter per track to multiple distinct lane descriptors. Update layout, drawing, hit-testing, resizing,
   and keyboard focus together; test that editing either visible curve preserves
   the other.
5. Add the project-asset importer behind a versioned, read-only project reader.
   Validate the source tree and every selected media path before copying, stage
   destination artifacts atomically, generate fresh IDs, clear foreign
   references, and add the library items and patterns in one destination undo
   transaction. Test valid mixed imports, pattern-ID collisions, missing media,
   invalid project data, copy failure, cancellation, undo/redo, and a source
   project remaining byte-for-byte unchanged.

Transitions, recording/live input, VST3 hosting, and Phase 8 hardening remain
outside 1.4.0.

### 1.4.1 - Range Auditioning Polish *(released)*

**Goal:** make the 1.4.0 timeline range comfortable to live with. No new
concepts — every item sharpens an affordance that already shipped. The
selectable snap grid (1.4.0, item 1) was not part of this release and landed in
1.5.0.

1. [x] **Loop Selection keyboard toggle.** `L` flips Loop Selection for the
   active range, the keyboard twin of the transport loop button, and is a no-op
   without a range. The button tooltip names the shortcut.
2. [x] **Seamless loop restart.** The **engine** owns the wrap: `PROJECT_SET_VIEW`
   and project load arm `AudioEngine::setTimelineLoop` through `syncTimelineLoop`,
   and a message-thread poll wraps on the engine's own uncompensated position via
   the immediate seek path. This removes both the bridge round trip and the
   fade-out / fade-in a normal user seek performs, so a loop no longer gaps at
   the boundary. The renderer keeps only the view follow.
3. [x] **The range start behaves like a temporary marker.** The `Ctrl + ←/→`
   marker shortcuts and the MIDI cue buttons step to it, matching the transport
   skip buttons, so an active range is always one step away.
4. [x] **Edge auto-scroll while selecting a range.** Dragging to either viewport
   edge scrolls the timeline and keeps extending the range, so a selection can be
   longer than the visible area. It reuses the same edge-pressure ramp as clip
   dragging and library drops.
5. [x] **Track header and automation lane fixes.** The track-header column can no
   longer be dragged narrower than its own button row (a 180 px floor, clamped in
   both the renderer store and the main-process preference sanitiser); a lane's
   parameter picker truncates long names with a tooltip and returns focus to the
   timeline on change or `Escape`, so the transport shortcuts keep working.

### 1.4.2 - Startup Race Fixes & End-to-End Test Tier *(released)*

**Goal:** close three defects around the moment the app becomes interactive, and
add the automated end-to-end tier that found them. No new user-facing concepts.

1. [x] **Project actions survive an early click.** `file.openProject` and
   `file.newProject` are handled above the bridge-ready drop gate in
   `useAppMenuActions`, and App.vue's `whenBridgeReady` defers them until the
   handshake lands rather than discarding them. Clicking either button the
   instant the start screen painted previously did nothing at all — for New
   Project, silently, leaving the master at unity instead of the −10 dB default,
   because `ProjectState` has no `masterVolume` until `handleProjectNew` sets it.
2. [x] **First click wins.** `appStore.projectActionPending` locks the start
   screen's project buttons for the whole deferred window, so a second click
   cannot retarget a pending action. `PROJECT_STATE` clears the flag only when
   `reset` is true, since the boot snapshot arrives in the same tick as the
   deferral.
3. [x] **A saved project keeps its name.** On a first save or an explicit Save As,
   `handleProjectSave` adopts the chosen file's basename *before* serialising
   (restoring the previous name if the write fails). It previously renamed after
   the write and then marked the project clean, so the name never reached disk
   and the project reopened as "Untitled". A plain Ctrl+S deliberately does not
   rename: every project saved before 1.4.2 carries the default name, and
   renaming on an ordinary save would relabel a user's existing work.
4. [x] **Playwright end-to-end tier** (`frontend/e2e/`, ADR 0014). Nine journeys
   at this release — the tier has grown since — drive the packaged Electron build
   against the real backend: cold launch, dialog stubbing, audio import,
   save/reopen round trip, new-project defaults, opening an existing project, and
   the recent-projects list. It asserts on DOM,
   the filesystem, and saved project files rather than production test hooks, and
   carries a frozen 1.4.1 project fixture as the backward-compatibility canary.
   It supplements, and does not replace, the Vitest and ctest tiers.

### 1.5.0 - Beat Grid & Marker Correctness *(released)*

**Goal:** make the beat grid drawn on a clip agree with the grid everything else
snaps to, and clear the marker, badge, and loop defects that followed from the
mismatch. No new concepts — every item corrects behaviour that already shipped.

1. [x] **One shared source beat grid.** Clips snap to the same grid as the
   markers drawn on them, including stem clips and one-shot samples, through a
   single `sourceBeatGrid` helper rather than each call site deriving its own.
2. [x] **Marker toggling survives a tempo change.** `M` on a marker that no
   longer sits on the beat grid after a BPM change removes that marker, instead
   of adding a second one on the nearest beat and leaving the original stranded.
3. [x] **Edit ▸ Clear All Markers** removes every marker in the project in one
   step.
4. [x] **Clip marker painting fixes.** A clip no longer draws a stray beat marker
   on the first pixel of the clip that follows it (an exclusive loop end bound),
   and zoomed-out clips thin their markers in power-of-two steps so the ones that
   remain still land on musically meaningful beats.
5. [x] **Beat Repeat badge attribution.** The REPEAT badge appears on the clip the
   region actually plays over, rather than on a neighbouring clip whose tail
   crossed the region's start beat by a few milliseconds.
6. [x] **Seamless Clip Editor loop preview.** The engine owns the preview wrap, as
   it already did for timeline loops (ADR 0023), so the loop point no longer
   glitches.
7. [x] **Adding a track keeps the project length.** Adding a track — including the
   tracks created by stem separation and channel split — no longer stretches a
   trimmed project back to the 5-minute default.
8. [x] **Immediate timeline paint on project open.** The graphics canvas is
   prepared while the start screen is up, so opening a project draws the timeline
   at once instead of showing bare track headers for around a second first.
9. [x] **Markers land on the exact playhead.** The playhead is freely
   positionable, so `M` no longer snaps a new marker to the sub-beat grid — it
   places it exactly where the playhead is. This also removes the class of defect
   in item 2 at source: a marker can never be stranded off a grid it was never
   bound to.
10. [x] **One marker toggle for both control surfaces.** The MIDI hot-cue toggle
    pads call the same `toggleMarkerAt` store action as the keyboard rather than
    adding by playhead and removing by pad slot, so the two behave identically.
    Pad N still jumps to marker N, which parks the playhead exactly on it.
11. [x] **Selectable timeline snap grid.** Closes the outstanding 1.4.0 item 1;
    see that section for the full specification. A status-bar dropdown, labelled
    with a grid glyph to match the zoom control,
    picks Bar, Beat, Half beat, Quarter beat or Free, drives both the drawn grid
    density and every timeline-time snap, and persists as non-dirty project view
    state (`viewSnapGrid`) defaulting to Quarter beat for older projects.

### 1.5.1 - Undo Waveform Rework *(released)*

**Goal:** stop an undo — and the bulk edits that precede one — from re-doing work
already done, and show that one is running. No new user-facing concepts.

1. [x] **Library data survives an undo.** An undo/redo `softReplace` snapshot
   wipes and rehydrates the library catalogue, which previously discarded every
   decoded peaks array, LOD pyramid, parsed tag set and cover-art Blob URL —
   none of which an undo can change. `applyProjectStateSnapshot` now captures
   them through `libraryStore.captureSoftReplaceCache` before the wipe and
   reattaches them with `restoreSoftReplaceCache` after rehydration, keyed on
   item id plus file path so a relinked file still re-reads. Without this, any
   library item whose file is not placed on the timeline missed the backend
   `.peaks` cache on rehydration and fell back to `readAudioFile` plus
   `decodeAudioData` on the main thread — seconds of timeline stutter per undo
   on a project with unplaced stems — and every row re-fetched its tags and
   cover image over IPC. Rows whose media is carried over are filtered out of
   the media-refresh queue entirely. Capture takes ownership of each cover URL
   (clearing it on the live row) so the wipe cannot revoke a Blob still in use;
   restore revokes any it fails to reattach.
2. [x] **The snapshot decode path stops copying PCM.** `decodeAudioToPeaks`
   takes an `includeChannels` option, and `refreshLibraryItemMedia` passes
   `false`. That path only ever read geometry and peaks, while the copy
   duplicated the whole decoded file for nothing.
3. [x] **Undo/redo shows a busy cursor.** A structural undo (undoing a chop that
   produced 100+ clips) is inherently slow in the backend — it takes the full
   `rebuildEngineFromProject` path — so the round trip now raises
   `project.undoRedoPending`, which feeds the same body class as imports and
   mixdowns. `projectUndoPending.ts` owns the flag: `requestUndo`/`requestRedo`
   raise it (and now no-op when the matching `can…` flag is false, since the
   backend broadcasts nothing for a no-op transaction), the resulting snapshot
   clears it, and a watchdog clears it if no snapshot ever arrives. The body
   class was renamed `is-importing` → `is-busy` to match what it now covers.
4. [x] **Clip adds stop re-pushing track gain.** Every `CLIP_ADD` (split,
   duplicate, paste, library drop) and every cross-track `CLIP_MOVE` followed
   itself with a `TRACK_GAIN` so the new clip would inherit the track's
   mute/solo-folded gain. The backend has seeded that itself since the same
   commit introduced both halves — `handleClipAdd` passes
   `getEffectiveTrackGain` into `addClip`, and `handleClipMove` re-applies it on
   re-parent — so the follow-up was pure duplication, and expensive duplication:
   `handleTrackGain` answers by re-applying the gain to *every* clip on the
   track, making a bulk edit O(clips²). One 128-slice Chop to Grid drove 17 024
   `setClipGain` calls and kept the backend committing for ~1 s after the chop
   looked finished — long enough that a following undo appeared to hang.
   `pushTrackGain` is gone; `pushAllGains` (reconnect) is unaffected. The backend
   half of the same duplication went too: `handleClipAdd` and the relink rebuild
   each passed the effective gain to `engine.addClip` — which applies it to the
   clip's transport as part of the attach — and then re-applied the identical
   value with `engine.setClipGain`. `AudioEngine::addClip` now documents that it
   seeds the gain so callers must not follow up, matching what the project
   rebuild path already relied on. The three surviving `setClipGain` call sites
   (cross-track re-parent, track-gain fan-out, undo reconcile) have no preceding
   `addClip`.
5. [x] **Split carries per-clip playback state.** `duplicateClip` has always
   replayed reverse, envelope and lock onto its copy, but `splitClipAt` replayed
   only name and warp, so a split dropped reverse, the turntable effects and the
   volume shape. Reverse also needed mirrored trim math: it plays the clip's
   source window backwards, so the timeline-*left* half is the *tail* of that
   window — mapping both halves forwards swapped the audio across the seam.
   `brake`/`backspin` fire at the clip's end, so they now transfer to the right
   half and are cleared from the left; the envelope is re-mapped onto both halves
   through `splitEnvelopeAtMs`, which pins a shared breakpoint at the seam
   sampled from the original curve. The envelope axis is elapsed playback time
   from the clip start (`OffsetSource`: `timelineSample - clipStart`), so it
   splits on the timeline axis regardless of reverse.

### 1.5.3 - Tempo, Warp & Sample Correctness *(released)*

**Goal:** make one clip have one tempo, and make every surface that draws,
snaps, warps or plays it agree on that tempo. No new user-facing concepts —
every item corrects behaviour that already shipped. See ADR 0024.

1. [x] **One source-BPM resolver per process.** `libraryItemSourceBpm`
   (renderer) and `ProjectState::getLibraryItemBpm` (engine) are the only
   answers to "how fast is this clip's source?", and they implement the same
   rules: a one-shot has no tempo at all, otherwise a recorded musical length,
   otherwise the item's own BPM, otherwise the BPM it was derived from. The drop
   paths, warp UI and beat grid no longer read `item.bpm` raw. A music sample cut
   from a stem was drawn stretched while playing dry, and its Warp dialog offered
   only a free stretch percentage.
2. [x] **A derived item inherits its tempo rather than detecting one.**
   `ensureBpmDetection` takes the source's BPM for a saved clip, sample or stem —
   a few seconds of audio does not detect a trustworthy tempo — while a
   user-invoked **Reanalyse** keeps whatever it finds.
3. [x] **Musical length outranks detected tempo.** `musicalBeats` records how
   many whole beats of music a cut contains, measured against the grid it was cut
   from, so a two-bar loop warps to exactly two bars however its tempo is later
   re-detected. Recorded only when the cut really is a whole number of beats.
4. [x] **`bpmSeeded` is one fact, owned by the backend.** The renderer no longer
   infers whether the project tempo is established from "does the timeline hold
   another clip?", which left the first clip dropped into a seeded project
   unwarped, and let the next analysis seed over a hand-set tempo.
5. [x] **Warp is judged on drift, not on a ratio epsilon.** Both processes ask
   whether the ratio moves the clip's end by at least `WARP_NEGLIGIBLE_DRIFT_MS`
   / `kWarpNegligibleDriftMs`, so a three-minute stem a tenth of a percent out
   warps while a two-bar loop is left alone — and the engine can no longer
   stretch a clip the project state calls unwarped.
6. [x] **Changing the project tempo keeps the musical shape.**
   `retimeClipsForTempoChange` rescales every clip start by
   `previousBpm / newBpm`, the **Auto-warp clips to project tempo** preference
   rides along as
   the optional `autoWarp` flag on `PROJECT_SET_BPM`, and an active timeline
   selection is rescaled by the same factor in the renderer
   (`uiStore.retimeTimelineSelectionForTempoChange`) because it is view state
   with no engine counterpart.
7. [x] **An analysis re-derives the warp of the clips already using it.** The
   engine used to keep a ratio built from the old BPM while the renderer's grid
   recomputed from the new one; unpinned clips now follow a reanalysis and
   re-broadcast `CLIP_WARP_APPLIED`.
8. [x] **A warped clip's beat markers come from the project tempo.**
   `clipTimelineBeatSpacingMs` spaces them at `60_000 / projectBPM` by
   construction rather than deriving `sourceSpacing / ratio`, so they cannot walk
   away from the project grid. A pinned ratio keeps the derived spacing.
9. [x] **Beat-aligned snap survives the timeline origin.**
   `startMsForAlignedBeat` steps forward by whole snap units when the aligned
   start resolves before 0, instead of clamping and leaving the clip's first beat
   a fraction of a beat ahead of bar 1.
10. [x] **Stretched playback plays to the end.** A clip stretched past its
    original length no longer stops where it used to end, and a stretch changed
    during playback takes effect without a seek.
11. [x] **Library item kinds repair themselves on load.**
    `ProjectState::repairLibraryItemKinds` promotes samples stored as plain
    imports and stems demoted by a reanalysis, from both project load and the
    import-from-project reader (ADR 0019).
12. [x] **One-shots hold no tempo anywhere.** Classifying an item as a simple
    sample clears any BPM it held, detection cannot give one back, no editor
    draws beat markers over it, and Chop to Grid is not offered — while Chop to
    Grid *is* offered on any clip whose markers are drawn, including an
    inheriting stem.
13. [x] **Two more e2e journeys** (ADR 0014): a tempo change retiming clips and
    the timeline selection through a save/reopen round trip, and drop-time warp
    into an established project tempo.

### 1.6.0 - Library File Browser *(released)*

**Goal:** let a user find, listen to, and import a track from their own folders
without leaving the app, and without widening what Silverdaw is allowed to read.

1. [x] **Files tab.** A user-scoped tree beside the project Library, listing
   subfolders and importable audio files only. Each added folder is crawled once
   into an index that everything else reads, and folders sort before files, each
   natural-order A–Z.
2. [x] **Folders are the consent boundary.** A folder enters the browser only
   through the native directory picker, is persisted as
   `ui.fileBrowserFolders`, is re-trusted at startup, and is the only place the
   crawl will read. Symlinks are ignored so a link cannot reach out of a browsed
   folder.
3. [x] **Rows carry what the choice needs:** cover art with a hover preview,
   tagged title / artist / album, file type, live playhead and duration. Tags
   come from the index; cover art alone is read per row as it mounts.
4. [x] **Audition before import.** `PREVIEW_LOAD` accepts an explicit `filePath`
   so the shared preview voice can play a file that is not a library item.
   Starting an audition stops project playback; removing a folder stops the
   audition. Import goes through the ordinary import path.
5. [x] **The audition is never lost.** A now-playing bar sits above the tree,
   outside the scroller, so scrolling or filtering cannot hide a file that is
   playing; it clears when playback stops, and clearing the filter reopens the
   audition's folders and reselects it.
6. [x] **Keyboard-driven.** `↑` / `↓` / `Enter` / `Delete` drive the tree, and
   work from the filter field too. `lib/selectionKeys.ts` gives a list that owns
   these keys a single opt-out from both capture-phase global keyboard owners,
   so a component shortcut can no longer double-fire an app-wide one.

### 1.6.1 - Tempo Box & File Browser Polish *(released)*

**Goal:** make editing the project tempo feel settled rather than animated, and
make the file browser's now-playing bar and rows behave the way they read.

1. [x] **A tempo applies when the edit settles.** `useProjectBpmEditor` owns the
   tempo box's text and *when* a tempo applies: a spinner or arrow step updates
   the box at once but retimes the arrangement once, 250 ms after the last step,
   so a run of steps costs one retime across a single old→new ratio instead of
   one per tick. `Enter` and blur commit immediately, and a tempo arriving from
   anywhere else — project load, Project Properties, first-clip seeding —
   cancels a pending edit rather than being overwritten by it. Pending targets
   are kept at full precision and rounded only for display.
2. [x] **Typing a tempo commits it.** `v-model` on a number input hands the
   parser a `number`, not a string, so parsing accepts either.
3. [x] **Entering the tempo box selects its contents**, so it can be overtyped
   without clearing it first, while a drag to select still selects a range.
4. [x] **The now-playing bar means playing.** `pinnedAudition` requires a live
   audition, so the bar empties when playback stops instead of holding a stopped
   file above the tree; a file that can still be stopped is still always shown.
   The strip holding it is always rendered at a row's height, so an audition
   starting or stopping no longer shunts the tree under the pointer; idle it
   shows a **Nothing playing** label and disabled controls rather than a gap.
5. [x] **A whole row is the click target.** Selecting and auditioning a file no
   longer depends on hitting its name, matching how folder rows already behaved.
6. [x] **One more e2e journey** (ADR 0014): a file browser audition, from adding
   a folder through playing a row to the bar clearing on pause.

### 1.7.0 - VST3 Effect Plugins *(released)*

**Goal:** let a track carry the user's own VST3 effects alongside the built-in
Track FX, without giving up export parity or a responsive transport. Full
reasoning in ADR 0025 (hosting) and ADR 0026 (delay compensation).

1. [x] **VST3 effect plugins as per-track inserts.** A **Plugins** tab sits
   directly after Track FX, showing the selected track's chain: add, reorder,
   bypass, remove, and open a plugin in its own backend-owned native window. A
   plugin already on the track is greyed out in the picker so it cannot be
   added twice. Inserts run inside `TrackChain` after the built-in effects and
   before track level, sends and pan, so every existing mix control keeps its
   meaning (ADR 0022).
2. [x] **Out-of-process scanning behind a persistent blacklist.** Unknown
   binaries are loaded by a child worker rather than the engine, so a plugin
   that crashes on load cannot take the app down; the crash is recorded and the
   plugin is not retried. The worker is reused across files and replaced only
   when it dies.
3. [x] **State persists, unresolved-tolerant.** A project stores each slot's
   plugin identity and opaque state inline. Opening it on a machine without
   that plugin keeps the slot, its position and its saved state, passes audio
   through untouched, and writes it back on save (ADR 0019).
4. [x] **Tempo-aware plugins follow the project.** `PluginPlayHead` publishes
   the project tempo and transport position, so beat-synced plugins line up.
   The time signature is always reported as 4/4, which is all the app supports.
5. [x] **Plugin delay compensation (ADR 0026).** Every track is delayed to a
   common alignment `Lmax`, bounded at one second, immediately after its insert
   chain — so a latent plugin no longer drags its own track late and nothing
   shifts *within* a track. The residual joins device latency in the reported
   playhead, and the mixdown trims it. `play()` primes the pipeline first, so
   starting playback stays immediate.
6. [x] **Unsupported inputs are reported, not silent.** Inserts get stereo
   audio and no MIDI. A plugin wanting MIDI notes or a side-chain still loads
   and runs but has nothing to voice, so `TRACK_ADD_PLUGIN` answers with a
   `PLUGIN_NOTICE` naming what is missing. Both inputs are permanently out of
   scope by design — see ADR 0025 §Scope.

Still open, and deliberately so: plugin-parameter automation, which needs a
dynamic replacement for the fixed `AutomationParam` enum and is a decision of
its own.

### 1.7.1 - Clip Timing & Beat-Grid Correctness *(released)*

**Goal:** make a clip's window arithmetic exact, so clips that should be identical
are identical, and make correcting a clip's beat grid a local edit that moves neither
the clip nor its siblings.

1. [x] **A clip's beat-grid phase belongs to the clip.** `CLIP.beatOffsetMs` (source
   ms, absent == 0, via `CLIP_SET_BEAT_OFFSET`) shifts the item anchor for that clip
   alone; spacing stays source-global (ADR 0024). A split, duplicate or paste inherits
   the parent's offset so the operation is invisible on the markers, and from then on
   each piece is independent. Correcting one clip used to rewrite the shared
   library-item anchor and knock the markers off every other clip cut from that file
   while they sat perfectly still. Projects saved before this resolve to the unshifted
   source grid (ADR 0019).
2. [x] **Correcting the grid moves the audio, not the clip.**
   `project.slideClipAudioWithGrid` re-cuts the source window by exactly the distance
   the Clip Editor session moved the grid, holding `startMs` and the timeline footprint
   byte-for-byte. The clip keeps its place in the arrangement, every marker keeps its
   timeline position, and only the audio underneath moves. The shift is wrapped to the
   smallest move that lands the new grid on the old grid's lines, so a whole-beat regrid
   is a no-op. It deliberately does **not** re-align to the project grid: rounding to the
   nearest whole project beat dragged a clip deliberately placed on a sub-beat up to half
   a beat, so a few milliseconds of correction moved the audio by a fifth of a second.
3. [x] **A window may overhang the source.** `inMs` is no longer clamped at zero and the
   window may run past the end of the file; `OffsetSource` renders the overhang as
   silence. A grid slide therefore always succeeds instead of being refused or, worse,
   stepping a whole beat to stay inside the file and swapping the clip's audio for
   completely different material.
4. [x] **Exact window arithmetic.** Edge-drag trim no longer shifts the audio inside the
   clip or drifts off the line it snapped to; the waveform is drawn from the clip's exact
   position in the source, so two identical windows render identically; a clip cut exactly
   on a beat keeps its first marker; and paste anchors the clip's beat at the playhead the
   same way dragging does (`clipAnchorOffsetMs`).
5. [x] **Tempo detection on imported MP3s.** Some files failed to decode to the WAV
   playback cache and so were left with no tempo, taking their stems with them.

### 1.8.0 - Correcting a Mis-Detected Tempo *(released)*

**Goal:** give the user a way to say "the detected BPM is simply wrong" and have
the beat grid and the clips using that source follow, without the arrangement
rescaling underneath them. Decision and rejected alternatives: ADR 0027.

Today a wrong detection lands in two places at once, because
`maybeSeedProjectBpmFor` copies the first musical clip's tempo into the project
tempo. Neither existing control corrects it: the project tempo box rescales the
whole arrangement and re-warps the clip, and the Clip Editor's tempo field is
reachable only from a clip already on the timeline — by which point the project
has been seeded from the wrong number.

1. [x] **Resolve a tempo owner, not an item.** A shared, cycle-safe resolution in
   both processes returning an owner item id and a reason (`musicalLength` /
   `ownBpm` / `inheritedBpm`). Neither `libraryItemSourceBpm` nor
   `ProjectState::getLibraryItemBpm` walks a chain today — both stop at the direct
   source and read its raw BPM — so this is a prerequisite, not an optimisation.
2. [x] **One `LIBRARY_ITEM_CORRECT_TEMPO` command.** A single backend command that
   validates once, writes the source tempo, reconciles every affected clip ratio,
   envelope and transition from the final state, and broadcasts one consistent
   result. Not two messages in an undo group: grouping is transaction coalescing,
   not atomic validation.
3. [x] **Never move a persisted absolute anchor.** No clip start, marker,
   automation point, timeline selection or playhead moves. Tempo-derived and
   clip-local geometry does: clip envelopes scale with their footprint via
   `retimeClipEnvelopesForFootprintChange`, and transitions reconcile inside the
   same undo transaction.
4. [x] **Never touch the project tempo.** Setting it from the first clip dropped
   is merely a convenience, with no linkage and no history — nothing records that
   it happened and the item it came from may since have left the project. The
   number is the user's, a correction to a file is not evidence about it, and the
   transport box remains the one place it changes. Correcting a file in the
   library *before* placing the first clip means the seed reads the right number
   and there is no second step. No provenance is persisted, and nothing about the
   project tempo appears in the payload (ADR 0027 §Rejected alternatives).
5. [x] **Warn before discarding a recorded musical length.** When the resolution
   reason is `musicalLength`, correcting the tempo drops `musicalBeats` and can
   change the item's bar length (ADR 0024 rule 2). Say so first.
6. [x] **Report the outcome.** Clips updated; clips excluded because their ratio
   is pinned or their warp is off; transitions invalidated; new overlaps or gaps;
   any clip now past the persisted project length.
7. [x] **Register the new type.** `isUndoableEnvelopeType` and
   `prettyTransactionName` in `UndoCommands.cpp`, and
   `transitionGeometryMayHaveChanged` in `TransitionCommands.cpp` — the last is
   what routes reconciliation and `syncClipEdgeFades`.
8. [x] **Make it findable, and make it a transaction.** The correction is reached
   from the library context menu's **Edit BPM…**, from the **Edit** button beside
   the BPM on the item's information dialog, and from the Clip Editor's Beat grid
   on a timeline clip. It opens `EditBpmDialog.vue`, whose only job is that one
   number and whose **Cancel** / **Save** footer makes plain that nothing is
   written until Save. The information dialog stays read-only: it states what a
   file is, and editing is a transaction. The Clip Editor opened on a *library
   source* carries no grid editor — that window chooses a section to save and has
   no Save of its own to commit a file-level edit.

Deliberately out of scope, each its own decision: flagging a `lowConfidence`
detection at the moment it seeds the project tempo, which is the cheapest place
to catch this error but a detection-confidence question in its own right; and a
named "override this derived item only" action, which reintroduces the
two-concept burden the single corrective action exists to avoid.

**Detection accuracy (ADR 0028).** Correcting a tempo by hand is the safety net;
this is about needing it less often. Decision and rejected alternatives: ADR 0028.

9. [x] **Condition the audio before beat tracking.** A zero-phase percussive
   emphasis keeps the kick and snare/hat bands and discards the mid, where
   sustained guitar, pad and vocal energy feeds the onset function without
   carrying any beat. Zero phase by construction, so marker timing is unchanged.
10. [x] **Settle a disputed refinement with an independent engine.** MiniBPM is
    included in the repository and consulted *only* when the residual gate rejects the
    autocorrelation candidate — the case where the existing test is circular,
    because it scores candidates against beats the suspect tempo produced. Fed
    the raw decode, never the conditioned buffer, or the two engines would share
    blind spots and manufacture agreement.
11. [x] **Fit the grid to onset starts, not onset-function peaks.** The peak
    marks the fastest spectral change, which arrives 0.7 ms after a click but
    3.0–3.6 ms after a drum or pad. Because the bias depends on the material, no
    single group-delay constant can correct it; `estimateOnsetStartFrames`
    backtracks to a proportion of each onset's own height instead. Mean absolute
    phase error 2.63 ms → 0.57 ms.
12. [x] **Honour the analysis timeout in every stage.** MiniBPM exposes no abort
    callback, so the deadline is polled between the blocks fed to it and an
    abandoned pass is reported as a timeout rather than as "no tempo found".
13. [x] **Treat a partly-read file as unverified.** A truncated decode marks the
    tempo low confidence however well the fit scored: the estimate describes only
    the part of the file that could be read, so the number is provisional and the
    user is told so rather than being shown it as fact.

Known limits, recorded rather than resolved: the arbiter's endorsement is not
revalidated after the later ODF refit, which may still move the tempo by up to
5%; and the 0.75 backtrack fraction is calibrated on twelve synthetic files,
because the real tracks carry no beat-phase ground truth.

**Reading the source audio.** Detection and correction both assume the file was
read correctly in the first place. One library MP3 that played fine elsewhere
could not be played, auditioned or analysed at all, and said so only in the log.

14. [x] **Decode MP3 with LAME, not JUCE.** JUCE's MP3 reader latched onto the
    wrong frame size on that file and reported 226 s of a 301 s track, failing
    every read while still emitting samples of magnitude 20 — so playback,
    waveform and tempo all died together. Measured over 25 library files, the
    bundled `lame.exe` decoded 25/25 in full at the same speed (about 330 ms for
    a five-minute track), where JUCE fully failed one and silently truncated 18
    more under the 98% "short tail" tolerance. JUCE remains the fallback if LAME
    is missing or fails.
15. [x] **Audition through the cache.** The Files tab opened an uncached MP3
    directly with the same broken reader, so fixing the cache alone would have
    left preview still silent. It now decodes on a worker first, and a
    superseded request is abandoned rather than allowed to steal playback.
16. [x] **Make `lame.exe` a required build dependency.** It is what both MP3
    import and MP3 export depend on, so CMake fails at configure time rather
    than producing a binary that silently falls back to the broken reader.

A consequence worth knowing: LAME strips the MP3 encoder delay (typically 529
samples) that JUCE left in place, so decoded MP3 audio now starts about 12 ms
earlier. The decoded-cache generation bump re-decodes every MP3 and recalculates
its markers, but a beat anchor adjusted by hand in a project saved before this
sits 12 ms off and wants correcting once.

### 1.9.0 - Record Audio *(released)*

**Goal:** let a user record live input over the running arrangement without
Silverdaw becoming a track-recording DAW. A recording belongs to a window in
time, not to a track, and the result is an ordinary `sample` library item that
is placed like any other clip. Design contract, evidence and rejected
alternatives: [ADR 0030](adr/0030-audio-recording-capture-model.md) and its
amendments; the full feature shape, device-layer risks and what remains out of
scope are recorded in §11.6, and the implementation is described under
[Recording](developer-guide.md#recording).

1. [x] **Capture engine** (`backend/src/recording/`) — a standalone input-only
   capture device outside the engine's `AudioDeviceManager`, a real-time tap that
   allocates nothing, a threaded WAV writer, an offline finalise that corrects
   latency and drift, and a session controller owning the lifecycle.
2. [x] **The `RECORD_*` bridge envelopes** and the Record Audio dialog, with
   **Add to Library** and **Add to Timeline** exits, review, audition against the
   arrangement, and rename before commit.
3. [x] **Music or Simple.** A **Music** take carries the project BPM as a known
   tempo, and a bounded recording is trimmed at finalise to the exact length of
   the beats it claims, so its markers land on the grid; **Simple** carries no
   tempo at all, for speech and sound effects (ADR 0030, Amendment 2).
4. [x] **Simplified for the common case, after hardware testing.** Record from
   the start, from the playhead, or over a range; a count-in or none; mono or
   stereo rather than a raw channel list; an input gain slider that can be moved
   while rolling; the metronome, the backing tracks and their level, and the
   timeline loop all borrowed from the project for the session and handed back on
   close; and the input *driver* moved to Preferences ▸ Audio, where the output
   driver already lives, so choosing a microphone never means choosing a backend
   first.
5. [x] **Performing to what you hear.** **Hear Yourself** monitors the input
   alongside the backing on headphones — opt-in, off by default, and downstream
   of the tap so it changes nothing about what is captured (ADR 0030,
   Amendment 1). A live waveform is drawn from the input meter while the take
   rolls, with beat markers in Music mode. The space bar starts and stops the
   take anywhere in the dialog, alongside `R`, because the performer's hands are
   not on the mouse (ADR 0030, Amendment 25).
6. [x] **Keeping the take.** Review auditions the take alone or against the
   arrangement at its own backing level — the space bar toggles that playback —
   an opt-in cleanup pass removes low-level
   background noise, a mono take can be saved duplicated across both channels,
   and a stereo take from a mixer carrying two different sources can be split
   back into two items on two tracks (ADR 0030, Amendments 3, 6, 8, 9 and 24).
   Both the live and the review waveform follow the **Waveform display**
   preference, so a stereo take is drawn as stacked left and right lanes
   (ADR 0030, Amendment 26).
7. [x] **The chosen output device survives a device-list change.** Opening a
   capture device makes JUCE re-enumerate, and it falls back to the system
   default if it believes the open endpoint went away — which sent take playback
   to the laptop speakers while the backing played to headphones. The engine now
   remembers the user's choice and restores it, once, per device-list change.
8. [x] **Latency calibration.** Windows does not report a usable recording
   latency — a processing microphone can report zero — so **Calibrate timing**
   plays a series of clicks through the output, listens for them on the input,
   and averages the measured round trip
   (`backend/src/recording/LatencyCalibrator.h`, the `RECORD_CALIBRATE_*`
   envelopes, `RecordCalibrationDialog.vue`). The result is stored in
   preferences per output/input device pair and overrides the driver-reported
   figures at finalise. It is optional, and a figure can be typed in by hand
   where measuring acoustically is not possible (ADR 0030, Amendment 17).
9. [x] **Pitch-shift quality.** Recording made pitch shifting a first-class
   operation on clips that carry no detected tempo, which exposed how poor the
   R2 stretcher's fixed options were for a pitch-only clip. The Rubber Band
   transient and pitch options are now derived from the shift itself rather than
   from the warp mode alone, and the Mode picker is no longer gated on Enable
   Warp — one engine serves both the warp and the pitch shift, so the setting
   governs the stretcher whenever it runs. The transients choice is revisited
   when the pitch changes live, so a clip warped before its pitch was dialled in
   plays exactly as it exports
   ([ADR 0031](adr/0031-pitch-shift-quality.md)). This changes how an
   already-released project containing pitch-shifted clips sounds.

Device removal mid-capture **is** verified on real hardware: unplugging the
input while a take is rolling stops it with the starvation watchdog rather than
leaving the session rolling on a dead device. Microphone consent **is** verified
end to end on a `1.9.0`
sideload of the signed package: the install registers
`<DeviceCapability Name="microphone"/>`, Windows creates the consent-store entry
`Silverdaw_<hash>` with the value `Prompt`, and capture then works on real
hardware. There is deliberately no install-time permission dialog — Windows
resolves a device capability at first use, not during installation.

### 1.10.0 - Dependency & Performance Maintenance

Dependency/toolchain updates, project-opening and waveform/viewport-memory
improvements, Save As snapshot improvements and focused backend processing
optimisations are complete. Automated and packaged checks are recorded in the
[release record](#release-acceptance-1100); the maintainer confirmed manual
testing and satisfactory audio on 2026-11-06. The dependency and performance
sections retain the detailed evidence, deferrals and measurement limitations.

### 1.10.1 - GPU, Stem Separation & Diagnostics Reliability

Changes in this patch are listed in the
[changelog](../CHANGELOG.md#1101); automated checks and verified local assets are
recorded in the [release record](#release-acceptance-1101).

### 1.11.0 - Individual Track & Range Export

Export Tracks renders aligned files for all tracks, a saved subset, or a single
track from its header. Both export dialogs can render just the selected
timeline range. See the [release record](#release-acceptance-1110).

### 1.12.0 - Audio Sample Report

The [Audio Sample Report](developer-guide.md#audio-sample-report) groups
placements by recording and exports a landscape PDF. Optional library-item
attribution carries recording identity and known source ranges through edits
and cross-project imports without changing playback or requiring conversion
of older projects.

### Phase 1 — Backend Foundation & Bridge

**Goal:** JUCE backend plays audio. Electron connects, controls transport, sees the playhead move.

**JUCE backend:**
- [x] Headless JUCE application skeleton (no UI components)
- [x] `AudioEngine`: master transport clock + per-track latency-compensation plumbing (Phase 1 used `MixerAudioSource`; replaced by `BusGraph` in Phase 5)
- [x] File import pipeline: `AudioFormatManager`, basic clip player
- [x] `ValueTree` project state and `UndoManager`
- [x] WebSocket server: loopback bind, dynamic port, AUTH handshake, text-only JSON
  control plane, command handling and event broadcast
- [x] `PLAYHEAD_UPDATE` emitter at 60Hz during playback
- [x] `WAVEFORM_READY` emitter backed by an on-disk `PeaksCache`; the renderer
  reads the cache file through main-process IPC instead of receiving peak bytes
  over WebSocket

**Electron frontend:**
- [x] electron-vite scaffold: Electron + Vue 3 + TypeScript + Pinia
- [x] WebSocket client service: fetches port/token from Electron main, authenticates
  with the backend and dispatches text JSON envelopes to Pinia stores
- [x] `transportStore` and `projectStore` skeleton, library + notifications stores
- [x] Transport bar UI: play/pause, BPM display, position counter
- [x] PixiJS canvas mounted in `TimelineView`: grid, beat markers, header column, scrollbars
- [x] Playhead rendering in PixiJS, driven by `PLAYHEAD_UPDATE`
- [x] Clip blocks rendered in PixiJS with waveform peaks overlay
- [x] Unified `StartupScreen` overlay blocks UI input until backend + `PROJECT_STATE` are live; bridge-failure timeout (30 s) flips it to a Quit-only error mode

**Phase 1 closeout:**
- [x] Master transport clock + latency compensation
- [x] Backend `ValueTree` + `UndoManager` + `PROJECT_STATE` on connect
- [x] Backend-emitted waveform peaks (now: text `WAVEFORM_READY` envelope + on-disk cache file read by the renderer via the `peaks:readCacheFile` IPC; binary frames retired)
- [x] Library analysis flow: current implementation uses `LIBRARY_ITEM_ANALYSIS` for BPM/beat/cache metadata and renderer key detection persisted on `LIBRARY > ITEM.key`
- [x] Clip context menu (delete, duplicate, split, colour, save clip, save as sample, warp settings; placeholder for transpose)
- [x] Alt-modifier to bypass snap during drag/drop (Alt-click on ruler, Alt-drag clips, Alt-arrow for 1-px playhead nudges)

### Phase 2 — Clips & Drag and Drop

**Goal:** Import a file, see it on the timeline, drag it around, hear it play.

- [x] Explorer file drop onto timeline: imports through the Library pipeline,
  places one file on the target track, or creates one new track per file when
  dropped onto empty timeline space or as a multi-file drop
- [x] File drop onto Library: imports dropped audio through the same preflight
  and import pipeline as the Import button
- [x] Clip drag-and-drop in PixiJS: move along timeline and between tracks
- [x] Beat grid snapping in frontend (quantise position before sending command)
- [x] Project-scoped library panel: imported-item tiles with duration, detected key and BPM display *(tags / list view / search are deferred to Phase 8 unless needed sooner)*
- [x] Drag from library panel to timeline
- [x] Vertical scrollbar in the library panel; never overflows
- [x] Analysis metadata is item-scoped rather than clip-scoped: library items receive BPM/beat/key metadata and clips render source beat markers from that data
- [x] Clip context menu: delete + save as sample + warp settings, with transpose placeholder

### Phase 3 — Project Save / Load

**Goal:** Users can save, reopen and recover full project state — including
library, transport, UI layout and per-clip edits — from a single
`.silverdaw` file.

**File format & I/O:**
- [x] `.silverdaw` file format: versioned **JSON** serialisation of the
  `ValueTree` (each node mapped to `{ "$type": "TRACK", id: "...", $children: [ … ] }`
  via the generic `ValueTreeJson` converter). Atomic save via sibling
  `.tmp` + rename. Audio files referenced by absolute path; a separate
  generated sample WAVs are written under a `samples` folder by the
  sample-export flow.
- [x] Schema version marker + forward-compatible "ignore unknown nodes"
  loader; load aborts cleanly on a too-new schema with a user-facing toast
- [x] `PROJECT_NEW`, `PROJECT_SAVE`, `PROJECT_SAVE_AS`, `PROJECT_LOAD`
  envelopes; acks `PROJECT_SAVED`, `PROJECT_LOAD_FAILED`
- [x] OS open / save-as dialogs in Electron main; `*.silverdaw` filter;
  default project folder preference (`%USERPROFILE%\Silverdaw\Projects`)
- [x] Path tracking on the backend (`ProjectSession::currentPath`)
  drives title bar + "Save" vs "Save As" behaviour

**State coverage:**
- [x] Persist track structural fields (id, name, gain, mute, solo) and clip
  fields (id, source path, offsetMs, inMs, durationMs, colorIndex). Mute/solo
  are stored on the track node and serialised with the project tree
  (`ProjectState::setTrackMuted` / `setTrackSoloed`; suppressed when false).
- [x] Persist transport playhead position. The loop region and metronome flag
  followed once those features shipped, and now persist alongside it.
- [x] Persist project metadata: name (with rename), BPM (2 d.p.), project
  length, savedAt ISO timestamp. Time signature is fixed at 4/4 by design.
- [x] Persist library catalogue as a `LIBRARY > ITEM[...]` sub-tree
  of `PROJECT`, including id, source path, display file name, duration,
  sample rate, channel count, detected key, decoded playback cache path,
  BPM, beat positions, beat anchor and variable-tempo flag. Cover art /
  ID3 tags re-fetch async on load via existing `audio:readMetadata` IPC.
- [x] Persist manual timeline markers as `MARKERS > MARKER[id, positionMs]`
  and restore them through `PROJECT_STATE`.
- [x] Persist view state: zoom (`viewPxPerSecond`), scroll position
  (`viewScrollX`) and playhead (`playheadMs`) without marking the
  project dirty. Selection and library view mode + sort/filter remain
  deferred to the Phase 8 library-browser polish pass; panel sizes live
  in user preferences.

**Dirty tracking & lifecycle:**
- [x] `ProjectState` listener marks the project dirty on any mutation;
  view-state property setters suppress the transition.
- [x] `PROJECT_DIRTY { dirty }` notification + renderer mirror in
  `projectStore.isDirty`
- [x] Title bar shows project name + leading `•` when dirty
- [x] `File > New`, `File > Open…`, app quit prompt to save when dirty

**Auto-save & recovery:**
- [x] Auto-save every N seconds while dirty (default 30 s, user-configurable
  in Preferences → Project → Autosave; clamped 5..600 s) to
  `%APPDATA%/Silverdaw/autosave/<projectId>/`
- [x] Final auto-save flush on `before-quit`
- [x] On launch: if any autosave is newer than its backing file, the
  `RecoveryDialog` lists every recoverable entry and offers to Restore
  (load the autosave and mark dirty so the user must explicitly Save)
  or Skip

**Recent projects & start screen:**
- [x] MRU list (up to 10, case-insensitive dedupe on Windows) persisted
  in `preferences.json`
- [x] `File > Open Recent ▸` submenu populated from the MRU (top 5 in the
  menu; full list in the start screen)
- [x] Unified `StartupScreen` overlay: mounts on app boot, walks an
  inline status row ("Waiting for backend → Connecting to audio
  engine → Scanning audio devices → Checking for recovered projects →
  ready"), shows logo + "New Project" / "Open Project…" / Recent
  Projects list once ready. On terminal bridge failure (30 s
  watchdog) the whole screen swaps to a focused error view with a
  single Quit action. `RecoveryDialog` stacks above it.

**Unresolved files & relink:**
- [x] On load, `stat()` every referenced clip + library path; missing
  files mark items unresolved (greyed-out clip block + red border,
  silent playback)
- [x] Auto-popping `RelinkDialog` listing every missing file with a
  *Locate file…* button per row; single info toast summarises the
  count. The direct **Relink** entry on unresolved clips re-enters
  the flow later.
- [x] `LIBRARY_ITEM_RELINK { itemId, filePath }` envelope; backend updates the
  path in the `ValueTree`, re-creates the engine source, rebroadcasts
  `PROJECT_STATE` which clears `unresolved` on every clip referencing the
  relinked item. Marks the project dirty as a normal property edit.

### Phase 4 — Analysis, Browser & Editing

**Goal:** Full import-to-arrangement pipeline works end to end with
detected BPM/key, warp, region selection, and a tag-aware library.

**Detection & warp:**
- [x] Rubber Band integration: per-clip real-time warp engine with rhythmic / tonal / complex modes and independent pitch controls
- [x] BTrack integration: BPM **and beat-position** detection on import (vendored at `backend/third_party/btrack/` with two MSVC-compatibility patches; runs on the existing peaks worker pool; reported BPM is derived from the median beat-interval for tight self-consistency, and a `variableTempo` flag is set when the per-beat tempo samples spread > 5 %)
- [x] Renderer key detection on import: Web Audio decode + chroma profile + major/minor templates; stored as `LIBRARY > ITEM.key` and shown on library tiles / info dialog with key-coloured badges
- [x] Optional first-clip tempo seeding (see §7.4). The project records
  whether its tempo is established rather than inferring it from a count of
  analysed library items.
- [x] Library tile shows detected key and BPM next to the duration with an amber `~ BPM` badge for variable-tempo sources; round-trips through `LIBRARY > ITEM[key, bpm, beats, beatAnchorSec, variableTempo, playbackFilePath]` on save/load
- [x] Beat markers drawn on the clip waveform — synthesised on a source-global beat grid (`beats[0] + N × 60/sourceBPM`) so split / duplicate / trim sub-clips stay in lockstep
- [x] Drag-snap on a clip uses the same source-global beat grid: the first source beat inside the clip snaps to the nearest project sub-beat (Alt to bypass for ms-precise drag)
- [x] Clips auto-align to the project **bar** grid after tempo analysis (`project.alignClipToBarGrid`): the first in-window grid beat snaps to the nearest bar line so a clip placed before its beats were known — e.g. one with a silent intro — lands on the bar; gated by the **Align clips to the beat grid after analysis** preference (default on, `ui.alignClipsToGridOnAnalysis`), skips simple samples / locked / tempo-mismatched clips, and re-runs from `PROJECT_BPM_APPLIED` so a first-clip tempo seed is applied before aligning
- [x] Floating processing panel surfaces staged progress (preparing audio → analysing tempo → analysing beats → applying warp when needed) for both import and reanalysis; OS busy cursor stays in `progress` for the whole lifespan
- [x] Manual timeline markers: `M` toggles at the exact playhead position;
  drag a marker to move it, or use `Ctrl`+`←`/`→` to jump between markers.
- [x] Auto warp-to-project-BPM on clip drop/import, enabled by default and gated
  by the Timeline preference; variable-tempo music uses its representative
  detected BPM, and unknown BPMs are applied after analysis
- [x] Clip pitch shift UI: semitone field + cents trim in the Warp settings dialog / context menu

**Clip Editor region selection + clip editing:**
- [x] Drag-select a region in the Clip Editor waveform (snap + Alt-bypass)
- [x] Extend the Clip Editor selection from the keyboard with `Shift`+`←`/`→`.
- [x] Trim clip non-destructively by dragging either edge (ms-precise; updates `inMs` / `durationMs` atomically via `CLIP_TRIM`)
- [x] Crop clip to region (non-destructive: edit in/out points in ValueTree)
- [x] Split the clip under the playhead on the selected track with `S` or
  **Edit ▸ Split Clip at Playhead**.
- [x] Duplicate clip (`D` or `Ctrl + D` + Edit menu + **Edit ▸ Duplicate** —
  lands immediately after the source, toast when no space)
- [x] Delete clip (`Delete` or `Backspace` + Edit menu + the direct **Delete**
  clip-menu entry)
- [x] Cut / Copy / Paste clips (`Ctrl + X` / `Ctrl + C` / `Ctrl + V`); paste
  targets the playhead on the selected track and refuses an occupied slot.
- [x] [Clip and track selection](developer-guide.md#selection-model): selected
  clips reverse waveform contrast and have a lighter border and name bar.
  The status bar counts multi-selections. A row outline marks the selected track.
- [x] Each press of `Escape` clears the next active selection: the ruler range,
  then clips or an automation point, then the track.
- [x] Trim Project to Last Clip via `Ctrl + Shift + T` (also Edit menu)
- [x] Zoom to fit the whole project to the timeline width via `Ctrl + F` (also View menu); sizes `pxPerSecond` to the track area and jumps the view to the start
- [x] Toggle the project metronome with `K`
- [x] Mute / solo the selected track with `Shift + M` / `Shift + S` (bare `M` / `S` are Marker / Split)
- [x] Per-clip colour override — right-click → inline 16-swatch palette, persisted as `colorIndex` on the clip and round-tripped via `CLIP_COLOR`
- [x] Cross-track clip drag — drag a clip into another row to re-parent it (extended `CLIP_MOVE { clipId, positionMs, trackId? }`)
- [x] No-overlap rule on same-track clip drag (magnetic edge snap so adjacent clips play seamlessly)

**Sample creation:**
- [x] `CLIP_SAVE_AS_SAMPLE` / `LIBRARY_ITEM_SAVE_AS_SAMPLE` → `SAMPLE_SAVED` writes a WAV under a per-source subfolder of the project/default `samples` folder and adds it to the browser as a sample item that records its source (`sourceItemId`) so it inherits the source's cover/tags and reads as a saved sample
- [x] Context-menu sample creation from timeline clips and library clip tiles
- [x] Warped timeline clips and warped saved clips render through a fresh offline Rubber Band processor when baked as a **simple** sample so it matches the clip's tempo/pitch state; **music** samples are exported at the source tempo/pitch so they re-warp on drop

**Library upgrades:**
- [x] Library item information dialog (context menu): file path, decoded cache path, sample rate, channel count, duration, detected BPM / key, embedded metadata, cover art and "used on" track list. Tag editor and jump links are deferred to Phase 8.

### Phase 5 — Mixing, Effects & Automation

**Goal:** A remix project sounds polished, using a deliberately small
set of well-explained effects in a UI that matches Silverdaw's
non-pro audience. See §7.9, §7.10, §7.11 for the user-facing design.

> **Historical implementation note.** The following build-order steps
> describe how the Phase 5 engine refactor was shipped incrementally.
> They are retained as architectural context (why the layers exist and
> the invariants that must hold) — the work itself is complete.

**Foundational work (completed).** The `AudioEngine::tracks` map remains
keyed by **clip id** (one `AudioTransportSource` per clip), but clips no
longer feed directly into a `MixerAudioSource`. They now feed through
`BusGraph::TrackRuntime` → `BusGraph` (§7.9.1), which provides per-track
DSP, shared sends, and continuous Leveler state across clips on the same
track. **Steps 1a–1d and step 2** below were pure refactors (no
user-visible features) that shipped a new engine shape
sample-equivalent to the old one, split into incremental commits so the
engine remained playable after every commit.

**Build order** (each step shipped independently; the engine remained
playable at every point):

- [x] **1a. `TrackRuntime` passthrough adapter.** Introduce
  `TrackRuntime` (one per UI track, owns a stable per-track output
  buffer, independent of clip count). Add **separate**
  `trackId → TrackRuntime` and `clipId → TrackRuntime` indices on
  `AudioEngine`; **do not change the existing clip-keyed `tracks`
  map or any clip-keyed call sites yet** (in `AudioEngine.*` and the
  mixdown clip enumerations). `TrackRuntime` sums clip outputs
  into its per-track buffer and still pushes into the existing
  `MixerAudioSource`, taking over the role of being the thing the
  mixer pulls — individual clip transports are **no longer also
  pulled** by the top mixer (avoids double-pull). Pure runtime
  grouping change; **no on-disk format impact** — the persisted
  `.silverdaw` schema already stores `TRACK { CLIP }` nesting
  (`ProjectFile.h`), so this is **not** a schema migration.
  Acceptance: existing playback and mixdown are **sample-equivalent**
  to pre-change for fixed test projects (summing order may differ in
  the last bit of float math, so byte-identical is too strict; the
  parity harness tolerance is `< 0.5 LSB at 32-bit float`).
- [x] **1b. Canonical `TrackChain` (initially empty).** Define the
  `TrackChain` abstraction (Tone → Leveler → Saturation → Bit Crusher → Punch
  → gain → mute/solo, initially all no-op) and run it inside `TrackRuntime` for
  every block.
  `MixdownEngine` is refactored to consume the same `TrackChain`.
  Acceptance: parity harness (§7.9.6 conditions a–d) passes — first
  block, non-4096 block sizes, smoothed-parameter projects, non-zero
  start positions.
- [x] **1c. `BusGraph` swap.** Replace `MixerAudioSource` as the root
  pull source. `BusGraph` owns block lifecycle, preallocates all
  scratch buffers in `prepareToPlay`, pulls each `TrackRuntime`
  exactly once and the (still empty) shared FX exactly once per block.
  Preview routing is preserved as a separate top-level mixer input
  alongside `BusGraph` (§7.9.1). Acceptance: parity harness still
  passes; live playback indistinguishable from pre-swap; preview
  audio still works.
- [x] **1d. Mixdown on the canonical chain.** Wire `MixdownEngine` to
  the same `TrackChain` and `BusGraph` topology with the new tail
  rule (§7.10) but no FX in the chain yet. Acceptance: pre/post
  refactor mixdown sample-equivalent at the master float bus for
  fixed test projects under the five conditions in §7.9.6.
- [x] **2. Bridge protocol no-op compatibility layer.** _(Landed
  incrementally alongside steps 3 / 6 rather than as one commit; the
  `TRACK_SET_PAN` envelope landed with step 9 and `TRACK_SET_MUTE_SOLO`
  uses the existing `TRACK_MUTE` / `TRACK_SOLO` envelopes.)_
  Extend
  `ProjectStateClipSchema` (`fadeInMs`, `fadeOutMs`, breakpoints)
  and `ProjectStateTrackSchema` (`toneBassDb`, `toneMidDb`,
  `toneTrebleDb`, `toneFilter`, `levelerAmount`,
  `levelerAdvanced{…}`, `reverbSend`, `delaySend`, `pan`, `mute`,
  `solo`) plus flat project-wide `reverb*` / `delay*` fields **as
  optional fields with defaults**. Extend
  `ProjectState::tracksAsJson` and `applyProjectStateSnapshot` to
  read/write them with **default-suppression on save** (so projects
  that don't touch any Phase 5 field remain bit-identical on disk —
  no surprise rewrites of existing user projects). Add
  `BridgeOutboundMap` entries for every new envelope
  (`CLIP_SET_ENVELOPE`, `TRACK_SET_TONE`,
  `TRACK_SET_LEVELER`, `TRACK_SET_SENDS`, `TRACK_SET_PAN`,
  `PROJECT_SET_REVERB`, `PROJECT_SET_DELAY`)
  pointing at **inert backend handlers** that validate, persist to
  `ValueTree`, register undo entries, and acknowledge — but do **no
  DSP work**. Register each in the hardcoded undoable-types list and
  the coalesce-key map in `BridgeDispatch.cpp` with stable target keys
  (`clipId`, `trackId`, `"project"`) and the new
  `(messageType, targetId, gestureId)` coalesce key (§7.11). Add
  runtime-guard tests in `bridge-protocol.test.ts`. **No on-disk
  schema-version bump** — Phase 5 only adds optional fields with
  defaults; bump `schemaVersion` only when a genuinely incompatible
  field is added.
- [x] ~~**3. Per-clip fades** (`fadeInMs` / `fadeOutMs`).~~ **Removed.**
  Per-clip fades were implemented (triangular timeline handles + backend
  post-resample fade multiplier + `CLIP_SET_FADES`) and then **removed
  entirely** once the Volume Shape envelope (item 4) subsumed them — a
  fade-in / fade-out is now made by dragging the end breakpoints to
  silence. All fade storage, bridge messages, DSP, and overlays were
  deleted; legacy projects strip the attributes on load.
- [x] **4. Per-clip Volume Shape** (breakpoint envelope) per §7.11:
  the audio thread consumes a compiled immutable `EnvelopeSnapshot`
  published to `OffsetSource` via the lock-free `atomic<const T*>`
  scheme + message-thread retire queue (drained at pause/stop) —
  explicitly **not** `std::atomic<std::shared_ptr>`. The envelope gain
  is applied at the per-clip post-warp stage (`applyEnvelopeGain`), so
  live playback and mixdown export stay bit-identical. Interpolation is
  linear-in-dB with a smooth ramp to a
  true-zero breakpoint. Persisted as the optional `envelopePoints`
  clip property (normalised + restored on load), carried through
  `MixdownEngine` for export parity. Bridge `CLIP_SET_ENVELOPE`
  handler activated (gesture-coalesced).
  **Shipped as an interactive Volume Shape editor drawn directly over the
  Clip Editor waveform** (per §7.11's "single line drawn over the
  waveform"): a **Volume** toggle in the canvas toolbar turns the
  waveform into a breakpoint editor — click the curve to add, drag to
  bend, Alt-click / right-click to remove — so it is obvious which part
  of the audio each breakpoint affects. The envelope renders faint as
  read-only context when the toggle is off, and editing is limited to the
  cropped Clip view (the breakpoint time axis spans the whole clip).
  Edits commit transactionally on Save alongside the other Clip Editor
  drafts — _not_ the originally-specified separate "Volume & Fades…"
  dialog, and no longer the interim boxed SVG rack panel (removed in
  favour of the on-waveform surface). The envelope is the **only**
  per-clip volume mechanism — the previously separate raised-cosine fade
  feature has been removed (a fade-in / fade-out is made by dragging the
  end breakpoints to silence). Shared
  envelope math + edit helpers live in
  `frontend/src/renderer/src/lib/envelope.ts`
  (single source of truth, mirroring the backend snapshot); the canvas
  gain/time/pixel mapping + hit-testing live in the unit-tested
  `frontend/src/renderer/src/lib/clipEditor/volumeOverlay.ts`. The draft also auditions
  live in the Clip Editor preview voice via a throttled
  `PREVIEW_SET_ENVELOPE` bridge message (the preview `OffsetSource` reuses
  the same snapshot publication path), so edits are heard immediately
  while previewing.
- [x] **5. Tabbed bottom panel** (Library / Track FX / Project FX) inside
  `LibraryPanel`. The track header's **Fx** button switches the panel
  to the Track FX view (`TrackFxPanel`); whether an effects rack is open
  (vs the Library) is persisted in the project's view state (`viewFxPanelOpen`,
  round-tripped via `PROJECT_SET_VIEW`) so it survives Save / Load — note
  this is per-project memory, a deliberate deviation from the original
  `uiStore` (global-preference) plan. Which rack is showing — the per-track
  Track FX (Tone, Filter, Compressor, Punch, Saturation, Bit Crusher, and
  Reverb/Delay sends) or the project-wide Project FX (shared Reverb, Delay,
  Glue Compressor, and Safety Limiter) or the Plugins rack — is persisted the
  same way (`viewFxTab`, stored opaquely so an unrecognised value falls back to
  Track FX), keeping the per-track and project-scoped effects
  on clearly separate tabs rather than mixing both on one panel. The Library
  keeps its resizable `:height` / `@update:height` API.
  Track FX arranges the modules in five responsive columns: Tone; Filter above
  Reverb & Delay; Compressor above Punch; Saturation; and Bit Crusher.
  **Shipped as a one-at-a-time tab switch, _not_ the originally-
  specified side-by-side split-view.** The split-view + draggable
  splitter (and the related `v-show` / drag-source-cleanup machinery)
  was dropped as over-engineering for the non-pro ethos — browsing the
  Library and shaping a track read as sequential tasks, not
  simultaneous ones, so a single visible tab keeps the surface simpler.
  Because the inactive tab is `v-if`-unmounted rather than `v-show`-
  hidden, there is no mid-switch stale-drag-source hazard to guard
  against.
- [x] **6. Per-track Tone + Filter** — Tone is a 3-band fixed EQ (Bass /
  Mid / Treble); the bipolar **Filter** is a single DJ-style sweep (low-pass
  left, off centre, high-pass right). Three biquad sections for the
  shelves/peak + two cascaded biquads each for the 4th-order high-pass and
  low-pass, with smoothed coefficient updates. Bridge: `TRACK_SET_TONE`
  handler activated (carries `filter`).
- [x] **7. Shared project Reverb + Delay** with per-track send
  amounts (sends taken pre-pan, post-mute/solo per §7.9.2).
  Backend: one `juce::Reverb` (Freeverb, `juce_audio_basics`) and one
  tempo-synced stereo delay pulled by `BusGraph`; tail-render policy per §7.10
  (Reverb = RMS + hysteresis; Delay = repeat-aware hold + analytic
  floor; independent caps; transport stop/seek flushes FX state;
  mixdown loop invariant + hard fail-safe cutoff). Bridges:
  `PROJECT_SET_REVERB`, `PROJECT_SET_DELAY`, `TRACK_SET_SENDS`
  handlers activated. Live engine and offline mixdown consume the same
  `SharedFx` unit so the rendered export matches the live mix at mix=0
  bit-for-bit (§7.9.6 parity).
- [x] **8. Per-track Leveler** — _(shipped, Amount-only.)_ A hand-rolled
  stereo-linked feed-forward soft-knee compressor per `TrackChain`, driven by
  a single **Amount** knob (`0..1`) with
  a deterministic static makeup-gain map (no live loudness analysis).
  Amount 0 is a bit-exact passthrough (§7.9.6 parity); the detector lives
  across the track's lifetime and resets on transport stop / seek,
  **never** at clip boundaries. Runs in `TrackChain` after Tone
  (Tone → Leveler → Saturation → Bit Crusher → Punch) and is mirrored in the
  offline `MixdownEngine` for export parity. Bridge:
  `TRACK_SET_LEVELER` / `TRACK_LEVELER_APPLIED`
  activated end-to-end (engine push + persistence + renderer snapshot).
  The **Advanced** disclosure (threshold / ratio / attack / release /
  makeup) is deferred as a clean follow-up.
- [x] **9. mute / solo / pan.** _(mute / solo shipped via the existing
  `TRACK_MUTE` / `TRACK_SOLO` envelopes; **pan** now shipped.)_ Track
  header has mute/solo buttons and an equal-power **pan** control below the
  gain fader (signed `[-1, 1]`, unity at centre so a centred track
  is bit-exact with the no-pan path). Pan is applied to the dry path
  AFTER the pre-pan send tap, so Reverb / Delay sends stay pre-pan, and is
  mirrored in the offline `MixdownEngine` for export parity (§7.9.6).
  Bridge: `TRACK_SET_PAN` handler / `TRACK_PAN_APPLIED` ack activated;
  `pan` persists through `tracksAsJson` and survives save / reload.
- [x] **10. Master bus metering.** Transport-bar stereo peak meter
  + dB master fader is *shipped* (`PROJECT_SET_MASTER_VOLUME`).
  LUFS / RMS readouts and a mastering limiter are deferred to Phase 8; the
  fixed-ceiling **Safety Limiter** is shipped in Project FX.
- [x] **Export**: stereo mixdown via `MIXDOWN_START` /
  `MIXDOWN_PROGRESS` / `MIXDOWN_DONE` / `MIXDOWN_CANCEL` /
  `MIXDOWN_FAILED`. Formats: WAV (16 / 24 / 32-float), FLAC
  (16 / 24), AIFF (16 / 24), MP3 (128 / 192 / 320 kbps via
  bundled LAME). Optional TPDF dither
  for 16-bit targets, configurable silence tail (0..60 s),
  file-level tags (mapped per-format to ID3 / RIFF INFO /
  VORBIS_COMMENT / AIFF text chunks), and ITU-R BS.1770-4 loudness
  analysis with optional two-pass normalisation to a target LUFS /
  true-peak ceiling. An optional `MIXDOWN_DONE.warning` reports a
  non-fatal metadata-tag write failure after the audio has been exported.
  Dialog choices (including output path) are
  persisted at the *project* level via a single
  `PROJECT.exportSettingsJson` blob (capped 64 KB, whitelist +
  clamp + schema-version guard on parse, no undo entries or dirty mark).
  Mixdown uses the same track and master processing as playback, including
  hosted inserts and shared effects. Parity is defined at the internal master
  float bus under deterministic conditions, not between an encoded file and
  live device output (see ADR 0022 and ADR 0026). The live transport is
  force-paused for the duration and `TRANSPORT_PLAY` is rejected.
- [x] **Render start bar + timeline bar numbering.** A project
  `barCounterStart` (default `1`, range `-64..1`) sets the number shown
  for the first timeline bar — leave it at `1` for `1, 2, 3, …` or set
  `0` or lower to reveal lead-in bars before bar one (edited in Project
  Properties via `PROJECT_SET_BAR_COUNTER_START`). The Export Mixdown
  dialog's **Start from bar** field (`mixdownStartBar`, default `1`,
  range `-64..4096`, `PROJECT_SET_MIXDOWN_START_BAR`) renders only from
  the chosen displayed bar onward — skipping
  `max(0, mixdownStartBar - barCounterStart)` bars of project time.
  Both persist independently on the `PROJECT` node, are suppressed from
  save at the default `1`, and changing one never moves the other.

**Explicitly deferred to Phase 8** (do not implement in Phase 5):

- `juce::AudioProcessorGraph` migration of the engine core
  (`BusGraph` is a custom mixer, not a general routing graph).
- Mixer view (vertical channel strips) as a first-class surface.
- Bus / send routing UI beyond the two shared sends in §7.9.
- Sidechain Leveler routing.
- Per-track insert reverb / delay.
- Utility effects.
- Master Limiter, LUFS / RMS readouts.
- Live delay-time changes during playback (BPM sweep).
- Plugin-param envelopes (track-parameter automation — Pan / send / tone /
  filter / compressor / gain — shipped in §7.11.1; **plugin**-parameter envelopes
  await a dynamic replacement for the fixed `AutomationParam` enum, which ADR
  0025 leaves as a decision of its own. VST3 hosting itself shipped in 1.7.0).

### Phase 6 — Stem Separation, Loop Slicing & Fine-Clip Editor

**Goal:** Users can separate stems, chop loops natively, and do sample-accurate clipping in a dedicated editor.

- [x] ONNX Runtime pulled in via CMake (`FetchContent`, SHA-256 pinned) and bundled in the installer
- [x] Model download on first use with SHA-256 + size verification (main-process `ModelStore`)
- [x] 4-stem htdemucs-ft inference pipeline on background thread (issue #15) — backend `StemSeparator` subsystem + ONNX session loading wired and unit-tested; segmented (343 980-sample, 25 % overlap) normalised overlap-add inference implemented and validated against the real model
- [x] `STEM_PROGRESS` / `STEM_READY` / `STEM_FAILED` handling; non-blocking separation progress dialog, plus a first-use model-download dialog gated on `stems:` IPC
- [x] Stem output as new tracks (one per stem) beneath the source — `STEM_READY` reuses the existing library-import / track-add / clip-add flows; each stem lands on its own new track aligned to the source clip start, non-destructively
- [x] Incremental placement — `STEM_PARTIAL` lands each stem the instant its WAV is written; `STEM_READY` backfills the rest (per-job dedupe)
- [x] Stems stored as top-level `stem` items in the library; they inherit the source's analysis (BPM, beat grid, key, variable-tempo) instead of being re-analysed
- [x] Quality presets (**Fast / Balanced / Best** → inference overlap 0.10 / 0.25 / 0.50) sent as `quality` on `STEM_SEPARATE`
- [x] Mixture-consistency residual — when all four stems are requested, synthesise `other = mixture − (vocals + drums + bass)` and skip the `other` model run (~25 % faster)
- [x] Vocal quality work — "Best" preset adds vocal-only demucs `shifts` test-time augmentation; optional cross-stem de-bleed (`VocalDebleeder`) + RNNoise + expander vocal cleanup; objective `SilverdawStemEval` SI-SDR/SDR harness
- [x] Optional **Vocal Quality Pack** — MIT Mel-Band RoFormer vocal model (`MelRoformerVocals` + `MelRoformerSpectral`), downloaded on demand; hybrid path (RoFormer vocals + htdemucs drums/bass + residual other) with htdemucs fallback; validated end-to-end against a reference and unit-tested round-trip
- [x] Optional **Rhythm Quality Pack** — MIT 4-stem BS-RoFormer drums/bass model (`BsRoformerRhythm` + `BsRoformerSpectral`), self-exported from ZFTurbo's MUSDB18-HQ checkpoint, downloaded on demand; one model run extracts both drums + bass, composing with the vocal pack into a full RoFormer hybrid (residual other) with per-stem htdemucs fallback; 8 s window with DirectML→CPU out-of-memory fallback; validated end-to-end (C++ runner vs numpy reference) and unit-tested round-trip
- [x] **Cascaded vocal pre-removal** — when the vocal and rhythm packs both run, the rhythm pack is fed `mixture − vocal` (the dedicated vocal pack's estimate) instead of the raw mixture, so vocal energy can't bleed into drums/bass. Reuses the already-extracted vocal when vocals is selected, else runs one internal vocal pass for the cancellation; residual `other` stays mixture-consistent
- [x] **Model-aware cleanup gentling** — the per-stem cleanup/enhancement was tuned for the dirtier htdemucs stems and over-processed the clean RoFormer stems (the vocal cross-stem de-bleed could gut a clean vocal on dense mixes). Each enhancer now carries a `cleanModel` flag the separator sets per stem — vocals when `haveVocalPack`, drums/bass when `useRhythmPack`, `other` only for the full both-pack mixture-consistency residual (`mixtureConsistency && haveVocalPack && haveRhythmPack`): vocals skip the de-bleed entirely and run a gentler denoise + expander; drum transient boost ×0.4, bass harmonic blend ×0.5, other widener/spectral ×0.5, drum/bass expander range halved. The htdemucs backup path keeps the original settings; covered by custom-harness tests
- [x] **Vocal de-reverb (1.1.0)** — an optional per-run **Remove Reverb & Echo** tick (Light / Medium / Strong) in the Separate Stems dialog, nested under Vocals, resolved from the `STEM_SEPARATE` payload independently of the saved cleanup prefs. `Dereverberator` is a conservative statistical STFT late-reverb soft-mask (Lebart/Habets-style), run before the denoise; because spectral subtraction dulls and quietens the vocal, a final `VocalRestorer` stage matches the loud-frame level back to a pre-de-reverb reference (so gaps/tails aren't re-inflated) and lifts presence/air. Fixed an OLA edge-normalisation blow-up in the process (super-unity outlier samples that corrupted the level match); unit-tested (Dereverberator + VocalRestorer invariants incl. no edge blow-up)
- [x] **RoFormer-first engine pivot** — the two quality packs are the **primary** engine, used automatically once installed; htdemucs is the **backup** (per-stem fallback when a pack is absent, plus a single **Always use the backup model** override `stems.useBackupModel`). Backend validates only the htdemucs weights a run actually needs (a fully pack-covered run needs none); the Fast/Balanced/Best preset overlap now drives the RoFormer chunk stride too. Preferences ▸ Stems combines both packs into one **Download models (~1 GB)** action with combined progress; the htdemucs backup sits in the same Locate list as a fallback (no separate download button). `requiredModelKinds` decision logic unit-tested
- [x] DirectML GPU acceleration (issue tracked) — DirectML-build ONNX Runtime bundled (`onnxruntime.dll` + `DirectML.dll`); `useGpu` threaded to session options, opt-in and adapter-gated (Preferences ▸ Stems), TDR/timeout-recovery hardened
- [x] Per-separation stem folder `stems\<sourceName>-stems` (disambiguated) beside the saved project file — written to a temporary workspace (`<temp>/Silverdaw/stems`) for unsaved projects and migrated into the project folder on first save — with stems inheriting the source's media GUID so they resolve tags/artwork from the project's central `metadata/` + `covers/` store, so stems travel with the portable project folder and keep the source's tags/artwork after the source is removed
- [x] **Loop slicer (§7.6)** — converged design (Gemini 3.1 Pro + MAI-Code +
  GPT-5.5); incremental, build + tests green at each step:
  - [x] **L1 — Source-time slice model + grid generation.** A Clip Editor draft
    array of slice markers in source-absolute ms; `generateGridSlices(bpm,
    beatAnchorSec, subdivision, window)` reusing `envelopeBeatSnap.ts`. Pure
    unit-tested helper, no UI yet.
  - [x] **L2 — Slice overlay + mode toggle.** A **Slice** toggle in the Clip
    Editor toolbar and an on-waveform marker overlay (mirroring `volumeOverlay.ts`
    /`useClipEditorCanvasInteraction.ts`): manual add / drag / Alt-remove, grid
    subdivision picker, min-length + ≤128 guards, head/tail implicit.
  - [x] **L3 — Slice to timeline.** Convert markers up front via the original
    clip's fixed `inMs`/`startMs`/ratio, split **right→left** through `splitClipAt`
    in one `runInUndoGroup('Slice clip')`. Reuses split's locked/linked guards
    (rejected with a toast, no auto-unlink in v1); warp-aware via the effective
    tempo ratio. Vitest for ordering + coordinate mapping.
  - [x] **L4 — Slice to samples (backend batch).**
    `CLIP_SLICE_TO_SAMPLES { clipId, audioType?, slices: [{ itemId, inMs, durationMs }] }`;
    backend `handleClipSliceToSamples` writes one WAV per slice via the existing
    `saveWindowAsSampleAsync`; `SAMPLE_SAVED` carries optional `batchIndex` /
    `batchTotal` so the renderer shows one summary toast. Vitest coverage of the
    envelope construction.
  - [x] **L5 — Timeline "Transform ▸ Chop to Grid" submenu.** Thin wrapper over
    the L3 commit (1 bar · 1/2 bar · 1/4 · 1/8 · 1/16) for the common case, no
    editor round-trip. The recursive hover-flyout menu supports the nested
    action groups and deeper subdivision choices.
- [x] Fine-clip editor — shipped as the in-app **Clip Editor** dialog (§7.14): full-source waveform, sample-accurate selection, looped audition through a backend preview voice, Save-as-new-clip and Apply-trim with linked-clip propagation, hi-res peaks on demand. A dedicated BrowserWindow surface remains a future option.

### Phase 7 — Polish, Performance & Packaging

**Goal:** The whole app feels effortless and solid, and we can ship it.

- [x] **Main timeline zoom** originally reached 600% in this phase. For the
  current range and controls, see [Timeline zoom and ruler](developer-guide.md#timeline-zoom-and-ruler).
- [x] **View-menu zoom controls** — **Zoom In** / **Zoom Out** / **Reset Zoom**
  (`Ctrl +` / `Ctrl -` / `Ctrl 0`, also on the mouse wheel) plus a **Zoom
  Presets** submenu. The menu and its handler share the absolute levels in
  `lib/timeline/zoomPresets.ts`.
- [x] **Track row resize** — drag the bottom edge of any track
  header to change just that track's row height (clamp 120..400 px).
  Persisted with the project and undoable. `TRACK_SET_HEIGHT` bridge
  envelope; backend `setTrackHeightPx` clamps and writes to the
  Track ValueTree with `&undoManager` so each drag is one undo step.
- [x] **Track reordering** — drag the grip icon on a track header
  to move that track up or down in the stack. Live emerald drop
  indicator shows the target slot. `TRACK_REORDER { trackId, newIndex }`
  bridge envelope; backend `moveTrack` uses
  `juce::ValueTree::moveChild(..., &undoManager)` so each reorder
  joins the undo history as one "Reorder track" step.
- [x] **End-of-project auto-pause** — playback stops when the
  playhead reaches the project ruler's end. Play is disabled
  (button + spacebar shortcut) while the playhead is at the end so
  the user can't immediately re-trip the pause; skip-back to start
  re-arms playback.
- [x] **Edit ▸ Crop Project to Last Clip** — collapses the project
  length to the end of the latest clip on any track. No-op when
  there are no clips. Goes through the same `PROJECT_SET_LENGTH`
  envelope as the transport-bar length input so the undo label is
  the existing "Change project length".
- [x] **Project length minimum guard** — manual length edits in the
  transport bar clamp to the longest effective clip end (including
  warped clips) and show a toast when the requested length is too
  short.
- [x] Preferences panel: General (toasts, follow-playback, library
  tile imagery, previous/next button target, **waveform display** mode —
  single summary vs. stacked left/right channels), **Timeline** (grid / snap
  and timeline-interaction defaults), Project (default Save /
  Open / Import dirs + autosave config + **clean up project files on remove**
  (with a *cannot be undone* warning) — the backend deletes a removed stem/sample's
  generated file and its emptied folder, off by default, and that removal is
  non-undoable and doesn't mark the project dirty), **Audio** (output device selection —
  real named devices only, each with an off-by-default **Keep awake** toggle —
  plus the output driver picker with Bluetooth-latency heuristic and the
  separate **recording input driver** picker), **MIDI** (per-device enable /
  disable with the matched controller profile shown, a device rescan, and deck
  and crossfader defaults), **Effects** (global
  defaults for the per-clip DJ turntable **Brake** — duration + curve — and
  **Backspin** — duration + intensity), **Stems** (separation-model
  download / locate, per-stem cleanup, "Always use the backup model", GPU
  acceleration), Developer (separate diagnostic logging, log folder and DevTools
  toggles). Theme selection is deferred to Phase 8.
- [x] Undo/redo surfaced in the Edit menu (Ctrl+Z / Ctrl+Y). Each
  bridge envelope that mutates the ValueTree is wrapped in its own
  JUCE `UndoManager` transaction by `dispatchBridgeMessage`; drag
  streams (CLIP_MOVE / CLIP_TRIM / TRACK_GAIN / PROJECT_MARKER_MOVE)
  and typing in singleton fields (BPM / length / rename) coalesce
  same-target events within a 500 ms window. The backend broadcasts
  `EDIT_UNDO_STATE { canUndo, canRedo, undoLabel?, redoLabel? }` on
  AUTH-connect and after every mutating envelope; the renderer
  mirrors it into `projectStore.canUndo / canRedo` and the Edit menu
  greys items accordingly. Coverage today: clip add / move / trim /
  recolour / rename / delete / relink / rebind, track add / remove /
  rename / gain / **resize / reorder**, library add / remove /
  relink / reanalyse, marker add / move / remove, BPM, project
  length, project rename. View state (zoom, scroll, playhead) is
  intentionally outside the stack so navigation doesn't pollute
  history. The **Clip Editor Crop** workflow keeps a dialog-local
  undo stack so the user can experiment with crop windows without
  touching the project-level history; the change only lands in the
  main undo stack when the user clicks **Apply trim** or **Save as
  new**. Undo / redo themselves broadcast a `softReplace`-flagged
  `PROJECT_STATE` (replaces tracks / clips / markers / library
  wholesale without rotating projectId, marking clean, or clearing
  clipboard / selection) plus an explicit `PROJECT_DIRTY` so the
  title-bar indicator stays accurate. Compound operations (split,
  duplicate, paste, stem placement, etc.) are bundled into single undo
  steps via `runInUndoGroup` (an `EDIT_GROUP_BEGIN` / `EDIT_GROUP_END`
  bracket on the bridge).
- [x] End-to-end performance telemetry in diagnostic logs: `perf.audio`
  callback budget heartbeat, `perf.bridge` WebSocket heartbeat/counters,
  and `perf.timeline` redraw duration + visible row/clip counts.
- [x] **Peaks LOD pyramid** — each library item carries a small ladder
  of pre-downsampled peak arrays alongside its base peaks. `drawClip`
  picks the LOD whose `peaksPerSecond` is closest to the current draw
  scale; the inner per-pixel min/max scan stays cheap when zoomed out
  and crisp when zoomed in. Auto-built on load for older projects that
  lack a stored pyramid.
- [x] **Hot-path lookup map adoption** — every `library.items.find(i =>
  i.id === X)` on the timeline render path goes through the
  `libraryStore.byId` Pinia getter (cached `Record<string, LibraryItem>`
  rebuilt only when the catalogue changes). `drawClip` resolves the
  parent library item + source BPM once and threads them into
  `drawClipHeader`. The per-clip per-redraw lookup cost dropped from
  ~4 × O(n) array scans to 2 × O(1) map reads.
- [x] **Beat-marker loop stride-stepping** — the timeline marker loop
  computes `beatStride = ceil(minMarkerSpacingPx / pxPerBeat)` up
  front and steps the loop by `beatSpacingMs * beatStride` instead of
  iterating every beat and skipping 95 % of them. A 5-minute clip at
  120 BPM zoomed out does roughly 600 × less work per redraw.
- [x] **Bridge protocol hardening** — inbound payloads are defined as
  `zod` schemas in `bridge-protocol.ts`; the TypeScript types are
  derived via `z.infer<typeof XPayloadSchema>` so the schema is the
  single source of truth (no separate hand-written interface to drift
  away from the runtime guard). Each `isXxxPayload` guard is a
  `safeParse(value).success` wrapper. On the backend, dispatch
  handlers extract string fields through `tryGetString` /
  `tryGetRequiredString` (in `PayloadHelpers.h`) which validate that
  the underlying `juce::var` actually holds a string instead of
  silently coercing objects / arrays / numbers via
  `juce::var::toString()`.
- [x] **60 Hz envelope logging cost** — `BridgeServer::broadcast`
  suppresses per-envelope log writes for both `PLAYHEAD_UPDATE` and
  `PREVIEW_POSITION` (the only 60 Hz envelopes). A playing transport
  no longer generates 60 log lines / second.
- [x] **Cross-process port + AUTH contract** — Electron main is the
  single source of truth for the bridge port: it probes a free
  loopback port at startup, spawns the JUCE backend with `--port <N>`,
  and exposes the same value to the renderer via the `bridge:getPort`
  IPC. The backend has no default and refuses to start without
  `--port` (exit code 2) so a missing argument is always a
  configuration bug rather than a silent fallback. AUTH stays a
  per-session random hex token: main passes it to the backend via the
  `SILVERDAW_BRIDGE_TOKEN` env var and to the renderer via the
  `bridge:getToken` IPC; the first envelope on every socket must be
  `AUTH { token }` matching the backend's expectation, otherwise the
  socket is closed without reply.
- [x] **Defence-in-depth window-open block** — the Electron main
  process installs `setWindowOpenHandler(() => ({ action: 'deny' }))`
  on the main window's `webContents` alongside the existing
  `will-navigate: preventDefault`. The renderer is a single-page app
  with no legitimate `window.open` use; without the handler, a
  `target=_blank` link or `window.open(...)` would spawn a fresh
  `BrowserWindow` with default `webPreferences` that does NOT inherit
  the renderer's meta-CSP.
- [x] **Observability migration** — the renderer no longer uses
  `console.*` for diagnostics; every log site goes through
  `lib/log.ts`, which writes structured rows to
  `%USERPROFILE%\Silverdaw\Logs\<session>\renderer.log` and is opt-in via
  Preferences ▸ Developer. An ESLint `no-console` rule scoped to `src/renderer/**`
  (ignoring `lib/log.ts`) keeps the migration enforced. The backend
  side routes through `silverdaw::log::warn` / `info` / `error`
  rather than raw `std::cerr` / `std::cout` (except for the
  log-init failure path and the JUCE entry banner).
- [x] Windows release packaging for the Electron app + `SilverdawBackend.exe` + icons + licences + `.silverdaw` file association — a signed MSIX/AppX sideload package, a portable zip, and an unsigned Microsoft Store package, all produced by `scripts/Build-Release.ps1`. The backend statically links the MSVC runtime, so the package does not need to bootstrap the Visual C++ Redistributable. ONNX Runtime + DirectML DLLs are bundled; the stem-separation model weights (htdemucs backup + RoFormer quality packs) are kept out of the package and downloaded on demand / located from an existing copy.

### Phase 8 — Post-Core Hardening & Compatibility Enhancements

**Goal:** After the core DAW workflow is complete, broaden compatibility,
reduce memory pressure, and add release-process hardening that improves
robustness without changing the core editing model.

- [ ] **Optional "freeze / bounce" of warped clips** — bake a warped clip's
  time-stretched audio to a cached WAV at its target BPM so playback reads a
  plain file instead of running Rubber Band live, saving real-time CPU on
  many-warped-clip projects and letting every per-clip effect compose trivially
  (today a record-stop brake/backspin has to bypass the pitch-preserving
  stretcher for its tail — see §7.16). Must stay **opt-in** and not regress the
  instant, live warp UX: warp tweaks would invalidate and re-render the bake in
  the background (with the live stretcher as the fallback until the bake is
  ready). Consider exposing it as an explicit "Freeze clip" action rather than
  automatic, given the re-render cost on every warp change.
- [ ] **Finish the per-clip playback-state carry-over.** 1.5.1 fixed the split
  path; two gaps in the same family remain. `duplicateClip` replays reverse,
  envelope and lock onto its copy but not `brake`/`backspin`, so duplicating a
  clip loses its turntable tail. And `sliceClipToTimeline` maps Clip Editor
  markers forward (`clip.startMs + (m - clip.inMs) / ratio`), which is the
  mirrored mapping for a reversed clip, so Chop to Grid would cut a reversed
  clip at mirrored positions. The second needs a decision first: whether the
  Clip Editor's stored markers are source-ms or playback-ms for a reversed clip.
- [ ] Tag editing and jump-to-clip links in the Library Item Info dialog.
- [ ] **Sample-rate handling, phase 2.** Phase 1 (probe envelope, project
  target-rate field, mismatch prompt, RATE indicator and classification gates)
  shipped and is documented in the developer guide. Phase 2 adds an on-disk
  rate-keyed playback cache (libsamplerate-converted WAVs under
  `%APPDATA%/Silverdaw/playback/`), project-rate change-and-rebuild that
  regenerates those caches and resumes transport behind a transcode-generation
  counter for stale-ack safety, sample-bake at the project rate, and a throttled
  probe-on-load batch for older projects that stored a wrong renderer-side rate.
- [x] VST3 effect-plugin scanning and hosting as per-track inserts: scanning in
  a child process behind a persistent blacklist, hosting in the engine process,
  and a **Plugins** tab directly after Track FX. See ADR 0025. *(implemented in
  1.7.0.)*
- [x] Plugin delay compensation: align every track to a common latency so a
  latent plugin no longer shifts its track late, folding the residual constant
  into the reported playhead and trimming it from the mixdown. See ADR 0026.
  *(implemented in 1.7.0.)*
- [x] Pan, send-level, tone, filter, compressor and **Gain** track automation
  (timeline lanes; §7.11.1). Plugin-parameter automation remains for Phase 8.

### Cross-cutting workstreams (run continuously, not phase-gated)

- **Testing:** Vitest currently covers renderer/shared TypeScript modules (the
  store, composables, the bridge-protocol zod schemas, the dB taper helpers,
  the Clip Editor viewport/warp-draft/target composables, and the clip-lock
  store actions). The backend ships with its own custom test harness (no Catch2
  dependency) wired into CTest as `SilverdawBackendTests`. Each
  case is registered as its own CTest test (discovered at build time via the
  harness's `--list` / `--run` flags), so it appears individually in `ctest`
  output and the VS Code Testing panel — which is also the authoritative count,
  rather than a figure repeated here (which would drift). They
  span `ProjectState` (tracks / clips / dirty, view / library / markers /
  replaceTree, export-settings JSON round-trip, master volume round-trip,
  net-zero edits returning to clean, suppressed-property drift on undo, derived
  library metadata not marking dirty), `ProjectFile`, `PeaksCache`,
  `ValueTreeJson`, `BridgeAuth`, `WarpProcessor` (basic stretch + timeline
  duration mapping), the strict bridge payload validation helpers, the
  `AudioEngine::setPreviewWarp` audio-thread / message-thread race, the
  `LoudnessAnalyzer` (silence, -23 LUFS sine target, gain-shift identity,
  sample-rate guard), the per-clip envelope / edge-fade / **turntable brake** and
  **backspin** `OffsetSource` render math (analytic curves, block-size invariance,
  rewind-fit, PROJECT_STATE flag round-trips), and the stem / FX / Leveler /
  mixdown-parity subsystems
  added across Phases 5–6. Clip-lock currently lives in the frontend store /
  context-menu tests rather than a dedicated backend persistence case.
- **Logging:** the cross-layer `%USERPROFILE%\Silverdaw\Logs\<session>\{main,backend,renderer}.log` infrastructure is opt-in via Preferences ▸ Developer, in dev and packaged builds alike. Separately, an **always-on** startup diagnostics log (and a backend crash report) is written to `%USERPROFILE%\Silverdaw\Diagnostics` on every launch, independent of that flag, so a failure to start is diagnosable from the logs alone (see Developer Guide → Startup diagnostics). Both locations deliberately resolve to the same discoverable user-profile folder in dev and packaged builds: under MSIX a `userData` path is silently redirected into the package's hidden LocalCache container, so it would be shown but never findable. Renderer code routes through `frontend/src/renderer/src/lib/log.ts` (enforced by an ESLint `no-console` rule scoped to `src/renderer/**`); the backend routes through `silverdaw::log` rather than raw `std::cerr` / `std::cout`.
- **Documentation:** the bridge protocol catalogue, ValueTree schema and project
  file format are documented in `docs/developer-guide.md`. The shared
  `bridge-protocol.ts` facade re-exports the authoritative contracts; the root
  `README.md` is the user-facing overview.

---

## 9. Key Engineering Risks

| Risk                                        | Mitigation                                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebSocket latency for transport control     | Keep loopback round-trips small; <2 ms is an engineering target, not a measured guarantee under load. The renderer displays authoritative PLAYHEAD_UPDATE positions without local interpolation. |
| Warp engine multi-track sync                | Master transport clock + per-track latency compensation landed in Phase 1                                                                         |
| Large bridge payloads stalling the I/O loop | The bridge is text-only. Bulk data uses disk caches plus small `*_READY` envelopes so IXWebSocket I/O threads never stream audio / peak payloads. |
| PixiJS performance with many clips          | Pool and recycle display objects; only render clips in the visible viewport                                                                       |
| Stem-model download UX                      | Gate separation on required RoFormer/backup models and show download progress. |
| Memory pressure with many clips             | Stream audio with BufferingAudioSource; R1/R2 reduce waveform/viewport retention. Exercise dense projects during acceptance; reopen allocation profiling only for concrete failures and preserve existing evidence/guards. |
| Rubber Band real-time latency               | Real-time mode uses preallocated buffers and explicit seek/reset handling. Check real warped material during hardware/listening acceptance; profile only a reproducible failure. |
| VST3 plugin crashes                         | Scanning runs in a child process behind a persistent blacklist; a crash while hosting is recovered by the existing engine supervisor (ADR 0025)                                                    |
| Backend crash recovery                      | Implemented: a main-process supervisor auto-respawns the backend on the same port / token, a renderer PING/PONG watchdog catches hangs, and the open project is reloaded into the fresh engine (see Developer Guide → Engine resilience and recovery)                |
| Audio output device stops delivering audio   | Implemented: `DeviceCallbackGuard` logs device start/stop/error, and a message-thread watchdog restarts a device whose callback count has stopped advancing (bounded attempts), so a stalled stream can no longer show playback with a frozen playhead and silence (see Developer Guide → Audio devices, Robustness) |
| Project file forward/backward compat        | Versioned JSON with a schema-version field; backend reads any older version, writes the latest                                                    |
| Unresolved file references on load          | Backend marks affected clips `unresolved` (silent playback, greyed UI); user can re-link via a per-clip "Locate file" action                      |
| Per-clip envelope on the audio thread       | Breakpoint list double-buffered; the audio thread reads via a single atomic pointer swapped at edit time; no allocation in the hot path           |

---

## 10. Project Notes

- **Open source** — free and open source under AGPL-3.0-or-later; future
  third-party additions must remain licence-compatible
- **Arrangement view only** — traditional left-to-right timeline; no session/clip launcher
- **Desktop creation tool** — not for live DJ performance
- **Demucs** — htdemucs-ft 4-stem model (vocals/drums/bass/other), MIT-licensed ONNX export, downloaded on demand as the backup
- **Mel-Band RoFormer** — optional MIT-licensed vocal model (Kim Vocal 2 / SYHFT) for the "Vocal Quality Pack", downloaded on demand (not bundled); see THIRD_PARTY_LICENSES.md
- **BS-RoFormer** — optional MIT-licensed 4-stem model (ZFTurbo MUSDB18-HQ) for the "Rhythm Quality Pack" (drums/bass), self-exported and downloaded on demand (not bundled); see THIRD_PARTY_LICENSES.md
- **ONNX Runtime** — runs stem models on CPU or, with the DirectML execution
  provider enabled, a supported DirectX 12 GPU.
- **JUCE is backend only** — all Silverdaw rendering is Electron + PixiJS; the
  engine owns native hosted-plugin editor windows under ADR 0025.
- **Cross-layer logging** — session logging is opt-in. Startup diagnostics
  are always enabled; a crash report is written only on a handled backend
  fault. See [startup troubleshooting](../INSTALL.md#troubleshooting-silverdaw-wont-start).
- **Multiple clients on the bridge** — the WebSocket bridge supports multiple
  authenticated clients. The existing Clip Editor is a renderer dialog, not a
  second BrowserWindow; no detached editor window is implemented.

---

## 11. Feature Backlog (Candidate Enhancements)

This backlog collects features and ways-of-working that fit
Silverdaw's remix/mashup ethos. Every item below has been filtered against the
hard constraints in §1–§2 and §10 (radical, beginner-friendly simplicity;
no notation or live DJ performance; arrangement
view only). These are **candidates**, not
commitments — they slot into the existing phase plan rather than replacing it.

### 11.0 Guardrails (reframes applied during triage)

Three independent design critiques converged on the following constraints.
**Build the reframed version, not the literal feature:**

- **No arbitrary same-track clip overlap.** The strict no-overlap invariant
  (§7.5 magnetic edge snap) underpins collision checks, saved clip propagation,
  paste/duplicate, hit-testing and render parity. Crossfades/transitions are
  modelled as an explicit **Transition Zone object between two adjacent clips**
  (A→B), which may render both clips for the overlap window, *not* as free clip
  stacking.
- **No non-linear "region playlist".** Reorderable section containers drift
  toward a second arrangement model / clip launcher (out of scope). Sections are
  **named timeline ranges** with destructive, undoable *Move / Duplicate / Delete
  section* edits only.
- **No persistent global "ripple mode" first.** Ship explicit commands
  (*Delete & close gap*, *Insert space*, *Move following clips*) before any
  always-on mode; per-track before all-tracks.
- **No live performance triggering.** Cue points are **library/song landmarks**
  (intro / verse / chorus / drop / outro) for navigation and drop-alignment, not
  performance hot-cue pads.
- **No master automation lane and no live sidechain.** "Fade out the ending"
  and "duck music under a vocal" are implemented as **generated, non-destructive
  volume shapes** on the affected clips (reusing the Phase 5 §7.11 breakpoint
  primitive), not as a master envelope or a realtime sidechain detector.

### 11.1 Transitions & blending — *crossfade engine shipped; FX-based recipes remain*

**Transition Zones** let the user drag one clip's edge over its neighbour to
create a bounded transition object that blends the two clips across their
overlap. Built-in recipes only at first: **Smooth blend**, **Bass swap**,
**Filter fade**, **Delay out**, **Fade out/in**, built on the existing per-clip
Volume Shape + per-track Tone EQ + shared Delay. Custom curves are a later
disclosure; a user-saved **preset browser is explicitly deferred** until the
recipe set proves stable.

**Architecture (validated across opus-4.8 + gpt-5.5 + gpt-5.3-codex).** A
transition is the single source of truth; its overlap REGION is derived from the
two clips' timeline geometry (never stored) so it cannot drift. The crossfade is
a **dedicated per-clip edge-fade gain stage** that *multiplies* with the user's
volume `EnvelopeSnapshot` — it never clobbers a user-drawn volume shape, and a
clip sandwiched between two transitions composes naturally (head fade-in × tail
fade-out). The edge fade works in **master-timeline samples** (no warp/tempo
conversion) and the "Smooth blend" recipe is an **equal-power** crossfade
(`cos`/`sin`, exact endpoints, no `-100 dB` floor artefact). The **backend owns
derivation**: transition mutations are discrete, single undoable transactions
that update both partner clips atomically and re-publish `PROJECT_STATE` (which
is also how backend-side reconciliation reaches the renderer). Collision logic
treats a sanctioned transition overlap as legal across move/drop/paste/trim while
still rejecting a third intruding clip; a reconciliation pass auto-deletes a
transition the moment its invariants break (partner removed / moved apart /
trimmed shorter than the overlap / a third clip intrudes).

Implementation increments (foundations first; each keeps build + tests green):

- [x] **A — Bridge contract.** `transitions` array (identity + discriminated-union
  recipe) on the track schema; `TRANSITION_CREATE / _DELETE / _SET_RECIPE`
  outbound messages; `PROJECT_STATE` carries reconciled state (no bespoke ack).
  Zod-guard round-trip tests.
- [x] **B1 — Edge-fade DSP primitive.** `EdgeFadeSnapshot` (RT-safe, immutable,
  equal-power, timeline-sample space) + custom-harness tests (endpoints,
  constant-power law, sandwiching, degenerate-span rejection).
- [x] **B2 — Audio wiring.** Publish the edge fade into each clip's `OffsetSource`
  (atomic pointer + retire queue, mirroring the envelope discipline); apply it
  multiplied with the volume envelope on the audio thread; mirror in
  `MixdownEngine` for live/offline parity.
- [x] **B3 — Persistence + derivation + reconciliation.** Store transitions in the
  ProjectState ValueTree (default-suppressed); derive each clip's edge-fade from
  the transition geometry; reconcile/auto-delete on clip remove/move/trim/warp.
  Round-trip + lifecycle tests.
- [x] **B4 — Transition handlers + undo.** `TRANSITION_*` handlers in a NEW
  translation unit (not `Main.cpp`), each a single undoable transaction mutating
  both partner clips atomically.
- [x] **C — Frontend store + collision.** Transitions in the project store;
  transition-aware `wouldClipOverlap` / `findClipSlot` so partners stay editable;
  reconciliation mirror on `PROJECT_STATE`.
- [x] **D — Creation gesture + rendering + recipe UI.** Edge-drag-into-neighbour
  creates a transition (single-adjacent-neighbour only); PixiJS crossfade-region
  rendering from transition state; remove-crossfade context-menu actions; Vitest.
- [x] **E — Second recipe + selection UI.** A second gain-law recipe, **Fade
  out/in** (`linear`), now reaches the audio thread: the recipe kind threads
  through `ProjectState` → `ClipEdgeFade` → `AudioEngine::setClipEdgeFade` →
  `EdgeFadeSnapshot` as a per-leg `EdgeFadeCurve` (`equalPower` | `linear`), so a
  clip sandwiched between two differently-recipe'd transitions composes the right
  law on each edge. Live and offline (`MixdownGraph`) paths share the curve. The
  timeline context menu lists one row per recipe (per transition side, current
  marked with a check) dispatching `setTransitionRecipe`. Custom-harness +
  Vitest coverage for the linear law, recipe→curve derivation, and the menu.

### 11.2 Arrangement & editing workflow

- [x] **Selection group (move/edit)** — *shipped in 1.1.0.* Shift-click a
  same-track range or Ctrl-click across tracks selects several clips; the whole
  group moves/nudges together and can be locked, coloured, duplicated, deleted,
  and cut/copied/pasted in one undo step. Renderer-only selection (not
  serialised). Grouped *trim/stretch* is still deferred.
- [x] **Timeline range auditioning** — *shipped in 1.4.0; see Section 8.* One
  project-wide time range is created from the ruler away from the playhead and
  can be played once or looped. Range playback is distinct from the existing
  Clip Editor audition loop and from clip-group selection. Reverb and Delay
  tails continue through a loop wrap; `Escape` clears the range, and the range
  and loop state are serialised as non-undoable project view state.

### 11.3 Tempo, beat-grid & harmonic — *manual beat-grid shipped; mode-aware model remains (Phase 8)*

- [x] **Minimal beat-grid correction** — manual BPM override plus a slide-the-grid
  drag in the Clip Editor that re-anchors the first downbeat
  (`LIBRARY_ITEM_SET_MANUAL_TEMPO` for the tempo, `CLIP_SET_BEAT_OFFSET` for a
  timeline clip's own phase), and a guarded detector phase-correction step.
  Deliberately **not** full variable-tempo maps, per-beat warp markers, or time
  signatures. Spacing has a single authority — the source's `bpm`, which the rigid
  project grid follows — while phase is per clip, so correcting one clip cannot move
  the markers on its siblings.

### 11.4 Loudness & gain — *Phase 5/8*

- [ ] **Clip gain assist (Match Loudness)** —
  one beginner-facing command that sets non-destructive clip gain toward a
  reference LUFS using the existing `LoudnessAnalyzer`. Applied as a visible,
  resettable **Auto Gain** badge after analysis completes; gated heuristics with
  an RMS/peak fallback for short clips and a capped adjustment range. Subsumes a
  separate "normalize clip" command (keep peak-normalize advanced/internal only).
- [ ] **Fade out the ending** — one action writes a volume-shape fade-out
  across clips crossing the project end. Implemented via §7.11 shapes, **not** a
  master automation lane.

### 11.5 Fast import-to-arrangement - *largely delivered*

Most of this cluster either already shipped incrementally or has been
deprioritised. **Conform-on-drop already happens today** — dropping a library
item auto-warps to project BPM by default (gated by
`matchProjectTempoOnDrop`), including variable-tempo music using its
representative detected BPM, and anchors the source downbeat to the grid.
In-context library audition was dropped (the
Clip Editor already auditions a clip). The remaining work is:

- [x] **Import assets from another project** - *delivered in 1.4.0; see
  Section 8.*
  Read a source project without modifying it, then explicitly import selected
  stems and samples as independent destination assets. Selecting a scratch
  sample also imports its linked Scratch pattern and source-audio snapshot.
  Timeline arrangement state is out of scope.
- [ ] **Auto pitch-shift on drop** — *future, low priority.* Extend conform-on-drop
  to also suggest a key-shift. Deliberately deferred: a user may want to keep a
  clip's pitch different, and it can only ever transpose (never convert
  major↔minor), so it needs the §11.3 **mode-aware** Camelot / Open-Key model +
  Key-match action first, and must stay an overridable suggestion.


### 11.6 Recording & live input — *record audio shipped in 1.9.0*

Subsections 11.6–11.9 capture functionality requested via GitHub issues that
**intentionally extends beyond the original §1–§2 scope constraints** (pure
arrangement of existing audio). They are large, cross-layer efforts (engine,
bridge, UI). Rough relative priority is noted on each subsection heading; final
sequencing into the phase plan is still to be decided.

- [x] **Record audio** (issue #35) — *shipped in 1.9.0.* Record from any input
  device — vocals, an instrument or line input, music, or sound effects — while
  playing along with the existing arrangement, and turn the result into an
  ordinary clip in one step. Design contract, evidence and every amendment made
  during the build: [ADR 0030](adr/0030-audio-recording-capture-model.md); the
  implementation is described under
  [Recording](developer-guide.md#recording).

  Shape as shipped — **Record Audio**, a transactional modal that records
  against the running arrangement and produces an ordinary library item:

  - **No track is record-armed.** A recording belongs to a *window in time*, not
    to a track: from the start of the project, from the playhead until Stop, or
    over the existing timeline range selection with auto-stop at its end. The
    recording keeps its anchor, so it can be dropped back exactly where it was
    played — onto the selected track when that track is empty, otherwise onto a
    new track of its own, scrolled into view so a take never lands out of sight
    or on top of clips that are already arranged.
  - **The play-along is the real transport**, not a prepared backing bed. Nothing
    like the Scratch Editor's offline `SCRATCH_BACKING_PREPARE` window is needed.
    Which tracks are heard, and how loud they sit, is a session-scoped borrow of
    the engine's own mixing: the dialog hands every one of them back on close and
    the project file is never touched. The same is true of the count-in and the
    click, which borrow the project's metronome, and of the timeline loop, which
    is held off so a looping range cannot carry a take round twice.
  - **The result is a normal `sample` library item** in a `recordings/` artifact
    folder, with a `recordingOrigin` marker mirroring `scratchOrigin`. No new
    library kind. `Add to Library` and `Add to Timeline` are the two exits; the
    timeline exit is one undo group over both steps. A stereo take can be split
    at that point into its two channels — two items on two tracks — so a
    two-channel hardware mixer can be used as the input device and its two
    sources come apart again (ADR 0030, Amendment 24).
  - **A take is Music or Simple.** ADR 0030 originally made every recording
    musical; its Amendment 2 reversed that, because a spoken intro or a sound
    effect has no tempo. **Music**, the default, is written with the project BPM
    and `audioType = "music"` so a later project-tempo change warps it like any
    other clip, with no BPM detection run at all. `musicalBeats` is written only
    when the record window makes the beat count true by construction (ADR 0024),
    which means finalise also trims the capture's overrun past the window end — a
    file fractionally longer than the beats it claims resolves to the wrong
    tempo. **Simple** carries neither.
  - Named `Recording 1`, `Recording 2`, … — renaming already exists at both
    library and clip level.
  - Entry point is a transport record button; `R` and the space bar are claimed
    inside the dialog only, as the Scratch Editor already claims `R` inside its
    own, so there is no new global shortcut. Once a take exists the space bar
    means "play it back" instead (ADR 0030, Amendment 25). Both waveforms — the
    one drawn while rolling and the one in review — follow the **Waveform
    display** preference (ADR 0030, Amendment 26).

  The engineering risk was entirely in the audio device layer, not the UI:

  - The engine is **deliberately opened output-only**
    (`AudioEngine::openDefaultOutputOnly()`) because opening the default capture
    client stalled startup for tens of seconds on a problematic default mic.
    Input is opened lazily by the record surface and released with it.
  - **Input and output are assumed to be different devices**, so capture runs on
    its own standalone input-only `juce::AudioIODevice` outside the engine's
    `AudioDeviceManager`. Playback is then never reconfigured or restarted, and
    the input may even come from another driver type. The picker therefore lists
    physical devices, deduplicated across the drivers that expose them, exactly
    as the output picker does; the driver itself is a machine-wide setup choice
    and lives in Preferences ▸ Audio, not in the dialog. A device that presents
    many inputs is offered as mono or stereo rather than as a raw channel list,
    and an input gain slider — applied in the capture callback so the file and
    the meter agree — can be moved while the recording rolls.
  - The price is two unrelated clocks. Latency (capture input + playback output)
    and clock drift are both corrected **offline at finalise** — drift by
    resampling the finished file to the measured ratio — rather than in real
    time. This is the file-first fix and it is what keeps a long recording in
    time for its whole length. The latency figure cannot be taken from the
    driver, which reports zero on a processing microphone, so **Calibrate
    timing** measures the true output-to-input round trip acoustically and
    stores it per device pair, with a typed-in fallback (ADR 0030,
    Amendment 17).
  - Software monitoring was ruled out of the first release and then reinstated by
    ADR 0030's Amendment 1: a performer on headphones over a backing hears
    everything except themselves. **Hear Yourself** is opt-in, off by default,
    best-effort across the two clocks, and downstream of the tap, so it changes
    nothing about what is recorded.
  - The MSIX package now declares the `microphone` capability alongside
    `runFullTrust`, because a packaged app is subject to Windows microphone
    consent and a denied capture device opens and returns silence, which looks
    exactly like a broken feature. Consent is resolved at **first use**, not at
    install time — Windows asks about a device capability when a device is first
    opened, so there is no permission dialog during an install.

  The device spike that preceded the build — `SilverdawCaptureProbe`
  (`backend/tools/capture_probe/`) — measured a standalone capture device running
  beside live playback and found zero playback restarts and no added callback
  gaps, 20 ms reported round-trip latency and 4.5 ppm relative drift
  (0.27 ms/min) on a Windows Audio shared mode pair; device enumeration was
  instant, so listing inputs is safe. Two findings fed the build: drift is small
  but real, so the correction ratio is measured per recording, and a device may
  present many more inputs than are wanted (an 8-channel array here), so the
  recording captures one chosen channel or pair rather than the device's whole
  channel set. Device removal mid-capture is verified on real hardware, and
  microphone consent is verified end to end on a signed MSIX install. Out of
  scope for this release: track
  record-arm, multi-input capture, punch-in and stacked repeat passes, comping,
  live-growing clips on the timeline, and low-latency software monitoring.

### 11.7 MIDI & DJ control — *deck input and Scratch Editor shipped*

- [x] **MIDI DJ deck input** (issue #29) — *shipped in 1.2.0.* Supported deck controllers can be
  enabled from Preferences and drive transport, timeline/marker navigation,
  clip browsing, jog movement, and selected-track mixer controls through
  validated JSON profiles. Unsupported MIDI devices remain visible but cannot
  be enabled. See the
  [supported controller reference](midi-controllers.md).
- [x] **Scratch authoring with on-screen decks** (issue #37) — *shipped.* A
  studio feature for **creating
  scratches of an audio clip to use in a mix**, not for live performance. The
  **Scratch Editor** (a single reused modal, opened from a timeline clip or a
  library item) prepares a linear scratch source and drives an on-screen platter
  (33⅓ RPM / 1.8 s revolution) plus a `linear-v1` crossfader with a momentary
  keyboard cut (Z/M). It **records the platter and crossfader movements** as a
  compact, editable action pattern (or lets the user draw/edit them by hand),
  replays them non-destructively over the clip, and saves the result as a
  reusable **scratch pattern** that can be applied to a clip or rendered to a new
  library sample. Patterns record from the selected scratch-source position,
  have time-scaled editable notation with local undo/redo, and replay with
  smooth follow scrolling. An optional **backing accompaniment monitor** (a
  60/120 s or full-arrangement bed of selected tracks, with monitor-only gain
  trims) lets the performer scratch in musical context while recording; **Build**
  prepares it, including from deck Cue while the editor is open. The held-platter
  realism preference has Off, Medium, and High levels. Everything is authored,
  re-editable, and non-destructive. Design contract and decisions:
  [ADR 0021](adr/0021-scratch-editor-action-patterns.md); feature detail in the
  [developer guide](developer-guide.md#scratch-editor).

### 11.8 Sequence tracks & sequencing — *secondary focus, fills a gap*

- [ ] **Sequence tracks alongside audio tracks** (issue #23) — add a second track
  type next to the existing sample/audio tracks: a **sequence track** that
  triggers samples or an external/virtual MIDI device. This lets a connected
  device (e.g. a drum machine) or a virtual instrument be sequenced on the
  timeline alongside sampled audio. Should sit comfortably beside audio tracks,
  not become the application's main focus or a front-and-centre surface.
- [ ] **Drum / step sequencer on a sequence track** (issue #32) — the first
  concrete sequence-track use: lay out and trigger several drum sounds/samples on
  a shared step grid — effectively a small multitrack within one track — for
  building beats inline on the timeline without leaving the arrangement.

### 11.9 Distribution & web presence — *shipped*

All items in this section are delivered.

- [x] **Windows Store distribution** (issue #30) — *shipped.* The app is live on the
  Microsoft Store at
  <https://apps.microsoft.com/detail/9N8T25L0462F>, auto-updating, alongside the
  signed sideload package and portable zip. (Store-identity packaging builds via
  `pnpm dist:store`.)
- [x] **Product website** (issue #39) — *shipped.* A public marketing/landing site for the
  application.
- [x] **Documentation site** (issue #40) — *shipped.* A **GitHub Pages** site driven by the
  Markdown files in `docs/`, presented as a simple, easy-to-follow user guide for
  the application.
