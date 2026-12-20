import { decodeAudioToPeaks, type detectMusicalKey } from '@/lib/audioDecode'
import { log } from '@/lib/log'
import { isBackendNativeAudioPath, writePlaybackWav } from '@/lib/audioPlaybackPath'
import { probeAudioFile } from '@/lib/bridgeService'

export interface GeneratedAudioGeometry {
  sampleRate: number
  durationMs: number
  channelCount: number
}

/** Consumes the standalone PCM after any playback transcode has finished. */
async function detectImportKey(...args: Parameters<typeof detectMusicalKey>): Promise<string | undefined> {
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
  opened: { filePath: string; data: ArrayBuffer },
  generatedAudio?: GeneratedAudioGeometry
): Promise<{
  decoded: Omit<Awaited<ReturnType<typeof decodeAudioToPeaks>>, 'channels'>
  metadata: AudioMetadata | null
  detectedKey: string | undefined
  trueSampleRate: number
  playbackFilePath: string
}> {
  const [decoded, metadata] = await Promise.all([
    decodeAudioToPeaks(opened.data),
    generatedAudio
      ? Promise.resolve(null)
      : window.silverdaw.readAudioMetadata(opened.filePath).catch(() => null)
  ])
  if (generatedAudio) {
    return {
      decoded,
      metadata,
      detectedKey: undefined,
      trueSampleRate: generatedAudio.sampleRate,
      playbackFilePath: opened.filePath
    }
  }

  const [probe, playbackFilePath] = await Promise.all([
    probeAudioFile(opened.filePath, { timeoutMs: 5000 }),
    resolvePlaybackPath(opened.filePath, decoded)
  ])
  const detectedKey = await detectImportKey(decoded.channels, decoded.sampleRate).catch((err: unknown) => {
    log.warn('import', `Key detection failed: ${String(err)}`)
    return undefined
  })
  return {
    decoded,
    metadata,
    detectedKey,
    trueSampleRate: probe.ok ? probe.sampleRate : decoded.sampleRate,
    playbackFilePath
  }
}
