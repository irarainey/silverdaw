import { computed, ref, type Ref } from 'vue'
import { DEFAULT_BEATS_PER_BAR, DEFAULT_SUBS_PER_BEAT, msPerSubBeat, parseTime } from '@/lib/musicTime'
import { effectiveClipDurationMs, isTrackSilenced, useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import type { MixdownStartPayload } from '@shared/bridge-protocol'
import { parseRequiredExportNumber } from './parseRequiredExportNumber'

export const DEFAULT_LENGTH_MODE = 'trim-to-last-clip'
export const DEFAULT_FADE_SECONDS_TEXT = '5'

export function useMixdownLength(sampleRate: Ref<number>) {
  const project = useProjectStore()
  const transport = useTransportStore()
  const ui = useUiStore()
  const selectionOnly = ref(false)
  const draftLengthMode = ref<MixdownStartPayload['lengthMode']>(DEFAULT_LENGTH_MODE)
  const draftDurationText = ref('')
  const draftMixdownStartBar = ref(0)
  const draftTailSecondsText = ref('0')
  const draftFadeOut = ref(false)
  const draftFadeOutSecondsText = ref(DEFAULT_FADE_SECONDS_TEXT)

  const tailSeconds = computed(() => Number(draftTailSecondsText.value.trim()))
  const tailValid = computed(() => tailSeconds.value >= 0 && tailSeconds.value <= 60)
  function lastClipBefore(endMs: number) {
    let lastStart = 0
    let lastEnd = 0
    for (const track of project.tracks) {
      if (draftFadeOut.value && (isTrackSilenced(track, project.anySoloed) || track.volume <= 0)) continue
      for (const id of track.clipIds) {
        const clip = project.clips[id]
        if (!clip || clip.startMs >= endMs) continue
        const end = Math.min(endMs, clip.startMs + effectiveClipDurationMs(clip))
        // When several clips reach the endpoint, use the longest one.
        if (end > lastEnd || (end === lastEnd && clip.startMs < lastStart)) {
          lastStart = clip.startMs
          lastEnd = end
        }
      }
    }
    return { startMs: lastStart, endMs: lastEnd }
  }
  const lastClip = computed(() => lastClipBefore(Infinity))
  const lastClipEndMs = computed(() => lastClip.value.endMs)
  const duration = computed(() => draftLengthMode.value === 'trim-to-last-clip'
    ? lastClipEndMs.value : parseTime(draftDurationText.value) ?? 0)
  const durationValid = computed(() => duration.value > 0)
  const mixdownStartMs = computed(() => {
    const msPerBar = msPerSubBeat(transport.bpm) * DEFAULT_SUBS_PER_BEAT * DEFAULT_BEATS_PER_BAR
    const startBar = Math.min(4096, Math.max(-64, Math.round(draftMixdownStartBar.value)))
    return Math.max(0, startBar - project.barCounterStart) * msPerBar
  })
  const maxFadeSeconds = computed(() => {
    const range = selectionOnly.value ? ui.timelineSelection : null
    const start = range?.startMs ?? mixdownStartMs.value
    const end = range?.endMs ?? duration.value
    const frame = (ms: number): number => Math.round(ms * sampleRate.value / 1000)
    if (!Number.isFinite(end) || frame(end) <= frame(start)) return 0
    const clip = end >= lastClipEndMs.value ? lastClip.value : lastClipBefore(end)
    // An effects-only range can still contain the preceding clip's delay or reverb.
    const from = clip.endMs <= start ? clip.startMs : Math.max(start, clip.startMs)
    return Math.min(end - start, clip.endMs - from) / 1000
  })
  const fadeOutSeconds = computed(() => parseRequiredExportNumber(draftFadeOutSecondsText.value))
  const fadeOutValid = computed(() => !draftFadeOut.value ||
    (fadeOutSeconds.value > 0 && fadeOutSeconds.value <= maxFadeSeconds.value))
  const lengthValid = computed(() => fadeOutValid.value && (selectionOnly.value
    ? ui.timelineSelection !== null
    : durationValid.value && (draftFadeOut.value || tailValid.value)))

  return {
    selectionOnly, draftLengthMode, draftDurationText, draftMixdownStartBar, draftTailSecondsText,
    draftFadeOut, draftFadeOutSecondsText, tailSeconds, tailValid, lastClipEndMs, duration,
    durationValid, mixdownStartMs, maxFadeSeconds, fadeOutSeconds, fadeOutValid, lengthValid
  }
}
