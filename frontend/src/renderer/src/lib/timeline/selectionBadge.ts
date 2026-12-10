// The selection badge: a small chip with a tick in the bottom-left corner of
// a selected clip, drawn as FILLED geometry.
//
// Fill-only for the same reason as the beat markers and the dashed outline:
// stroke-only geometry on pooled Graphics that are cleared and re-added every
// redraw can silently never paint in Pixi's batcher (see the beat-marker
// comment in clipRenderer.ts). The badge is one filled round rect; the tick
// itself is two filled quads (one per arm), computed from perpendicular
// offsets so the arms stay a constant thickness along their diagonal run.
// Both quads share the elbow, overlap inside the joint, and land in ONE fill
// call — same colour, so the overlap is invisible.
//
// When the clip's start lies left of the viewport, its corner (and badge)
// would be scrolled out of view, so the badge anchors to the viewport's left
// edge instead — still inset by `insetX`. The caller must pass the TRUE
// viewport edge (`scrollX + headerWidth`), NOT the draw band's `worldLeft`:
// the band extends past the screen by the overscan margin, so anchoring there
// would draw the badge off-screen. Whether clamped or not, the badge must fit
// inside the clip's right edge with the same inset; a visible sliver too
// narrow to hold it draws nothing.

export interface SelectionBadgeStyle {
  /** Side length of the badge square, in px. */
  size: number
  /** Gap between the badge and the clip's left edge (or the viewport's left
   *  edge once the clip's start has scrolled past it), in px. */
  insetX: number
  /** Gap between the badge and the clip's bottom edge, in px. */
  insetY: number
  /** Corner radius of the badge, in px. */
  radius: number
  /** Badge fill colour and alpha. */
  color: number
  alpha: number
  /** Tick colour and alpha. */
  tickColor: number
  tickAlpha: number
}

/** Tuned by eye: a quiet dark chip with a light tick, not a loud badge. */
export const SELECTED_BADGE: SelectionBadgeStyle = {
  size: 10,
  insetX: 4,
  insetY: 4,
  radius: 3,
  color: 0x09090b,
  alpha: 0.85,
  tickColor: 0xf4f4f5,
  tickAlpha: 0.95
}

export function drawSelectionBadge(
  g: {
    roundRect(x: number, y: number, w: number, h: number, radius: number): unknown
    poly(points: number[]): unknown
    fill(style: unknown): unknown
  },
  x: number,
  y: number,
  w: number,
  h: number,
  /** World x of the viewport's left edge (`scrollX + headerWidth`), not the
   *  overscan-extended draw band edge. */
  viewLeft: number,
  style: SelectionBadgeStyle = SELECTED_BADGE
): void {
  const bx = Math.max(x + style.insetX, viewLeft + style.insetX)
  const by = y + h - style.insetY - style.size
  // Skip clips whose visible sliver is too narrow to hold the badge with the
  // inset honoured on both sides (and too short to hold it vertically).
  if (bx + style.size > x + w - style.insetX || by < y) return
  g.roundRect(bx, by, style.size, style.size, style.radius)
  g.fill({ color: style.color, alpha: style.alpha })

  // Tick arms as filled quads: short arm down into the elbow, long arm up to
  // the tip. Points are fractions of the badge size, tuned by eye.
  const s = style.size
  const half = (s * 0.13) / 2
  const quad = (ax: number, ay: number, bx2: number, by2: number): void => {
    const dx = bx2 - ax
    const dy = by2 - ay
    const len = Math.hypot(dx, dy)
    const nx = (-dy / len) * half
    const ny = (dx / len) * half
    g.poly([ax + nx, ay + ny, bx2 + nx, by2 + ny, bx2 - nx, by2 - ny, ax - nx, ay - ny])
  }
  const elbowX = bx + s * 0.4
  const elbowY = by + s * 0.68
  // Overshoot each arm past the elbow by half its thickness so the joint
  // reads as a continuous stroke rather than two butt-ended bars.
  const shortDX = elbowX - (bx + s * 0.22)
  const shortDY = elbowY - (by + s * 0.5)
  const shortLen = Math.hypot(shortDX, shortDY)
  quad(
    bx + s * 0.22,
    by + s * 0.5,
    elbowX + (shortDX / shortLen) * half,
    elbowY + (shortDY / shortLen) * half
  )
  quad(elbowX, elbowY, bx + s * 0.78, by + s * 0.3)
  g.fill({ color: style.tickColor, alpha: style.tickAlpha })
}
