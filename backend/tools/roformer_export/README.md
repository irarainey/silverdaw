# `roformer_export` — Rhythm Quality Pack export recipe

These scripts produce the two BS-RoFormer ONNX files in Silverdaw's
[Rhythm Quality Pack](https://huggingface.co/silverdaw/bs-roformer-rhythm-onnx).
The backend's `BsRoformerRhythm` runner accepts either the smaller drums
and bass model or the original four-stem model.

This is an **offline build tool**, not part of the backend build. It is plain
Python (no CMake wiring) and is run by hand when the model needs to be
re-exported. The large inputs/outputs it consumes and produces (checkpoint,
ONNX, reference tensors, audio) are intentionally **not** committed — only the
recipe lives here.

## What it does

The exporter moves `torch.stft` and `torch.istft` out of the model's
`forward()` method. The C++ host supplies the real and imaginary parts of
the STFT and reconstructs audio from the masked spectrograms. This keeps
the exported graph portable across ONNX Runtime providers. The rotary
embedding caches by sequence length, so the export uses a fixed 8-second
window (`T = 801`).

See the [model card](model-card.md) for tensor shapes and stem order, and
the [developer guide](../../../docs/developer-guide.md#gpu-graph-optimisations)
for the in-memory changes Silverdaw makes for DirectML and OpenVINO.

## Layout

| Path | Purpose |
| --- | --- |
| `export_4stem.py` | Trace the checkpoint to a host-STFT fp32 ONNX and save `reference_t<T>.npz` for parity. |
| `export_2stem.py` | Keep the drums and bass branches of the verified original FP16 graph. |
| `python/wrapper.py` | The host-STFT `nn.Module` wrapper (STFT/iSTFT removed; complex multiply unrolled for ONNX). Shared by the exporter. |
| `python/fp16_weights.py` | Store eligible Conv, ConvTranspose, MatMul and Gemm initializers as fp16 with a cast back to fp32 for computation. Produces the downloadable `*_fp16.onnx`. |
| `python/validate_onnx.py` | Assert ONNX-Runtime (CPU) output matches the PyTorch reference (max abs diff < 1e-3). |
| `full_track_4stem.py` | End-to-end full-track separation + sum-null check; writes per-stem WAVs for auditioning. |
| `python/compare_stems.py` | Generic QA: correlation / RMS-diff / SI-SDR between two stem renders. |
| `config_bs_roformer.yaml` | The 4-stem model config (geometry, band split, instruments). |
| `model-card.md` | The Hugging Face model card for the published pack. |

## Two-stem export

To reproduce the smaller model you only need Python, `onnx` and the exact
published four-stem file. From `backend\tools\roformer_export`, with that
file in `artifacts`, run:

```powershell
python export_2stem.py artifacts\bs_roformer_4stem_rhythm_fp16.onnx `
  artifacts\bs_roformer_2stem_rhythm_fp16.onnx
```

The exporter checks the input SHA-256 and requires a new output path.

## Four-stem prerequisites

1. **MSST checkout** — clone
   [`ZFTurbo/Music-Source-Separation-Training`](https://github.com/ZFTurbo/Music-Source-Separation-Training)
   (release v1.0.12) for the `BSRoformer` class. Either place it as
   `./Music-Source-Separation-Training` beside these scripts, or point the
   `MSST_ROOT` environment variable at your checkout (`wrapper.py` reads it).
2. **Checkpoint** — download the 4-stem `model_bs_roformer_ep_17_sdr_9.6568`
   checkpoint (config `config_bs_roformer_384_8_2_485100`, MUSDB18-HQ) from the
   ZFTurbo release and save it next to `export_4stem.py` as
   `model_bs_roformer_4stem.ckpt`.
3. **Python deps** — the export and parity scripts use `torch`, `onnx`,
   `onnxruntime`, `numpy`, `pyyaml` and `einops`, plus the dependencies of the
   upstream `BSRoformer` class. Auditioning uses `soundfile`; `compare_stems.py`
   also uses `librosa`.
4. **Optional audition inputs** — `full_track_4stem.py` reads both
   `backend/_mix.wav` and `backend/_cs_mix.wav`. Supply 44.1 kHz audio; the
   script does not resample. It writes the stems under `artifacts/` and prints
   the RMS difference between the mixture and their sum.

## Four-stem export

Run from the repository root after preparing the prerequisites above:

```powershell
Set-Location backend\tools\roformer_export

# 1. Trace -> artifacts/bs_roformer_4stem_t801_fp32.onnx + reference_t801.npz
#    (the optional arg is chunk length in samples; default 485100 = 11 s.
#     Silverdaw ships the 8 s / 352800-sample window: T = 801.)
python export_4stem.py 352800

# 2. Store weights as FP16 in a self-contained graph
python python\fp16_weights.py `
  --in-path  artifacts\bs_roformer_4stem_t801_fp32.onnx `
  --out-path artifacts\bs_roformer_4stem_rhythm_fp16.onnx

# 3. Verify bounded parity with the fp32 reference (CPU EP)
python python\validate_onnx.py `
  --onnx artifacts\bs_roformer_4stem_rhythm_fp16.onnx `
  --reference artifacts\reference_t801.npz

# 4. (Optional) audition a full track + sum-null sanity check
python full_track_4stem.py artifacts\bs_roformer_4stem_rhythm_fp16.onnx 352800
```

## Updating the models

Keep both exports available for existing app versions. When replacing
either file, check the new graph against the CPU, DirectML and
OpenVINO paths before updating its size and SHA-256 in both the
[download manifest](../../../frontend/src/main/stems/bsRoformerRhythmModel.ts)
and the [GPU graph loader](../../src/stems/GpuRoformerGraph.cpp).
Update the size and I/O contract in the model card if they change.

## Provenance & license

**License: MIT**, consistent with every input:

- **Weights** — © ZFTurbo
  ([`Music-Source-Separation-Training`](https://github.com/ZFTurbo/Music-Source-Separation-Training),
  MUSDB18-HQ 4-stem checkpoint, v1.0.12).
- **Architecture** — *BS-RoFormer* /
  [`lucidrains/BS-RoFormer`](https://github.com/lucidrains/BS-RoFormer).
- **Host-STFT export approach** — derived from the MIT
  [`elicwhite/bs-roformer-web`](https://github.com/elicwhite/bs-roformer-web)
  build pipeline.

Training-data provenance is an unsettled, industry-wide question; this export
treats the trained weights as governed by the trainer's chosen MIT licence — the
same posture taken by other openly-distributed separation models. See
`THIRD_PARTY_LICENSES.md` at the repository root.
