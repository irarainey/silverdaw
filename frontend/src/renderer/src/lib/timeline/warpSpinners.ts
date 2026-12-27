import type { Container, Graphics } from 'pixi.js'

const STEP_MS = 125
const DOTS = 8
const STEP_RADIANS = (2 * Math.PI) / DOTS
const RADIUS = 4.2
const DOT_RADIUS = 1.1
const EXTENT = RADIUS + DOT_RADIUS

/** Only the dots rotate. Their frame-owned graphics are disposed with the tracks layer. */
export function createWarpSpinners() {
  const spinners: Graphics[] = []
  let phase = 0

  function draw(layer: Container, G: typeof Graphics, x: number, y: number): void {
    const dots = new G()
    dots.position.set(x, y)
    dots.rotation = -phase * STEP_RADIANS
    for (let i = 0; i < DOTS; i++) {
      const angle = i * STEP_RADIANS
      dots.circle(Math.cos(angle) * RADIUS, Math.sin(angle) * RADIUS, DOT_RADIUS)
        .fill({ color: 0xffffff, alpha: 0.25 + ((i + 1) / DOTS) * 0.65 })
    }
    layer.addChild(dots)
    spinners.push(dots)
  }

  function advance(now: number, left: number, top: number, right: number, bottom: number): void {
    if (!spinners.length) return
    const next = Math.floor(now / STEP_MS) % DOTS
    if (next === phase) return
    phase = next
    for (const dots of spinners) {
      if (dots.destroyed || dots.x + EXTENT < left || dots.x - EXTENT > right ||
          dots.y + EXTENT < top || dots.y - EXTENT > bottom) continue
      dots.rotation = -phase * STEP_RADIANS
    }
  }

  return { draw, advance, beginFrame: () => { spinners.length = 0 } }
}
