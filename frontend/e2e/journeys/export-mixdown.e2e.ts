// J10 — Exporting a mixdown writes a real audio file.
//
// Export is the terminal act of the product: everything else — importing,
// arranging, mixing — exists to reach this file. It is also the single deepest
// path through the stack, because the JUCE engine renders the audio offline and
// writes the artefact itself (ADR 0002), so the renderer only ever sees progress
// messages. No other tier can prove the render actually produced audio.
//
// The assertion is deliberately made against the decoded header rather than the
// UI's "done" state. A progress dialog that closes proves the renderer stopped
// waiting; it does not prove a single sample was written, and a zero-length or
// header-only file is exactly the regression worth catching.

import { existsSync, readdirSync, readFileSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { parseFile } from 'music-metadata'

import { closeSilverdaw, expect, test } from '../fixtures/silverdaw'
import { createToneWav } from '../helpers/audioFixtures'
import { stubOpenDialog, stubSaveDialog } from '../helpers/dialogs'
import { libraryItem } from '../helpers/library'
import { invokeMenuItem } from '../helpers/menu'
import { readProjectDocument } from '../helpers/projectDocument'
import { startNewProject } from '../helpers/startup'
import { makeTrackedTempDir } from '../helpers/tempDirs'
import { dragRulerRange } from '../helpers/timeline'

const AUDIO_FILE = 'e2e-mixdown-source.wav'
const SOURCE_SECONDS = 2

interface WavSummary {
  readonly byteRate: number
  readonly dataBytes: number
  readonly dataOffset: number
  readonly seconds: number
}

/**
 * Minimal RIFF/WAVE reader. Walking the chunks rather than assuming a 44-byte
 * header matters here: the engine is free to emit extra chunks, and a reader
 * that assumed a fixed offset would silently measure the wrong thing.
 */
function readWav(path: string): WavSummary {
  const buf = readFileSync(path)
  expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF')
  expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE')

  let byteRate = 0
  let dataBytes = 0
  let dataOffset = 0
  let offset = 12
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString('ascii')
    const size = buf.readUInt32LE(offset + 4)
    if (id === 'fmt ') byteRate = buf.readUInt32LE(offset + 16)
    if (id === 'data') {
      dataBytes = size
      dataOffset = offset + 8
    }
    offset += 8 + size + (size % 2)
  }

  expect(byteRate).toBeGreaterThan(0)
  return { byteRate, dataBytes, dataOffset, seconds: dataBytes / byteRate }
}

test('exporting a mixdown writes a playable audio file', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const outputDir = makeTrackedTempDir('mixdown')
  const outputPath = join(outputDir, 'E2E Mixdown.wav')
  const wavPath = createToneWav({ fileName: AUDIO_FILE, seconds: SOURCE_SECONDS })

  await startNewProject(page)
  await page.getByRole('button', { name: 'Add Track' }).click()

  // Export is gated until there is audio to render, so the clip has to be on the
  // timeline — not merely in the library — before the menu item does anything.
  await stubOpenDialog(electronApp, [wavPath])
  await page.getByTitle('Import audio file...').click()
  await expect(libraryItem(page, AUDIO_FILE)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTitle('Track already has a clip')).toBeDisabled({ timeout: 30_000 })

  await invokeMenuItem(page, 'File', 'Export Mixdown')

  // The output path is an ordinary text input, so the native picker behind
  // "Browse…" never has to be opened. No overwrite prompt can appear either:
  // the target is a fresh path in a temp directory.
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('textbox').first().fill(outputPath)

  const firstEndOption = dialog.getByRole('group', { name: 'End time' }).getByRole('radio').first()
  await expect(firstEndOption).toHaveAccessibleName(/Trim to end of last clip/)
  await expect(firstEndOption).toBeChecked()
  await expect(dialog.getByRole('group', { name: 'Tail or fade' }).locator('p')).toHaveCount(0)

  const loudness = dialog.getByRole('combobox', { name: 'Loudness' })
  await loudness.selectOption('custom')
  const target = dialog.getByRole('spinbutton', { name: 'Target LUFS' })
  const ceiling = dialog.getByRole('spinbutton', { name: 'Ceiling dBTP' })
  const start = dialog.getByRole('button', { name: 'Export', exact: true })
  const fade = dialog.getByRole('radio', { name: 'Fade out' })
  const noFade = dialog.getByRole('radio', { name: 'No fade' })
  const seconds = dialog.getByLabel('Fade duration (seconds)')
  const tail = dialog.getByLabel('Tail (seconds)')
  await expect(noFade).toBeChecked()
  await expect(seconds).toBeDisabled()
  const endTime = dialog.getByLabel('Fixed end time')
  await expect(endTime).toBeDisabled()
  const endBox = await endTime.boundingBox()
  const tailBox = await tail.boundingBox()
  const fadeBox = await seconds.boundingBox()
  expect(fadeBox?.y).toBe(endBox?.y)
  expect(tailBox?.x).toBe(fadeBox?.x)
  await tail.fill('61')
  await expect(start).toBeDisabled()
  await expect(tail).toHaveAttribute('aria-invalid', 'true')
  await tail.fill('3')
  await fade.check()
  await expect(tail).toBeDisabled()
  await seconds.fill('2.5')
  await expect(start).toBeDisabled()
  await dialog.getByRole('radio', { name: 'Fixed time' }).check()
  await endTime.fill('0:30')
  await expect(start).toBeDisabled()
  await expect(dialog.getByText('Enter a fade longer than zero and no more than 2 seconds.')).toBeVisible()
  await seconds.fill('2')
  await expect(start).toBeEnabled()
  await dialog.getByRole('radio', { name: 'Trim to end of last clip' }).check()
  await seconds.fill('0.5')
  await target.fill('-10')
  await expect(dialog).toBeVisible()
  await ceiling.clear()
  await expect(start).toBeDisabled()
  await ceiling.pressSequentially('-1')
  await expect(start).toBeEnabled()
  await dialog.getByRole('button', { name: 'Increase target LUFS' }).click()
  await expect(target).toHaveValue('-9.9')
  await target.press('ArrowDown')
  await expect(target).toHaveValue('-10')
  await dialog.getByRole('button', { name: 'Decrease ceiling dBTP' }).click()
  await expect(ceiling).toHaveValue('-1.1')
  await start.click()

  // Rendering is offline work in the engine, so allow generous time. Polling the
  // file rather than the progress dialog keeps the wait tied to the artefact.
  await expect
    .poll(
      () => {
        try {
          return readFileSync(outputPath).length
        } catch {
          return 0
        }
      },
      { timeout: 60_000, message: `expected a mixdown at ${outputPath}` }
    )
    .toBeGreaterThan(1024)

  // Let the engine finish flushing before parsing, so the chunk walk reads a
  // complete document rather than a partial one.
  await expect(page.getByRole('alertdialog')).toBeHidden({ timeout: 60_000 })

  const wav = readWav(outputPath)
  expect(wav.dataBytes).toBeGreaterThan(0)

  // The render covers the clip and nothing more. With "Trim to end of last clip"
  // selected the artefact's length is the clip's length, so this is a real check on
  // what was rendered rather than a restatement of the default project duration.
  expect(wav.seconds).toBeCloseTo(SOURCE_SECONDS, 4)
  const pcm = readFileSync(outputPath)
  const peak = (fromSeconds: number): number => {
    const offset = wav.dataOffset + Math.round(fromSeconds * wav.byteRate / 4) * 4
    let max = 0
    for (let i = 0; i < wav.byteRate * 0.01; i += 4) max = Math.max(max, Math.abs(pcm.readInt16LE(offset + i)))
    return max
  }
  expect(peak(1.75) / peak(1)).toBeCloseTo(0.5, 1)
  expect(peak(1.98)).toBeLessThan(peak(1) * 0.05)

  await invokeMenuItem(page, 'File', 'Export Mixdown')
  await expect(loudness).toHaveValue('custom')
  await expect(target).toHaveValue('-10')
  await expect(ceiling).toHaveValue('-1.1')
  await expect(fade).toBeChecked()
  await expect(seconds).toHaveValue('0.5')
  await noFade.check()
  await expect(tail).toBeEnabled()
  await expect(tail).toHaveValue('3')
})

async function publishedBatch(parent: string): Promise<string> {
  const batches = (): string[] => existsSync(parent)
    ? readdirSync(parent).filter(name => /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-\d+)?$/.test(name))
    : []
  await expect.poll(batches, { timeout: 60_000 }).toHaveLength(1)
  return join(parent, batches()[0])
}

test('both export dialogs opt in to exactly the selected ruler range', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const root = makeTrackedTempDir('range-export')
  const name = 'Range export'
  const dialog = page.getByRole('dialog')
  const checkbox = dialog.getByRole('checkbox', { name: 'Export selected range only' })
  await startNewProject(page)
  await page.getByRole('button', { name: 'Add Track' }).click()
  await stubOpenDialog(electronApp, [createToneWav({ fileName: AUDIO_FILE, seconds: 4 })])
  await page.getByTitle('Import audio file...').click()
  await expect(page.getByTitle('Track already has a clip')).toBeDisabled({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Add Track' }).click()
  for (const command of ['Export Mixdown', 'Export Tracks']) {
    await invokeMenuItem(page, 'File', command)
    await expect(checkbox).toBeDisabled()
    await expect(checkbox).not.toBeChecked()
    const controlSize = await dialog.getByLabel('Format', { exact: true }).evaluate(el => getComputedStyle(el).fontSize)
    await expect(dialog.getByText('Export selected range only', { exact: true })).toHaveCSS('font-size', controlSize)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
  await dragRulerRange(page, 40, 220)
  await expect(page.getByTitle('Loop Selection (off) (L)')).toBeEnabled()
  await stubSaveDialog(electronApp, join(root, `${name}.silverdaw`))
  await invokeMenuItem(page, 'File', 'Save As')
  const projectFile = join(root, name, `${name}.silverdaw`)
  await expect.poll(() => readProjectDocument(projectFile)?.viewTimelineSelectionStartMs).toBeGreaterThan(0)
  const project = readProjectDocument(projectFile)!
  const startMs = Number(project.viewTimelineSelectionStartMs)
  const endMs = Number(project.viewTimelineSelectionEndMs)
  const sampleRate = 48000
  const frames = Math.round(endMs * sampleRate / 1000) - Math.round(startMs * sampleRate / 1000)
  expect(frames).toBeGreaterThan(0)
  for (const command of ['Export Mixdown', 'Export Tracks']) {
    await invokeMenuItem(page, 'File', command)
    await expect(checkbox).toBeEnabled()
    await expect(checkbox).not.toBeChecked()
    await checkbox.check()
    await dialog.getByLabel('Sample rate').selectOption(String(sampleRate))
    const mixFile = join(root, 'mix.wav')
    if (command === 'Export Mixdown') {
      await expect(dialog.getByRole('radio', { name: 'Trim to end of last clip' })).toBeDisabled()
      await expect(dialog.getByLabel('Start from bar')).toBeDisabled()
      const fade = dialog.getByRole('radio', { name: 'Fade out' })
      await fade.check()
      await dialog.getByRole('radio', { name: 'No fade' }).check()
      await expect(dialog.getByLabel('Tail (seconds)')).toBeDisabled()
      await fade.check()
      await dialog.getByLabel('Fade duration (seconds)').fill('0.25')
      await dialog.getByRole('textbox').first().fill(mixFile)
    } else {
      await expect(dialog.getByRole('radio', { name: 'Fade out' })).toHaveCount(0)
      await expect(dialog.getByLabel('Tail (seconds)', { exact: true })).toBeDisabled()
    }
    await dialog.getByRole('button', { name: 'Export', exact: true }).click()
    if (command === 'Export Mixdown') {
      await expect.poll(() => existsSync(mixFile), { timeout: 60_000 }).toBe(true)
      expect(Math.round(readWav(mixFile).seconds * sampleRate)).toBe(frames)
    } else {
      const batch = await publishedBatch(join(root, name, 'export'))
      const tracks = readdirSync(batch)
      expect(tracks).toHaveLength(2)
      for (const track of tracks) expect(Math.round(readWav(join(batch, track)).seconds * sampleRate)).toBe(frames)
    }
    await expect(page.getByRole('alertdialog')).toBeHidden()
    await invokeMenuItem(page, 'File', command)
    await expect(checkbox).toBeEnabled()
    await expect(checkbox).not.toBeChecked()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
})

test('Export Tracks remembers a selective export and preserves full arrangement length', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const projects = makeTrackedTempDir('track-export')
  const name = 'Aligned Tracks'
  const defaultFolder = join(projects, name, 'export')
  const source = createToneWav({ fileName: AUDIO_FILE, seconds: SOURCE_SECONDS })
  await startNewProject(page)
  await page.getByRole('button', { name: 'Add Track' }).click()
  await stubOpenDialog(electronApp, [source])
  await page.getByTitle('Import audio file...').click()
  await expect(page.getByTitle('Track already has a clip')).toBeDisabled({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Add Track' }).click()
  await stubSaveDialog(electronApp, join(projects, `${name}.silverdaw`))
  await invokeMenuItem(page, 'File', 'Export Tracks')
  const dialog = page.getByRole('dialog', { name: 'Export Tracks' })
  const format = dialog.getByLabel('Format', { exact: true })
  await expect(format).toHaveValue('wav')
  await expect(dialog.getByLabel('Bit depth')).toHaveValue('24')
  const tail = dialog.getByLabel('Tail (seconds)', { exact: true })
  expect(Math.abs(await tail.evaluate(el => el.getBoundingClientRect().top)
    - await dialog.getByLabel('Sample rate').evaluate(el => el.getBoundingClientRect().top))).toBeLessThanOrEqual(2)
  await tail.fill('0.5')
  await expect(tail).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByRole('button', { name: 'Save and Export' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Increase tail' }).click()
  await expect(tail).toHaveValue('1')
  await expect(tail).toHaveAttribute('aria-invalid', 'false')
  await dialog.getByRole('button', { name: 'Decrease tail' }).click()
  await expect(dialog.getByLabel('Include track effects')).toBeChecked()
  await expect(dialog.getByRole('button', { name: 'Tracks: All 2 selected' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Save and Export' }).click()
  const batch = await publishedBatch(defaultFolder)
  const files = readdirSync(batch)
  expect(files.sort()).toEqual(['Track 2.wav', AUDIO_FILE])
  const first = readWav(join(batch, AUDIO_FILE))
  expect(first.seconds).toBeGreaterThan(1)
  expect(readWav(join(batch, 'Track 2.wav'))).toEqual(first)
  await expect(page.getByRole('alertdialog')).toBeHidden()

  // App accelerators defer while the imported source is still being analysed.
  await expect(page.getByText('Processing audio', { exact: true })).toBeHidden({ timeout: 30_000 })
  await invokeMenuItem(page, 'File', 'Save', { exact: true })
  const dirty = page.getByTitle('Unsaved changes', { exact: true })
  await expect(dirty).toBeHidden()
  await page.keyboard.press('Control+Shift+M')
  const folder = dialog.getByLabel('Output folder')
  await expect(folder).toHaveValue(defaultFolder)
  const alternate = makeTrackedTempDir('selected-tracks')
  await stubOpenDialog(electronApp, [alternate])
  await dialog.getByRole('button', { name: 'Browse' }).click()
  await expect(folder).toHaveValue(alternate)
  const trackPicker = dialog.getByRole('button', { name: 'Tracks: All 2 selected' })
  await trackPicker.click()
  const pickerSize = await trackPicker.evaluate(el => getComputedStyle(el).fontSize)
  await expect(dialog.getByText('Select all tracks', { exact: true })).toHaveCSS('font-size', pickerSize)
  await dialog.getByText('Select all tracks', { exact: true }).click()
  const start = dialog.getByRole('button', { name: 'Export', exact: true })
  await expect(start).toBeDisabled()
  const secondTrack = dialog.getByRole('checkbox', { name: 'Track 2', exact: true })
  const secondRow = dialog.locator('label').filter({ hasText: /^Track 2$/ })
  await secondRow.click() // Middle of the row, beyond the name and checkbox.
  await expect(secondTrack).toBeChecked()
  await dialog.getByText('Track 2', { exact: true }).click()
  await expect(secondTrack).not.toBeChecked()
  await secondTrack.press('Space')
  await expect(secondTrack).toBeChecked()
  await dialog.getByLabel('Bit depth').selectOption('32')
  const reference = (await parseFile(join(batch, 'Track 2.wav'))).format
  for (const [type, container] of [['flac', 'FLAC'], ['aiff', 'AIFF'], ['mp3', 'MPEG']] as const) {
    await format.selectOption(type)
    if (type === 'mp3') {
      await dialog.getByLabel('Bitrate').selectOption('320')
    } else {
      await expect(dialog.getByLabel('Bit depth')).toHaveValue('24')
    }
    const output = type === 'flac' ? alternate : makeTrackedTempDir(type)
    await folder.fill(output)
    await start.click()
    const selectiveBatch = await publishedBatch(output)
    const filename = `Track 2.${type}`
    expect(readdirSync(selectiveBatch)).toEqual([filename])
    const audio = (await parseFile(join(selectiveBatch, filename))).format
    expect(audio.container).toContain(container)
    expect(audio.sampleRate).toBe(reference.sampleRate)
    if (type === 'mp3') {
      expect(audio.bitrate).toBe(320_000)
    } else {
      expect(audio.duration).toBe(first.seconds)
      expect(audio.bitsPerSample).toBe(24)
    }

    await expect(page.getByRole('alertdialog')).toBeHidden()
    await expect(dirty).toBeHidden()
    await page.keyboard.press('Control+Shift+M')
    await expect(folder).toHaveValue(output)
    await expect(format).toHaveValue(type)
  }
  await dialog.getByRole('button', { name: 'Tracks: 1 of 2 selected' }).click()
  await expect(secondTrack).toBeChecked()
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  const firstName = await page.getByTitle(/ — click to rename$/).first().innerText()
  await page.getByRole('button', { name: `Export ${firstName}…`, exact: true }).click()
  await dialog.getByRole('button', { name: 'Tracks: 1 of 2 selected' }).click()
  await expect(dialog.getByRole('checkbox', { name: firstName, exact: true })).toBeChecked()
  await expect(secondTrack).not.toBeChecked()
  const singleFolder = makeTrackedTempDir('header-track')
  await folder.fill(singleFolder)
  await start.click()
  expect(readdirSync(await publishedBatch(singleFolder))).toEqual([`${firstName}.mp3`])
  await expect(page.getByRole('alertdialog')).toBeHidden()
  await expect(dirty).toBeHidden()
  await page.getByRole('button', { name: 'Add Track' }).click()
  await expect(dirty).toBeVisible()
  await stubOpenDialog(electronApp, [join(projects, name, `${name}.silverdaw`)])
  await invokeMenuItem(page, 'File', 'Open Project')
  await page.getByRole('button', { name: "Don't Save" }).click()
  await expect(dirty).toBeHidden()
  await invokeMenuItem(page, 'File', 'Export Tracks')
  await expect(folder).toHaveValue(singleFolder)
  await expect(format).toHaveValue('mp3')
  await dialog.getByRole('button', { name: 'Tracks: 1 of 2 selected' }).click()
  await expect(secondTrack).toBeChecked()
})

test('exports remember preferences without hiding unsaved work from crash recovery', async ({ launchApp }) => {
  const first = await launchApp({ preferences: { autosave: { enabled: true, intervalSeconds: 600 } } })
  const { page, electronApp } = first
  const root = makeTrackedTempDir('export-recovery')
  const name = 'Recovery'
  const projectFile = join(root, name, `${name}.silverdaw`)
  const mixFile = join(root, 'remember.flac')
  const addTrack = page.getByRole('button', { name: 'Add Track' })
  const dialog = page.getByRole('dialog')

  await startNewProject(page)
  await addTrack.click()
  await stubOpenDialog(electronApp, [createToneWav({ fileName: AUDIO_FILE, seconds: SOURCE_SECONDS })])
  await page.getByTitle('Import audio file...').click()
  await expect(page.getByTitle('Track already has a clip')).toBeDisabled({ timeout: 30_000 })
  await expect(page.getByText('Processing audio', { exact: true })).toBeHidden({ timeout: 30_000 })
  await stubSaveDialog(electronApp, join(root, `${name}.silverdaw`))
  await invokeMenuItem(page, 'File', 'Save As')
  await expect.poll(() => existsSync(projectFile)).toBe(true)
  await expect(page.getByLabel('Unsaved changes')).toBeHidden()
  // Recovery ignores sub-second differences between an original and its autosave.
  const earlier = new Date((Math.floor(Date.now() / 1000) - 60) * 1000)
  utimesSync(projectFile, earlier, earlier)
  const savedTime = statSync(projectFile).mtimeMs
  await addTrack.click()
  await expect(page.getByLabel('Unsaved changes')).toBeVisible()

  await invokeMenuItem(page, 'File', 'Export Tracks')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  await publishedBatch(join(root, name, 'export'))
  await expect(page.getByRole('alertdialog')).toBeHidden()
  expect(statSync(projectFile).mtimeMs).toBeCloseTo(savedTime, 0)

  await invokeMenuItem(page, 'File', 'Export Mixdown')
  await dialog.getByLabel('Format', { exact: true }).selectOption('flac')
  await dialog.getByRole('textbox').first().fill(mixFile)
  await dialog.getByRole('radio', { name: 'Trim to end of last clip' }).check()
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  await expect.poll(() => existsSync(mixFile), { timeout: 30_000 }).toBe(true)
  await expect(page.getByRole('alertdialog')).toBeHidden()
  expect(statSync(projectFile).mtimeMs).toBeCloseTo(savedTime, 0)

  await closeSilverdaw(first, { keepProfile: true })
  const next = await launchApp({ userDataDir: first.userDataDir })
  const recovery = next.page.getByRole('dialog').filter({ hasText: 'Recover Unsaved Work' })
  await expect(recovery.getByText(name, { exact: true })).toBeVisible({ timeout: 60_000 })
  await recovery.getByRole('button', { name: 'Restore' }).click()
  await expect(next.page.getByLabel('Unsaved changes')).toBeVisible()
  await stubOpenDialog(next.electronApp, [projectFile])
  await invokeMenuItem(next.page, 'File', 'Open Project')
  await next.page.getByRole('button', { name: "Don't Save" }).click()
  await expect(next.page.getByLabel('Unsaved changes')).toBeHidden()
  await invokeMenuItem(next.page, 'File', 'Export Mixdown')
  const reopened = next.page.getByRole('dialog', { name: 'Export Mixdown' })
  await expect(reopened.getByLabel('Format', { exact: true })).toHaveValue('flac')
  await expect(reopened.getByRole('textbox').first()).toHaveValue(mixFile)
})
