import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStemModelManager } from '@/lib/stems/useStemModelManager'
import { send } from '@/lib/bridgeService'

vi.mock('@/lib/bridgeService', () => ({ send: vi.fn(() => true) }))

const downloaded = { installed: true, located: false, presentBytes: 10, totalBytes: 10, fileCount: 1 }
const missing = { ...downloaded, installed: false, presentBytes: 0 }

function stubSilverdaw(overrides: Record<string, unknown> = {}): void {
  vi.stubGlobal('window', {
    silverdaw: {
      prepareStemModels: vi.fn(async () => true),
      getStemGpuStatus: vi.fn(async () => ({ available: true, names: ['Test GPU'] })),
      getStemCacheUsage: vi.fn(async () => ({ vocalPack: 0, rhythmPack: 0, htdemucs: 0 })),
      getVocalPackState: vi.fn(async () => downloaded),
      getRhythmPackState: vi.fn(async () => downloaded),
      getStemModelInfo: vi.fn(async () => ({
        directory: 'C:/models/htdemucs-ft',
        ...missing
      })),
      removeStemModel: vi.fn(async () => ({ ok: true })),
      ensureStemModel: vi.fn(async () => ({ ok: true })),
      cancelStemModelDownload: vi.fn(),
      onStemModelDownloadProgress: vi.fn(() => () => {}),
      locateStemModel: vi.fn(async () => ({ ok: true, directory: 'D:/models' })),
      chooseDirectory: vi.fn(async () => 'D:/models'),
      ...overrides
    }
  })
}

describe('useStemModelManager', () => {
  beforeEach(() => stubSilverdaw())
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('refresh loads GPU status and model info', async () => {
    const mgr = useStemModelManager()
    await mgr.refresh()
    expect(mgr.gpu.value).toEqual({ available: true, names: ['Test GPU'] })
    expect(mgr.models.value.htdemucs?.directory).toBe('C:/models/htdemucs-ft')
    expect(mgr.models.value.htdemucs?.installed).toBe(false)
  })

  it('distinguishes a failed GPU check from no compatible GPU and still loads the models', async () => {
    stubSilverdaw({ getStemGpuStatus: vi.fn().mockRejectedValue(new Error('Unavailable')) })
    const mgr = useStemModelManager()
    await mgr.refresh()
    expect(mgr.gpu.value).toBeNull()
    expect(mgr.gpuError.value).toBe(true)
    expect(mgr.models.value.htdemucs?.installed).toBe(false)
  })

  it('locate validates a chosen directory and refreshes', async () => {
    const mgr = useStemModelManager()
    await mgr.locate('htdemucs')
    expect(window.silverdaw.chooseDirectory).toHaveBeenCalledOnce()
    expect(window.silverdaw.locateStemModel).toHaveBeenCalledWith('D:/models')
    expect(send).toHaveBeenCalledWith('STEM_MODEL_INVALIDATE', { kind: 'htdemucs' })
    expect(window.silverdaw.getStemModelInfo).toHaveBeenCalled()
  })

  it('locate is a no-op when the picker is cancelled', async () => {
    stubSilverdaw({ chooseDirectory: vi.fn(async () => null) })
    const mgr = useStemModelManager()
    await mgr.locate('htdemucs')
    expect(window.silverdaw.locateStemModel).not.toHaveBeenCalled()
  })

  it('refreshes the rows and combined status after removing one download', async () => {
    stubSilverdaw({ getVocalPackState: vi.fn().mockResolvedValueOnce(downloaded).mockResolvedValue(missing) })
    const mgr = useStemModelManager()
    await mgr.refresh()
    expect(mgr.qualityInstalled.value).toBe(true)
    await mgr.remove('vocalPack')
    expect(window.silverdaw.removeStemModel).toHaveBeenCalledWith('vocalPack')
    expect(window.silverdaw.prepareStemModels).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith('STEM_MODEL_INVALIDATE', { kind: 'vocalPack' })
    expect(mgr.models.value.vocalPack?.installed).toBe(false)
    expect(mgr.models.value.rhythmPack?.installed).toBe(true)
    expect(mgr.qualityPartlyInstalled.value).toBe(true)
  })

  it('shows removal failures and leaves the installed model available for retry', async () => {
    stubSilverdaw({ removeStemModel: vi.fn().mockResolvedValue({ ok: false, error: 'File in use' }) })
    const mgr = useStemModelManager()
    await mgr.remove('rhythmPack')
    expect(mgr.error.value).toBe('File in use')
    expect(send).not.toHaveBeenCalled()
    expect(mgr.models.value.rhythmPack?.installed).toBe(true)
    expect(mgr.busy.value).toBe(false)
  })
})
