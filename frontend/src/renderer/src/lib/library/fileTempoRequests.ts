import { FileAnalyseSchema, isAiffSource, type DetectedTempo, type FileAnalyse, type FileAnalysed } from '@shared/bridge-protocol'
import { send } from '@/lib/bridgeService'

const pending = new Map<string, (response: FileAnalysed) => void>()

export function finishFileTempo(response: FileAnalysed): void {
  pending.get(response.requestId)?.(response)
}

export function failFileTempoRequests(): void {
  for (const [requestId, finish] of pending) {
    finish({ requestId, ok: false, error: 'The audio engine disconnected.' })
  }
}

function requestAnalysis(input: FileAnalyse): Promise<Extract<FileAnalysed, { ok: true }>> {
  return new Promise((resolve, reject) => {
    const request = FileAnalyseSchema.parse(input)
    const { requestId } = request
    const fail = (error: string) => finishFileTempo({ requestId, ok: false, error })
    // Allow for the backend's two-minute detection limit plus decoding and queue time.
    const timer = setTimeout(() => fail('Audio analysis timed out.'), 240_000)
    pending.set(requestId, (response) => {
      clearTimeout(timer)
      pending.delete(requestId)
      if (response.ok) resolve(response)
      else reject(new Error(response.error))
    })
    if (!send('FILE_ANALYSE', request)) fail('The audio engine is unavailable.')
  })
}

export async function requestFileTempo(requestId: string): Promise<DetectedTempo> {
  const response = await requestAnalysis({ requestId })
  if (!('tempo' in response)) throw new Error('Missing tempo result.')
  return response.tempo
}

/** Chromium cannot decode AIFF. Only the request ID crosses the bridge. */
export async function webAudioData(path: string, data?: ArrayBuffer): Promise<ArrayBuffer> {
  if (!isAiffSource(path)) {
    const bytes = data ?? (await window.silverdaw.readAudioFile(path))?.data
    if (!bytes) throw new Error('Could not read this file.')
    return bytes
  }
  const requestId = await window.silverdaw.prepareAiff(path)
  const response = await requestAnalysis({ requestId, decodeAiff: true })
  if (!('decoded' in response)) throw new Error('Missing AIFF decode result.')
  return window.silverdaw.takeAiff(requestId)
}
