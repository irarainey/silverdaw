import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { StemGpuStorage } from './stemGpuStorage'
import { getSessionDir, logMain } from '../log'
import type { StemGpuPreference } from '../../shared/bridge-protocol'
import type { StemPreparationResult, StemSetupProgress } from '../../shared/types'

const COMPILE_LIMIT_MS = 20 * 60_000
const VERIFY_LIMIT_MS = 30_000
const NEEDS_VERIFICATION = 10
const SETUP_REQUIRED = 11
const workerCommand = {
  check: '--check-stem-model',
  recover: '--recover-stem-model',
  compile: '--prepare-stem-model',
  verify: '--verify-stem-model'
} as const
const MAX_STDERR_CHARS = 16 * 1024

// The compiler can spend minutes in a driver that ignores cancellation. Never run it in the audio engine.
export class StemModelPreparation {
  private queue = Promise.resolve()
  private readonly pending = new Map<string, Promise<StemPreparationResult>>()
  private controller = new AbortController()
  private provider?: StemGpuPreference

  constructor(
    private readonly executable: string,
    readonly storage: StemGpuStorage,
    private readonly onProgress: (progress: StemSetupProgress) => void
  ) {}

  async prepareInstalled(provider: StemGpuPreference, installed: Promise<string[][]>,
    allowCompile = false): Promise<StemPreparationResult> {
    if (this.provider !== provider) this.stop()
    this.provider = provider
    const { signal } = this.controller
    const graphs = await installed
    if (signal.aborted) return false
    const paths = graphs.flat()
    const results = await Promise.all(paths.map((path, index) =>
      this.prepare(path, provider, allowCompile, index + 1, paths.length)))
    if (signal.aborted || results.includes(false)) return false
    return results.includes('setup-required') ? 'setup-required' : true
  }

  private prepare(graph: string, provider: StemGpuPreference, allowCompile: boolean,
    index: number, total: number): Promise<StemPreparationResult> {
    const mode = allowCompile ? 'compile' : 'check'
    const key = `${mode}:${graph}`
    const existing = this.pending.get(key)
    if (existing) return existing
    const { signal } = this.controller
    const task = this.queue.then(async (): Promise<StemPreparationResult> => {
      if (signal.aborted) return false
      const start = performance.now()
      const fields = `prepare model=${basename(graph)} provider=${provider}`
      logMain('INFO ', 'stem-perf', `${fields} outcome=start`)
      if (allowCompile && provider === 'AMDGPUExecutionProvider' &&
          await this.recover(graph, provider, signal, index, total)) {
        logMain('INFO ', 'stem-perf', `${fields} outcome=recovered`)
        return true
      }
      if (signal.aborted) return false
      let code = await this.run(graph, provider, signal, mode, () => this.onProgress({ phase: 'compile', index, total }))
      if (!signal.aborted && mode === 'check' && code === SETUP_REQUIRED) {
        logMain('INFO ', 'stem-perf', `${fields} outcome=setup-required`)
        return 'setup-required'
      }
      if (!signal.aborted && allowCompile && code === NEEDS_VERIFICATION) {
        this.onProgress({ phase: 'verify', index, total })
        code = await this.run(graph, provider, signal, 'verify')
      }
      const outcome = signal.aborted ? 'cancelled' : code === 0 ? 'complete' : 'failed'
      logMain(code === 0 ? 'INFO ' : 'WARN ', 'stem-perf',
        `${fields} outcome=${outcome} durationMs=${(performance.now() - start).toFixed(1)}`)
      return !signal.aborted && code === 0
    }).catch((error: unknown) => {
      logMain('WARN ', 'stems', 'Could not prepare GPU model', error)
      return false
    }).finally(() => {
      if (this.pending.get(key) === task) this.pending.delete(key)
    })
    this.pending.set(key, task)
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
    await this.storage.remove(fileNames)
  }

  private async recover(graph: string, provider: StemGpuPreference, signal: AbortSignal,
    index: number, total: number): Promise<boolean> {
    let scratch: string | undefined
    try {
      const digest = await this.storage.legacyModelDigest(basename(graph))
      if (!digest || signal.aborted) return false
      scratch = await mkdtemp(join(tmpdir(), 'silverdaw-amd-'))
      if (signal.aborted) return false
      this.onProgress({ phase: 'verify', index, total })
      return await this.run(graph, provider, signal, 'recover', undefined, { scratch, digest }) === 0
    } catch (error) {
      logMain('WARN ', 'stems', 'Could not verify the previous AMD cache', error)
      return false
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
        .catch(error => logMain('WARN ', 'stems', 'Could not remove temporary AMD verification files', error))
    }
  }

  private run(graph: string, provider: StemGpuPreference, signal: AbortSignal, phase: keyof typeof workerCommand,
    onCompile?: () => void, recovery?: { scratch: string; digest: string }): Promise<number | null> {
    return new Promise((resolve, reject) => {
      const sessionDir = getSessionDir()
      const child = spawn(this.executable, [workerCommand[phase]], {
        cwd: recovery?.scratch ?? tmpdir(),
        windowsHide: true,
        stdio: ['ignore', 'pipe', sessionDir ? 'pipe' : 'ignore'],
        timeout: phase === 'compile' ? COMPILE_LIMIT_MS : VERIFY_LIMIT_MS,
        env: {
          ...process.env,
          SILVERDAW_LOG_DIR: sessionDir ? join(sessionDir, 'stem-preparation') : '',
          ...this.storage.environment,
          ...(recovery && { SILVERDAW_STEM_MODEL_DIGEST: recovery.digest }),
          SILVERDAW_STEM_GRAPH: graph,
          SILVERDAW_STEM_PROVIDER: provider
        }
      })
      let output = ''
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        if (phase !== 'compile' || signal.aborted || output.includes('compiling')) return
        output = output.slice(-16) + chunk
        if (output.includes('compiling')) onCompile?.()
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
        const expected = code === 0 || ((phase === 'check' || phase === 'recover') && code === SETUP_REQUIRED) ||
          (phase === 'compile' && code === NEEDS_VERIFICATION)
        if (sessionDir && !signal.aborted && !expected) {
          logMain('WARN ', 'stem-worker',
            `model=${basename(graph)} provider=${provider} phase=${phase} exit=${code ?? exitSignal} ` +
            `stderr=${stderr.trim().replace(/[\r\n]+/g, ' | ') || '(empty)'}`)
        }
        resolve(code)
      })
    })
  }
}
