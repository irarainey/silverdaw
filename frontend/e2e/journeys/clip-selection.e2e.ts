import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures/silverdaw'
import { createToneWav } from '../helpers/audioFixtures'
import { stubOpenDialog, stubSaveDialog } from '../helpers/dialogs'
import { invokeMenuItem } from '../helpers/menu'
import { findNode, findNodes, readProjectDocument } from '../helpers/projectDocument'
import { copyProjectFixtureWithClips } from '../helpers/projectFixtures'
import { startNewProject, waitForStartupReady } from '../helpers/startup'
import { makeTrackedTempDir } from '../helpers/tempDirs'
import { expectClipEdge, firstTrackPoint, openClipEditorOnFirstTrack } from '../helpers/timeline'

async function waitForFirstClipEdge(page: Page): Promise<void> {
  await expect(page.getByTitle('Track already has a clip')).toBeDisabled()
  const canvas = page.locator('main canvas')
  await expect(canvas).toBeVisible()
  // These fixtures start with a one-second clip at the default 100 px/s zoom.
  const edge = await firstTrackPoint(page, 100)
  await expectClipEdge(page, edge.x, edge.y)
}

test('trimming the left part of a reversed waveform saves the source tail', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const fileName = 'reversed.wav'
  const source = createToneWav({ fileName, channels: 1, seconds: 4, amplitude: 0 })
  await startNewProject(page)
  await page.getByRole('button', { name: 'Add Track' }).click()
  await stubOpenDialog(electronApp, [source])
  await page.getByTitle('Import audio file...').click()
  await expect(page.getByTitle('Track already has a clip')).toBeDisabled()
  await expect(page.locator('main canvas')).toBeVisible()
  await openClipEditorOnFirstTrack(page, 50)
  const editor = page.getByRole('dialog', { name: fileName })
  await editor.getByRole('button', { name: 'Reverse', exact: true }).click()
  const box = await editor.locator('canvas').boundingBox()
  if (!box) throw new Error('Missing clip waveform')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.1, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.3, y, { steps: 8 })
  await page.mouse.up()
  await editor.getByRole('button', { name: 'Trim', exact: true }).click()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor).toBeHidden()
  const directory = makeTrackedTempDir('reverse-trim')
  await stubSaveDialog(electronApp, join(directory, 'Reversed.silverdaw'))
  await invokeMenuItem(page, 'File', 'Save As')
  await expect.poll(() => {
    const project = readProjectDocument(join(directory, 'Reversed', 'Reversed.silverdaw'))
    const clip = project && findNode(project, 'CLIP')
    if (!clip) return null
    // Allow for integer pointer coordinates on a fractional-width canvas.
    return [Math.round(Number(clip.inMs) / 100), Math.round(Number(clip.durationMs) / 100)]
  }).toEqual([28, 8])
})

test('a duplicate keeps its brake through undo, redo and reopen', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const projectFile = copyProjectFixtureWithClips(1, 1000)
  await waitForStartupReady(page)
  await stubOpenDialog(electronApp, [projectFile])
  await page.getByRole('button', { name: 'Open Project…' }).click()
  await waitForFirstClipEdge(page)
  await openClipEditorOnFirstTrack(page, 50)
  const editor = page.getByRole('dialog')
  const brake = editor.getByRole('button', { name: 'Brake', exact: true })
  await brake.click()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor).toBeHidden()
  const first = await firstTrackPoint(page, 50)
  await page.mouse.click(first.x, first.y)
  await invokeMenuItem(page, 'Edit', 'Duplicate Clip')
  const savedBrakes = (): unknown[] => {
    const doc = readProjectDocument(projectFile)
    return doc ? findNodes(doc, 'CLIP').map(clip => clip.brake) : []
  }
  await invokeMenuItem(page, 'Edit', 'Undo')
  await invokeMenuItem(page, 'File', 'Save', { exact: true })
  await expect.poll(savedBrakes).toEqual([true])
  await invokeMenuItem(page, 'Edit', 'Redo')
  await invokeMenuItem(page, 'File', 'Save', { exact: true })
  await expect.poll(savedBrakes).toEqual([true, true])
  await stubOpenDialog(electronApp, [projectFile])
  await invokeMenuItem(page, 'File', 'Open Project')
  await waitForFirstClipEdge(page)
  await openClipEditorOnFirstTrack(page, 150)
  await expect(brake).toHaveAttribute('title', /Brake is on/)
})

test('selecting a short split takes Delete back from the Files browser', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const projectFile = copyProjectFixtureWithClips(1, 1000)
  await waitForStartupReady(page)
  await stubOpenDialog(electronApp, [projectFile])
  await page.getByRole('button', { name: 'Open Project…' }).click()
  await waitForFirstClipEdge(page)

  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const files = page.getByRole('tree', { name: 'Browsed folders and files' })
  await expect(files).toBeFocused()
  const middle = await firstTrackPoint(page, 50)
  await page.keyboard.down('Alt')
  await page.mouse.click(middle.x, middle.y)
  await page.keyboard.up('Alt')
  await page.keyboard.press('s')
  await invokeMenuItem(page, 'File', 'Save', { exact: true })
  const savedClips = () => {
    const project = readProjectDocument(projectFile)
    return project ? findNodes(project, 'CLIP') : []
  }
  await expect.poll(savedClips).toHaveLength(2)
  const right = savedClips().find(clip => Number(clip.offsetMs) > 0)
  if (!right) throw new Error('Missing right half of split')

  const gap = await firstTrackPoint(page, 150)
  await page.mouse.click(gap.x, gap.y)
  await files.click()
  await expect(files).toBeFocused()
  const left = await firstTrackPoint(page, 25)
  await page.mouse.click(left.x, left.y)
  await page.keyboard.press('Delete')
  await invokeMenuItem(page, 'File', 'Save', { exact: true })
  await expect.poll(() => savedClips().map(clip => clip.id)).toEqual([right.id])
})

test('the status bar counts a clip range and updates as clips are toggled', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const projectFile = copyProjectFixtureWithClips(3, 1_000)
  await waitForStartupReady(page)
  await stubOpenDialog(electronApp, [projectFile])
  await page.getByRole('button', { name: 'Open Project…' }).click()
  await waitForFirstClipEdge(page)

  // At the default zoom each one-second clip spans 100 px.
  const first = await firstTrackPoint(page, 50)
  const second = await firstTrackPoint(page, 150)
  const third = await firstTrackPoint(page, 250)

  const count = page.getByRole('contentinfo').getByRole('status')
  await page.mouse.click(first.x, first.y)
  await expect(count).toBeEmpty()

  await page.keyboard.down('Shift')
  await page.mouse.click(third.x, third.y)
  await page.keyboard.up('Shift')
  await expect(count).toHaveText('3 clips selected')

  await page.keyboard.down('Control')
  await page.mouse.click(second.x, second.y)
  await expect(count).toHaveText('2 clips selected')
  await page.mouse.click(third.x, third.y)
  await page.keyboard.up('Control')
  await expect(count).toBeEmpty()

  await page.keyboard.down('Shift')
  await page.mouse.click(third.x, third.y)
  await page.keyboard.up('Shift')
  await expect(count).toHaveText('3 clips selected')
  await page.getByTitle('Remove track', { exact: true }).click()
  await expect(count).toBeEmpty()
})
