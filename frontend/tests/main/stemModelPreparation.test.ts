import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StemModelPreparation } from '@main/stems/stemModelPreparation'
import { StemGpuStorage } from '@main/stems/stemGpuStorage'
import { BS_ROFORMER_RHYTHM_MANIFEST, RHYTHM_CORE_FILENAME } from '@main/stems/bsRoformerRhythmModel'
import { MEL_BAND_ROFORMER_MANIFEST, ROFORMER_CORE_FILENAME } from '@main/stems/melBandRoformerModel'
import { logMain } from '@main/log'

const spawn = vi.fn()
vi.mock('node:child_process', () => ({ spawn: (...args: unknown[]) => spawn(...args) }))
const getSessionDir = vi.hoisted(() => vi.fn(() => ''))
vi.mock('@main/log', () => ({ getSessionDir, logMain: vi.fn() }))

class Worker extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  kill = vi.fn(() => this.emit('close', null))
}

const graph = `C:\\models\\${ROFORMER_CORE_FILENAME}`
const provider = 'AMDGPUExecutionProvider'
const onCompile = vi.fn()
let preparation: StemModelPreparation

beforeEach(() => {
  spawn.mockReset()
  getSessionDir.mockReset()
  vi.mocked(logMain).mockClear()
  onCompile.mockClear()
  preparation = new StemModelPreparation('backend.exe', new StemGpuStorage('C:\\models', 'C:\\profile'), onCompile)
})

it('removes the temporary rhythm probe without compiling when setup is cancelled', async () => {
  const home = await mkdtemp(join(tmpdir(), 'silverdaw-cancel-restore-'))
  try {
    const legacy = join(home, 'stem-gpu-cache', RHYTHM_CORE_FILENAME)
    await mkdir(legacy, { recursive: true })
    const storage = new StemGpuStorage(join(home, 'models'), home)
    preparation = new StemModelPreparation('backend.exe', storage, onCompile)
    const probe = new Worker()
    spawn.mockReturnValueOnce(probe)
    const result = preparation.prepareInstalled(provider, Promise.resolve([[join(home, RHYTHM_CORE_FILENAME)]]), true)
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
    const options = spawn.mock.calls[0][2]
    expect(options.env.SILVERDAW_STEM_MODEL_DIGEST).toBe(BS_ROFORMER_RHYTHM_MANIFEST.files[0].sha256)
    preparation.stop()
    expect(await result).toBe(false)
    expect(probe.kill).toHaveBeenCalledOnce()
    expect(spawn).toHaveBeenCalledOnce()
    expect(existsSync(options.cwd)).toBe(false)
    expect(existsSync(legacy)).toBe(true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

describe('GPU model preparation', () => {
  it.each([true, false])('checks restored models in isolation and compiles only on a miss: hit=%s', async hit => {
    const home = await mkdtemp(join(tmpdir(), 'silverdaw-restore-'))
    try {
      await mkdir(join(home, 'stem-gpu-cache', ROFORMER_CORE_FILENAME), { recursive: true })
      const storage = new StemGpuStorage(join(home, 'models'), home)
      preparation = new StemModelPreparation('backend.exe', storage, onCompile)
      const probe = new Worker()
      const compile = new Worker()
      spawn.mockReturnValueOnce(probe).mockReturnValueOnce(compile)
      const result = preparation.prepareInstalled(provider, Promise.resolve([[graph]]), true)
      await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
      const options = spawn.mock.calls[0][2]
      expect(spawn.mock.calls[0][1]).toEqual(['--recover-stem-model'])
      expect(options.env.SILVERDAW_STEM_MODEL_DIGEST).toBe(MEL_BAND_ROFORMER_MANIFEST.files.map(f => f.sha256).join(':'))
      expect(existsSync(options.cwd)).toBe(true)
      expect(onCompile).toHaveBeenCalledWith({ phase: 'verify', index: 1, total: 1 })
      probe.emit('close', hit ? 0 : 11)
      if (!hit) {
        await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2))
        expect(spawn.mock.calls[1][1]).toEqual(['--prepare-stem-model'])
        compile.emit('close', 0)
      }
      expect(await result).toBe(true)
      expect(spawn).toHaveBeenCalledTimes(hit ? 1 : 2)
      expect(existsSync(options.cwd)).toBe(false)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('only checks readiness by default and leaves an unprepared GPU untouched', async () => {
    const check = new Worker()
    spawn.mockReturnValueOnce(check)
    const result = preparation.prepareInstalled('auto', Promise.resolve([[graph]]))
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledWith('backend.exe', ['--check-stem-model'], expect.anything()))
    expect(spawn.mock.calls[0][2].env[`SILVERDAW_STEM_CACHE_${ROFORMER_CORE_FILENAME}`])
      .toBe('C:\\models\\mel-band-roformer-vocals\\AMD Cache')
    check.emit('close', 11)
    expect(await result).toBe('setup-required')
    expect(spawn).toHaveBeenCalledOnce()
    expect(onCompile).not.toHaveBeenCalled()
  })

  it('retains the native compiler error preceding a generic ONNX failure in diagnostic logs', async () => {
    getSessionDir.mockReturnValue('C:\\logs\\session')
    const compile = new Worker()
    spawn.mockReturnValueOnce(compile)
    const pending = preparation.prepareInstalled(provider, Promise.resolve([[graph]]), true)
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
    expect(spawn.mock.calls[0][2].stdio[2]).toBe('pipe')
    compile.stderr.write('migraphx_program_compile: Error: kernel ')
    compile.stderr.write('rejected\r\n[fatal] uncaught exception: Failed to call function\n')
    compile.emit('close', 1)
    expect(await pending).toBe(false)
    expect(logMain).toHaveBeenCalledWith('WARN ', 'stem-worker', expect.stringContaining(
      `model=${ROFORMER_CORE_FILENAME} provider=AMDGPUExecutionProvider phase=compile exit=1 ` +
      'stderr=migraphx_program_compile: Error: kernel rejected | [fatal] uncaught exception: Failed to call function'
    ))
  })

  it('shares a compile across scans and requires a fresh worker to verify the cache', async () => {
    getSessionDir.mockReturnValue('C:\\logs\\session')
    const compile = new Worker()
    const verify = new Worker()
    spawn.mockReturnValueOnce(compile).mockReturnValueOnce(verify)
    const first = preparation.prepareInstalled(provider, Promise.resolve([[graph]]), true)
    const second = preparation.prepareInstalled(provider, Promise.resolve([[graph]]), true)
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
    compile.stdout.write('comp')
    compile.stdout.write('iling\n')
    expect(onCompile).toHaveBeenCalledExactlyOnceWith({ phase: 'compile', index: 1, total: 1 })
    compile.stderr.write('non-fatal compiler warning')
    compile.emit('close', 10)
    await vi.waitFor(() => expect(spawn).toHaveBeenLastCalledWith(
      'backend.exe', ['--verify-stem-model'], expect.objectContaining({
        env: expect.objectContaining({
          SILVERDAW_STEM_GRAPH: graph,
          SILVERDAW_STEM_PROVIDER: provider,
          SILVERDAW_LOG_DIR: 'C:\\logs\\session\\stem-preparation'
        })
      })
    ))
    expect(onCompile).toHaveBeenLastCalledWith({ phase: 'verify', index: 1, total: 1 })
    verify.stderr.write('cache load failed')
    verify.emit('close', 1)
    expect(await Promise.all([first, second])).toEqual([false, false])
    expect(logMain).toHaveBeenCalledWith('WARN ', 'stem-worker', expect.stringContaining('phase=verify exit=1 stderr=cache load failed'))
    expect(logMain).not.toHaveBeenCalledWith('WARN ', 'stem-worker', expect.stringContaining('non-fatal'))
  })

  it('kills blocked compilation, drops queued graphs and allows retry', async () => {
    const compile = new Worker()
    const retry = new Worker()
    spawn.mockReturnValueOnce(compile).mockReturnValueOnce(retry)
    const pending = preparation.prepareInstalled(provider, Promise.resolve([[graph, 'C:\\models\\rhythm.onnx']]), true)
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
    expect(spawn.mock.calls[0][2].env.SILVERDAW_LOG_DIR).toBe('')
    expect(spawn.mock.calls[0][2].stdio[2]).toBe('ignore')
    preparation.stop()
    expect(await pending).toBe(false)
    expect(compile.kill).toHaveBeenCalledOnce()
    expect(spawn).toHaveBeenCalledOnce()
    const ready = preparation.prepareInstalled(provider, Promise.resolve([[graph]]), true)
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2))
    retry.emit('close', 0)
    expect(await ready).toBe(true)
    expect(onCompile).not.toHaveBeenCalled()
  })
})
