# Stem separation baseline

The latest comparison covers nine Silverdaw 2.0.0 runs on 28 December 2026
with Windows 11 x64 and ONNX Runtime 1.28.3. Each machine finished fastest
with its vendor's Windows ML provider. The table shows one recorded run per
method on each PC, not an average of all tests.
See [Using your GPU](../README.md#using-your-gpu) for setup instructions.

## Machines

| Machine | CPU | Physical / logical cores | Installed RAM | RAM reported by engine | GPU | Driver |
| --- | --- | ---: | ---: | ---: | --- | --- |
| ASUS | Intel Core Ultra 9 285H | 16 / 16 | 32 GB | 32,126 MB | Intel Arc 140T | 32.0.101.9261 |
| HP | AMD Ryzen AI Max+ 395 | 16 / 32 | 64 GB | 48,923 MB | Radeon 8060S | 32.0.31029.5001 |
| Lenovo | Intel Core Ultra 9 275HX | 24 / 24 | 32 GB | 32,190 MB | NVIDIA GeForce RTX 5070 Ti Laptop GPU | 32.0.16.1656 |

The ASUS and HP GPUs use shared memory. The Lenovo also has integrated
Intel graphics, but both GPU runs used the NVIDIA adapter (11,944 MiB
dedicated). The engine reports system RAM visible to Windows, not peak
memory use during separation.

## Four-stem reference runs

Use `backend.log` `[stem-perf] summary` → `totalMs` from job start to ready,
not the session length. This excludes time in the picker and final UI
imports. Pass times are `step operation=separate durationMs` for `vocals`
and `drums`, including model loads within each pass. Totals also include
preparation, any outstanding preload wait and writing.

`renderer.log` `frame-summary` counts visible frame gaps of at least 50 ms.
The counts are per job, not rates. A gap measures app frame delivery, not
a system-wide freeze. Session starts below are UTC.

### Balanced, 28 December 2026

All nine runs used **Balanced**, four stems, preload on, **Full** GPU pace
and no dereverb or cleanup. Each processed 10,512,623 samples at 44.1 kHz
(3:58.38). `main.log` confirmed both models were already downloaded.
Mel-Band RoFormer ran 26 vocal chunks. The two-output BS-RoFormer rhythm
model ran 35 chunks on the vocal-removed input for drums and bass. Other
was the residual. All jobs finished 61/61 chunks and returned four stems
without a logged retry or provider fallback.

| Machine | Method | Session start (UTC) | Vocals (s) | Rhythm (s) | Engine total (m:ss.ss) | Slow frames | Longest frame gap (ms) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| ASUS | Intel OpenVINO | 14:00:42 | 33.82 | 51.10 | 1:28.17 | 1 | 51 |
| ASUS | DirectML | 14:05:01 | 273.71 | 259.79 | 8:54.29 | 452 | 84 |
| ASUS | CPU | 14:15:18 | 372.17 | 545.53 | 15:18.58 | 2,991 | 296 |
| HP | AMD HIP | 14:02:52 | 26.19 | 96.90 | 2:06.43 | 131 | 2,445 |
| HP | DirectML | 14:06:23 | 90.87 | 111.62 | 3:23.15 | 1,459 | 391 |
| HP | CPU | 14:11:28 | 202.98 | 266.00 | 7:50.40 | 2,858 | 85 |
| Lenovo | NVIDIA TensorRT RTX | 14:10:42 | 6.35 | 43.98 | 1:11.02 | 4 | 98 |
| Lenovo | DirectML | 14:14:49 | 36.65 | 54.36 | 1:33.32 | 11 | 101 |
| Lenovo | CPU | 14:18:23 | 391.20 | 539.15 | 15:32.18 | 11 | 156 |

Speedups divide the same machine's CPU or DirectML total by its Windows ML
total, before rounding. Real-time speed divides audio length by engine time.
First stem is the engine's `partialAtMs` for vocals, not just the vocal pass.

| Machine / Windows ML provider | vs CPU | vs DirectML | Real-time speed | First stem (s) |
| --- | ---: | ---: | ---: | ---: |
| ASUS / OpenVINO | 10.42× | 6.06× | 2.70× | 36.45 |
| HP / HIP | 3.72× | 1.61× | 1.89× | 29.09 |
| Lenovo / TensorRT RTX | 13.13× | 1.31× | 3.36× | 26.45 |

TensorRT RTX spent 19.54 s loading the vocal model before the vocal pass
and 19.58 s loading the rhythm model during the rhythm pass. Together
these took 55% of its engine time. OpenVINO and HIP began loading vocals
in the picker, leaving 2.39 s and 2.69 s to wait after Start. Rhythm loading
took 4.53 s and 23.04 s respectively. These are not cold-start comparisons.

The HP had fewer slow frames with HIP than DirectML, but the longest gap
was on HIP during rhythm separation. The renderer timer still ticked 24
times during that 2.45 s gap and recorded no long task. The ASUS CPU run
included visibility changes, so its count excludes hidden intervals.

### Balanced output checks

Each Windows ML provider assigned every node in both graphs to the GPU
(`assignment` reported `otherNodes=0` for both). The HP provider warned
that it preferred MIGraphX, but both passes used the requested HIP profile.

The logged vocal input RMS matched across all nine runs on every chunk.
No tensor log reported NaN or infinity. Across 96 output tensors per run
(26 vocal and 35 per rhythm output), the largest absolute RMS changes
relative to the same machine's CPU chunk were:

| Machine | Windows ML | DirectML |
| --- | ---: | ---: |
| ASUS | 0.143% | 0.039% |
| HP | 0.015% | 0.461% |
| Lenovo | 0.038% | 0.110% |

These are maxima of `100 × |GPU RMS / CPU RMS − 1|` from logged values.
Rhythm inputs can differ after vocal subtraction. The logs contain no WAVs,
so these checks cannot establish waveform agreement or separation quality.

## AMD HIP benchmarks on the Radeon 8060S

With the original four-output rhythm model on a 4:45.48 input,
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
