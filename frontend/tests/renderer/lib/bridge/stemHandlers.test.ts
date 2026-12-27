import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stemBridgeHandlers } from '@/lib/bridge/handlers/stemHandlers'
import { validateInbound } from '@/lib/bridge/inboundValidation'
import { stemProviderStatus } from '@/lib/stems/stemProviderStatus'
import { createTracksFromStems, finishPublishedStems } from '@/lib/stems/createStemTracks'
import { log } from '@/lib/log'
import {
  beginStemSeparation,
  clearStemSeparationState,
  dismissStemSeparationFailure,
  snapshotStemSeparationState,
  stemSeparationFailure
} from '@/lib/stemSeparationState'

const { forgetStemJob, pushInfo, pushError } = vi.hoisted(() => ({
  forgetStemJob: vi.fn(),
  pushInfo: vi.fn(),
  pushError: vi.fn()
}))

vi.mock('@/lib/stems/createStemTracks', () => ({
  createTracksFromStems: vi.fn(),
  createTrackFromStem: vi.fn(),
  finishPublishedStems: vi.fn(),
  forgetStemJob
}))
vi.mock('@/stores/notificationsStore', () => ({
  useNotificationsStore: () => ({ pushInfo, pushError })
}))
vi.mock('@/lib/log', () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))

beforeEach(() => {
  vi.clearAllMocks()
  clearStemSeparationState()
})

it('routes only recognised GPU providers to Preferences without changing a separation', () => {
  beginStemSeparation('job', { sourceItemId: 'item', sourceName: 'Song' }, ['vocals'])
  const type = 'STEM_PROVIDER_STATUS'
  const name = 'OpenVINOExecutionProvider'
  const providers = [
    { name, installed: true, version: '2.1' },
    { name: 'NvTensorRtRtxExecutionProvider', installed: false }
  ]
  for (const payload of [{ providers }, {
    providers, preferredProvider: 'NvTensorRtRtxExecutionProvider', preferredAdapterName: 'NVIDIA GPU'
  }, { providers: [
    { name, installed: false, download: 'installing' },
    { name: 'NvTensorRtRtxExecutionProvider', installed: false, download: 'failed' }
  ] },
    { providers: [], preferredProvider: 'directml', preferredAdapterName: 'AMD Radeon' },
    { providers: [...providers, { name: 'amd-hybrid', installed: true }], preferredProvider: 'amd-hybrid' },
    { providers: [], error: 'Check again' }]) {
    const message = validateInbound({ type, payload })
    if (message?.type !== type) throw new Error('Missing provider status')
    stemBridgeHandlers.STEM_PROVIDER_STATUS(message.payload)
    expect(stemProviderStatus.value).toEqual(payload)
  }
  expect(snapshotStemSeparationState()?.jobId).toBe('job')
  expect(validateInbound({ type, payload: { providers: [{ name: 'QNNExecutionProvider', installed: true }] } })).toBeNull()
  expect(validateInbound({ type, payload: { providers, preferredProvider: 'WebGpuExecutionProvider' } })).toBeNull()
  expect(validateInbound({ type, payload: { providers: [{ name: 'WebGpuExecutionProvider', installed: true }] } })).toBeNull()
  expect(validateInbound({ type, payload: { providers: [{ name }] } })).toBeNull()
  expect(validateInbound({ type, payload: { providers: [{ name, installed: true, download: 'installing' }] } })).toBeNull()
  expect(validateInbound({ type, payload: { providers: [providers[0], providers[0]] } })).toBeNull()
})

it.each(['amd-directx', 'AMDGPUExecutionProvider'])('rejects retired method %s in progress and discovery', gpuProvider => {
  const payload = { jobId: 'job', gpuProvider, stage: 'separate', percent: 5 }
  expect(validateInbound({ type: 'STEM_PROGRESS', payload })).toBeNull()
  expect(validateInbound({
    type: 'STEM_PROVIDER_STATUS', payload: { providers: [{ name: gpuProvider, installed: true }] }
  })).toBeNull()
})

it.each(['frame', 'timeout', 'hidden'])('finishes stem imports once (%s)', async (winner) => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { hidden: winner === 'hidden' })
  let paint: FrameRequestCallback | undefined
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    paint = fn
    return 7
  })
  const cancel = vi.fn()
  vi.stubGlobal('cancelAnimationFrame', cancel)
  try {
    beginStemSeparation('job', { sourceItemId: 'item', sourceName: 'Song' }, ['vocals'])
    const ready = stemBridgeHandlers.STEM_READY({ jobId: 'job', sourceName: 'Song', stems: [] })
    expect(snapshotStemSeparationState()?.stage).toBe('write')
    if (winner === 'frame') paint?.(16)
    else if (winner === 'timeout') {
      await vi.advanceTimersByTimeAsync(100)
      expect(cancel).toHaveBeenCalledWith(7)
    } else expect(paint).toBeUndefined()
    await ready
    expect(vi.getTimerCount()).toBe(0)
    expect(createTracksFromStems).toHaveBeenCalledOnce()
    expect(snapshotStemSeparationState()).toBeNull()
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('does not clear a replacement job when the old ready handler resumes', async () => {
  const target = { sourceItemId: 'item-1', sourceName: 'Song' }
  beginStemSeparation('job-old', target, ['vocals'])
  const ready = stemBridgeHandlers.STEM_READY({
    jobId: 'job-old', clipId: 'clip', sourceName: 'Song', stems: []
  })
  clearStemSeparationState()
  beginStemSeparation('job-new', target, ['drums'])
  await ready
  expect(createTracksFromStems).not.toHaveBeenCalled()
  expect(snapshotStemSeparationState()?.jobId).toBe('job-new')
})

describe('stem failure handler', () => {
  it.each(['cancelled', 'inference', 'io'] as const)('releases a %s job and keeps errors visible until dismissed', async (code) => {
    beginStemSeparation('job-1', { sourceItemId: 'item-1', sourceName: 'Song' }, ['vocals'])
    stemBridgeHandlers.STEM_PROGRESS({
      jobId: 'job-1', stage: 'separate', percent: 79, chunks: { completed: 2, total: 3 }
    })

    await stemBridgeHandlers.STEM_FAILED({ jobId: 'job-1', code, error: 'Stopped' })

    expect(finishPublishedStems).toHaveBeenCalledExactlyOnceWith('job-1')
    expect(forgetStemJob).not.toHaveBeenCalled()
    expect(snapshotStemSeparationState()).toBeNull()
    expect(log.info).toHaveBeenCalledWith('stem-perf', expect.stringContaining(
      `summary outcome=${code} job=job-1 stage=separate requested=1 chunks=2/3 percent=79.0 elapsedMs=`
    ))
    expect(pushError).not.toHaveBeenCalled()
    if (code === 'cancelled') {
      expect(pushInfo).toHaveBeenCalledWith('Stem separation cancelled')
      expect(stemSeparationFailure.value).toBeNull()
    } else {
      expect(stemSeparationFailure.value).toBe('Stopped')
      dismissStemSeparationFailure()
      expect(stemSeparationFailure.value).toBeNull()
    }
  })

  it('releases the job even if finalising a published stem fails', async () => {
    beginStemSeparation('job-1', { sourceItemId: 'item-1', sourceName: 'Song' }, ['vocals'])
    vi.mocked(finishPublishedStems).mockRejectedValueOnce(new Error('Import failed'))
    await stemBridgeHandlers.STEM_FAILED({ jobId: 'job-1', code: 'cancelled', error: 'Stopped' })
    expect(forgetStemJob).toHaveBeenCalledWith('job-1')
    expect(pushError).toHaveBeenCalledOnce()
    expect(snapshotStemSeparationState()).toBeNull()
  })

  it('cleans up a stale failure without clearing a newer active job', () => {
    beginStemSeparation('job-new', { sourceItemId: 'item-1', sourceName: 'Song' }, ['vocals'])

    stemBridgeHandlers.STEM_FAILED({
      jobId: 'job-old',
      code: 'io',
      error: 'Access denied'
    })

    expect(forgetStemJob).toHaveBeenCalledExactlyOnceWith('job-old')
    expect(snapshotStemSeparationState()?.jobId).toBe('job-new')
    expect(stemSeparationFailure.value).toBeNull()
    expect(pushInfo).not.toHaveBeenCalled()
    expect(pushError).not.toHaveBeenCalled()
  })
})
