// Dashed rectangle outline for the timeline, drawn as FILLED dash rectangles.
//
// Two reasons this is fills, not a stroked path: Pixi Graphics has no native
// dash, and — the one that matters — stroke-only geometry on pooled Graphics
// that are cleared and re-added every redraw can silently never paint in
// Pixi's batcher (the beat-marker renderer hit exactly this; see its comment
// in clipRenderer.ts). Filled geometry uses the same reliable path as the clip
// block and waveform mesh, which always render.
//
// Segments are clipped horizontally to a visible band, so a wide clip costs a
// bounded number of rects per frame. The dash rhythm is anchored to the rect's
// own corner, not the band, so dashes stay put while the view scrolls.

export interface DashOutlineStyle {
  /** Thickness of each dash, straddling the edge line (half in, half out). */
  thickness: number
  dash: number
  gap: number
  alpha: number
}

export function fillDashedOutline(
  g: { rect(x: number, y: number, w: number, h: number): unknown; fill(style: unknown): unknown },
  x: number,
  y: number,
  w: number,
  h: number,
  clipX0: number,
  clipX1: number,
  color: number,
  style: DashOutlineStyle
): void {
  const half = style.thickness / 2
  const left = Math.max(x, clipX0)
  const right = Math.min(x + w, clipX1)
  let drew = false
  const period = style.dash + style.gap
  const dashedEdge = (ax: number, ay: number, bx: number, by: number): void => {
    const horizontal = ay === by
    // The dash rhythm advances along the edge: x for horizontal edges, y for
    // vertical ones. Using the wrong axis silently draws nothing (a vertical
    // edge has ax === bx, so the x-range is empty).
    const from = horizontal ? Math.min(ax, bx) : Math.min(ay, by)
    const to = horizontal ? Math.max(ax, bx) : Math.max(ay, by)
    const origin = horizontal ? x : y
    const first = origin + Math.floor((from - origin) / period) * period
    for (let d = first; d < to; d += period) {
      const segStart = Math.max(d, from)
      const segEnd = Math.min(d + style.dash, to)
      if (segEnd <= segStart) continue
      if (horizontal) g.rect(segStart, ay - half, segEnd - segStart, style.thickness)
      else g.rect(ax - half, segStart, style.thickness, segEnd - segStart)
      drew = true
    }
  }
  if (right > left) {
    dashedEdge(left, y, right, y)
    dashedEdge(left, y + h, right, y + h)
  }
  if (x >= clipX0 && x <= clipX1) dashedEdge(x, y, x, y + h)
  const rightX = x + w
  if (rightX >= clipX0 && rightX <= clipX1) dashedEdge(rightX, y, rightX, y + h)
  if (drew) g.fill({ color, alpha: style.alpha })
}
