import { decodeAudioToPeaks, type detectMusicalKey } from '@/lib/audioDecode'
import { log } from '@/lib/log'
import { isBackendNativeAudioPath, writePlaybackWav } from '@/lib/audioPlaybackPath'
import { probeAudioFile } from '@/lib/bridgeService'
import { webAudioData } from '@/lib/library/fileTempoRequests'

export interface GeneratedAudioGeometry {
  sampleRate: number
  durationMs: number
  channelCount: number
}

type AudioWaveform = Omit<Awaited<ReturnType<typeof decodeAudioToPeaks>>, 'channels'>
export type AudioImportFile = OpenedAudioFile | {
  filePath: string
  fileName: string
  waveform: AudioWaveform
}

/** Consumes the standalone PCM after any playback transcode has finished. */
export async function detectImportKey(...args: Parameters<typeof detectMusicalKey>): Promise<string | undefined> {
  const worker = new Worker(new URL('./keyDetection.worker.ts', import.meta.url), { type: 'module' })
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Key detection timed out')), 30_000)
      worker.onmessage = ({ data }: MessageEvent<ReturnType<typeof detectMusicalKey>>) => resolve(data)
      worker.onerror = (event) => reject(new Error(event.message))
      worker.postMessage(args, args[0].map((channel) => channel.buffer))
    })
  } finally {
    clearTimeout(timeout)
    worker.terminate()
  }
}

/** Playback path for an import: the source itself when the backend can read it,
 *  otherwise a cached WAV. Falls back to the source if the transcode fails, so a
 *  failed cache write still yields an importable item. */
async function resolvePlaybackPath(
  sourcePath: string,
  decoded: { sampleRate: number; channels: Float32Array[] }
): Promise<string> {
  if (isBackendNativeAudioPath(sourcePath)) return sourcePath
  return (await writePlaybackWav(sourcePath, decoded)) ?? sourcePath
}

export async function prepareAudioImport(
  opened: AudioImportFile,
  generatedAudio?: GeneratedAudioGeometry,
  cachedKey?: string | null
): Promise<{
  decoded: AudioWaveform
  metadata: AudioMetadata | null
  detectedKey: string | undefined
  keyFailed?: boolean
  trueSampleRate: number
  playbackFilePath: string
}> {
  if (generatedAudio || 'waveform' in opened) {
    const decoded = 'waveform' in opened
      ? opened.waveform
      : await decodeAudioToPeaks(opened.data, { includeChannels: false })
    return {
      decoded,
      metadata: null,
      detectedKey: undefined,
      trueSampleRate: generatedAudio?.sampleRate ?? decoded.sampleRate,
      playbackFilePath: opened.filePath
    }
  }

  const nativePlayback = isBackendNativeAudioPath(opened.filePath)
  const [decoded, metadata] = await Promise.all([
    webAudioData(opened.filePath, opened.data).then((data) =>
      decodeAudioToPeaks(data, { includeChannels: cachedKey === undefined || !nativePlayback })),
    window.silverdaw.readAudioMetadata(opened.filePath).catch(() => null)
  ])
  const [probe, playbackFilePath] = await Promise.all([
    probeAudioFile(opened.filePath, { timeoutMs: 5000 }),
    resolvePlaybackPath(opened.filePath, decoded)
  ])
  let keyFailed = false
  const detectedKey = cachedKey !== undefined ? cachedKey ?? undefined
    : await detectImportKey(decoded.channels, decoded.sampleRate).catch((err: unknown) => {
      log.warn('import', `Key detection failed: ${String(err)}`)
      keyFailed = true
      return undefined
    })
  // Web Audio can retain MP3 padding that the engine removes from playback.
  const durationMs = nativePlayback && probe.ok && probe.durationMs > 0 ? probe.durationMs : decoded.durationMs
  return {
    decoded: { ...decoded, durationMs },
    metadata,
    detectedKey,
    keyFailed,
    trueSampleRate: probe.ok ? probe.sampleRate : decoded.sampleRate,
    playbackFilePath
  }
}
