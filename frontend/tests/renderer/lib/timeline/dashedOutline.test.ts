// The dashed-outline helper emits FILLED dash rects (never stroked paths —
// stroke-only pooled Graphics silently never paint in Pixi's batcher; see the
// beat-marker comment in clipRenderer.ts): segments stay inside the clip band,
// a fully hidden rect draws nothing (not even a fill call), and the dash/gap
// rhythm repeats, anchored to the rect rather than the visible band.

import { describe, expect, it } from 'vitest'
import { fillDashedOutline, type DashOutlineStyle } from '@/lib/timeline/dashedOutline'

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function collect(): {
  g: { rect(x: number, y: number, w: number, h: number): void; fill(style: unknown): void }
  rects: Rect[]
  fills: unknown[]
} {
  const rects: Rect[] = []
  const fills: unknown[] = []
  const g = {
    rect(x: number, y: number, w: number, h: number): void {
      rects.push({ x, y, w, h })
    },
    fill(style: unknown): void {
      fills.push(style)
    }
  }
  return { g, rects, fills }
}

const STYLE: DashOutlineStyle = { thickness: 4, dash: 7, gap: 5, alpha: 1 }

describe('fillDashedOutline', () => {
  it('emits dash rects only within the clip band, on all four edges', () => {
    const { g, rects, fills } = collect()
    fillDashedOutline(g, 0, 0, 200, 40, 0, 100, 0xff0000, STYLE)
    expect(rects.length).toBeGreaterThan(0)
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(-2) // half the thickness straddles the edge
      expect(r.x + r.w).toBeLessThanOrEqual(102)
    }
    // Horizontal edges: full-width dashes straddling y=0 and y=40.
    const ys = new Set(rects.map((r) => r.y))
    expect(ys.has(-2)).toBe(true)
    expect(ys.has(38)).toBe(true)
    // Vertical edges (regression: a vertical edge has ax === bx, so iterating
    // the dash rhythm over x silently drew nothing): dashes must span heights.
    const leftEdge = rects.filter((r) => r.x === -2 && r.w === 4)
    expect(leftEdge.length).toBeGreaterThan(0)
    expect(leftEdge[0]!.h).toBe(7)
    const rightEdge = rects.find((r) => r.x === 198)
    expect(rightEdge).toBeUndefined() // right edge past the band: not drawn
    expect(fills).toEqual([{ color: 0xff0000, alpha: 1 }])
  })

  it('draws the right edge only when it is inside the band', () => {
    const { g, rects } = collect()
    fillDashedOutline(g, 0, 0, 90, 40, 0, 100, 0xff0000, STYLE)
    // Vertical dashes: 4px wide, standing at the right edge.
    const rightEdgeDashes = rects.filter((r) => r.x === 88 && r.w === 4)
    expect(rightEdgeDashes.length).toBeGreaterThan(0)
    expect(rightEdgeDashes[0]!.h).toBe(7)
  })

  it('draws nothing at all for a rect fully outside the band', () => {
    const { g, rects, fills } = collect()
    fillDashedOutline(g, 500, 0, 50, 40, 0, 100, 0xff0000, STYLE)
    expect(rects).toEqual([])
    expect(fills).toEqual([])
  })

  it('repeats the dash/gap rhythm along an edge', () => {
    const { g, rects } = collect()
    fillDashedOutline(g, 0, 0, 240, 40, 0, 240, 0xff0000, STYLE)
    const tops = rects
      .filter((r) => r.y === -2 && r.h === 4)
      .map((r) => [r.x, r.x + r.w])
      .sort((a, b) => a[0]! - b[0]!)
    expect(tops[0]).toEqual([0, 7])
    expect(tops[1]).toEqual([12, 19])
  })

  it('anchors the dash rhythm to the rect, not the visible band', () => {
    const { g, rects } = collect()
    // The band starts mid-dash (x=3) and mid-gap (x=9): dashes keep the
    // rect's rhythm, trimmed at the band edge, instead of restarting there.
    fillDashedOutline(g, 0, 0, 240, 40, 3, 240, 0xff0000, STYLE)
    const tops = rects
      .filter((r) => r.y === -2 && r.h === 4)
      .map((r) => [r.x, r.x + r.w])
      .sort((a, b) => a[0]! - b[0]!)
    expect(tops[0]).toEqual([3, 7])
    expect(tops[1]).toEqual([12, 19])

    const shifted = collect()
    fillDashedOutline(shifted.g, 0, 0, 240, 40, 9, 240, 0xff0000, STYLE)
    const firstTop = shifted.rects
      .filter((r) => r.y === -2 && r.h === 4)
      .sort((a, b) => a.x - b.x)[0]
    expect([firstTop!.x, firstTop!.x + firstTop!.w]).toEqual([12, 19])
  })
})
