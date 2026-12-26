import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StemModelPreparation } from '@main/stems/stemModelPreparation'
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

const graph = 'C:\\models\\vocals.onnx'
const provider = 'AMDGPUExecutionProvider'
const onCompile = vi.fn()
let preparation: StemModelPreparation

beforeEach(() => {
  spawn.mockReset()
  getSessionDir.mockReset()
  vi.mocked(logMain).mockClear()
  onCompile.mockClear()
  preparation = new StemModelPreparation('backend.exe', 'C:\\cache', onCompile)
})

describe('GPU model preparation', () => {
  it('retains the native compiler error preceding a generic ONNX failure in diagnostic logs', async () => {
    getSessionDir.mockReturnValue('C:\\logs\\session')
    const compile = new Worker()
    spawn.mockReturnValueOnce(compile)
    const pending = preparation.prepareInstalled(provider, Promise.resolve([[graph]]))
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
    expect(spawn.mock.calls[0][2].stdio[2]).toBe('pipe')
    compile.stderr.write('migraphx_program_compile: Error: kernel ')
    compile.stderr.write('rejected\r\n[fatal] uncaught exception: Failed to call function\n')
    compile.emit('close', 1)
    expect(await pending).toBe(false)
    expect(logMain).toHaveBeenCalledWith('WARN ', 'stem-worker', expect.stringContaining(
      'model=vocals.onnx provider=AMDGPUExecutionProvider phase=compile exit=1 ' +
      'stderr=migraphx_program_compile: Error: kernel rejected | [fatal] uncaught exception: Failed to call function'
    ))
  })

  it('shares a compile across scans and requires a fresh worker to verify the cache', async () => {
    getSessionDir.mockReturnValue('C:\\logs\\session')
    const compile = new Worker()
    const verify = new Worker()
    spawn.mockReturnValueOnce(compile).mockReturnValueOnce(verify)
    const first = preparation.prepareInstalled(provider, Promise.resolve([[graph]]))
    const second = preparation.prepareInstalled(provider, Promise.resolve([[graph]]))
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
    compile.stdout.write('comp')
    compile.stdout.write('iling\n')
    expect(onCompile).toHaveBeenCalledOnce()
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
    const pending = preparation.prepareInstalled(provider, Promise.resolve([[graph, 'C:\\models\\rhythm.onnx']]))
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
    expect(spawn.mock.calls[0][2].env.SILVERDAW_LOG_DIR).toBe('')
    expect(spawn.mock.calls[0][2].stdio[2]).toBe('ignore')
    preparation.stop()
    expect(await pending).toBe(false)
    expect(compile.kill).toHaveBeenCalledOnce()
    expect(spawn).toHaveBeenCalledOnce()
    const ready = preparation.prepareInstalled(provider, Promise.resolve([[graph]]))
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2))
    retry.emit('close', 0)
    expect(await ready).toBe(true)
    expect(onCompile).not.toHaveBeenCalled()
  })
})
