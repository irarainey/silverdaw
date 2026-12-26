// Transport-domain inbound handlers: readiness handshake, playhead position,
// and non-fatal engine error surfacing.

import { useTransportStore } from '@/stores/transportStore'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { log } from '@/lib/log'
import type { BridgeInboundHandlers } from '@/lib/bridge/handlerTypes'

export const transportBridgeHandlers: BridgeInboundHandlers<
  'READY' | 'PLAYHEAD_UPDATE' | 'ENGINE_ERROR' | 'ENGINE_AUDIO_STATUS'
> = {
  READY: () => {
    // Handshake ack: the backend is reachable. This lets the UI appear before the audio
    // device finishes opening; PROJECT_STATE carries the authoritative init snapshot.
    useTransportStore().setHandshakeReady(true)
  },

  ENGINE_AUDIO_STATUS: (payload) => {
    const transport = useTransportStore()
    const wasUnavailable = transport.audioState === 'no_device'
    transport.setAudioState(payload.state)
    if (payload.state === 'no_device' && !wasUnavailable) {
      useNotificationsStore().pushError(
        'No audio output could be opened. Check your device connection or choose another output.',
        8000
      )
    }
  },

  PLAYHEAD_UPDATE: (payload) => {
    // The engine is the authority on whether it is playing; local intent only wins
    // briefly after a click (see `reconcilePlaybackState`). Position is applied
    // separately, ignoring <2 ms sample-rounding acks.
    const t = useTransportStore()
    t.reconcilePlaybackState(payload.isPlaying)
    if (Math.abs(payload.positionMs - t.positionMs) < 2) return
    t.setPosition(payload.positionMs, 'playhead')
  },

  ENGINE_ERROR: (payload) => {
    // Backend survived a handler exception; surface it non-fatally.
    log.error('bridge', `ENGINE_ERROR: ${payload.message}`)
    useNotificationsStore().pushError(
      'The audio engine hit a problem but kept running. If something looks off, try the action again.',
      8000
    )
  }
}
