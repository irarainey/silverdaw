import { computed, watch, type Ref } from 'vue'
import type { SourceBeatGrid } from '@/lib/clip/sourceBeatGrid'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'

/** Sync the active editor's grid only after the project's enabled flag is known. */
export function useClipEditorMetronome(
  isOpen: () => boolean,
  grid: Readonly<Ref<SourceBeatGrid | null>>
) {
  const project = useProjectStore()
  const transport = useTransportStore()
  const ready = (): boolean => transport.bridgeReady && transport.engineRecovery === 'ok'
  const bpm = (): number => grid.value?.bpm ?? 0
  const anchorSec = (): number => (grid.value?.anchorMs ?? 0) / 1000
  const clipMetronomeEnabled = computed(() => project.clipEditorMetronomeEnabled)

  watch(
    [isOpen, ready, bpm, anchorSec],
    ([open, canSend, tempo, anchor], [wasOpen]) => {
      if (!canSend) return
      if (open) project.pushClipEditorMetronomeGrid(tempo, anchor)
      // Other preview users share the voice, but not the editor's click grid.
      else if (wasOpen) project.pushClipEditorMetronomeGrid(0, 0)
    },
    { immediate: true }
  )

  function onToggleClipMetronome(): void {
    if (!isOpen() || !ready()) return
    project.setClipEditorMetronomeEnabled(!clipMetronomeEnabled.value, bpm(), anchorSec())
  }

  return { clipMetronomeEnabled, onToggleClipMetronome }
}
