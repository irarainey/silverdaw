---
license: mit
library_name: onnxruntime
pipeline_tag: audio-to-audio
tags:
  - onnx
  - onnxruntime
  - audio
  - music
  - source-separation
  - stem-separation
  - bs-roformer
  - roformer
  - drums
  - bass
  - musdb18-hq
---

# Silverdaw Rhythm Quality Pack — BS-RoFormer (ONNX)

Two host-STFT ONNX exports of the same **BS-RoFormer** checkpoint.
The smaller export retains the original drums and bass weights and removes
the unused vocals and `other` branches. The original export remains available
for older [Silverdaw](https://github.com/irarainey/silverdaw) versions.
Silverdaw runs the model once per window and reconstructs only the
requested drums and bass outputs. When all four stems
are requested, `other` is the mixture minus vocals, drums and bass; a partial
selection that includes `other` uses the htdemucs `other` model.

The host application computes the STFT, passes it to the model and runs
the inverse STFT on each returned spectrogram it needs. The downloadable
graphs use standard ONNX operators (opset 17). Silverdaw can run them on
the CPU or use a compatible GPU through Windows ML or DirectML.

## Files

| File | Size | Notes |
| --- | --- | --- |
| `bs_roformer_2stem_rhythm_fp16.onnx` | 170,385,471 bytes (162 MiB) | Drums and bass. |
| `bs_roformer_4stem_rhythm_fp16.onnx` | 269,457,840 bytes (257 MiB) | Original four-stem export. |

Both graphs have embedded FP16 weights and need no external `.onnx.data`.

## I/O contract

- **Inputs** — `spec_real`, `spec_imag`, each `float32 [1, 2, 1025, 801]` =
  (batch, audio channel, frequency bin, time frame): the real and imaginary parts
  of `torch.stft(audio, n_fft=2048, hop_length=441, win_length=2048,
  window=hann, center=True, normalized=False)`.
- **Outputs** — `out_spec_real`, `out_spec_imag`, each
  `float32 [1, S, 2, 1025, 801]` = (batch, stem, channel, freq, frame).
  The stem order is `drums, bass` for S = 2 and `drums, bass, other, vocals`
  for S = 4. The DC bin is zeroed in-graph.
- **Window** — traced at a fixed 8 s chunk (`T = 801` frames, 352,800 samples at
  44.1 kHz). The rotary embedding caches by sequence length, so the time axis is
  fixed; callers chunk the audio and overlap-add. Reconstruct each stem with the
  inverse STFT (same parameters) and a windowed overlap-add normalised by an
  accumulated window counter.

## Provenance & license

**License: MIT.** This export combines three MIT-licensed sources:

- **Weights** — © ZFTurbo, from
  [`ZFTurbo/Music-Source-Separation-Training`](https://github.com/ZFTurbo/Music-Source-Separation-Training)
  (the `model_bs_roformer_ep_17_sdr_9.6568` 4-stem checkpoint, config
  `config_bs_roformer_384_8_2_485100`, trained on MUSDB18-HQ; release v1.0.12).
- **Architecture** — *BS-RoFormer* /
  [`lucidrains/BS-RoFormer`](https://github.com/lucidrains/BS-RoFormer) (MIT).
- **Export pipeline** — the host-STFT ONNX wrapper is derived from the MIT
  [`elicwhite/bs-roformer-web`](https://github.com/elicwhite/bs-roformer-web)
  build pipeline.

**Note on training data:** the model was trained on MUSDB18-HQ, whose dataset
terms are research-oriented. Whether dataset terms reach through to the resulting
weights is an unsettled, industry-wide question; this export treats the trained
weights as governed by the trainer's chosen MIT license, the same posture taken
by other openly-distributed separation models (e.g. htdemucs).

## Intended use

Designed for offline (non-real-time) stem separation inside a desktop DAW. It is
not a real-time audio-callback model — run it on a worker/background thread.
