import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PX_PER_SECOND } from '@/lib/timeline/constants'
import { useTimelineZoomEditor } from '@/lib/timeline/useTimelineZoomEditor'
import { useUiStore } from '@/stores/uiStore'

async function openEditor(percent: number) {
  setActivePinia(createPinia())
  const ui = useUiStore()
  ui.zoomPxPerSecond = (percent / 100) * DEFAULT_PX_PER_SECOND
  const request = vi.spyOn(ui, 'requestTimelineZoomTo')
  const editor = useTimelineZoomEditor()
  await editor.beginEdit()
  return { editor, request }
}

describe('timeline zoom editor', () => {
  it('preserves an exact fit when Enter confirms the untouched field', async () => {
    const { editor, request } = await openEditor(0.364)
    expect(editor.draftPercent.value).toBe('0.36')
    editor.commitEdit()
    expect(editor.editing.value).toBe(false)
    expect(request).not.toHaveBeenCalled()
  })

  it('requests the entered fractional percentage on Enter', async () => {
    const { editor, request } = await openEditor(100)
    editor.draftPercent.value = '0.36'
    editor.commitEdit()
    expect(request).toHaveBeenCalledExactlyOnceWith(0.0036 * DEFAULT_PX_PER_SECOND)
  })

  it('discards changed text on Escape without a zoom request', async () => {
    const { editor, request } = await openEditor(100)
    editor.draftPercent.value = '0.36'
    editor.cancelEdit()
    expect(editor.editing.value).toBe(false)
    editor.commitEdit() // Removing the focused input can also trigger blur.
    expect(request).not.toHaveBeenCalled()
  })
})
