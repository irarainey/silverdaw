import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join } from 'node:path'
import { FileAnalysisSchema, FileRequestIdSchema, isAiffSource, type FileAnalysis } from '../shared/bridge/fileAnalysis'
import { canonicalisePath, isAllowedAudioPath, isWithinFileBrowserRoot } from './audioPaths'
import { logMain } from './log'
import { transcodeCacheDir } from './transcodeCache'

// Increment when detector changes invalidate previously computed grids or keys.
const DETECTOR_VERSION = 1

export function fileAnalysisDirectory(userData: string): string {
  return join(userData, 'file-analysis')
}

function identity(path: unknown, browserOnly: boolean): string | null {
  if (!isAllowedAudioPath(path) || !isAbsolute(path) || (browserOnly && !isWithinFileBrowserRoot(path))) {
    logMain('WARN ', 'fileAnalysis', 'Rejected audio path outside allowed folders')
    return null
  }
  return createHash('sha256').update(canonicalisePath(path).toLowerCase()).digest('hex')
}

async function stampFor(path: string, id: string): Promise<string | null> {
  const file = await stat(path, { bigint: true })
  return file.isFile() ? `${DETECTOR_VERSION}:${id}:${file.size}:${file.mtimeNs}` : null
}

/** One entry per source, independent of the replaceable folder index. */
export class FileAnalysisCache {
  private readonly aiffRequests = new Map<string, string>()

  constructor(private readonly directory: string) {}

  /** The worker consumes a one-use request from main, never a path from the bridge. */
  async prepare(path: string, playable: string, stamp: string): Promise<string> {
    const id = identity(path, true)
    const transcoded = extname(path).toLowerCase() === '.m4a'
    const allowed = transcoded
      ? dirname(playable) === transcodeCacheDir() && extname(playable) === '.wav' && isAllowedAudioPath(playable)
      : playable === path
    if (!id || !allowed || await stampFor(path, id) !== stamp) throw new Error('File unavailable or changed.')
    const target = await realpath(playable)
    if (target.toLowerCase() !== canonicalisePath(playable).toLowerCase() || !isWithinFileBrowserRoot(path)) {
      throw new Error('The file is outside the selected folder.')
    }
    return this.issueRequest(target, 'request')
  }

  async prepareAiff(path: string): Promise<string> {
    if (!identity(path, false) || !isAiffSource(path)) throw new Error('Invalid AIFF source.')
    const target = await realpath(path)
    if (target.toLowerCase() !== canonicalisePath(path).toLowerCase() || !isAllowedAudioPath(path)) {
      throw new Error('AIFF source is no longer available.')
    }
    return this.issueRequest(canonicalisePath(path), 'decode')
  }

  async takeAiff(requestId: string): Promise<ArrayBuffer> {
    const source = this.aiffRequests.get(FileRequestIdSchema.parse(requestId))
    if (!source) throw new Error('Unknown AIFF decode request.')
    this.aiffRequests.delete(requestId)
    const output = join(this.directory, `${requestId}.wav`)
    try {
      if (!isAllowedAudioPath(source)) throw new Error('AIFF source is no longer available.')
      const data = await readFile(output)
      return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    } finally {
      await rm(output, { force: true })
    }
  }

  private async issueRequest(target: string, kind: 'request' | 'decode'): Promise<string> {
    const requestId = randomUUID().replaceAll('-', '')
    await mkdir(this.directory, { recursive: true })
    const request = join(this.directory, `${requestId}.${kind}`)
    await writeFile(request, target, { flag: 'wx' })
    if (kind === 'decode') this.aiffRequests.set(requestId, target)
    // Normally consumed immediately. A disconnected engine might never receive the ID.
    setTimeout(() => {
      void rm(request, { force: true }).catch((err) => logMain('WARN ', 'fileAnalysis', 'Request cleanup failed:', err))
      if (this.aiffRequests.delete(requestId)) {
        void rm(join(this.directory, `${requestId}.wav`), { force: true })
          .catch((err) => logMain('WARN ', 'fileAnalysis', 'AIFF cleanup failed:', err))
      }
    }, 5 * 60_000).unref()
    return requestId
  }

  async lookup(path: string, mode: 'display' | 'detect' | 'import'): Promise<FileAnalysis | null> {
    const id = identity(path, mode !== 'import')
    if (!id) return null
    let cached: FileAnalysis | undefined
    if (mode !== 'detect') {
      try {
        const raw = await readFile(join(this.directory, `${id}.json`), 'utf8')
        cached = FileAnalysisSchema.parse(JSON.parse(raw))
      } catch (err) {
        if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) {
          logMain('WARN ', 'fileAnalysis', 'Ignoring unreadable analysis:', String(err))
        }
      }
    }
    if (mode === 'display' && !cached) return null
    const stamp = await stampFor(path, id)
    if (!stamp) return null
    if (cached?.stamp !== stamp) return mode === 'display' ? null : { stamp }
    if (mode !== 'display') return cached
    // The browser does not need thousands of beat positions per visible row.
    return { ...cached, tempo: cached.tempo && { ...cached.tempo, beats: [] } }
  }

  async save(path: string, input: unknown, browserOnly: boolean): Promise<boolean> {
    const id = identity(path, browserOnly)
    if (!id) return false
    const result = FileAnalysisSchema.parse(input)
    await mkdir(this.directory, { recursive: true })
    const temp = join(this.directory, `${id}.${randomUUID()}.tmp`)
    try {
      await writeFile(temp, JSON.stringify(result), 'utf8')
      if (result.stamp !== await stampFor(path, id) || !identity(path, browserOnly)) return false
      await rename(temp, join(this.directory, `${id}.json`))
      return true
    } finally {
      await rm(temp, { force: true })
    }
  }
}
