import { computed, nextTick, ref } from 'vue'
import { useUiStore } from '@/stores/uiStore'
import { DEFAULT_PX_PER_SECOND, MAX_PX_PER_SECOND, MIN_PX_PER_SECOND } from './constants'

export function useTimelineZoomEditor() {
  const ui = useUiStore()
  const zoomPercent = computed(() => (ui.zoomPxPerSecond / DEFAULT_PX_PER_SECOND) * 100)
  const editing = ref(false)
  const draftPercent = ref('')
  const inputEl = ref<HTMLInputElement | null>(null)
  let initialText = ''

  async function beginEdit(): Promise<void> {
    initialText = String(Math.round(zoomPercent.value * 100) / 100)
    draftPercent.value = initialText
    editing.value = true
    await nextTick()
    inputEl.value?.focus()
    inputEl.value?.select()
  }

  function commitEdit(): void {
    if (!editing.value) return
    editing.value = false
    // A fitted zoom can be more precise than the text the user confirmed.
    if (draftPercent.value === initialText) return
    const parsed = Number.parseFloat(draftPercent.value)
    if (!Number.isFinite(parsed) || parsed <= 0) return
    const requested = (parsed / 100) * DEFAULT_PX_PER_SECOND
    const clamped = Math.min(MAX_PX_PER_SECOND, Math.max(MIN_PX_PER_SECOND, requested))
    ui.requestTimelineZoomTo(clamped)
  }

  function cancelEdit(): void {
    editing.value = false
  }

  return { zoomPercent, editing, draftPercent, inputEl, beginEdit, commitEdit, cancelEdit }
}
