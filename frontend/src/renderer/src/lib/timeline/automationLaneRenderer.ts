// Per-track automation lane: geometry + PixiJS drawing for a parameter's curve in
// the strip reserved at the bottom of a track row. Shared by the renderer and the
// pointer-edit interaction so they agree on layout.

import type { Container, Graphics } from 'pixi.js'
import {
  AUTOMATION_LANE_HEIGHT,
  type TimelineTheme,
  AUTOMATION_HANDLE_RADIUS_PX
} from './constants'
import type { AutomationParamId, AutomationPoint } from '@shared/bridge-protocol'
import { valueToFraction, fractionToValue } from '@/lib/automation/automationParams'
import { breakpointBound } from '@/lib/automation/breakpoints'

export const LANE_PX = AUTOMATION_LANE_HEIGHT

/** Lane strip [top, bottom] in world Y: sits below the clip area (`clipHeight`). */
export function laneRegion(
  worldY: number,
  clipHeight: number,
  laneOffset = 0,
  laneHeight = LANE_PX
): { top: number; bottom: number } {
  const top = worldY + clipHeight + laneOffset
  return { top, bottom: top + laneHeight }
}

const PAD = 8 // keeps min/max breakpoints off the strip edges so they stay visible

/** Native value -> world Y inside the lane (full value near top, min near bottom). */
export function valueToLaneY(
  paramId: AutomationParamId,
  value: number,
  top: number,
  laneHeight = LANE_PX
): number {
  return top + PAD + (1 - valueToFraction(paramId, value)) * (laneHeight - 2 * PAD)
}

/** World Y inside the lane -> native value. */
export function laneYToValue(
  paramId: AutomationParamId,
  y: number,
  top: number,
  laneHeight = LANE_PX
): number {
  return fractionToValue(paramId, 1 - (y - top - PAD) / (laneHeight - 2 * PAD))
}

export function automationHandleAt(
  points: readonly AutomationPoint[], paramId: AutomationParamId, timeMs: number,
  worldY: number, top: number, height: number, pxPerSecond: number,
  selectedIndex?: number, cycle = false
): number {
  let nearest = -1
  let best = (2 * AUTOMATION_HANDLE_RADIUS_PX) ** 2
  const reachMs = (2 * AUTOMATION_HANDLE_RADIUS_PX * 1000) / pxPerSecond
  const first = breakpointBound(points, timeMs - reachMs, 'lower')
  const end = breakpointBound(points, timeMs + reachMs, 'upper')
  for (let i = first; i < end; i++) {
    const p = points[i]!
    const dx = (p.timeMs - timeMs) * pxPerSecond / 1000
    const dy = valueToLaneY(paramId, p.value, top, height) - worldY
    const distance = dx * dx + dy * dy
    if (distance < best) {
      nearest = i
      best = distance
    }
  }
  const hit = points[nearest]
  if (selectedIndex === undefined) return nearest
  const selected = points[selectedIndex]
  if (!hit || !selected || selected.timeMs !== hit.timeMs || selected.value !== hit.value) return nearest
  if (!cycle) return selectedIndex
  // Identical handles share a centre. Each new grab advances in stored step order.
  for (let i = selectedIndex + 1; i < points.length && points[i]!.timeMs === hit.timeMs; i++) {
    if (points[i]!.value === hit.value) return i
  }
  return nearest
}

export function drawAutomationLane(
  layer: Container,
  G: typeof Graphics,
  theme: TimelineTheme,
  paramId: AutomationParamId,
  points: AutomationPoint[] | undefined,
  worldY: number,
  clipHeight: number,
  laneOffset: number,
  laneHeight: number,
  headerWidth: number,
  pxPerSecond: number,
  leftMs: number,
  rightMs: number,
  baselineValue: number,
  selectedIndex: number | undefined
): void {
  const { top } = laneRegion(worldY, clipHeight, laneOffset, laneHeight)
  const xAt = (ms: number): number => headerWidth + (ms / 1000) * pxPerSecond
  const leftEdgePx = xAt(Math.max(0, leftMs))
  const rightEdgePx = xAt(rightMs)
  // Draw every lane boundary so stacked lanes remain visually distinct.
  const chrome = new G()
  chrome
    .moveTo(leftEdgePx, top)
    .lineTo(rightEdgePx, top)
    .stroke({ color: theme.divider, width: 1, alpha: 0.95 })
  // Faint guide line at the parameter's resting (static FX) value, so a lane
  // with no curve reflects the live track value rather than a fixed default.
  const restY = valueToLaneY(paramId, baselineValue, top, laneHeight)
  chrome.moveTo(leftEdgePx, restY).lineTo(rightEdgePx, restY).stroke({ color: theme.accent, width: 1, alpha: 0.2 })
  layer.addChild(chrome)

  const curve = new G()
  layer.addChild(curve)
  if (points && points.length >= 2) {
    const first = breakpointBound(points, leftMs, 'lower')
    const end = breakpointBound(points, rightMs, 'upper')
    const yAt = (point: AutomationPoint): number => valueToLaneY(paramId, point.value, top, laneHeight)
    // Include the adjoining segments, even when neither endpoint is in the band.
    const previous = points[first - 1]
    const next = points[end]
    curve.moveTo(previous ? xAt(previous.timeMs) : leftEdgePx, yAt(previous ?? points[0]!))
    const handles = new G()
    for (let i = first; i < end; i++) {
      const p = points[i]!
      const x = xAt(p.timeMs)
      const y = yAt(p)
      curve.lineTo(x, y)
      if (i !== selectedIndex) handles.circle(x, y, AUTOMATION_HANDLE_RADIUS_PX)
    }
    curve.lineTo(next ? xAt(next.timeMs) : rightEdgePx, yAt(next ?? points[points.length - 1]!))
    curve.stroke({ color: theme.accent, width: 2, alpha: 0.95 })
    layer.addChild(handles.fill(theme.handle))
    const selected = selectedIndex !== undefined && selectedIndex >= first && selectedIndex < end
      ? points[selectedIndex] : undefined
    if (selected) {
      const h = new G()
      h.circle(xAt(selected.timeMs), yAt(selected),
        AUTOMATION_HANDLE_RADIUS_PX + 1).fill(theme.selectedHandle)
        .stroke({ color: theme.handle, width: 1.5 })
      layer.addChild(h)
    }
  } else {
    curve.moveTo(leftEdgePx, restY).lineTo(rightEdgePx, restY).stroke({ color: theme.accent, width: 1.5, alpha: 0.5 })
  }
}
