import { watch } from 'vue'
import type { MidiControlPayload } from '@shared/bridge-protocol'
import {
  handleMidiControl,
  isMasterVolumeControl,
  suspendMidiControllerActions
} from '@/lib/midi/midiControllerActions'
import { useMidiDeviceStore } from '@/stores/midiDeviceStore'
import { useScratchSessionStore } from '@/stores/scratchSessionStore'

/** Connect mapped MIDI state to operational transport actions for the app lifetime. */
export function useMidiControllerActions(
  isBlocked: () => boolean,
  projectPending: () => boolean = () => false
): void {
  const midiDevices = useMidiDeviceStore()
  let pendingMaster: Extract<MidiControlPayload, { kind: 'absolute'; deck: null }> | null = null
  const active = (id: string): boolean =>
    midiDevices.activeDeckInputs.some(input => input.identifier === id)

  // The first project snapshot replaces the empty startup project's master gain.
  watch([projectPending, () => midiDevices.activeDeckInputs], ([pending]) => {
    if (!pendingMaster) return
    if (!active(pendingMaster.deviceIdentifier)) pendingMaster = null
    else if (!pending) {
      handleMidiControl(pendingMaster)
      pendingMaster = null
    }
  })
  watch(
    () => midiDevices.lastControl,
    (control) => {
      if (!control) return
      if (control.kind === 'absolute' && control.control === 'masterVolume') {
        if (control.initialPosition && !active(control.deviceIdentifier)) return
        if (projectPending() && (control.initialPosition || pendingMaster)) {
          pendingMaster = { ...control, initialPosition: true }
          return
        }
        pendingMaster = null
      }
      // A modal or editor dialog otherwise makes MIDI inert, but the master
      // volume still passes through so the main output level can be ridden from
      // the deck while working in the clip or scratch editor.
      const isScratchBuildCue = control.kind === 'button'
        && control.control === 'previousMarker'
        && useScratchSessionStore().activeSessionId !== null
      if (isBlocked() && !isMasterVolumeControl(control) && !isScratchBuildCue) return
      handleMidiControl(control)
    },
    // Avoid Vue batching multiple controller events into one lastControl observation.
    { flush: 'sync' }
  )
  watch(
    isBlocked,
    (blocked) => {
      if (blocked) suspendMidiControllerActions()
    },
    { flush: 'sync' }
  )
}
