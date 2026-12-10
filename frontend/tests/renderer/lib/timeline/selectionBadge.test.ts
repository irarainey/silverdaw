// The selection badge helper emits FILLED geometry (never stroked paths —
// stroke-only pooled Graphics silently never paint in Pixi's batcher; see the
// beat-marker comment in clipRenderer.ts): a badge round rect inset into the
// clip's bottom-left corner — anchored to the viewport's left edge when the
// clip's start has scrolled past it — then the two tick arms as filled quads
// inside that badge, and nothing at all when the clip is too small (or its
// visible sliver too narrow) to hold the badge with insets honoured.

import { describe, expect, it } from 'vitest'
import { drawSelectionBadge, SELECTED_BADGE } from '@/lib/timeline/selectionBadge'

interface Shape {
  kind: 'roundRect' | 'poly'
  args: number[]
}

function collect(): {
  g: {
    roundRect(x: number, y: number, w: number, h: number, radius: number): void
    poly(points: number[]): void
    fill(style: unknown): void
  }
  shapes: Shape[]
  fills: unknown[]
} {
  const shapes: Shape[] = []
  const fills: unknown[] = []
  const g = {
    roundRect(x: number, y: number, w: number, h: number, radius: number): void {
      shapes.push({ kind: 'roundRect', args: [x, y, w, h, radius] })
    },
    poly(points: number[]): void {
      shapes.push({ kind: 'poly', args: points })
    },
    fill(style: unknown): void {
      fills.push(style)
    }
  }
  return { g, shapes, fills }
}

describe('drawSelectionBadge', () => {
  it('draws the badge inset into the bottom-left corner', () => {
    const { g, shapes } = collect()
    drawSelectionBadge(g, 100, 50, 300, 60, 0, SELECTED_BADGE)
    const badge = shapes.find((s) => s.kind === 'roundRect')!
    const { size, insetX, insetY, radius } = SELECTED_BADGE
    expect(badge.args).toEqual([100 + insetX, 50 + 60 - insetY - size, size, size, radius])
  })

  it('anchors to the viewport edge once the clip start has scrolled past it', () => {
    const { g, shapes } = collect()
    // Clip starts 50 px left of the viewport; the badge moves to the edge.
    drawSelectionBadge(g, -50, 50, 300, 60, 0, SELECTED_BADGE)
    const badge = shapes.find((s) => s.kind === 'roundRect')!
    const { size, insetX, insetY, radius } = SELECTED_BADGE
    expect(badge.args).toEqual([insetX, 50 + 60 - insetY - size, size, size, radius])
  })

  it('draws nothing when the clamped badge would overflow the clip right edge', () => {
    const { g, shapes, fills } = collect()
    // Visible sliver is 10 px wide (right edge at x=10); badge needs
    // 2*insetX + size = 18 px inside the clip, insets honoured on both sides.
    drawSelectionBadge(g, -50, 0, 60, 60, 0, SELECTED_BADGE)
    expect(shapes).toEqual([])
    expect(fills).toEqual([])
  })

  it('fits the clamped badge exactly when the sliver is just wide enough', () => {
    const { g, shapes } = collect()
    // Right edge at x=18: badge spans [4, 14], with insetX to spare on both.
    drawSelectionBadge(g, -50, 0, 68, 60, 0, SELECTED_BADGE)
    const badge = shapes.find((s) => s.kind === 'roundRect')!
    expect(badge.args).toEqual([
      SELECTED_BADGE.insetX,
      60 - SELECTED_BADGE.insetY - SELECTED_BADGE.size,
      SELECTED_BADGE.size,
      SELECTED_BADGE.size,
      SELECTED_BADGE.radius
    ])
  })

  it('fills the badge and the tick with their own colours, in order', () => {
    const { g, fills } = collect()
    drawSelectionBadge(g, 0, 0, 200, 60, 0, SELECTED_BADGE)
    expect(fills).toEqual([
      { color: SELECTED_BADGE.color, alpha: SELECTED_BADGE.alpha },
      { color: SELECTED_BADGE.tickColor, alpha: SELECTED_BADGE.tickAlpha }
    ])
  })

  it('keeps both tick arms inside the badge', () => {
    const { g, shapes } = collect()
    drawSelectionBadge(g, 0, 0, 200, 60, 0, SELECTED_BADGE)
    const badge = shapes.find((s) => s.kind === 'roundRect')!
    const bx = badge.args[0]!
    const by = badge.args[1]!
    const polys = shapes.filter((s) => s.kind === 'poly')
    expect(polys.length).toBe(2)
    for (const p of polys) {
      for (let i = 0; i < p.args.length; i += 2) {
        expect(p.args[i]!).toBeGreaterThanOrEqual(bx)
        expect(p.args[i]!).toBeLessThanOrEqual(bx + SELECTED_BADGE.size)
        expect(p.args[i + 1]!).toBeGreaterThanOrEqual(by)
        expect(p.args[i + 1]!).toBeLessThanOrEqual(by + SELECTED_BADGE.size)
      }
    }
  })

  it('draws nothing when the clip cannot hold the badge', () => {
    const { size, insetX, insetY } = SELECTED_BADGE
    // Too narrow: the badge would run past the right edge. Too short: it
    // would rise past the top edge.
    for (const [w, h] of [
      [insetX * 2 + size - 1, 60],
      [200, insetY + size - 1]
    ] as const) {
      const { g, shapes, fills } = collect()
      drawSelectionBadge(g, 0, 0, w, h, 0, SELECTED_BADGE)
      expect(shapes).toEqual([])
      expect(fills).toEqual([])
    }
  })
})
