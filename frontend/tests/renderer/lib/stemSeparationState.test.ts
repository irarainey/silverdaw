import { describe, expect, it } from 'vitest'
import {
  beginStemSeparation,
  applyStemProgress,
  clearStemSeparationState,
  markStemSeparationFinalizing,
  setStemImportStatus,
  snapshotStemSeparationState,
  useStemSeparationState
} from '@/lib/stemSeparationState'

describe('stemSeparationState', () => {
  it('starts idle', () => {
    clearStemSeparationState()
    expect(snapshotStemSeparationState()).toBeNull()
    expect(useStemSeparationState().value).toBeNull()
  })

  it('tracks a job from begin through progress', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop', clipId: 'c1' }, ['vocals', 'drums'])
    expect(snapshotStemSeparationState()).toEqual({
      jobId: 'j1',
      startedAt: expect.any(Number),
      target: { sourceItemId: 's1', sourceName: 'Loop', clipId: 'c1' },
      stems: ['vocals', 'drums'],
      status: {},
      percent: 0,
      stage: 'prepare',
      detail: 'check-models'
    })

    applyStemProgress({ jobId: 'j1', clipId: 'c1', stage: 'separate', percent: 40 })
    expect(snapshotStemSeparationState()).toMatchObject({ percent: 40, stage: 'separate' })
    clearStemSeparationState()
  })

  it('carries the per-stem detail label through progress', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop', clipId: 'c1' }, ['drums'])
    applyStemProgress({ jobId: 'j1', clipId: 'c1', stage: 'separate', percent: 30, detail: 'drums' })
    expect(snapshotStemSeparationState()).toMatchObject({ stage: 'separate', detail: 'drums' })
    clearStemSeparationState()
  })

  it('attributes both internal passes to Other when no rhythm tracks are requested', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop' }, ['other'])
    const tick = { jobId: 'j1', percent: 25, chunks: { completed: 1, total: 7 } }
    applyStemProgress({ ...tick, stage: 'separate', detail: 'vocal-removal' })
    expect(snapshotStemSeparationState()).toMatchObject({ detail: 'other-preparation', status: { other: 'processing' } })
    applyStemProgress({ ...tick, stage: 'load-model', detail: 'preload-rhythm' })
    expect(snapshotStemSeparationState()?.detail).toBe('other')
    applyStemProgress({ ...tick, stage: 'separate', detail: 'drums+bass' })
    expect(snapshotStemSeparationState()).toMatchObject({ detail: 'other', status: { other: 'processing' } })
    clearStemSeparationState()
  })

  it('keeps vocal finishing and placement visible during the shared rhythm pass', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop', clipId: 'c1' }, ['vocals', 'drums', 'bass'])
    const tick = { jobId: 'j1', percent: 43, chunks: { completed: 3, total: 7 } }
    applyStemProgress({ ...tick, stage: 'cleanup', detail: 'vocals' })
    applyStemProgress({ ...tick, stage: 'separate', detail: 'drums+bass', vocalCleanupPercent: 35 })
    expect(snapshotStemSeparationState()).toMatchObject({
      chunks: tick.chunks,
      vocalCleanupPercent: 35,
      status: { vocals: 'finishing', drums: 'processing', bass: 'processing' }
    })
    setStemImportStatus('j1', 'vocals', 'placed')
    setStemImportStatus('old', 'vocals', 'retry')
    applyStemProgress({ ...tick, stage: 'cleanup', detail: 'drums', percent: 98 })
    expect(snapshotStemSeparationState()?.status).toEqual({
      vocals: 'placed', drums: 'finishing', bass: 'finishing'
    })
    clearStemSeparationState()
  })

  it.each(['cpu', 'gpu'] as const)('keeps the engine-selected %s through model and chunk updates', (provider) => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop' }, ['vocals'])
    expect(snapshotStemSeparationState()?.provider).toBeUndefined()
    applyStemProgress({ jobId: 'j1', stage: 'prepare', detail: provider, percent: 0 })
    applyStemProgress({ jobId: 'j1', stage: 'prepare', percent: 1 })
    applyStemProgress({ jobId: 'j1', stage: 'separate', detail: 'vocals', percent: 2 })
    applyStemProgress({ jobId: 'old', stage: 'load-model', detail: 'gpu-fallback', percent: 3 })
    expect(snapshotStemSeparationState()?.provider).toBe(provider)
    clearStemSeparationState()
  })

  it('flags an unexpected switch from HIP to DirectML even on rhythm load', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop' }, ['bass'])
    const tick = { jobId: 'j1', percent: 0 }
    applyStemProgress({ ...tick, stage: 'prepare', detail: 'gpu', gpuProvider: 'amd-hip' })
    applyStemProgress({ ...tick, stage: 'load-model', detail: 'bass', gpuProvider: 'directml' })
    expect(snapshotStemSeparationState()).toMatchObject({ gpuProvider: 'directml', providerNotice: 'gpu-switch' })
    clearStemSeparationState()
  })

  it.each(['OpenVINOExecutionProvider', 'NvTensorRtRtxExecutionProvider', 'amd-hip'] as const)(
    'keeps the fallback badge when %s switches to DirectML until a later CPU fallback',
    (gpuProvider) => {
      beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop' }, ['bass'])
      const tick = { jobId: 'j1', percent: 0 }
      applyStemProgress({ ...tick, stage: 'prepare', detail: 'gpu', gpuProvider })
      applyStemProgress({ ...tick, stage: 'load-model' })
      expect(snapshotStemSeparationState()?.gpuProvider).toBe(gpuProvider)
      const retry = { ...tick, stage: 'load-model', detail: 'gpu-retry', gpuProvider: 'directml' } as const
      applyStemProgress(retry)
      expect(snapshotStemSeparationState()).toMatchObject({ gpuProvider: 'directml', providerNotice: 'gpu-switch' })
      applyStemProgress({ ...tick, stage: 'separate', chunks: { completed: 1, total: 5 } })
      expect(snapshotStemSeparationState()?.providerNotice).toBe('gpu-switch')
      applyStemProgress(retry)
      expect(snapshotStemSeparationState()?.providerNotice).toBe('gpu-switch')
      applyStemProgress({ ...tick, stage: 'load-model', detail: 'gpu-fallback' })
      expect(snapshotStemSeparationState()).toMatchObject({ provider: 'cpu', providerNotice: 'cpu-fallback' })
      expect(snapshotStemSeparationState()?.gpuProvider).toBeUndefined()
      clearStemSeparationState()
    }
  )

  it('keeps a same-method GPU retry notice only until the failed chunk completes', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop' }, ['bass'])
    const tick = { jobId: 'j1', percent: 20, chunks: { completed: 1, total: 5 }, gpuProvider: 'directml' as const }
    applyStemProgress({ ...tick, stage: 'prepare', detail: 'gpu' })
    applyStemProgress({ ...tick, stage: 'separate', detail: 'drums+bass' })
    applyStemProgress({ ...tick, stage: 'load-model', detail: 'gpu-retry' })
    expect(snapshotStemSeparationState()?.status).toEqual({ bass: 'processing' })
    applyStemProgress({ ...tick, stage: 'separate', detail: 'drums+bass' })
    expect(snapshotStemSeparationState()?.providerNotice).toBe('gpu-retry')
    applyStemProgress({ ...tick, stage: 'separate', detail: 'drums+bass', percent: 40, chunks: { completed: 2, total: 5 } })
    expect(snapshotStemSeparationState()?.providerNotice).toBeUndefined()
    expect(snapshotStemSeparationState()?.provider).toBe('gpu')
    clearStemSeparationState()
  })

  it('keeps completed vocals and the chunk count when rhythm moves to CPU', () => {
    const jobId = 'retry'
    beginStemSeparation(jobId, { sourceItemId: 's1', sourceName: 'Loop' }, ['vocals', 'drums', 'bass'])
    applyStemProgress({ jobId, stage: 'cleanup', detail: 'vocals', percent: 33.5 })
    applyStemProgress({ jobId, stage: 'separate', detail: 'drums+bass', percent: 33.5, vocalCleanupPercent: 100 })
    setStemImportStatus(jobId, 'vocals', 'placed')
    const retry = { jobId, percent: 33.5, chunks: { completed: 1, total: 3 } }
    applyStemProgress({ ...retry, stage: 'load-model', detail: 'gpu-retry' })
    applyStemProgress({ ...retry, stage: 'load-model', detail: 'gpu-fallback' })
    applyStemProgress({ ...retry, stage: 'separate', detail: 'drums+bass' })
    expect(snapshotStemSeparationState()).toMatchObject({
      provider: 'cpu', providerNotice: 'cpu-fallback', percent: 33.5, chunks: retry.chunks,
      status: { vocals: 'placed', drums: 'processing', bass: 'processing' }
    })
    clearStemSeparationState()
  })

  it('distinguishes an initially unavailable GPU from a retry and clears the notice on a new job', () => {
    const target = { sourceItemId: 's1', sourceName: 'Loop' }
    beginStemSeparation('j1', target, ['vocals'])
    applyStemProgress({ jobId: 'j1', stage: 'prepare', detail: 'gpu-fallback', percent: 0 })
    applyStemProgress({ jobId: 'j1', stage: 'separate', detail: 'vocals', percent: 1 })
    expect(snapshotStemSeparationState()?.providerNotice).toBe('initial')
    expect(snapshotStemSeparationState()?.provider).toBe('cpu')
    clearStemSeparationState()
    beginStemSeparation('j2', target, ['vocals'])
    expect(snapshotStemSeparationState()?.providerNotice).toBeUndefined()
    expect(snapshotStemSeparationState()?.provider).toBeUndefined()
    clearStemSeparationState()
  })

  it('never lets percent go backwards', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop', clipId: 'c1' }, ['vocals'])
    applyStemProgress({ jobId: 'j1', clipId: 'c1', stage: 'separate', percent: 60 })
    applyStemProgress({ jobId: 'j1', clipId: 'c1', stage: 'separate', percent: 25 })
    expect(snapshotStemSeparationState()?.percent).toBe(60)
    clearStemSeparationState()
  })

  it('ignores progress when idle', () => {
    clearStemSeparationState()
    applyStemProgress({ jobId: 'j1', clipId: 'c1', stage: 'separate', percent: 50 })
    expect(snapshotStemSeparationState()).toBeNull()
  })

  it('ignores progress from a stale (different) job', () => {
    beginStemSeparation('j2', { sourceItemId: 's2', sourceName: 'Other' }, ['bass'])
    applyStemProgress({ jobId: 'j1', clipId: 'c1', stage: 'write', percent: 99 })
    expect(snapshotStemSeparationState()).toMatchObject({ jobId: 'j2', percent: 0, stage: 'prepare' })
    clearStemSeparationState()
  })

  it('marks the tracked job finalising at 100% on the write stage', () => {
    beginStemSeparation('j1', { sourceItemId: 's1', sourceName: 'Loop', clipId: 'c1' }, ['vocals'])
    applyStemProgress({ jobId: 'j1', clipId: 'c1', stage: 'separate', percent: 55, detail: 'vocals' })
    markStemSeparationFinalizing('j1')
    expect(snapshotStemSeparationState()).toMatchObject({ percent: 100, stage: 'write' })
    expect(snapshotStemSeparationState()?.detail).toBeUndefined()
    clearStemSeparationState()
  })

  it('does not finalise a stale (different) job', () => {
    beginStemSeparation('j2', { sourceItemId: 's2', sourceName: 'Other' }, ['bass'])
    markStemSeparationFinalizing('j1')
    expect(snapshotStemSeparationState()).toMatchObject({ jobId: 'j2', percent: 0, stage: 'prepare' })
    clearStemSeparationState()
  })
})
