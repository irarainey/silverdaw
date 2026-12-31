cmake_minimum_required(VERSION 3.22)

if(POLICY CMP0091)
    cmake_policy(SET CMP0091 NEW)
endif()

project(SilverdawBackend
    VERSION 2.1.1
    DESCRIPTION "Silverdaw headless audio backend"
    LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(MSVC)
    # The Electron/NSIS installer does not bootstrap the Visual C++
    # Redistributable. Link the backend against the static MSVC runtime
    # so clean Windows installs don't fail to spawn SilverdawBackend.exe
    # due to missing MSVCP140/VCRUNTIME DLLs.
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

# Export compile_commands.json for clangd / IntelliSense.
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

# ─── JUCE ────────────────────────────────────────────────────────────────
# JUCE is fetched at configure time. The first configure downloads ~250MB
# into `backend/build/_deps/juce-src/`; subsequent configures are cached.
# Bump JUCE_GIT_TAG to update the pinned version.
set(JUCE_GIT_TAG "8.0.18-security" CACHE STRING "JUCE version to fetch")

include(FetchContent)
FetchContent_Declare(JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG        ${JUCE_GIT_TAG}
    GIT_SHALLOW    TRUE
    GIT_PROGRESS   TRUE)
FetchContent_MakeAvailable(JUCE)
if(WIN32)
    include(cmake/SilverdawPatchJuceBuffering.cmake)
    silverdaw_patch_juce_buffering("${juce_SOURCE_DIR}")
    include(cmake/SilverdawPatchJuceResampling.cmake)
    silverdaw_patch_juce_resampling("${juce_SOURCE_DIR}")
endif()

# ─── IXWebSocket ─────────────────────────────────────────────────────────
# Local-only WebSocket bridge between the JUCE backend and the Electron
# renderer. TLS + zlib are disabled — we only ever talk to ws://localhost.
set(IXWEBSOCKET_GIT_TAG "v12.1.0" CACHE STRING "IXWebSocket version to fetch")
set(USE_TLS OFF CACHE BOOL "" FORCE)
set(USE_ZLIB OFF CACHE BOOL "" FORCE)
set(USE_OPEN_SSL OFF CACHE BOOL "" FORCE)
set(USE_MBED_TLS OFF CACHE BOOL "" FORCE)

FetchContent_Declare(IXWebSocket
    GIT_REPOSITORY https://github.com/machinezone/IXWebSocket.git
    GIT_TAG        ${IXWEBSOCKET_GIT_TAG}
    GIT_SHALLOW    TRUE
    GIT_PROGRESS   TRUE)
FetchContent_MakeAvailable(IXWebSocket)
if(WIN32)
    include(cmake/SilverdawPatchIxWebSocket.cmake)
    silverdaw_patch_ixwebsocket("${ixwebsocket_SOURCE_DIR}")
endif()

# ─── libsamplerate ───────────────────────────────────────────────────────
# BTrack (below) needs a sample-rate converter to resample its onset-
# detection function. We use the upstream `libsamplerate` library
# (BSD-2-Clause) fetched at configure time so there's no system
# dependency to manage on Windows.
set(LIBSAMPLERATE_GIT_TAG "0.2.2" CACHE STRING "libsamplerate version to fetch")
set(LIBSAMPLERATE_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LIBSAMPLERATE_INSTALL OFF CACHE BOOL "" FORCE)
set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
# libsamplerate 0.2.2 declares an obsolete policy floor. Apply the
# current CMake compatibility floor without patching upstream source.
set(CMAKE_POLICY_VERSION_MINIMUM 3.10 CACHE STRING "" FORCE)

FetchContent_Declare(libsamplerate
    GIT_REPOSITORY https://github.com/libsndfile/libsamplerate.git
    GIT_TAG        ${LIBSAMPLERATE_GIT_TAG}
    GIT_SHALLOW    TRUE
    GIT_PROGRESS   TRUE)
FetchContent_MakeAvailable(libsamplerate)

# ─── BTrack (BPM + beat tracking) ────────────────────────────────────────
# We vendor a patched copy of BTrack under `backend/third_party/btrack/`:
# the upstream sources use VLAs (a GCC extension MSVC rejects) and rely
# on the non-portable `M_PI` macro. The patches (documented at the top of
# `BTrack.cpp`) replace the VLAs with `std::vector` and add
# `#define _USE_MATH_DEFINES`. The KISS FFT backend is used (BSD-licensed,
# also vendored) so there's no FFTW dependency.
set(BTRACK_DIR ${CMAKE_CURRENT_SOURCE_DIR}/third_party/btrack)
add_library(btrack_local STATIC
    ${BTRACK_DIR}/BTrack.cpp
    ${BTRACK_DIR}/OnsetDetectionFunction.cpp
    ${BTRACK_DIR}/kiss_fft130/kiss_fft.c)
target_include_directories(btrack_local PUBLIC
    ${BTRACK_DIR}
    ${BTRACK_DIR}/kiss_fft130)
target_compile_definitions(btrack_local PUBLIC USE_KISS_FFT)
# Silence MSVC's "unsafe" warnings inside BTrack's third-party code so
# we don't drown out our own warnings.
if(MSVC)
    target_compile_options(btrack_local PRIVATE /W0 /wd4267 /wd4244)
endif()
target_link_libraries(btrack_local PRIVATE SampleRate::samplerate)

# ─── MiniBPM (second, independent fixed-tempo estimator) ─────────────────
# Vendored verbatim (two self-contained files, no dependencies) under
# `backend/third_party/minibpm/`, following the BTrack precedent. BTrack is a
# CAUSAL tracker whose tempo seed constrains every later refinement stage to
# +/-10% of its period, so a bad seed is unrecoverable. MiniBPM is a whole-file
# estimator with a different failure profile, which is exactly what makes it
# useful as a corroborating second opinion rather than a replacement.
# Licence: GPL-2.0-or-later, compatible with the project's AGPL-3.0-or-later
# (see THIRD_PARTY_LICENSES.md and ADR 0028).
set(MINIBPM_DIR ${CMAKE_CURRENT_SOURCE_DIR}/third_party/minibpm)
add_library(minibpm_local STATIC ${MINIBPM_DIR}/MiniBpm.cpp)
target_include_directories(minibpm_local PUBLIC ${MINIBPM_DIR})
# Silence MSVC's "unsafe" warnings inside third-party code so our own warnings
# stay visible, matching the btrack_local treatment above.
if(MSVC)
    target_compile_options(minibpm_local PRIVATE /W0 /wd4267 /wd4244)
endif()

# ─── Rubber Band Library (time-stretch + pitch-shift) ────────────────────
# Rubber Band ships a Meson-only build; there's no upstream CMake target.
# We FetchContent the source tree (downloads only, no add_subdirectory) and
# build it ourselves as a static library with the KissFFT backend (also
# vendored inside the Rubber Band source under `src/ext/kissfft/`) and
# libsamplerate for the resampling stage. That's exactly the FFT + SRC
# pair BTrack already uses, so we don't pick up any new transitive
# dependencies for the warp engine.
#
# Licence: Rubber Band Library is GPL-2.0+. Silverdaw ships under
# AGPL-3.0+, which is GPL-2.0+ compatible (per the AGPL §13 / GPL §6
# relicensing clauses), so we can link statically without further
# action; the upstream `COPYING` lives at `_deps/rubberband-src/COPYING`
# and is picked up by the THIRD_PARTY_LICENSES.md aggregation step.
set(RUBBERBAND_GIT_TAG "v4.0.0" CACHE STRING "Rubber Band Library version to fetch")

FetchContent_Declare(rubberband
    GIT_REPOSITORY https://github.com/breakfastquay/rubberband.git
    GIT_TAG        ${RUBBERBAND_GIT_TAG}
    GIT_SHALLOW    TRUE
    GIT_PROGRESS   TRUE)
# With no upstream CMakeLists.txt, MakeAvailable populates the sources
# without adding a dependency target; Silverdaw defines that target below.
FetchContent_MakeAvailable(rubberband)

set(RB_DIR ${rubberband_SOURCE_DIR})

# Upstream VectorOpsComplex.cpp still includes system/sysutils.h in v4.0.
# Resolve it against common/sysutils.h without modifying fetched source.
set(RB_SHIM_DIR ${CMAKE_CURRENT_BINARY_DIR}/rubberband_shims)
file(WRITE ${RB_SHIM_DIR}/system/sysutils.h
    "// Shim for upstream's system/sysutils.h include.\n"
    "#pragma once\n"
    "#include \"common/sysutils.h\"\n")

add_library(rubberband_local STATIC
    ${RB_DIR}/src/RubberBandStretcher.cpp
    ${RB_DIR}/src/common/Allocators.cpp
    ${RB_DIR}/src/common/BQResampler.cpp
    ${RB_DIR}/src/common/FFT.cpp
    ${RB_DIR}/src/common/Log.cpp
    ${RB_DIR}/src/common/mathmisc.cpp
    ${RB_DIR}/src/common/Profiler.cpp
    ${RB_DIR}/src/common/Resampler.cpp
    ${RB_DIR}/src/common/StretchCalculator.cpp
    ${RB_DIR}/src/common/sysutils.cpp
    ${RB_DIR}/src/common/Thread.cpp
    ${RB_DIR}/src/common/VectorOpsComplex.cpp
    ${RB_DIR}/src/faster/AudioCurveCalculator.cpp
    ${RB_DIR}/src/faster/CompoundAudioCurve.cpp
    ${RB_DIR}/src/faster/HighFrequencyAudioCurve.cpp
    ${RB_DIR}/src/faster/PercussiveAudioCurve.cpp
    ${RB_DIR}/src/faster/R2Stretcher.cpp
    ${RB_DIR}/src/faster/SilentAudioCurve.cpp
    ${RB_DIR}/src/faster/StretcherChannelData.cpp
    ${RB_DIR}/src/faster/StretcherProcess.cpp
    ${RB_DIR}/src/finer/R3Stretcher.cpp
    ${RB_DIR}/src/ext/kissfft/kiss_fft.c
    ${RB_DIR}/src/ext/kissfft/kiss_fftr.c)
target_include_directories(rubberband_local PUBLIC
    ${RB_DIR}
    ${RB_DIR}/rubberband
    ${RB_DIR}/src
    ${RB_SHIM_DIR})
target_include_directories(rubberband_local PRIVATE
    ${RB_DIR}/src/ext/kissfft)
target_compile_definitions(rubberband_local PUBLIC
    RUBBERBAND_STATIC
    # Use the vendored KissFFT for all FFT work; matches the BTrack
    # build's FFT choice so the two libraries share the same lineage.
    HAVE_KISSFFT
    # Use libsamplerate (already linked via SampleRate::samplerate) for
    # the resampler path. Without this, Rubber Band falls back to its
    # own BQResampler.
    HAVE_LIBSAMPLERATE
    # Stop windows.h from defining `min` / `max` as preprocessor macros
    # — Rubber Band's `finer/Guide.h` calls `std::min(...)` /
    # `std::max(...)`, and the macro expansion shreds the call site
    # ("error C2589: '(': illegal token on right side of '::'"). The
    # define is one-time, picked up by every Windows-API include
    # transitively pulled in by Rubber Band's source files.
    NOMINMAX
    # Disable Rubber Band's internal asserts in release builds — the
    # library is mature and the per-process-call asserts are noticeable
    # at warp-engine block sizes.
    NDEBUG_RUBBERBAND)
# Rubber Band's source liberally uses ints in size-comparison contexts;
# MSVC's signed/unsigned warnings would flood the build with noise from a
# third-party library we don't control. The pattern matches BTrack's
# treatment above.
if(MSVC)
    target_compile_options(rubberband_local PRIVATE
        /W0 /wd4267 /wd4244 /wd4305 /wd4018 /wd4146 /wd4715)
endif()
target_link_libraries(rubberband_local PUBLIC SampleRate::samplerate)

# ─── RNNoise (vocal-stem denoise) ────────────────────────────────────────
# RNNoise is an RNN-based noise/artefact suppressor (BSD-2-Clause, pure C).
# We use it for offline cleanup of the *vocals* stem after separation. We pin
# the classic v0.1.1 release because — unlike current `main` — it ships the
# trained model in-tree (`src/rnn_data.c`), so the build needs no model
# download step and stays fully reproducible through FetchContent.
#
# Populate-only (no add_subdirectory): upstream builds with autotools, so we
# compile the handful of self-contained C sources ourselves into a static
# library, exactly like the Rubber Band block above. The default model is the
# built-in one selected by passing NULL to `rnnoise_create`.
#
# Licence: BSD-2-Clause. `_deps/rnnoise-src/COPYING` is picked up by the
# THIRD_PARTY_LICENSES.md aggregation step.
set(RNNOISE_GIT_TAG "v0.1.1" CACHE STRING "RNNoise version to fetch")

FetchContent_Declare(rnnoise
    GIT_REPOSITORY https://github.com/xiph/rnnoise.git
    GIT_TAG        ${RNNOISE_GIT_TAG}
    GIT_SHALLOW    TRUE
    GIT_PROGRESS   TRUE)
FetchContent_MakeAvailable(rnnoise)

set(RNN_DIR ${rnnoise_SOURCE_DIR})

# pitch.c and celt_lpc.c (CELT-derived) declare a handful of C99 variable-length
# arrays, which the GNU toolchain accepts but MSVC rejects (same incompatibility
# the vendored BTrack copy is patched for). Rather than fork the upstream tree,
# we rewrite just those five declarations to `_alloca` at configure time and
# compile the patched copies; every other source — including the in-tree model —
# is used verbatim from the pinned checkout. Each VLA declaration is a unique
# single line, so the replacements are unambiguous.
set(RNN_PATCH_DIR ${CMAKE_CURRENT_BINARY_DIR}/rnnoise_patched)
file(MAKE_DIRECTORY ${RNN_PATCH_DIR})

file(READ ${RNN_DIR}/src/pitch.c RNN_PITCH_SRC)
string(REPLACE "opus_val16 x_lp4[len>>2];"
    "opus_val16 *x_lp4 = (opus_val16*)_alloca(sizeof(opus_val16)*(len>>2));"
    RNN_PITCH_SRC "${RNN_PITCH_SRC}")
string(REPLACE "opus_val16 y_lp4[lag>>2];"
    "opus_val16 *y_lp4 = (opus_val16*)_alloca(sizeof(opus_val16)*(lag>>2));"
    RNN_PITCH_SRC "${RNN_PITCH_SRC}")
string(REPLACE "opus_val32 xcorr[max_pitch>>1];"
    "opus_val32 *xcorr = (opus_val32*)_alloca(sizeof(opus_val32)*(max_pitch>>1));"
    RNN_PITCH_SRC "${RNN_PITCH_SRC}")
string(REPLACE "opus_val32 yy_lookup[maxperiod+1];"
    "opus_val32 *yy_lookup = (opus_val32*)_alloca(sizeof(opus_val32)*(maxperiod+1));"
    RNN_PITCH_SRC "${RNN_PITCH_SRC}")
file(WRITE ${RNN_PATCH_DIR}/pitch.c "#include <malloc.h>\n${RNN_PITCH_SRC}")

file(READ ${RNN_DIR}/src/celt_lpc.c RNN_LPC_SRC)
string(REPLACE "opus_val16 xx[n];"
    "opus_val16 *xx = (opus_val16*)_alloca(sizeof(opus_val16)*(n));"
    RNN_LPC_SRC "${RNN_LPC_SRC}")
file(WRITE ${RNN_PATCH_DIR}/celt_lpc.c "#include <malloc.h>\n${RNN_LPC_SRC}")

add_library(rnnoise_local STATIC
    ${RNN_DIR}/src/denoise.c
    ${RNN_DIR}/src/rnn.c
    ${RNN_DIR}/src/rnn_data.c
    ${RNN_DIR}/src/rnn_reader.c
    ${RNN_PATCH_DIR}/pitch.c
    ${RNN_PATCH_DIR}/celt_lpc.c
    ${RNN_DIR}/src/kiss_fft.c)
# Consumers only need the public C API; the internal CELT-derived headers stay
# private to the library's own translation units.
target_include_directories(rnnoise_local PUBLIC ${RNN_DIR}/include)
target_include_directories(rnnoise_local PRIVATE ${RNN_DIR}/src)
# `_USE_MATH_DEFINES` exposes M_PI under MSVC (same patch BTrack needs). Silence
# the third-party C sources' warnings so they don't drown out ours.
target_compile_definitions(rnnoise_local PRIVATE _USE_MATH_DEFINES)
if(MSVC)
    target_compile_options(rnnoise_local PRIVATE /W0 /wd4244 /wd4267 /wd4305 /wd4996)
endif()

# ─── ONNX Runtime (stem separation inference) ────────────────────────────
# Phase 6 stem separation runs a Demucs model through ONNX Runtime. Microsoft
# ships official prebuilt Windows binaries, so rather than vendor a DLL by hand
# we FetchContent the prebuilt release archive at configure time — the same
# "every dependency is pulled in through CMake" approach used for JUCE,
# IXWebSocket and Rubber Band above. The archive carries the headers, an MSVC
# import library and the runtime DLL; we expose them through an IMPORTED target
# and copy the DLL next to SilverdawBackend.exe so it ships inside the installer
# (see the extraResources filter in `frontend/electron-builder.yml`).
#
# Licence: ONNX Runtime is MIT-licensed (the archive's `LICENSE` lands at
# `_deps/onnxruntime-src/LICENSE`, picked up by the THIRD_PARTY_LICENSES.md
# aggregation step), so redistributing the DLL alongside the app is permitted.
option(SILVERDAW_ENABLE_STEM_SEPARATION
    "Fetch ONNX Runtime and build the stem-separation engine" ON)

# Retain the existing build switch for the GPU build and its app-local fallback.
option(SILVERDAW_ONNXRUNTIME_DIRECTML
    "Enable Windows ML acceleration with DirectML fallback" ON)

if(SILVERDAW_ENABLE_STEM_SEPARATION AND NOT (WIN32 AND CMAKE_SIZEOF_VOID_P EQUAL 8))
    message(WARNING
        "Stem separation currently consumes the win-x64 ONNX Runtime build; "
        "disabling SILVERDAW_ENABLE_STEM_SEPARATION on this platform.")
    set(SILVERDAW_ENABLE_STEM_SEPARATION OFF CACHE BOOL "" FORCE)
endif()

if(SILVERDAW_ENABLE_STEM_SEPARATION)
    if(SILVERDAW_ONNXRUNTIME_DIRECTML)
        # Compile against the oldest supported ORT ABI, also used by the fallback.
        set(ORT_DML_VERSION "1.24.4"
            CACHE STRING "Microsoft.ML.OnnxRuntime.DirectML NuGet version")
        set(ORT_DML_SHA256
            "57e9f11b73437bef7a309496135d4c1f96b1a8e9ddba60013fa27bfc1d788681"
            CACHE STRING "SHA-256 of the ORT DirectML .nupkg")
        set(DIRECTML_VERSION "1.15.4"
            CACHE STRING "Microsoft.AI.DirectML NuGet version (ORT DML dependency)")
        set(DIRECTML_SHA256
            "4e7cb7ddce8cf837a7a75dc029209b520ca0101470fcdf275c1f49736a3615b9"
            CACHE STRING "SHA-256 of the Microsoft.AI.DirectML .nupkg")

        FetchContent_Declare(onnxruntime_dml
            URL https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/${ORT_DML_VERSION}/microsoft.ml.onnxruntime.directml.${ORT_DML_VERSION}.nupkg
            URL_HASH SHA256=${ORT_DML_SHA256}
            DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
        FetchContent_MakeAvailable(onnxruntime_dml)

        # Keep the self-contained Windows ML runtime separate from the older
        # DirectML/ORT pair needed on Windows 10 1809.
        FetchContent_Declare(winml_sdk
            URL https://api.nuget.org/v3-flatcontainer/microsoft.windows.ai.machinelearning/2.5.103/microsoft.windows.ai.machinelearning.2.5.103.nupkg
            URL_HASH SHA256=dabf9237c01a9a4801009ed1a099bc9704ae46ce531a3fc74cada77aebec5097
            DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
        FetchContent_MakeAvailable(winml_sdk)

        FetchContent_Declare(directml
            URL https://api.nuget.org/v3-flatcontainer/microsoft.ai.directml/${DIRECTML_VERSION}/microsoft.ai.directml.${DIRECTML_VERSION}.nupkg
            URL_HASH SHA256=${DIRECTML_SHA256}
            DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
        FetchContent_MakeAvailable(directml)

        # Header-only Protobuf reader/writer for the in-memory RoFormer graphs.
        FetchContent_Declare(protozero
            URL https://codeload.github.com/mapbox/protozero/tar.gz/refs/tags/v1.8.2
            URL_HASH SHA256=68d1df951b4d8397355c8fc9ffed40d9c06282a877fe847403feac6edcee3ef1
            DOWNLOAD_EXTRACT_TIMESTAMP TRUE
            SOURCE_SUBDIR include)
        FetchContent_MakeAvailable(protozero)

        set(ORT_INCLUDE_DIR "${onnxruntime_dml_SOURCE_DIR}/build/native/include")
        set(ORT_LIB "${onnxruntime_dml_SOURCE_DIR}/runtimes/win-x64/native/onnxruntime.lib")
        set(SILVERDAW_ONNXRUNTIME_DLL
            "${onnxruntime_dml_SOURCE_DIR}/runtimes/win-x64/native/onnxruntime.dll"
            CACHE FILEPATH "Path to the bundled onnxruntime.dll" FORCE)
        set(SILVERDAW_DIRECTML_DLL "${directml_SOURCE_DIR}/bin/x64-win/DirectML.dll"
            CACHE FILEPATH "Path to the bundled DirectML.dll" FORCE)
    else()
        # CPU-only build: the official ONNX Runtime win-x64 release archive.
        set(ONNXRUNTIME_VERSION "1.26.0"
            CACHE STRING "ONNX Runtime version to fetch")
        # SHA-256 of onnxruntime-win-x64-${ONNXRUNTIME_VERSION}.zip. Bump alongside
        # ONNXRUNTIME_VERSION; the integrity check makes the fetch reproducible.
        set(ONNXRUNTIME_SHA256
            "6ebe99b5564bf4d029b6e93eac9ff423682b6212eade769e9ca3f685eaf500b4"
            CACHE STRING "SHA-256 of the ONNX Runtime win-x64 release archive")

        FetchContent_Declare(onnxruntime
            URL https://github.com/microsoft/onnxruntime/releases/download/v${ONNXRUNTIME_VERSION}/onnxruntime-win-x64-${ONNXRUNTIME_VERSION}.zip
            URL_HASH SHA256=${ONNXRUNTIME_SHA256}
            DOWNLOAD_EXTRACT_TIMESTAMP TRUE)
        # With no CMakeLists.txt, MakeAvailable only extracts the binary archive.
        FetchContent_MakeAvailable(onnxruntime)

        set(ORT_INCLUDE_DIR "${onnxruntime_SOURCE_DIR}/include")
        set(ORT_LIB "${onnxruntime_SOURCE_DIR}/lib/onnxruntime.lib")
        set(SILVERDAW_ONNXRUNTIME_DLL "${onnxruntime_SOURCE_DIR}/lib/onnxruntime.dll"
            CACHE FILEPATH "Path to the bundled onnxruntime.dll" FORCE)
    endif()

    add_library(onnxruntime SHARED IMPORTED GLOBAL)
    set_target_properties(onnxruntime PROPERTIES
        IMPORTED_LOCATION "${SILVERDAW_ONNXRUNTIME_DLL}"
        IMPORTED_IMPLIB   "${ORT_LIB}"
        INTERFACE_INCLUDE_DIRECTORIES "${ORT_INCLUDE_DIR}")
endif()

option(SILVERDAW_BUILD_TESTS "Build backend unit tests" OFF)
option(SILVERDAW_ENABLE_COVERAGE "Instrument backend unit tests for code coverage" OFF)

if(SILVERDAW_ENABLE_COVERAGE AND NOT SILVERDAW_BUILD_TESTS)
    message(FATAL_ERROR "SILVERDAW_ENABLE_COVERAGE requires SILVERDAW_BUILD_TESTS=ON")
endif()

# ─── Generated version header ────────────────────────────────────────────
# Single source of truth for the backend version is the project() VERSION
# above; generate silverdaw::kBackendVersion from it so no source file
# hardcodes the number.
configure_file(
    ${CMAKE_CURRENT_SOURCE_DIR}/src/core/Version.h.in
    ${CMAKE_CURRENT_BINARY_DIR}/generated/Version.h
    @ONLY)

add_library(silverdaw_backend_core STATIC
    # bridge
    src/bridge/BridgeAuth.cpp
    src/bridge/BridgeDispatch.cpp
    src/bridge/BridgeServer.cpp
    src/bridge/CommandHelpers.cpp
    src/bridge/PlayheadEmitter.cpp
    # commands
    src/commands/AudioDeviceCommands.cpp
    src/commands/BeatRepeatCommands.cpp
    src/commands/PluginCommands.cpp
    src/commands/ClipCommands.cpp
    src/commands/LibraryCommands.cpp
    src/commands/FileAnalysisCommands.cpp
    src/commands/MarkerCommands.cpp
    src/commands/MidiDeviceCommands.cpp
    src/commands/MidiPositionCommands.cpp
    src/commands/MixdownCommands.cpp
    src/commands/PeakJobCoordinator.cpp
    src/commands/PreviewCommands.cpp
    src/commands/ProjectCommands.cpp
    src/commands/ProjectImportCommands.cpp
    src/commands/ProjectImportSource.cpp
    src/commands/ProjectFxCommands.cpp
    src/commands/ProjectSettingsCommands.cpp
    src/commands/TempoCorrectionCommands.cpp
    src/commands/ScratchSessionCommands.cpp
    src/commands/ScratchPatternCommands.cpp
    src/commands/ScratchSaveCommands.cpp
    src/commands/RecordingCalibrationCommands.cpp
    src/commands/RecordingCommands.cpp
    src/commands/ScratchPatternReplayCommands.cpp
    src/commands/StemProviderCommands.cpp
    src/commands/StemSeparationCommands.cpp
    src/commands/TrackCommands.cpp
    src/commands/TransitionCommands.cpp
    src/commands/TransportCommands.cpp
    src/commands/UndoCommands.cpp
    src/commands/WaveformCommands.cpp
    # core
    src/core/CrashHandler.cpp
    src/core/LamePath.cpp
    src/core/Log.cpp
    # midi
    src/midi/MidiControllerMapping.cpp
    src/midi/MidiPositionTest.cpp
    src/midi/MidiControllerProfiles.cpp
    src/midi/MidiScratchRouting.cpp
    # scratch
    src/scratch/ScratchProtocol.cpp
    src/scratch/ScratchProtocolPattern.cpp
    src/scratch/ScratchAudioSource.cpp
    src/scratch/ScratchRealismProcessor.cpp
    src/scratch/BackingMonitorSource.cpp
    src/scratch/ScratchBackingPreparation.cpp
    src/scratch/ScratchSourcePreparation.cpp
    src/scratch/ScratchActionRecorder.cpp
    src/scratch/ScratchSessionController.cpp
    src/scratch/ScratchSessionBacking.cpp
    src/scratch/ScratchSessionRecording.cpp
    src/scratch/ScratchSessionMidi.cpp
    src/scratch/ScratchPatternEvaluator.cpp
    src/scratch/ScratchPatternBake.cpp
    # recording
    src/recording/CaptureDevice.cpp
    src/recording/InputCaptureTap.cpp
    src/recording/InputMonitorSource.cpp
    src/recording/RecordingWriter.cpp
    src/recording/RecordingFinalise.cpp
    src/recording/RecordingCleanup.cpp
    src/recording/LatencyCalibration.cpp
    src/recording/LatencyCalibrator.cpp
    src/recording/RecordingSessionController.cpp
    # dsp
    src/dsp/BpmDetector.cpp
    src/dsp/BpmAnalysisHelpers.cpp
    src/dsp/BpmAudioLoader.cpp
    src/dsp/MiniBpmEstimator.cpp
    src/dsp/PercussiveEmphasis.cpp
    src/dsp/LoudnessAnalyzer.cpp
    src/dsp/EnhancerDsp.cpp
    src/dsp/SafetyLimiter.cpp
    src/dsp/SharedFx.cpp
    src/dsp/ToneEq.cpp
    src/dsp/VinylScratchProcessor.cpp
    src/dsp/VocalEnhancer.cpp
    src/dsp/VocalDenoiser.cpp
    src/dsp/VocalDebleeder.cpp
    src/dsp/Dereverberator.cpp
    src/dsp/VocalRestorer.cpp
    src/dsp/DrumEnhancer.cpp
    src/dsp/BassEnhancer.cpp
    src/dsp/OtherEnhancer.cpp
    src/dsp/WarpProcessor.cpp
    src/dsp/Waveform.cpp
    # engine
    src/engine/AudioEngine.cpp
    src/engine/AudioEngineBeatRepeat.cpp
    src/engine/AudioEngineAudibility.cpp
    src/engine/AudioEngineDevice.cpp
    src/engine/DeviceCallbackGuard.cpp
    src/engine/ScratchCuePlayer.cpp
    src/engine/ScratchCueOutput.cpp
    src/engine/AudioEngineCue.cpp
    src/engine/AudioEngineTransport.cpp
    src/engine/MasterClockSource.cpp
    src/engine/AudioEngineMix.cpp
    src/engine/AudioEngineClipEdit.cpp
    src/engine/AudioEngineClips.cpp
    src/engine/AudioEnginePreview.cpp
    src/engine/AudioEnginePlugins.cpp
    src/engine/TrackPluginRestore.cpp
    src/engine/AudioEngineScratch.cpp
    src/engine/AudioEnginePatternReplay.cpp
    src/engine/BusGraph.cpp
    src/engine/BusGraphTrackFx.cpp
    src/engine/BusGraphRender.cpp
    src/engine/BeatRepeatProcessor.cpp
    src/engine/BeatRepeatSnapshot.cpp
    src/engine/DecodedCache.cpp
    src/engine/EnginePlaybackPath.cpp
    src/engine/OffsetSource.cpp
    src/engine/OffsetSourceWarpRender.cpp
    src/engine/OffsetSourceTailRender.cpp
    # mixdown
    src/mixdown/MixdownBroadcast.cpp
    src/mixdown/MixdownEngine.cpp
    src/mixdown/MixdownExport.cpp
    src/mixdown/Mp3Export.cpp
    src/mixdown/MixdownGraph.cpp
    src/mixdown/MixdownNormalize.cpp
    src/mixdown/MixdownRender.cpp
    src/mixdown/TrackExport.cpp
    src/mixdown/MixdownRenderPass1.cpp
    src/mixdown/MixdownSnapshot.cpp
    # project
    src/project/EditUndoState.cpp
    src/project/LibraryAnalysis.cpp
    src/project/PeaksCache.cpp
    src/project/ProjectFile.cpp
    src/project/ProjectPerformanceTrace.cpp
    src/project/ProjectSession.cpp
    src/project/ProjectState.cpp
    src/project/ProjectStateAutomation.cpp
    src/project/ProjectStateBeatRepeat.cpp
    src/project/ProjectStateTrackPlugins.cpp
    src/project/ProjectStateClips.cpp
    src/project/ProjectStateClipTiming.cpp
    src/project/ProjectStateLibrary.cpp
    src/project/RecordingAttribution.cpp
    src/project/ProjectStateLibraryAnalysis.cpp
    src/project/ProjectStateMarkers.cpp
    src/project/ProjectStateScratchPatterns.cpp
    src/project/ProjectStateProjectFx.cpp
    src/project/ProjectStateSerialization.cpp
    src/project/ProjectStateSettings.cpp
    src/project/ProjectStateTrackBitCrusher.cpp
    src/project/ProjectStateTracks.cpp
    src/project/ProjectTransitions.cpp
    src/project/SampleExport.cpp
    src/project/ValueTreeJson.cpp
    # plugins (VST3 hosting — ADR 0025)
    src/plugins/PluginCatalogue.cpp
    src/plugins/PluginChain.cpp
    src/plugins/PluginEditorWindow.cpp
    src/plugins/PluginScanCoordinator.cpp
    src/plugins/PluginScanJob.cpp
    src/plugins/PluginScanWorker.cpp
    # stems (bridge/job plumbing — ONNX-free, always built)
    src/stems/RoformerPerformance.cpp
    src/stems/PendingStemAudio.cpp
    src/stems/StemAudioFiles.cpp
    src/stems/StemAudioPreparation.cpp
    src/stems/StemBroadcast.cpp
    src/stems/StemGpuFallback.cpp
    src/stems/StemJobWatchdog.cpp
    src/stems/StemProgressCoalescer.cpp
    src/stems/StemProgressPlan.cpp
    src/stems/StemSeparationEngine.cpp
    src/stems/StemVocalCleanup.cpp
    src/stems/MelRoformerSpectral.cpp
    src/stems/BsRoformerSpectral.cpp
    src/stems/StemSeparatorFactory.cpp)

target_compile_definitions(silverdaw_backend_core PUBLIC
    JUCE_ASIO=1
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_USE_WINDOWS_MEDIA_FORMAT=1
    JUCE_USE_MP3AUDIOFORMAT=1
    JUCE_USE_LAME_AUDIO_FORMAT=1
    JUCE_STANDALONE_APPLICATION=1
    # VST3 is the only hosted plugin format (ADR 0025). The remaining host
    # backends are pinned off so their SDKs are never compiled in, rather than
    # left to JUCE's defaults where a module-header change could enable one.
    JUCE_PLUGINHOST_VST3=1
    JUCE_PLUGINHOST_VST=0
    JUCE_PLUGINHOST_AU=0
    JUCE_PLUGINHOST_LV2=0
    JUCE_PLUGINHOST_ARA=0)

target_include_directories(silverdaw_backend_core PUBLIC
    ${CMAKE_CURRENT_BINARY_DIR}/generated
    ${CMAKE_CURRENT_SOURCE_DIR}/src
    ${CMAKE_CURRENT_SOURCE_DIR}/src/bridge
    ${CMAKE_CURRENT_SOURCE_DIR}/src/commands
    ${CMAKE_CURRENT_SOURCE_DIR}/src/core
    ${CMAKE_CURRENT_SOURCE_DIR}/src/dsp
    ${CMAKE_CURRENT_SOURCE_DIR}/src/engine
    ${CMAKE_CURRENT_SOURCE_DIR}/src/mixdown
    ${CMAKE_CURRENT_SOURCE_DIR}/src/plugins
    ${CMAKE_CURRENT_SOURCE_DIR}/src/project
    ${CMAKE_CURRENT_SOURCE_DIR}/src/recording
    ${CMAKE_CURRENT_SOURCE_DIR}/src/stems)

target_link_libraries(silverdaw_backend_core PUBLIC
    juce::juce_core
    juce::juce_events
    juce::juce_data_structures
    juce::juce_audio_basics
    juce::juce_audio_devices
    juce::juce_audio_formats
    juce::juce_audio_processors
    juce::juce_audio_utils
    juce::juce_dsp
    # Plugin editors are native windows owned by this process (ADR 0025), so
    # the GUI module is a direct dependency rather than a transitive one.
    juce::juce_gui_basics
    ixwebsocket
    btrack_local
    minibpm_local
    rubberband_local
    rnnoise_local
    SampleRate::samplerate
    juce::juce_recommended_config_flags
    juce::juce_recommended_warning_flags)

if(SILVERDAW_ENABLE_STEM_SEPARATION)
    target_link_libraries(silverdaw_backend_core PUBLIC onnxruntime)
    target_compile_definitions(silverdaw_backend_core PUBLIC SILVERDAW_STEM_SEPARATION=1)
    if(SILVERDAW_ONNXRUNTIME_DIRECTML)
        target_compile_definitions(silverdaw_backend_core PUBLIC SILVERDAW_ONNXRUNTIME_DIRECTML=1)
        target_link_libraries(silverdaw_backend_core PUBLIC dxgi)
        target_sources(silverdaw_backend_core PRIVATE src/stems/GpuRoformerGraph.cpp src/stems/GpuGraphCache.cpp)
        if(MSVC)
            target_sources(silverdaw_backend_core PRIVATE
                src/stems/WindowsMLRuntime.cpp src/stems/WindowsMLProviders.cpp)
            target_include_directories(silverdaw_backend_core PRIVATE "${winml_sdk_SOURCE_DIR}/include")
            target_compile_definitions(silverdaw_backend_core PUBLIC SILVERDAW_WINDOWS_ML=1)
            target_link_libraries(silverdaw_backend_core PUBLIC runtimeobject onecoreuap d3d12)
        endif()
        set_source_files_properties(src/stems/GpuRoformerGraph.cpp PROPERTIES
            INCLUDE_DIRECTORIES "${protozero_SOURCE_DIR}/include")
    endif()
    # The real ONNX inference is only compiled when stem separation is enabled;
    # the factory falls back to a stub otherwise.
    target_sources(silverdaw_backend_core PRIVATE
        src/stems/InferenceThreads.cpp
        src/stems/StemOnnxProvider.cpp
        src/stems/StemOnnxPreload.cpp
        src/stems/StemOnnxSessions.cpp
        src/stems/OnnxStemSeparator.cpp
        src/stems/MelRoformerVocals.cpp
        src/stems/BsRoformerRhythm.cpp
        src/stems/StemRhythmOverlap.cpp)
endif()

if(SILVERDAW_ENABLE_COVERAGE)
    if(CMAKE_CXX_COMPILER_ID MATCHES "Clang")
        target_compile_options(silverdaw_backend_core PRIVATE
            -O0 -g -fprofile-instr-generate -fcoverage-mapping)
    elseif(CMAKE_CXX_COMPILER_ID STREQUAL "GNU")
        target_compile_options(silverdaw_backend_core PRIVATE
            -O0 -g --coverage)
    elseif(MSVC)
        # MSVC coverage is produced at runtime by OpenCppCoverage (see the
        # SilverdawBackendCoverage target below), which reads the Debug PDBs.
        # No source instrumentation flags are needed here.
    else()
        message(FATAL_ERROR
            "Backend coverage requires Clang, GNU, or MSVC (OpenCppCoverage). "
            "The current compiler is ${CMAKE_CXX_COMPILER_ID}.")
    endif()
endif()

# ─── Target ──────────────────────────────────────────────────────────────
juce_add_console_app(SilverdawBackend
    PRODUCT_NAME "Silverdaw Backend"
    COMPANY_NAME "Silverdaw")

# JUCE generates the Windows VERSIONINFO resource with
# `add_custom_command(OUTPUT ..._resources.rc COMMAND juceaide rcfile Info.txt ...)`
# but declares no DEPENDS on Info.txt, so once the .rc exists it is never
# regenerated. A version bump then leaves the built exe reporting the old
# FileVersion/ProductVersion even though Info.txt and kBackendVersion are
# current. Drop a stale .rc at configure time so the version the exe reports
# always matches project() above.
get_target_property(SILVERDAW_RC_DIR SilverdawBackend JUCE_GENERATED_SOURCES_DIRECTORY)
set(SILVERDAW_RC_FILE "${SILVERDAW_RC_DIR}/SilverdawBackend_resources.rc")
if(EXISTS "${SILVERDAW_RC_FILE}")
    file(READ "${SILVERDAW_RC_FILE}" SILVERDAW_RC_CONTENTS)
    if(NOT SILVERDAW_RC_CONTENTS MATCHES "\"ProductVersion\",[ \t]+\"${PROJECT_VERSION}")
        message(STATUS "Removing stale VERSIONINFO resource so it regenerates as ${PROJECT_VERSION}")
        file(REMOVE "${SILVERDAW_RC_FILE}")
    endif()
endif()

target_sources(SilverdawBackend PRIVATE
    src/core/Main.cpp)

target_link_libraries(SilverdawBackend PRIVATE
    silverdaw_backend_core)

# ─── Windows application icon ────────────────────────────────────────────
# Plugin editor windows are real desktop windows owned by this process, so Windows takes
# their title-bar and taskbar icon from the running executable — JUCE registers its window
# class with `ExtractAssociatedIcon` on the module path. A console app carries no icon
# resource, which is why those windows show the generic executable glyph. Use the plug-badged
# variant of the app icon rather than the app icon itself: an editor's taskbar button sits
# next to the shell app's own, and two identical buttons read as one window opened twice.
# `scripts/Build-InstallerArt.py` derives it from the same source logo, so the two stay in step.
if(WIN32)
    set(SILVERDAW_APP_ICON "${CMAKE_CURRENT_SOURCE_DIR}/../frontend/resources/icons/silverdaw-plugin.ico")
    if(EXISTS "${SILVERDAW_APP_ICON}")
        set(SILVERDAW_ICON_RC "${CMAKE_CURRENT_BINARY_DIR}/SilverdawBackendIcon.rc")
        file(GENERATE OUTPUT "${SILVERDAW_ICON_RC}"
             CONTENT "1 ICON \"${SILVERDAW_APP_ICON}\"\n")
        set_source_files_properties("${SILVERDAW_ICON_RC}" PROPERTIES GENERATED TRUE)
        target_sources(SilverdawBackend PRIVATE "${SILVERDAW_ICON_RC}")
    else()
        message(WARNING "Backend icon not found at ${SILVERDAW_APP_ICON}; "
                        "plugin editor windows will use the default executable icon")
    endif()
endif()

set(SILVERDAW_MIDI_MAPPING_DIR
    "${CMAKE_CURRENT_SOURCE_DIR}/resources/midi-mappings")
target_compile_definitions(silverdaw_backend_core PRIVATE
    SILVERDAW_MIDI_MAPPING_DIR="${SILVERDAW_MIDI_MAPPING_DIR}")
file(GLOB SILVERDAW_MIDI_MAPPING_FILES CONFIGURE_DEPENDS
    "${SILVERDAW_MIDI_MAPPING_DIR}/*.json")
add_custom_target(SilverdawMidiMappings
    COMMAND ${CMAKE_COMMAND} -E rm -rf
        "$<TARGET_FILE_DIR:SilverdawBackend>/midi-mappings"
    COMMAND ${CMAKE_COMMAND} -E copy_directory
        "${SILVERDAW_MIDI_MAPPING_DIR}"
        "$<TARGET_FILE_DIR:SilverdawBackend>/midi-mappings"
    DEPENDS ${SILVERDAW_MIDI_MAPPING_FILES}
    COMMENT "Copying MIDI controller profiles next to backend executable")
add_dependencies(SilverdawBackend SilverdawMidiMappings)

# Resolve ORT on first use. The backend, tests and probes must select the same runtime.
if(SILVERDAW_ENABLE_STEM_SEPARATION AND MSVC)
    target_link_options(silverdaw_backend_core INTERFACE "/DELAYLOAD:onnxruntime.dll")
    target_link_libraries(silverdaw_backend_core INTERFACE delayimp)
endif()

# ─── ONNX Runtime DLL (bundled, MIT) ─────────────────────────────────────
# ONNX Runtime is a shared library. Every executable that invokes it needs the
# pinned runtime beside itself so Windows does not resolve a system-installed version.
if(SILVERDAW_ENABLE_STEM_SEPARATION)
    function(stage_onnx_runtime target)
        set(stage "${target}Runtime")
        add_custom_target(${stage}
            COMMAND ${CMAKE_COMMAND} -E make_directory "$<TARGET_FILE_DIR:${target}>"
            COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${SILVERDAW_ONNXRUNTIME_DLL}"
                "$<TARGET_FILE_DIR:${target}>/onnxruntime.dll"
            COMMENT "Copying onnxruntime.dll next to ${target}")
        add_dependencies(${target} ${stage})
        # The DirectML build's EP depends on DirectML.dll at runtime; ship it too.
        if(SILVERDAW_ONNXRUNTIME_DIRECTML AND SILVERDAW_DIRECTML_DLL)
            add_custom_command(TARGET ${stage} POST_BUILD
                COMMAND ${CMAKE_COMMAND} -E copy_if_different
                    "${SILVERDAW_DIRECTML_DLL}"
                    "$<TARGET_FILE_DIR:${target}>/DirectML.dll"
                COMMENT "Copying DirectML.dll next to ${target}")
            if(MSVC)
                set(winml_bin "${winml_sdk_SOURCE_DIR}/runtimes/win-x64/native")
                set(winml_dest "$<TARGET_FILE_DIR:${target}>/winml")
                add_custom_command(TARGET ${stage} POST_BUILD
                    COMMAND ${CMAKE_COMMAND} -E make_directory "${winml_dest}"
                    COMMAND ${CMAKE_COMMAND} -E copy_if_different
                        "${winml_bin}/Microsoft.Windows.AI.MachineLearning.dll"
                        "${winml_bin}/onnxruntime.dll"
                        "${winml_bin}/DirectML.dll"
                        "${winml_sdk_SOURCE_DIR}/license.txt"
                        "${winml_sdk_SOURCE_DIR}/ThirdPartyNotices.txt"
                        "${winml_dest}"
                    COMMENT "Copying self-contained Windows ML runtime for ${target}")
            endif()
        endif()
    endfunction()

    stage_onnx_runtime(SilverdawBackend)

    # onnxruntime.dll (Microsoft-built) dynamically links the VC++ runtime
    # (MSVCP140 / MSVCP140_1 / VCRUNTIME140 / VCRUNTIME140_1). The backend exe
    # load-time-links onnxruntime.dll, so on a clean machine WITHOUT the VC++
    # redistributable the loader fails with STATUS_DLL_NOT_FOUND (0xC0000135)
    # before main() even runs — the backend never starts and never writes its
    # log. MSIX does not auto-provide the VCLibs framework, so ship the runtime
    # app-local next to the exe; this fixes both the MSIX package and the
    # portable zip. The bundling guard + electron-builder extraResources filter
    # ship whatever lands here, so keep both in sync with this list.
    if(MSVC)
        set(_silverdaw_vc_runtime_dlls
            msvcp140.dll msvcp140_1.dll vcruntime140.dll vcruntime140_1.dll)
        # Derive the redist dir from the compiler location (VCToolsRedistDir is not
        # reliably exported into the CMake environment). cl.exe lives at
        # <VC>/Tools/MSVC/<ver>/bin/Hostx64/x64/cl.exe, so the VC root is 7 levels up;
        # the runtime DLLs ship under <VC>/Redist/MSVC/<ver>/x64/Microsoft.VC*.CRT.
        get_filename_component(_silverdaw_vc_root "${CMAKE_CXX_COMPILER}" DIRECTORY)
        foreach(_i RANGE 1 6)
            get_filename_component(_silverdaw_vc_root "${_silverdaw_vc_root}" DIRECTORY)
        endforeach()
        set(_silverdaw_vc_crt_dir "")
        file(GLOB _silverdaw_vc_crt_dirs "${_silverdaw_vc_root}/Redist/MSVC/*/x64/Microsoft.VC*.CRT")
        if(_silverdaw_vc_crt_dirs)
            list(SORT _silverdaw_vc_crt_dirs)
            list(GET _silverdaw_vc_crt_dirs -1 _silverdaw_vc_crt_dir)
        endif()
        if(_silverdaw_vc_crt_dir STREQUAL "" OR NOT EXISTS "${_silverdaw_vc_crt_dir}/vcruntime140.dll")
            message(WARNING
                "VC++ runtime redist not found under ${_silverdaw_vc_root}/Redist; onnxruntime.dll "
                "may fail to load on machines without the VC++ redistributable installed.")
        else()
            message(STATUS "Bundling VC++ runtime from: ${_silverdaw_vc_crt_dir}")
            foreach(_dll IN LISTS _silverdaw_vc_runtime_dlls)
                add_custom_command(TARGET SilverdawBackend POST_BUILD
                    COMMAND ${CMAKE_COMMAND} -E copy_if_different
                        "${_silverdaw_vc_crt_dir}/${_dll}"
                        "$<TARGET_FILE_DIR:SilverdawBackend>/${_dll}"
                    COMMENT "Copying VC++ runtime ${_dll} next to backend executable")
            endforeach()
        endif()
    endif()
endif()

# ─── LAME MP3 encoder/decoder (required, bundled) ────────────────────────
# LAME is spawned as a child process for two jobs: MP3 *encoding* on export
# and MP3 *decoding* on import (see DecodedCache). It is required, not optional:
# MP3 is the most common source format, and JUCE's reader mis-parses some files badly enough that
# they cannot be played or analysed at all. A build without lame.exe would be
# unable to export MP3 and would silently fall back to that broken reader, so
# fail the configure step instead of shipping a crippled binary.
#
# LAME 4.1 includes the decoder in the executable.
# See third_party/lame/README.md for download links.
set(SILVERDAW_LAME_EXE "${CMAKE_CURRENT_SOURCE_DIR}/third_party/lame/lame.exe"
    CACHE FILEPATH "Path to bundled lame.exe (Windows MP3 encoder/decoder)")
execute_process(COMMAND "${SILVERDAW_LAME_EXE}" --version
    RESULT_VARIABLE _lame_result OUTPUT_VARIABLE _lame_version ERROR_VARIABLE _lame_version
    TIMEOUT 10)
if(NOT _lame_result STREQUAL "0" OR NOT _lame_version MATCHES "^LAME .*version 4\\.1([ \r\n]|$)")
    message(FATAL_ERROR
        "Expected standalone LAME 4.1 at ${SILVERDAW_LAME_EXE}. "
        "Run scripts/Fetch-Lame.ps1 before configuring. "
        "See backend/third_party/lame/README.md.")
endif()
message(STATUS "MP3 encode/decode: LAME 4.1 at ${SILVERDAW_LAME_EXE}")

function(copy_lame_runtime_dependencies target)
    add_custom_command(TARGET ${target} POST_BUILD
        # Drop the obsolete 4.0 sidecar before the release bundling guard runs.
        COMMAND ${CMAKE_COMMAND} -E rm -f "$<TARGET_FILE_DIR:${target}>/libmpg123-0.dll"
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            "${SILVERDAW_LAME_EXE}" "$<TARGET_FILE_DIR:${target}>/lame.exe"
        COMMENT "Copying LAME next to ${target}")
endfunction()
copy_lame_runtime_dependencies(SilverdawBackend)

if(SILVERDAW_BUILD_TESTS)
    enable_testing()

    add_executable(SilverdawBackendTests
        tests/BackendTests.cpp
        tests/ProjectStateTests.cpp
        tests/ProjectStateFxTests.cpp
        tests/ProjectStateTrackPluginTests.cpp
        tests/PersistenceTests.cpp
        tests/ProjectPerformanceTraceTests.cpp
        tests/BufferingPreparationTests.cpp
        tests/ResamplingTests.cpp
        tests/BridgeTests.cpp
        tests/MidiControllerMappingTests.cpp
        tests/MidiScratchTravelTests.cpp
        tests/WarpTests.cpp
        tests/ScratchDspTests.cpp
        tests/BackingMonitorSourceTests.cpp
        tests/ScratchProtocolTests.cpp
        tests/ScratchSessionTests.cpp
        tests/ScratchRecorderTests.cpp
        tests/ScratchPatternPersistenceTests.cpp
        tests/ScratchPatternEvaluatorTests.cpp
        tests/ScratchPatternReplayProjectStateTests.cpp
        tests/PluginCatalogueTests.cpp
        tests/PluginChainTests.cpp
        tests/PluginLatencyTests.cpp
        tests/RecordingTests.cpp
        tests/AudioEngineTests.cpp
        tests/ClipMovePlaybackTests.cpp
        tests/FxDspTests.cpp
        tests/LoudnessTests.cpp
        tests/EnvelopeFadeTests.cpp
        tests/AutomationTests.cpp
        tests/BeatRepeatTests.cpp
        tests/MixdownRenderTests.cpp
        tests/MixdownWindowTests.cpp
        tests/StemSeparationTests.cpp
        tests/StemChunkTests.cpp
        tests/StemGpuTests.cpp
        tests/StemWatchdogTests.cpp
        tests/BpmDetectorTests.cpp
        tests/VocalEnhancerTests.cpp
        tests/VocalDenoiserTests.cpp
        tests/DereverberatorTests.cpp
        tests/VocalRestorerTests.cpp
        tests/DrumEnhancerTests.cpp
        tests/BassEnhancerTests.cpp
        tests/OtherEnhancerTests.cpp
        tests/MelRoformerSpectralTests.cpp
        tests/BsRoformerSpectralTests.cpp
        tests/LibraryCleanupTests.cpp
        tests/DecodedCacheTests.cpp)
    target_link_libraries(SilverdawBackendTests PRIVATE
        silverdaw_backend_core)
    add_dependencies(SilverdawBackendTests SilverdawBackend)
    add_test(NAME "Backend startup rejects invalid bridge tokens"
        COMMAND ${CMAKE_COMMAND}
            -D "BACKEND=$<TARGET_FILE:SilverdawBackend>"
            -P "${CMAKE_CURRENT_SOURCE_DIR}/tests/BackendStartup.cmake")
    copy_lame_runtime_dependencies(SilverdawBackendTests)
    if(SILVERDAW_ENABLE_STEM_SEPARATION)
        stage_onnx_runtime(SilverdawBackendTests)
    endif()

    # Offline BPM/beat accuracy harness (dev tool, not shipped, not a CTest test).
    # Run: SilverdawBpmEval <manifest>  (manifest lines: <path>|<referenceBpm>)
    add_executable(SilverdawBpmEval tools/bpm_eval/BpmEval.cpp)
    target_link_libraries(SilverdawBpmEval PRIVATE silverdaw_backend_core)

    # Offline scratch-DSP quality/performance harness (dev tool, not shipped).
    add_executable(SilverdawScratchDspEval
        tools/scratch_dsp_eval/ScratchDspEval.cpp)
    target_link_libraries(SilverdawScratchDspEval PRIVATE
        silverdaw_backend_core)

    # Phase A capture spike for ADR 0030: measures whether a standalone
    # input-only device disturbs the running playback stream, and reports
    # round-trip latency, relative clock drift and capture failure signals on
    # real hardware (dev tool, not shipped, not a CTest test). Run:
    # SilverdawCaptureProbe [--seconds N] [--input "<name>"] [--type "<type>"]
    #                       [--tone] [--list]
    add_executable(SilverdawCaptureProbe tools/capture_probe/CaptureProbe.cpp)
    target_link_libraries(SilverdawCaptureProbe PRIVATE silverdaw_backend_core)

    # Offline stem-separation quality harness (dev tool, not shipped, not a CTest
    # test). Run: SilverdawStemEval <manifest>
    # (manifest lines: <referenceWav>|<estimateWav>[|label]). Reports SI-SDR / SDR.
    add_executable(SilverdawStemEval tools/stem_eval/StemEval.cpp)
    target_link_libraries(SilverdawStemEval PRIVATE silverdaw_backend_core)

    # Dev probe for the Mel-Band RoFormer vocal pack (needs ONNX + a model file).
    # Run: SilverdawRoformerProbe <core.onnx> <inputWav> <outputVocalWav>
    if(SILVERDAW_ENABLE_STEM_SEPARATION)
        add_executable(SilverdawRoformerProbe tools/roformer_probe/RoformerProbe.cpp)
        target_link_libraries(SilverdawRoformerProbe PRIVATE silverdaw_backend_core)

        # Generic spectrogram-in/out ONNX probe: validates a new separation model
        # on the real linked ONNX Runtime (CPU or DirectML EP) against a saved
        # reference, before any pipeline integration. Run:
        # SilverdawSpecOnnxProbe <model.onnx> <in0.bin> <in1.bin> <ref0.bin> <ref1.bin> [cpu|gpu]
        add_executable(SilverdawSpecOnnxProbe tools/spec_onnx_probe/SpecOnnxProbe.cpp)
        target_link_libraries(SilverdawSpecOnnxProbe PRIVATE silverdaw_backend_core)

        # Dev probe for the 4-stem BS-RoFormer rhythm pack. Run:
        # SilverdawRhythmProbe <core.onnx> <inputWav> <outDrumsWav> <outBassWav>
        add_executable(SilverdawRhythmProbe tools/rhythm_probe/RhythmProbe.cpp)
        target_link_libraries(SilverdawRhythmProbe PRIVATE silverdaw_backend_core)
        # All three probes share the test executable's runtime directory.
        foreach(probe SilverdawRoformerProbe SilverdawSpecOnnxProbe SilverdawRhythmProbe)
            add_dependencies(${probe} SilverdawBackendTestsRuntime)
        endforeach()
    endif()

    if(SILVERDAW_ENABLE_COVERAGE)
        # Write reports to a dedicated, non-hidden folder (backend/build-coverage)
        # rather than inside backend/build, which the VS Code Explorer hides.
        set(SILVERDAW_BACKEND_COVERAGE_DIR ${CMAKE_SOURCE_DIR}/build-coverage)
        if(CMAKE_CXX_COMPILER_ID MATCHES "Clang")
            target_compile_options(SilverdawBackendTests PRIVATE
                -O0 -g -fprofile-instr-generate -fcoverage-mapping)
            target_link_options(SilverdawBackendTests PRIVATE
                -fprofile-instr-generate -fcoverage-mapping)
            find_program(LLVM_PROFDATA_EXE llvm-profdata)
            find_program(LLVM_COV_EXE llvm-cov)
            if(LLVM_PROFDATA_EXE AND LLVM_COV_EXE)
                add_custom_target(SilverdawBackendCoverage
                    COMMAND ${CMAKE_COMMAND} -E make_directory ${SILVERDAW_BACKEND_COVERAGE_DIR}/html
                    COMMAND ${CMAKE_COMMAND} -E env
                        LLVM_PROFILE_FILE=${SILVERDAW_BACKEND_COVERAGE_DIR}/backend.profraw
                        $<TARGET_FILE:SilverdawBackendTests>
                    COMMAND ${LLVM_PROFDATA_EXE} merge -sparse
                        ${SILVERDAW_BACKEND_COVERAGE_DIR}/backend.profraw
                        -o ${SILVERDAW_BACKEND_COVERAGE_DIR}/backend.profdata
                    COMMAND ${LLVM_COV_EXE} report
                        $<TARGET_FILE:SilverdawBackendTests>
                        -instr-profile=${SILVERDAW_BACKEND_COVERAGE_DIR}/backend.profdata
                        "-ignore-filename-regex=.*[/\\\\](_deps|third_party|tests)[/\\\\].*"
                    COMMAND ${LLVM_COV_EXE} show
                        $<TARGET_FILE:SilverdawBackendTests>
                        -instr-profile=${SILVERDAW_BACKEND_COVERAGE_DIR}/backend.profdata
                        -format=html
                        -output-dir=${SILVERDAW_BACKEND_COVERAGE_DIR}/html
                        "-ignore-filename-regex=.*[/\\\\](_deps|third_party|tests)[/\\\\].*"
                    DEPENDS SilverdawBackendTests
                    COMMENT "Running backend tests with LLVM coverage")
            else()
                message(WARNING "llvm-profdata and llvm-cov are required for SilverdawBackendCoverage")
            endif()
        elseif(CMAKE_CXX_COMPILER_ID STREQUAL "GNU")
            target_compile_options(SilverdawBackendTests PRIVATE
                -O0 -g --coverage)
            target_link_options(SilverdawBackendTests PRIVATE
                --coverage)
            find_program(GCOVR_EXE gcovr)
            if(GCOVR_EXE)
                add_custom_target(SilverdawBackendCoverage
                    COMMAND ${CMAKE_COMMAND} -E make_directory ${SILVERDAW_BACKEND_COVERAGE_DIR}
                    COMMAND $<TARGET_FILE:SilverdawBackendTests>
                    COMMAND ${GCOVR_EXE}
                        -r ${CMAKE_CURRENT_SOURCE_DIR}
                        --filter ${CMAKE_CURRENT_SOURCE_DIR}/src
                        --exclude ${CMAKE_CURRENT_SOURCE_DIR}/third_party
                        --exclude ${CMAKE_CURRENT_SOURCE_DIR}/tests
                        --txt
                        --html-details
                        -o ${SILVERDAW_BACKEND_COVERAGE_DIR}/index.html
                    DEPENDS SilverdawBackendTests
                    COMMENT "Running backend tests with gcovr coverage")
            else()
                message(WARNING "gcovr is required for SilverdawBackendCoverage")
            endif()
        elseif(MSVC)
            # MSVC has no built-in source coverage. Use OpenCppCoverage over the
            # already-built Debug binary (needs PDBs) — a runtime tool, so no
            # instrumentation flags are added; the target just runs it.
            find_program(OPENCPPCOVERAGE_EXE OpenCppCoverage
                HINTS "$ENV{ProgramFiles}/OpenCppCoverage"
                      "$ENV{ProgramFiles\(x86\)}/OpenCppCoverage")
            if(OPENCPPCOVERAGE_EXE)
                add_custom_target(SilverdawBackendCoverage
                    COMMAND ${CMAKE_COMMAND}
                        -D "OPENCPPCOVERAGE=${OPENCPPCOVERAGE_EXE}"
                        -D "TEST_EXECUTABLE=$<TARGET_FILE:SilverdawBackendTests>"
                        -D "SOURCE_DIR=${CMAKE_CURRENT_SOURCE_DIR}/src"
                        -D "OUTPUT_DIR=${SILVERDAW_BACKEND_COVERAGE_DIR}"
                        -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/SilverdawRunCoverage.cmake"
                    DEPENDS SilverdawBackendTests
                    USES_TERMINAL
                    COMMENT "Running backend tests with OpenCppCoverage")
            else()
                message(WARNING "OpenCppCoverage is required for SilverdawBackendCoverage on MSVC "
                    "(winget install OpenCppCoverage.OpenCppCoverage)")
            endif()
        endif()
    endif()

    # Register each backend test case as its own CTest test so it shows up
    # individually (VS Code Testing panel, `ctest` output) rather than as one
    # aggregate run. A POST_BUILD step runs the harness with `--list` and
    # regenerates the include file; CTest reads it via TEST_INCLUDE_FILES.
    set(_silverdaw_tests_include "${CMAKE_CURRENT_BINARY_DIR}/SilverdawBackendTests_tests.cmake")

    add_custom_command(TARGET SilverdawBackendTests POST_BUILD
        COMMAND ${CMAKE_COMMAND}
            -D "TEST_EXECUTABLE=$<TARGET_FILE:SilverdawBackendTests>"
            -D "CTEST_FILE=${_silverdaw_tests_include}"
            -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/SilverdawDiscoverTests.cmake"
        BYPRODUCTS "${_silverdaw_tests_include}"
        COMMENT "Discovering backend test cases for CTest"
        VERBATIM)

    # Ensure the include file exists at configure time so CTest doesn't error on
    # a clean build dir before the first build has generated the real list.
    if(NOT EXISTS "${_silverdaw_tests_include}")
        file(WRITE "${_silverdaw_tests_include}"
            "# Regenerated at build time by SilverdawDiscoverTests.cmake\n")
    endif()

    set_property(DIRECTORY APPEND PROPERTY TEST_INCLUDE_FILES "${_silverdaw_tests_include}")
endif()
