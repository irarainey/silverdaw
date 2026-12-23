# ADR 0009 — Stem separation via ONNX Runtime (RoFormer + htdemucs backup)

- **Date:** 2026-06-09 · **Status:** Accepted · **Owner:** @irarainey · **Importance:** `IMPORTANT`

## Decision

The backend runs stem separation locally through **ONNX Runtime**. The
original decision was to use the CPU by default, with optional DirectML
acceleration and automatic CPU fallback. Mel-Band RoFormer separates vocals,
BS-RoFormer separates drums and bass, and htdemucs-ft provides the backup.
The app downloads model weights on demand rather than bundling them.
Model-specific cleanup runs in `dsp/`.

## Why

- ONNX Runtime supports CPU and DirectML without requiring CUDA.
- The chosen models use the MIT licence, compatible with AGPL (ADR 0010).
- On-demand downloads keep the installer small.

## Rejected alternatives

- **Bundling weights** would increase the installer size and tie model
  updates to app releases.
- **Requiring CUDA and Torch** would add runtime dependencies and limit GPU
  acceleration to one vendor.

## Implementation note (2.0.0)

The [stem picker](../developer-guide.md#stem-separation) prompts for missing
models instead of silently switching to the backup. With GPU acceleration
enabled, [automatic selection](../developer-guide.md#stem-gpu-providers)
tries an installed Windows ML provider before DirectML. Changing providers
doesn't change the model.
