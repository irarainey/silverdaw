import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { send as sendBridge } from '@/lib/bridgeService'
import { useProjectStore, isTrackSilenced } from '@/stores/projectStore'
import {
  buildBackingClearPayload,
  buildBackingGainPayload,
  buildBackingLoopPayload,
  buildBackingPreparePayload,
  buildHeadphoneCuePayload,
  buildScratchGainPayload
} from '@/lib/scratch/scratchControlHelpers'
import type {
  ScratchBackingDurationSec,
  ScratchBackingStartAnchor,
  ScratchBackingStatus,
  ScratchSessionStatePayload
} from '@shared/bridge-protocol'

const DEFAULT_DURATION_SEC: ScratchBackingDurationSec = 120

/**
 * Backing accompaniment monitor controller (ADR 0021, Amendment 1). Owns the
 * renderer-side selection state (tracks, start anchor, duration) and issues the
 * offline-render prepare/clear requests. The authoritative readiness comes back
 * on the scratch session state, so status here mirrors the backend.
 */
export function useScratchBacking(
  sessionId: Ref<string | null>,
  state: Ref<ScratchSessionStatePayload | null>,
  clipId: Ref<string | null>
) {
  const project = useProjectStore()

  const startAnchor = ref<ScratchBackingStartAnchor>('arrangement')
  const durationSec = ref<ScratchBackingDurationSec>(DEFAULT_DURATION_SEC)
  const selectedTrackIds = ref<Set<string>>(new Set())

  /** The track that owns the clip being scratched — excluded from the bed by default. */
  const owningTrackId = computed(() => {
    const id = clipId.value
    if (!id) return null
    return project.tracks.find((track) => track.clipIds.includes(id))?.id ?? null
  })

  const tracks = computed(() =>
    project.tracks.map((track) => ({
      id: track.id,
      name: track.name,
      muted: isTrackSilenced(track, project.anySoloed)
    }))
  )

  // Tracks silenced on the timeline (explicit mute, or suppressed by a solo
  // elsewhere) can never join the bed — the picker disables them, and they are
  // filtered out of the selection so the bed mirrors what is actually audible.
  const mutedTrackIds = computed(
    () => new Set(tracks.value.filter((track) => track.muted).map((track) => track.id))
  )

  /** Selection with muted tracks removed — the set the bed is actually built from. */
  const audibleSelectedTrackIds = computed(
    () => new Set([...selectedTrackIds.value].filter((id) => !mutedTrackIds.value.has(id)))
  )

  // Seed the default selection (every track except the one being scratched)
  // whenever the clip changes. The user can freely override afterwards.
  watch(
    clipId,
    () => {
      const next = new Set<string>()
      for (const track of project.tracks) {
        if (track.id !== owningTrackId.value) next.add(track.id)
      }
      selectedTrackIds.value = next
    },
    { immediate: true }
  )

  const status = computed<ScratchBackingStatus>(() => state.value?.backingStatus ?? 'none')
  const isPreparing = computed(() => status.value === 'preparing')
  const isReady = computed(() => status.value === 'ready')
  const hasError = computed(() => status.value === 'error')
  const errorMessage = computed(() => state.value?.backingError ?? null)
  const readyDurationSec = computed(() => {
    const us = state.value?.backingDurationUs ?? 0
    return us > 0 ? Math.round(us / 1_000_000) : 0
  })

  // Live audition position within the prepared bed (seconds, fractional). Clamped
  // to the prepared duration so a trailing emitter frame never overshoots.
  const positionSec = computed(() => {
    const us = state.value?.backingPositionUs ?? 0
    const durationUs = state.value?.backingDurationUs ?? 0
    const clamped = durationUs > 0 ? Math.min(us, durationUs) : us
    return clamped > 0 ? clamped / 1_000_000 : 0
  })

  const selectedCount = computed(() => audibleSelectedTrackIds.value.size)
  const canPrepare = computed(
    () => sessionId.value !== null && selectedCount.value > 0 && !isPreparing.value
  )

  function isSelected(trackId: string): boolean {
    return audibleSelectedTrackIds.value.has(trackId)
  }

  function toggleTrack(trackId: string): void {
    if (mutedTrackIds.value.has(trackId)) return
    const next = new Set(selectedTrackIds.value)
    if (next.has(trackId)) next.delete(trackId)
    else next.add(trackId)
    selectedTrackIds.value = next
  }

  function setStartAnchor(anchor: ScratchBackingStartAnchor): void {
    startAnchor.value = anchor
  }

  function setDuration(seconds: ScratchBackingDurationSec): void {
    durationSec.value = seconds
  }

  // Monitor-only balance while auditioning; never baked into recorded patterns.
  // Values mirror the authoritative session state so external changes reconcile.
  const monitorGain = computed(() => state.value?.backingGain ?? 1)
  const scratchGain = computed(() => state.value?.scratchMonitorGain ?? 0.85)
  const cueAvailable = computed(() => state.value?.headphoneCueAvailable === true)
  const cueEnabled = computed(() => state.value?.headphoneCueEnabled === true)

  function toggleCue(): void {
    const sid = sessionId.value
    if (!sid || !cueAvailable.value) return
    sendBridge('SCRATCH_SESSION_CONTROL', buildHeadphoneCuePayload(sid, !cueEnabled.value))
  }

  function setMonitorGain(value: number): void {
    const sid = sessionId.value
    if (!sid) return
    sendBridge('SCRATCH_SESSION_CONTROL', buildBackingGainPayload(sid, value))
  }

  function setScratchGain(value: number): void {
    const sid = sessionId.value
    if (!sid) return
    sendBridge('SCRATCH_SESSION_CONTROL', buildScratchGainPayload(sid, value))
  }

  // Auto-restart the bed at its end. Off by default; mirrors the authoritative
  // session state so an external change (or reconnect) reconciles.
  const loop = computed(() => state.value?.backingLoop ?? false)

  function setLoop(enabled: boolean): void {
    const sid = sessionId.value
    if (!sid) return
    sendBridge('SCRATCH_SESSION_CONTROL', buildBackingLoopPayload(sid, enabled))
  }

  function toggleLoop(): void {
    setLoop(!loop.value)
  }

  function prepare(): void {
    const sid = sessionId.value
    if (!sid || selectedCount.value === 0) return
    sendBridge(
      'SCRATCH_BACKING_PREPARE',
      buildBackingPreparePayload(
        sid,
        [...audibleSelectedTrackIds.value],
        startAnchor.value,
        durationSec.value
      )
    )
  }

  const onMidiCueBuild = (): void => prepare()
  onMounted(() => window.addEventListener('silverdaw:scratch-build-backing', onMidiCueBuild))
  onBeforeUnmount(() => window.removeEventListener('silverdaw:scratch-build-backing', onMidiCueBuild))

  function clear(): void {
    const sid = sessionId.value
    if (!sid) return
    sendBridge('SCRATCH_BACKING_CLEAR', buildBackingClearPayload(sid))
  }

  // Any change to the preparation inputs (track selection, start anchor, or
  // length) invalidates an already-prepared/failed bed: the monitored audio no
  // longer matches the controls. Clearing resets the backend status to 'none'
  // so the Prepare button returns to its initial state and a fresh Prepare is
  // required. Guarded on ready/error so the initial selection seeding — which
  // happens while status is still 'none' — never fires a spurious clear.
  const preparationKey = computed(() =>
    JSON.stringify({
      tracks: [...audibleSelectedTrackIds.value].sort(),
      anchor: startAnchor.value,
      duration: durationSec.value
    })
  )

  watch(preparationKey, () => {
    if (isReady.value || hasError.value) clear()
  })

  return {
    tracks,
    owningTrackId,
    startAnchor,
    durationSec,
    selectedTrackIds,
    selectedCount,
    status,
    isPreparing,
    isReady,
    hasError,
    errorMessage,
    readyDurationSec,
    positionSec,
    canPrepare,
    monitorGain,
    scratchGain,
    cueAvailable,
    cueEnabled,
    toggleCue,
    loop,
    isSelected,
    toggleTrack,
    setStartAnchor,
    setDuration,
    setMonitorGain,
    setScratchGain,
    setLoop,
    toggleLoop,
    prepare,
    clear
  }
}
