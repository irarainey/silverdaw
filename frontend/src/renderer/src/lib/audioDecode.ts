// Renderer-side audio decoding and fixed-rate peak generation for waveform drawing.

export const PEAKS_PER_SECOND = 500

export function effectivePeaksPerSecond(sampleRate: number, requestedPeaksPerSecond: number): number {
  if (sampleRate <= 0 || requestedPeaksPerSecond <= 0) return requestedPeaksPerSecond
  const samplesPerPeak = Math.max(1, Math.floor(sampleRate / requestedPeaksPerSecond))
  return sampleRate / samplesPerPeak
}

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88] as const
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17] as const
const KEY_MIN_CONFIDENCE_GAP = 0.002
const KEY_WINDOW_SIZE = 4096
const KEY_SECONDS = 120

let audioContext: AudioContext | null = null
function getAudioContext(): AudioContext {
  if (!audioContext) audioContext = new AudioContext()
  return audioContext
}

/** Options for {@link decodeAudioToPeaks}. */
export interface DecodeAudioToPeaksOptions {
  /**
   * Whether to return a standalone copy of the decoded PCM.
   *
   * True (the default) for the import path, which transfers the PCM onward.
   * False for callers that only want geometry + peaks: the copy is a full second
   * duplicate of the decoded audio (~100 MB for a 4-minute stereo 48 kHz file),
   * and allocating it only to discard it stalls the main thread on GC.
   */
  includeChannels?: boolean
}

function copyChannels(audioBuffer: AudioBuffer, length = audioBuffer.length): Float32Array[] {
  const channels: Float32Array[] = []
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    const copy = new Float32Array(length)
    audioBuffer.copyFromChannel(copy, c)
    channels.push(copy)
  }
  return channels
}

/** Consume the background read without generating any project waveforms. */
export async function decodeForAnalysis(data: ArrayBuffer, needPlaybackWav: boolean) {
  const buffer = await getAudioContext().decodeAudioData(data)
  const length = needPlaybackWav ? buffer.length : Math.min(buffer.length, buffer.sampleRate * KEY_SECONDS)
  return { sampleRate: buffer.sampleRate, channels: copyChannels(buffer, length) }
}

/** Decode browser-supported audio into waveform peaks and transferable PCM. */
export async function decodeAudioToPeaks(
  data: ArrayBuffer,
  options: DecodeAudioToPeaksOptions = {}
): Promise<{
  durationMs: number
  sampleRate: number
  channelCount: number
  /** Alternating min, max pairs at `PEAKS_PER_SECOND` resolution. */
  peaks: Float32Array
  /** Stereo per-channel min/max peaks; empty for non-stereo sources. */
  channelPeaks: Float32Array[]
  /** Actual peak-pair rate after integer sample buckets are applied. */
  peaksPerSecond: number
  /** Planar PCM, one Float32Array per channel; empty when not requested. */
  channels: Float32Array[]
}> {
  // Clone because `decodeAudioData` consumes its ArrayBuffer.
  const ctx = getAudioContext()
  const audioBuffer = await ctx.decodeAudioData(data.slice(0))

  // Copy AudioBuffer views into standalone arrays for IPC transfer.
  const channels = options.includeChannels === false ? [] : copyChannels(audioBuffer)

  const peaks = computePeaks(audioBuffer, PEAKS_PER_SECOND)
  const channelPeaks = computeChannelPeaks(audioBuffer, PEAKS_PER_SECOND)
  const peaksPerSecond = effectivePeaksPerSecond(audioBuffer.sampleRate, PEAKS_PER_SECOND)

  return {
    durationMs: audioBuffer.duration * 1000,
    sampleRate: audioBuffer.sampleRate,
    channelCount: audioBuffer.numberOfChannels,
    peaks,
    channelPeaks,
    peaksPerSecond,
    channels
  }
}

/** Approximate key estimate for library metadata, not editing constraints. */
export function detectMusicalKey(channels: readonly Float32Array[], sampleRate: number): string | undefined {
  if (channels.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return undefined

  const mono = downmixForKeyDetection(channels, sampleRate)
  if (!mono || mono.samples.length < KEY_WINDOW_SIZE) return undefined

  const chroma = estimateChroma(mono.samples, mono.sampleRate)
  const totalEnergy = chroma.reduce((sum, value) => sum + value, 0)
  if (totalEnergy <= 0) return undefined

  const normalised = chroma.map((value) => value / totalEnergy)
  const candidates: { key: string; score: number }[] = []
  for (let root = 0; root < 12; root++) {
    candidates.push({
      key: `${NOTE_NAMES[root]} major`,
      score: correlation(normalised, rotatedProfile(MAJOR_PROFILE, root))
    })
    candidates.push({
      key: `${NOTE_NAMES[root]} minor`,
      score: correlation(normalised, rotatedProfile(MINOR_PROFILE, root))
    })
  }
  candidates.sort((a, b) => b.score - a.score)
  const best = candidates[0]
  const second = candidates[1]
  if (!best || !second || best.score - second.score < KEY_MIN_CONFIDENCE_GAP) return undefined
  return best.key
}

// Blackman-windowed sinc. The highest analysed note is below 1 kHz, leaving
// room for a transition band before the reduced rate's Nyquist frequency.
function keyLowPass(stride: number): Float64Array {
  if (stride === 1) return Float64Array.of(1)
  const radius = 8 * stride
  const cutoff = 0.25 / stride
  const taps = new Float64Array(2 * radius + 1)
  for (let n = -radius; n <= radius; n++) {
    const phase = Math.PI * n / radius
    const window = 0.42 + 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase)
    taps[n + radius] = window * (n === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n))
  }
  return taps
}

function downmixForKeyDetection(
  channels: readonly Float32Array[],
  sourceSampleRate: number
): { samples: Float32Array; sampleRate: number } | undefined {
  const targetSampleRate = 11025
  const stride = Math.max(1, Math.floor(sourceSampleRate / targetSampleRate))
  const outputSampleRate = sourceSampleRate / stride
  const sourceLength = Math.min(Math.floor(sourceSampleRate * KEY_SECONDS), ...channels.map((channel) => channel.length))
  const taps = keyLowPass(stride)
  const sampleCount = Math.floor((sourceLength - taps.length) / stride) + 1
  if (sampleCount < KEY_WINDOW_SIZE) return undefined
  const mono = new Float32Array(sourceLength)
  let inputEnergy = 0
  for (let i = 0; i < sourceLength; i++) {
    let sum = 0
    for (const channel of channels) sum += channel[i]!
    const sample = sum / channels.length
    mono[i] = sample
    inputEnergy += sample * sample
  }
  const out = new Float32Array(sampleCount)
  let filteredEnergy = 0
  for (let i = 0; i < sampleCount; i++) {
    const sourceIndex = i * stride
    let sum = 0
    for (let t = 0; t < taps.length; t++) sum += mono[sourceIndex + t]! * taps[t]!
    out[i] = sum
    filteredEnergy += sum * sum
  }
  // Normalising stop-band leakage would turn it back into a confident key.
  if (filteredEnergy * stride <= inputEnergy * 1e-6) return undefined
  return { samples: out, sampleRate: outputSampleRate }
}

function estimateChroma(samples: Float32Array, sampleRate: number): number[] {
  const chroma = new Array<number>(12).fill(0)
  const windowed = new Float64Array(KEY_WINDOW_SIZE)
  const hann = Float64Array.from(windowed, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (KEY_WINDOW_SIZE - 1)))
  const startMidi = 36
  const endMidi = 83
  for (let start = 0; start + KEY_WINDOW_SIZE <= samples.length; start += KEY_WINDOW_SIZE) {
    for (let i = 0; i < KEY_WINDOW_SIZE; i++) windowed[i] = samples[start + i]! * hann[i]!
    for (let midi = startMidi; midi <= endMidi; midi++) {
      const freq = 440 * 2 ** ((midi - 69) / 12)
      const magnitude = goertzelMagnitude(windowed, sampleRate, freq)
      const pitchClass = midi % 12
      chroma[pitchClass] = chroma[pitchClass]! + magnitude
    }
  }
  return chroma
}

function goertzelMagnitude(
  samples: Float64Array,
  sampleRate: number,
  frequency: number
): number {
  const omega = (2 * Math.PI * frequency) / sampleRate
  const coeff = 2 * Math.cos(omega)
  let s1 = 0
  let s2 = 0
  for (let i = 0; i < samples.length; i++) {
    const s0 = samples[i]! + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2))
}

function rotatedProfile(profile: readonly number[], root: number): number[] {
  const out = new Array<number>(12)
  for (let i = 0; i < 12; i++) out[(i + root) % 12] = profile[i]!
  return out
}

function correlation(a: readonly number[], b: readonly number[]): number {
  const meanA = a.reduce((sum, value) => sum + value, 0) / a.length
  const meanB = b.reduce((sum, value) => sum + value, 0) / b.length
  let num = 0
  let denA = 0
  let denB = 0
  for (let i = 0; i < a.length; i++) {
    const da = a[i]! - meanA
    const db = b[i]! - meanB
    num += da * db
    denA += da * da
    denB += db * db
  }
  const den = Math.sqrt(denA * denB)
  return den > 0 ? num / den : 0
}

/** Reduce an `AudioBuffer` to mono min/max peak pairs. */
function computePeaks(buffer: AudioBuffer, peaksPerSecond: number): Float32Array {
  const { sampleRate, length, numberOfChannels } = buffer
  const samplesPerPeak = Math.max(1, Math.floor(sampleRate / peaksPerSecond))
  const peakCount = Math.ceil(length / samplesPerPeak)
  const out = new Float32Array(peakCount * 2)

  // Pre-fetch channel data to avoid the per-iteration getChannelData call cost.
  const channels: Float32Array[] = []
  for (let c = 0; c < numberOfChannels; c++) channels.push(buffer.getChannelData(c))

  for (let p = 0; p < peakCount; p++) {
    const start = p * samplesPerPeak
    const end = Math.min(start + samplesPerPeak, length)
    let min = 0
    let max = 0
    for (let i = start; i < end; i++) {
      let sum = 0
      for (let c = 0; c < numberOfChannels; c++) sum += channels[c]![i]!
      const v = sum / numberOfChannels
      if (v < min) min = v
      else if (v > max) max = v
    }
    out[p * 2] = min
    out[p * 2 + 1] = max
  }

  return out
}

/** Compute stereo per-lane min/max peaks; non-stereo buffers use mono peaks only. */
function computeChannelPeaks(buffer: AudioBuffer, peaksPerSecond: number): Float32Array[] {
  const { sampleRate, length, numberOfChannels } = buffer
  if (numberOfChannels !== 2) return []
  const samplesPerPeak = Math.max(1, Math.floor(sampleRate / peaksPerSecond))
  const peakCount = Math.ceil(length / samplesPerPeak)
  const result: Float32Array[] = []

  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c)
    const out = new Float32Array(peakCount * 2)
    for (let p = 0; p < peakCount; p++) {
      const start = p * samplesPerPeak
      const end = Math.min(start + samplesPerPeak, length)
      let min = 0
      let max = 0
      for (let i = start; i < end; i++) {
        const v = data[i]!
        if (v < min) min = v
        else if (v > max) max = v
      }
      out[p * 2] = min
      out[p * 2 + 1] = max
    }
    result.push(out)
  }

  return result
}
