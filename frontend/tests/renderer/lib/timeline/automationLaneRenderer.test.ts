import { Container, Graphics, Point } from 'pixi.js'
import { expect, it, onTestFinished } from 'vitest'
import { drawAutomationLane, valueToLaneY } from '@/lib/timeline/automationLaneRenderer'
import { TIMELINE_THEME } from '@/lib/timeline/constants'

function paint(points: { timeMs: number; value: number }[], selected?: number) {
  const layer = new Container()
  onTestFinished(() => layer.destroy({ children: true }))
  drawAutomationLane(layer, Graphics, TIMELINE_THEME.dark, 'pan', points,
    0, 100, 0, 80, 200, 100, 5000, 6000, 0, selected)
  return layer
}

it('draws the crossing segment when both endpoints are outside the band', () => {
  const layer = paint([{ timeMs: 4000, value: -1 }, { timeMs: 7000, value: 1 }], 0)
  const curve = layer.getChildAt<Graphics>(1)
  expect(curve.containsPoint(new Point(750, valueToLaneY('pan', 0, 100, 80)))).toBe(true)
  expect(curve.containsPoint(new Point(750, valueToLaneY('pan', 1, 100, 80)))).toBe(false)
})

it('batches visible handles and preserves the selected step index at a band boundary', () => {
  const points = Array.from({ length: 5000 }, (_, i) => ({ timeMs: i * 100, value: 0 }))
  points.splice(51, 0, { timeMs: 5000, value: 1 })
  const layer = paint(points, 51)
  expect(layer.children).toHaveLength(4)
  const handles = layer.getChildAt<Graphics>(2)
  const selected = layer.getChildAt<Graphics>(3)
  const centre = valueToLaneY('pan', 0, 100, 80)
  expect(handles.containsPoint(new Point(690, centre))).toBe(false)
  expect(handles.containsPoint(new Point(700, centre))).toBe(true)
  expect(handles.containsPoint(new Point(800, centre))).toBe(true)
  expect(handles.containsPoint(new Point(810, centre))).toBe(false)
  expect(selected.containsPoint(new Point(700, valueToLaneY('pan', 1, 100, 80)))).toBe(true)
})
