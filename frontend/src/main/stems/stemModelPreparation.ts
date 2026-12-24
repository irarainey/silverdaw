import { spawn } from 'node:child_process'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { rm } from 'node:fs/promises'
import { getSessionDir, logMain } from '../log'
import type { StemGpuPreference } from '../../shared/bridge-protocol'

const COMPILE_LIMIT_MS = 20 * 60_000
const VERIFY_LIMIT_MS = 30_000
const NEEDS_VERIFICATION = 10
const MAX_STDERR_CHARS = 16 * 1024

export function stemCacheRoot(userData: string): string {
  return join(userData, 'stem-gpu-cache')
}

// The compiler can spend minutes in a driver that ignores cancellation. Never run it in the audio engine.
export class StemModelPreparation {
  private queue = Promise.resolve()
  private readonly pending = new Map<string, Promise<boolean>>()
  private controller = new AbortController()
  private provider?: StemGpuPreference

  constructor(
    private readonly executable: string,
    private readonly root: string,
    private readonly onCompile: () => void
  ) {}

  async prepareInstalled(provider: StemGpuPreference, installed: Promise<string[][]>): Promise<boolean> {
    if (this.provider !== provider) this.stop()
    this.provider = provider
    const { signal } = this.controller
    const graphs = await installed
    if (signal.aborted) return false
    const results = await Promise.all(graphs.flat().map(path => this.prepare(path, provider)))
    return !signal.aborted && results.every(Boolean)
  }

  private prepare(graph: string, provider: StemGpuPreference): Promise<boolean> {
    const existing = this.pending.get(graph)
    if (existing) return existing
    const { signal } = this.controller
    const task = this.queue.then(async () => {
      if (signal.aborted) return false
      const start = performance.now()
      const fields = `prepare model=${basename(graph)} provider=${provider}`
      logMain('INFO ', 'stem-perf', `${fields} outcome=start`)
      let code = await this.run(graph, provider, signal, false)
      if (code === NEEDS_VERIFICATION && !signal.aborted) code = await this.run(graph, provider, signal, true)
      const outcome = signal.aborted ? 'cancelled' : code === 0 ? 'complete' : 'failed'
      logMain(code === 0 ? 'INFO ' : 'WARN ', 'stem-perf',
        `${fields} outcome=${outcome} durationMs=${(performance.now() - start).toFixed(1)}`)
      return !signal.aborted && code === 0
    }).catch((error: unknown) => {
      logMain('WARN ', 'stems', 'Could not prepare GPU model', error)
      return false
    }).finally(() => {
      if (this.pending.get(graph) === task) this.pending.delete(graph)
    })
    this.pending.set(graph, task)
    this.queue = task.then(() => {})
    return task
  }

  stop(): void {
    this.controller.abort()
    this.controller = new AbortController()
    this.pending.clear()
  }

  async remove(fileNames: readonly string[]): Promise<void> {
    this.stop()
    await this.queue
    for (const file of fileNames) {
      await rm(join(this.root, basename(file)), { recursive: true, force: true })
    }
  }

  private run(graph: string, provider: StemGpuPreference, signal: AbortSignal, verify: boolean): Promise<number | null> {
    return new Promise((resolve, reject) => {
      const sessionDir = getSessionDir()
      const child = spawn(this.executable, [verify ? '--verify-stem-model' : '--prepare-stem-model'], {
        cwd: tmpdir(),
        windowsHide: true,
        stdio: ['ignore', 'pipe', sessionDir ? 'pipe' : 'ignore'],
        timeout: verify ? VERIFY_LIMIT_MS : COMPILE_LIMIT_MS,
        env: {
          ...process.env,
          SILVERDAW_LOG_DIR: sessionDir ? join(sessionDir, 'stem-preparation') : '',
          SILVERDAW_STEM_CACHE: this.root,
          SILVERDAW_STEM_GRAPH: graph,
          SILVERDAW_STEM_PROVIDER: provider
        }
      })
      let output = ''
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        if (signal.aborted || output.includes('compiling')) return
        output = output.slice(-16) + chunk
        if (output.includes('compiling')) this.onCompile()
      })
      // MIGraphX can print the cause here before returning only "Failed to call function" to ONNX.
      let stderr = ''
      child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-MAX_STDERR_CHARS)
      })
      const stop = (): void => { child.kill() }
      signal.addEventListener('abort', stop, { once: true })
      child.once('error', reject)
      child.once('close', (code, exitSignal) => {
        signal.removeEventListener('abort', stop)
        if (sessionDir && !signal.aborted && code !== 0 && (verify || code !== NEEDS_VERIFICATION)) {
          const phase = verify ? 'verify' : 'compile'
          logMain('WARN ', 'stem-worker',
            `model=${basename(graph)} provider=${provider} phase=${phase} exit=${code ?? exitSignal} ` +
            `stderr=${stderr.trim().replace(/[\r\n]+/g, ' | ') || '(empty)'}`)
        }
        resolve(code)
      })
    })
  }
}
