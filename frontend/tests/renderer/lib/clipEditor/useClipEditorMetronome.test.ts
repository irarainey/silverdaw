import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { send } from '@/lib/bridgeService'
import { useClipEditorMetronome } from '@/lib/clipEditor/useClipEditorMetronome'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'

vi.mock('@/lib/bridgeService', () => ({ send: vi.fn() }))

describe('Clip Editor metronome sync', () => {
  let scope: ReturnType<typeof effectScope>

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    scope = effectScope()
  })

  afterEach(() => scope.stop())

  it('keeps mounted editors silent until opened and clears the shared grid on close', async () => {
    const open = ref(false)
    const grid = ref({ bpm: 120, spacingMs: 500, anchorMs: 250 })
    scope.run(() => useClipEditorMetronome(() => open.value, grid))
    useTransportStore().setBridgeReady(true)
    await nextTick()
    expect(send).not.toHaveBeenCalled()

    open.value = true
    await nextTick()
    expect(send).toHaveBeenCalledWith('PREVIEW_SET_METRONOME', {
      enabled: false, bpm: 120, beatAnchorSec: 0.25
    })
    open.value = false
    await nextTick()
    expect(send).toHaveBeenLastCalledWith('PREVIEW_SET_METRONOME', {
      enabled: false, bpm: 0, beatAnchorSec: 0
    })
  })

  it('sends only the latest grid and restored setting after startup or reconnection', async () => {
    const transport = useTransportStore()
    const project = useProjectStore()
    const grid = ref({ bpm: 120, spacingMs: 500, anchorMs: 0 })
    const editor = scope.run(() => useClipEditorMetronome(() => true, grid))!
    transport.setHandshakeReady(true)
    editor.onToggleClipMetronome()
    grid.value.anchorMs = 125
    await nextTick()
    expect(send).not.toHaveBeenCalled()
    expect(project.clipEditorMetronomeEnabled).toBe(false)

    project.clipEditorMetronomeEnabled = true
    transport.setBridgeReady(true)
    await nextTick()
    expect(send).toHaveBeenCalledExactlyOnceWith('PREVIEW_SET_METRONOME', {
      enabled: true, bpm: 120, beatAnchorSec: 0.125
    })

    transport.setConnected(false)
    transport.setEngineRecovery('recovering')
    await nextTick()
    transport.setBridgeReady(true)
    grid.value.anchorMs = 375
    await nextTick()
    expect(send).toHaveBeenCalledTimes(1)
    transport.setEngineRecovery('ok')
    await nextTick()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith('PREVIEW_SET_METRONOME', {
      enabled: true, bpm: 120, beatAnchorSec: 0.375
    })
  })
})
