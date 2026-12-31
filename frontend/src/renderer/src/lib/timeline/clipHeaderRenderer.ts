// Clip header strip: truncated name label plus status badges.

import { type ShallowRef } from 'vue'
import type { Container, Graphics, Text } from 'pixi.js'
import { isClipTempoWarpActive, type Clip, type ClipColours } from '@/stores/projectStore'
import { libraryItemDisplayName, libraryItemShowsLinkBadge, type LibraryItem } from '@/stores/libraryStore'
import { useTransportStore } from '@/stores/transportStore'
import { isWarpPending } from '@/lib/warp'
import { CLIP_INK } from './constants'
import { createWarpSpinners } from './warpSpinners'

type PooledGraphics = InstanceType<NonNullable<typeof Graphics>>

export interface ClipHeaderRendererDeps {
  tracksLayer: ShallowRef<Container | null>
  GraphicsCtor: ShallowRef<typeof Graphics | null>
  TextCtor: ShallowRef<typeof Text | null>
  transport: ReturnType<typeof useTransportStore>
  /** Hand back a cleared, pooled Graphics shared with the clip renderer. */
  acquireGraphics: (G: NonNullable<typeof Graphics>) => PooledGraphics
}

const HEADER_H = 18
const FONT_SIZE = 11
const FONT_FAMILY = 'system-ui, -apple-system, sans-serif'
const NAME_BADGE_GAP = 6
const BADGE_H = 14
const COMPACT_W = BADGE_H
const COMPACT_PAD = 3
const COMPACT_GAP = 2
const BADGE_GAP = 4
const PAD_X = 4

const BADGES = {
  warp: { width: 40, background: 0x0f172a, ink: 0xfacc15, text: 'WARP', short: 'W' },
  spin: { width: 38, background: 0x2e1065, ink: 0xc4b5fd, text: 'SPIN', short: 'S' },
  brake: { width: 44, background: 0x3f1d1d, ink: 0xfca5a5, text: 'BRAKE', short: 'B' },
  repeat: { width: 48, background: 0x0c4a6e, ink: 0xe0f2fe, text: 'REPEAT', short: '↻' },
  reverse: { width: 30, background: 0x134e4a, ink: 0x5eead4, text: 'REV', short: 'R' },
  pitch: { width: 18, background: 0x18181b, ink: 0xffffff, text: '♪', short: '♪' },
  lock: { width: 14, background: 0x18181b },
  link: { width: 18, background: 0x09090b },
  more: { width: COMPACT_W, background: 0x18181b, ink: 0xffffff, text: '+', short: '+' }
}
type Badge = keyof typeof BADGES

export function createClipHeaderRenderer(deps: ClipHeaderRendererDeps) {
  const { tracksLayer, GraphicsCtor, TextCtor, transport, acquireGraphics } = deps
  const warpSpinners = createWarpSpinners()
  const badges: Badge[] = []

  function drawClipHeader(
    clip: Clip,
    clipX: number,
    clipInnerY: number,
    clipW: number,
    palette: ClipColours,
    libItem: LibraryItem | undefined,
    headerSourceBpm: number | undefined,
    hasBeatRepeat: boolean
  ): void {
    const tracksL = tracksLayer.value
    const G = GraphicsCtor.value
    const T = TextCtor.value
    if (!tracksL || !G || !T || clipW < COMPACT_W + COMPACT_PAD * 2) return

    const warpIsPending = isWarpPending({
      warpEnabled: clip.warpEnabled,
      tempoRatio: clip.tempoRatio,
      pendingAutoWarp: clip.pendingAutoWarp,
      sourceBpm: headerSourceBpm,
      projectBpm: transport.bpm
    })
    // Left to right, so a pending warp remains visible even in the last available slot.
    badges.length = 0
    if (warpIsPending || isClipTempoWarpActive(clip)) badges.push('warp')
    if (clip.backspin) badges.push('spin')
    if (clip.brake) badges.push('brake')
    if (hasBeatRepeat) badges.push('repeat')
    if (clip.reversed) badges.push('reverse')
    if ((clip.semitones ?? 0) !== 0 || (clip.cents ?? 0) !== 0) badges.push('pitch')
    if (clip.locked) badges.push('lock')
    if (libraryItemShowsLinkBadge(libItem)) badges.push('link')

    let badgesW = Math.max(0, badges.length - 1) * BADGE_GAP
    for (const kind of badges) badgesW += BADGES[kind].width
    const compact = badgesW > clipW - PAD_X * 2
    const pad = compact ? COMPACT_PAD : PAD_X
    const gap = compact ? COMPACT_GAP : BADGE_GAP
    if (compact) {
      const slots = Math.floor((clipW - pad * 2 + gap) / (COMPACT_W + gap))
      if (badges.length > slots) {
        badges.length = slots
        if (slots > 1 || !warpIsPending) badges[slots - 1] = 'more'
      }
      badgesW = badges.length * COMPACT_W + (badges.length - 1) * gap
    }

    const nameGap = badges.length ? NAME_BADGE_GAP : 0
    const maxTextW = clipW - pad * 2 - badgesW - nameGap
    let label: Text | undefined
    if (maxTextW > 6) {
      const displayName = clip.name?.trim()
        ? clip.name
        : libItem ? libraryItemDisplayName(libItem) : clip.fileName
      label = new T({
        text: displayName,
        style: {
          fontFamily: FONT_FAMILY,
          fontSize: FONT_SIZE,
          fontWeight: '600',
          fill: palette.darkLabel ? CLIP_INK : 0xffffff,
          stroke: palette.darkLabel ? undefined : { color: CLIP_INK, width: 2 }
        }
      })
      if (label.width > maxTextW) {
        let lo = 0
        let hi = displayName.length
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2)
          label.text = displayName.slice(0, mid) + '…'
          if (label.width <= maxTextW) lo = mid
          else hi = mid - 1
        }
        label.text = lo > 0 ? displayName.slice(0, lo) + '…' : ''
      }
    }

    const labelW = label?.text ? Math.ceil(label.width) + nameGap : 0
    const desiredW = Math.min(clipW, labelW + pad * 2 + badgesW)
    const headerBg = acquireGraphics(G)
    headerBg
      .rect(clipX, clipInnerY, desiredW, HEADER_H)
      .fill({ color: palette.border, alpha: 0.95 })
    tracksL.addChild(headerBg)

    if (label?.text) {
      label.x = Math.round(clipX + pad)
      label.y = Math.round(clipInnerY + (HEADER_H - FONT_SIZE) / 2 - 1)
      tracksL.addChild(label)
    }

    const cy = clipInnerY + HEADER_H / 2
    let x = clipX + desiredW - pad - badgesW
    for (const kind of badges) {
      const spec = BADGES[kind]
      const width = compact ? COMPACT_W : spec.width
      const cx = x + width / 2
      const bg = acquireGraphics(G)
      bg.roundRect(x, cy - BADGE_H / 2, width, BADGE_H, 5)
        .fill({ color: spec.background, alpha: kind === 'link' ? 0.85 : 0.95 })
        .stroke({ color: kind === 'repeat' ? 0x7dd3fc : 0xffffff, width: 1, alpha: 0.95 })
      tracksL.addChild(bg)
      x += width + gap

      if (kind === 'warp' && warpIsPending) {
        warpSpinners.draw(tracksL, G, cx, cy)
      } else if (kind === 'link') {
        bg.circle(cx - 2.5, cy, 2.3)
          .stroke({ color: 0xffffff, width: 1.5 })
          .circle(cx + 2.5, cy, 2.3)
          .stroke({ color: 0xffffff, width: 1.5 })
      } else if (kind === 'lock') {
        const glyph = acquireGraphics(G)
        glyph.roundRect(cx - 3, cy - 1, 6, 5, 1).fill({ color: 0xffffff })
        tracksL.addChild(glyph)
        // Separate shackle path avoids Pixi stroking from the previous origin.
        const shackle = acquireGraphics(G)
        shackle.moveTo(cx - 2.2, cy - 1)
          .arc(cx, cy - 1, 2.2, Math.PI, 0)
          .stroke({ color: 0xffffff, width: 1.2 })
        tracksL.addChild(shackle)
      } else if ('text' in spec) {
        const badge = new T({
          text: compact ? spec.short : spec.text,
          style: {
            fontFamily: FONT_FAMILY,
            fontSize: kind === 'pitch' ? 11 : 9,
            fontWeight: '700',
            fill: spec.ink
          }
        })
        badge.anchor.x = 0.5
        badge.x = cx
        badge.y = Math.round(cy - (kind === 'pitch' ? 8 : 7))
        tracksL.addChild(badge)
      }
    }
  }

  return { drawClipHeader, warpSpinners }
}
