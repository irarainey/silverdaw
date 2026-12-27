// Both BS-RoFormer exports share the same drums and bass weights.
//
// Weights are an MIT-licensed export of ZFTurbo's 4-stem BS-RoFormer checkpoint
// (`Music-Source-Separation-Training` v1.0.12, trained on MUSDB18-HQ; repo
// licence MIT, architecture lucidrains/BS-RoFormer MIT). The PyTorch graph's
// torch.stft/istft are stripped out so the ONNX core consumes a precomputed
// STFT and returns the masked per-stem spectrogram (the host runs the STFT/iSTFT
// in BsRoformerSpectral). Exported at an 8 s window (T=801, hop 441) — the
// largest chunk that stays within a modest GPU's VRAM — and fp16-quantised.
// Downloaded on first use and integrity-checked by SHA-256.
//
// Published at `huggingface.co/silverdaw/bs-roformer-rhythm-onnx` (public, MIT).
// The SHA-256 and size below are of the actual exported file, so a manually
// placed copy is detected as installed without a download, and the in-app
// download verifies integrity against them. The export recipe that produces
// this file lives at `backend/tools/roformer_export`.

import type { ModelManifest } from './htdemucsModel'

const REPO = 'silverdaw/bs-roformer-rhythm-onnx'
const REVISION = 'main'

function rhythmManifest(fileName: string, sizeBytes: number, sha256: string): ModelManifest {
  const url = `https://huggingface.co/${REPO}/resolve/${REVISION}/${fileName}`
  return {
    id: 'bs-roformer-rhythm',
    displayName: 'Rhythm Quality Pack (BS-RoFormer)',
    repo: REPO,
    revision: REVISION,
    license: 'MIT',
    stems: ['drums', 'bass'],
    files: [{ stem: 'drums', fileName, url, sha256, sizeBytes }],
    totalBytes: sizeBytes
  }
}

export const ORIGINAL_RHYTHM = rhythmManifest(
  'bs_roformer_4stem_rhythm_fp16.onnx',
  269457840,
  '4bac38e42c085b5d69964e2b7ff161318a1315122c10b025c718b20e94d85d6b'
)

export const BS_ROFORMER_RHYTHM_MANIFEST = rhythmManifest(
  'bs_roformer_2stem_rhythm_fp16.onnx',
  170385471,
  '3520c3ed27174bfdc63f527cb15d0a9cd9b881a1ed38bbaddc2620ddfa24f98d'
)
