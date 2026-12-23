import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { closeSilverdaw, expect, test } from '../fixtures/silverdaw'
import { createToneWav, writeToneWav } from '../helpers/audioFixtures'
import { stubOpenDialog } from '../helpers/dialogs'
import { libraryItem, libraryItemTempo, libraryItems } from '../helpers/library'
import { startNewProject } from '../helpers/startup'

test('AIFF uses the engine decoder for Files detection and library import', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const wav = createToneWav({ seconds: 4, pulseBpm: 120, chordHz: [261.63, 329.63, 392] })
  const root = dirname(wav)
  const pcm = (await readFile(wav)).subarray(44).swap16()
  // Stereo 16-bit PCM, with 44100 Hz in AIFF's 80-bit extended format.
  const header = Buffer.alloc(54)
  header.write('FORM')
  header.writeUInt32BE(46 + pcm.length, 4)
  header.write('AIFFCOMM', 8)
  header.writeUInt32BE(18, 16)
  header.writeUInt16BE(2, 20)
  header.writeUInt32BE(pcm.length / 4, 22)
  header.writeUInt16BE(16, 26)
  header.writeUInt32BE(0x400eac44, 28)
  header.write('SSND', 38)
  header.writeUInt32BE(pcm.length + 8, 42)
  await writeFile(join(root, 'chord.aiff'), Buffer.concat([header, pcm]))
  await startNewProject(page)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await stubOpenDialog(electronApp, [root])
  await page.getByRole('button', { name: 'Add a folder to the file browser' }).click()
  const row = page.getByRole('treeitem').filter({ hasText: 'chord' })
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Detect BPM and Key' }).click()
  await expect(row.getByLabel(/^BPM: \d/)).toBeVisible({ timeout: 30_000 })
  await expect(row.getByLabel(/^Key: .* (major|minor)/)).toBeVisible()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Import into Library' }).click()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(libraryItemTempo(page, 'chord.aiff')).toBeVisible({ timeout: 30_000 })
  expect((await readdir(join(silverdaw.userDataDir, 'file-analysis'))).filter((name) => name.endsWith('.wav'))).toEqual([])
})

test('folder analysis includes collapsed subfolders without importing the tracks', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const tone = { seconds: 4, pulseBpm: 120, chordHz: [261.63, 329.63, 392] }
  const root = dirname(createToneWav({ ...tone, fileName: 'single.wav' }))
  // Keep a visible backlog beyond the five active slots.
  for (let i = 1; i <= 6; i++) writeToneWav(join(root, `single-${i}.wav`), tone)
  const album = join(root, 'Album')
  await mkdir(album)
  writeToneWav(join(album, 'track.wav'), tone)
  await startNewProject(page)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await stubOpenDialog(electronApp, [root])
  await page.getByRole('button', { name: 'Add a folder to the file browser' }).click()
  const folders = page.getByRole('treeitem')
  const nested = folders.filter({ hasText: 'Album' })
  await expect(nested).toHaveAttribute('aria-expanded', 'false')
  const folder = folders.first()
  await expect(folder).toContainText('(8)')
  await folder.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Detect BPM and Key (8 files)' }).click()
  const progress = folder.getByRole('progressbar', { name: 'BPM and key analysis' })
  await expect(progress).toHaveAttribute('aria-valuemax', '8')
  await expect(folder).toContainText(/Analysing \d of 8/)
  await expect(folders.getByText('Queued', { exact: true }).first().locator('svg.animate-spin')).toBeVisible()
  await expect(progress).toBeHidden({ timeout: 60_000 })
  await expect(folder).toContainText('(8)')
  await expect(folders.getByLabel(/^BPM: \d/)).toHaveCount(7)
  await nested.click()
  await expect(folders.getByLabel(/^BPM: \d/)).toHaveCount(8, { timeout: 60_000 })
  await expect(folders.getByLabel(/^Key: .* (major|minor)/)).toHaveCount(8)
  await expect(page.getByLabel('Unsaved changes')).toBeHidden()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(libraryItems(page)).toHaveCount(0)
})

test('reload resumes pending analysis and only failed files need a manual retry', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const root = dirname(createToneWav({ fileName: 'silence.wav', amplitude: 0 }))
  const broken = join(root, 'broken.wav')
  await writeFile(broken, 'invalid audio')
  await startNewProject(page)
  const files = page.getByRole('button', { name: 'Files', exact: true })
  await files.click()
  await stubOpenDialog(electronApp, [root])
  await page.getByRole('button', { name: 'Add a folder to the file browser' }).click()
  const rows = page.getByRole('treeitem')
  const folder = rows.first()
  await expect(folder).toContainText('(2)')
  await folder.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Detect BPM and Key (2 files)' }).click()
  await expect(folder.getByRole('progressbar')).toBeVisible()
  await page.reload()
  await startNewProject(page)
  await files.click()
  await expect(folder).toContainText('1 failed', { timeout: 30_000 })
  await expect(rows.getByLabel('Key: Unknown')).toHaveCount(1)
  await expect(rows.getByLabel('BPM: Unknown')).toHaveCount(1)
  await expect(rows.getByRole('button', { name: 'Retry Analysis' })).toHaveCount(1)
  writeToneWav(broken, { seconds: 4, pulseBpm: 120 })
  await folder.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Retry Failed Files (1)' }).click()
  await expect(rows.getByLabel(/^BPM: \d/)).toHaveCount(1, { timeout: 30_000 })
  await expect(folder).not.toContainText('failed')
  await expect(folder.getByRole('progressbar')).toBeHidden()
})

test('Files analyses a selection without importing, then reuses the results after restart', async ({ launchApp }) => {
  const name = 'first.wav'
  const tone = { seconds: 8, pulseBpm: 120, chordHz: [261.63, 329.63, 392] }
  const path = createToneWav({ ...tone, fileName: name })
  const root = dirname(path)
  writeToneWav(join(root, 'second.wav'), tone)
  const first = await launchApp()
  const { page } = first
  await startNewProject(page)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await stubOpenDialog(first.electronApp, [root])
  await page.getByRole('button', { name: 'Add a folder to the file browser' }).click()
  const rows = page.getByRole('treeitem').filter({ hasText: 'WAV' })
  await expect(rows).toHaveCount(2)
  await expect(page.getByRole('treeitem').first()).toContainText('(2)')
  await rows.first().click()
  await rows.last().click({ modifiers: ['Shift'] })
  await rows.first().click({ button: 'right' })
  await page.getByText('Detect BPM and Key (2 files)', { exact: true }).click()
  await expect(rows.getByLabel(/^BPM: \d+\.\d{2}$/)).toHaveCount(2, { timeout: 60_000 })
  await expect(rows.getByLabel(/^Key: .* (major|minor)/)).toHaveCount(2)
  const tree = page.getByRole('tree')
  const [keyHeading, bpmHeading, key, bpm, type] = await Promise.all([
    tree.getByText('Key', { exact: true }).boundingBox(),
    tree.getByText('BPM', { exact: true }).boundingBox(),
    rows.first().getByLabel(/^Key:/).boundingBox(),
    rows.first().getByLabel(/^BPM:/).boundingBox(),
    rows.first().getByText('WAV', { exact: true }).boundingBox()
  ])
  expect(bpm!.x + bpm!.width).toBeCloseTo(bpmHeading!.x + bpmHeading!.width, 0)
  expect(key!.x).toBeCloseTo(keyHeading!.x, 0)
  expect(bpm!.x - (key!.x + key!.width)).toBeGreaterThanOrEqual(20)
  expect(type!.x - (bpm!.x + bpm!.width)).toBeGreaterThanOrEqual(20)
  // An empty inline block sits on the text baseline.
  const [keyBaseline, bpmBaseline] = await rows.first().getByLabel(/^(Key|BPM):/).evaluateAll(
    (cells) => cells.map((cell) => {
      const marker = document.createElement('span')
      marker.style.display = 'inline-block'
      cell.append(marker)
      const baseline = marker.getBoundingClientRect().bottom
      marker.remove()
      return baseline
    })
  )
  expect(bpmBaseline).toBe(keyBaseline)
  await expect(page.getByText('Processing audio', { exact: true })).toBeHidden()
  await expect(page.getByLabel('Unsaved changes')).toBeHidden()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(libraryItems(page)).toHaveCount(0)

  await closeSilverdaw(first, { keepProfile: true })
  // Distinct from the fixture so a fresh detection cannot pass the import assertions.
  const cache = join(first.userDataDir, 'file-analysis')
  const entries = await readdir(cache)
  expect(entries).toHaveLength(2)
  for (const entry of entries) {
    const resultPath = join(cache, entry)
    const result = JSON.parse(await readFile(resultPath, 'utf8'))
    result.tempo.bpm = 137
    result.key = 'Bb minor'
    await writeFile(resultPath, JSON.stringify(result))
  }
  const next = await launchApp({ userDataDir: first.userDataDir })
  await startNewProject(next.page)
  await next.page.getByRole('button', { name: 'Files', exact: true }).click()
  const folder = next.page.getByRole('treeitem').first()
  await expect(folder).toBeVisible()
  if (await folder.getAttribute('aria-expanded') !== 'true') await folder.click()
  const file = next.page.getByRole('treeitem').filter({ hasText: 'first' })
  await expect(file.getByLabel('BPM: 137.00')).toContainText('137.00')
  const keyCell = file.getByLabel('Key: Bb minor')
  expect(await keyCell.evaluate((cell) => cell.scrollWidth <= cell.clientWidth)).toBe(true)
  const library = next.page.getByRole('button', { name: 'Library', exact: true })
  await file.dragTo(library)
  await library.click()
  await expect(libraryItemTempo(next.page, name)).toContainText('137.00 BPM', { timeout: 30_000 })
  await expect(libraryItem(next.page, name).getByTitle('Detected key')).toHaveText('Bb minor')

  await expect(next.page.getByText('Processing audio', { exact: true })).toBeHidden()
  // Electron needs an OS-backed File; a synthetic in-memory drop has no path.
  const input = await next.page.evaluateHandle(() => {
    const element = document.createElement('input')
    element.type = 'file'
    return element
  })
  await input.setInputFiles(join(root, 'second.wav'))
  await library.evaluate((target, source) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(source.files![0]!)
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  }, input)
  await input.dispose()
  await expect(libraryItemTempo(next.page, 'second.wav')).toContainText('137.00 BPM', { timeout: 30_000 })
  await expect(libraryItem(next.page, 'second.wav').getByTitle('Detected key')).toHaveText('Bb minor')
})
