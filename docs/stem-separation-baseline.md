# Stem separation baseline

Recorded 27 December 2026 on Windows 11 x64 with a development build of
Silverdaw 2.0.0 and ONNX Runtime 1.28.3. Results are single runs unless
noted. See [Using your GPU](../README.md#using-your-gpu) for setup instructions.

## Machines

| Machine | CPU | Physical / logical cores | RAM | RAM reported by engine | GPU | Driver |
| --- | --- | ---: | ---: | ---: | --- | --- |
| HP | AMD Ryzen AI Max+ 395 | 16 / 32 | 64 GB | 48,923 MB | Radeon 8060S | 32.0.31029.5001 |
| ASUS | Intel Core Ultra 9 285H | 16 / 16 | 32 GB | 32,126 MB | Intel Arc 140T | 32.0.101.9261 |

Both GPUs use shared memory. RAM is what Windows made available to the
engine, not a claim about the amount physically installed.

## Four-stem reference runs

All runs used **Fast**, all four stems, preload on, **Full** GPU pace,
dereverb and all cleanup options off. The input was 12,589,679 samples at
44.1 kHz (4:45.48). Vocals took 27 chunks. Drums and bass shared one
36-chunk rhythm pass. Other was computed from the residual.

| Machine | Method | Session start (UTC) | Vocals (s) | Rhythm (s) | Engine total (m:ss.ss) | Slow frames | Longest frame gap (ms) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| HP | DirectML | 12:11:59 | 90.41 | 112.04 | 3:23.20 | 1,223 | 360 |
| HP | CPU | 12:16:42 | 195.64 | 267.81 | 7:44.65 | 2 | 54 |
| ASUS | Intel OpenVINO | 12:22:53 | 34.57 | 54.75 | 1:32.37 | 0 | 26 |
| ASUS | DirectML | 12:26:28 | 273.90 | 271.07 | 9:05.98 | 686 | 2,012 |
| ASUS | CPU | 12:54:19 | 393.26 | 503.71 | 14:57.88 | 27 | 63 |

Use `backend.log` `[stem-perf] summary totalMs` from job start to ready,
not the session length. This excludes time in the picker and final UI
imports. Preloading overlapped the picker by different amounts. Pass times
are `step operation=separate durationMs` for `vocals` and `drums`, including
model loads during each pass. Totals also include preparation and writing.
`renderer.log` `frame-summary` measures the app's frame delivery, not a
system-wide freeze. Compare both time and frame gaps on future runs.

## HP output comparison

DirectML and CPU had matching vocal input RMS on all 27 chunks. The table
compares each output tensor's logged RMS with the same CPU chunk using
`100 × (DirectML / CPU − 1)`. These are not waveform differences.

| Tensor | DirectML median change |
| --- | ---: |
| Vocal output | +0.006% |
| Rhythm output 1 | +0.001% |
| Rhythm output 2 | +0.001% |

DirectML stayed within 0.6% of CPU on every output. The rhythm inputs
differ after vocal subtraction. The HP logs did not include the output
WAVs. Before claiming a speed improvement, compare all four WAVs with CPU,
listen to Other and check for provider retries.

In a separate test on one vocal window, DirectML scored 30.50 dB against
CPU. Repeat inference took 3.234 s.

## AMD HIP benchmarks on the Radeon 8060S

With the original four-output rhythm model on the same 4:45.48 input,
the fastest standalone run used the Windows ML
AMD GPU provider's `profile=hip` for vocals and built-in DirectML for rhythm.
It used both existing packs unchanged. Only the Radeon 8060S was tested.

Each row is one fresh Release process, with Fast overlap, no preload and no
cleanup. Times include provider setup, model loading, both RoFormer passes
and residual calculation, but not decoding, file writes or UI work. Compare
within this table, not with the engine totals above. Each rhythm pass used
its own run's vocal subtraction.

| Vocals / rhythm | Vocal pass (s) | Rhythm and residual (s) | Total (m:ss.ss) | Vocals / drums / bass / Other vs CPU (dB) |
| --- | ---: | ---: | ---: | --- |
| CPU / CPU | 208.16 | 282.35 | 8:10.51 | Reference |
| DirectML / DirectML | 92.89 | 113.46 | 3:26.35 | 30.12 / 34.21 / 38.37 / 29.22 |
| HIP / DirectML | 37.49 | 114.09 | 2:31.57 | 65.76 / 67.44 / 72.90 / 65.32 |
| HIP / HIP with modified rhythm graph | 34.23 | 148.24 | 3:02.47 | 65.83 / 67.27 / 71.67 / 65.11 |

Scores use `sdrDb` from `StemMetrics.h` on full stereo float waveforms
before file encoding. Higher means closer to CPU, not better isolation
against ground truth. No run in this table retried or fell back.

With AMD GPU provider 2.2611.67.0, `ORT_AMDGPU_TRACE_ROUTING=1` confirmed
`gfx1151 -> Hip`.

HIP assigned the original vocal graph to the GPU, but the original rhythm
graph failed compilation and assigned all 4,505 nodes to CPU. A separate
ONNX copy removed 32 rotary concatenations with empty outer slices and
replaced 32 attention `Einsum` operations with `MatMul`, transposing the
key for the score product. This changed no weights and encoded no GPU
target. The modified graph matched the original CPU outputs on four
windows. HIP assigned all 4,441 nodes to the GPU, but rhythm setup still
took 58.09 and 59.72 seconds in two separate probe processes.

### Two-output rhythm model

Across four full tracks, standalone runs totalled 19:00 for DirectML,
13:08 for HIP vocals with DirectML rhythm and 13:18 for HIP with the
four-output rhythm graph. Using a two-output rhythm graph reduced the HIP
total to 10:55. These runs used a two-output graph derived from the original
model, not the later published two-output export.

With the published two-output export, a Release app run on a 22-second
stereo excerpt took 43.80 s on **AMD HIP** and 52.21 s on CPU, from Start
to `STEM_READY` (Fast, no preload or cleanup). Both passes routed to HIP:
2,556 vocal nodes and 3,197 rhythm nodes, none assigned elsewhere. Rhythm
graph preparation took 0.15 s and session creation took 23.06 s. The WAVs
scored 70.02 / 72.43 / 71.77 / 65.81 dB against CPU for vocals, drums, bass
and Other respectively. Startup time can dominate short jobs.

## Loading models on stem selection

On the ASUS, a Release build separated all four stems from a 22-second
stereo test signal at 44.1 kHz. The signal used a pulsed chord, not the
music excerpt above. Runs used Fast, Full GPU pace, the published two-output
rhythm model and no cleanup. Each run started a fresh app process.

Intel OpenVINO results are medians of three runs per row. The first two
rows compare the same five seconds in the picker. The last two compare
loading only vocals with loading both models before Start. The app doesn't
delay Start to finish loading. Times end at `STEM_READY`, before UI import.

| Models loaded early | Selection to Start (s) | Start to ready (s) | Selection to ready (s) | Peak backend private memory (MiB) |
| --- | ---: | ---: | ---: | ---: |
| None | 5.00 | 18.41 | 23.41 | 7,275 |
| Automatic, vocals still loading at Start | 5.00 | 14.75 | 19.77 | 7,211 |
| Vocals only | 10.21 | 11.94 | 22.14 | 6,837 |
| Vocals and rhythm | 10.20 | 8.95 | 19.09 | 7,169 |

Both models were ready after about ten seconds. That saved about three
seconds after Start compared with loading vocals alone, but waiting for
both to load saved less than a second overall compared with starting
after five seconds. Memory was sampled every 150 ms. In a separate run,
clearing all selections reduced backend private memory from 6,833 MiB to
1,661 MiB after ten seconds. These figures don't measure GPU memory.

One CPU run took 99.63 s after Start without preloading and another took
97.80 s with both models ready. Peak private memory was about 11.2 GiB
in both cases. The four output WAVs had matching audio hashes across
loading strategies on each provider. These runs didn't measure AMD HIP.
