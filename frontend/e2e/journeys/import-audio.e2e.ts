// J2 — Import audio into the library.
//
// The first journey that crosses every layer for real: a file on disk is read
// by main, decoded in the renderer, registered as a library item, and handed to
// the JUCE engine for peak generation and analysis. Unit tests can cover each
// hop in isolation but cannot prove they compose, which is exactly what this
// asserts.

import { join } from 'node:path'
import { expect, test } from '../fixtures/silverdaw'
import { stubOpenDialog, stubSaveDialog } from '../helpers/dialogs'
import { createToneWav, writeToneWav } from '../helpers/audioFixtures'
import { libraryItem, libraryItems, libraryItemTempo } from '../helpers/library'
import { invokeMenuItem } from '../helpers/menu'
import { findNode, readProjectDocument } from '../helpers/projectDocument'
import { startNewProject } from '../helpers/startup'
import { makeTrackedTempDir } from '../helpers/tempDirs'

test('an imported file appears as a library item', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const wavPath = createToneWav({ fileName: 'e2e-tone.wav', seconds: 2, chordHz: [261.63, 329.63, 392] })

  await startNewProject(page)
  await expect(libraryItems(page)).toHaveCount(0)

  await stubOpenDialog(electronApp, [wavPath])
  // The empty-library placeholder offers its own "Import" link, so this targets
  // the panel-header button by its tooltip rather than by label alone.
  await page
    .getByRole('button', { name: 'Import', description: 'Import audio files into the library' })
    .click()

  const item = libraryItem(page, 'e2e-tone.wav')
  await expect(item).toBeVisible({ timeout: 30_000 })
  await expect(item.getByTitle('Detected key')).toHaveText('C major')
  await expect(libraryItems(page)).toHaveCount(1)
})

test('reanalysis without a pulse preserves the grid on screen and on disk', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const name = 'pulse.wav'
  const wav = createToneWav({ fileName: name, seconds: 6, pulseBpm: 120 })
  await startNewProject(page)
  await stubOpenDialog(electronApp, [wav])
  await page.getByRole('button', { name: 'Import', description: 'Import audio files into the library' }).click()
  const badge = libraryItemTempo(page, name)
  const progress = page.getByText('Processing audio', { exact: true })
  await expect(badge).toBeVisible({ timeout: 30_000 })
  await expect(progress).toBeHidden()
  const before = await badge.innerText()

  writeToneWav(wav, { seconds: 6, amplitude: 0 })
  await libraryItem(page, name).click({ button: 'right' })
  await page.getByText('Reanalyse File', { exact: true }).click()
  await expect(progress).toBeVisible()
  await expect(progress).toBeHidden({ timeout: 30_000 })
  await expect(badge).toHaveText(before)

  const folder = makeTrackedTempDir('projects')
  await stubSaveDialog(electronApp, join(folder, 'Grid.silverdaw'))
  await invokeMenuItem(page, 'File', 'Save As')
  await expect(page.getByRole('button', { name: 'Grid', exact: true })).toBeVisible({ timeout: 30_000 })
  const project = readProjectDocument(join(folder, 'Grid', 'Grid.silverdaw'))
  const library = project && findNode(project, 'LIBRARY')
  const item = library && findNode(library, 'ITEM')
  expect(Number(item?.['bpm'])).toBeCloseTo(120, 0)
  expect(item?.['beats']).not.toHaveLength(0)
  expect(item?.['beatAnchorSec']).toBeDefined()
})
