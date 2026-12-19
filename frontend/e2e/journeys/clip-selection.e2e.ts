import { expect, test } from '../fixtures/silverdaw'
import { stubOpenDialog } from '../helpers/dialogs'
import { copyProjectFixtureWithClips } from '../helpers/projectFixtures'
import { waitForStartupReady } from '../helpers/startup'
import { firstTrackPoint } from '../helpers/timeline'

test('the status bar counts a clip range and updates as clips are toggled', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const projectFile = copyProjectFixtureWithClips(3, 1_000)
  await waitForStartupReady(page)
  await stubOpenDialog(electronApp, [projectFile])
  await page.getByRole('button', { name: 'Open Project…' }).click()
  await expect(page.getByTitle('Track already has a clip')).toBeDisabled()
  const canvas = page.locator('main canvas')
  await expect(canvas).toBeVisible()

  // At the default zoom each one-second clip spans 100 px.
  const first = await firstTrackPoint(page, 50)
  const cut = await firstTrackPoint(page, 100)
  const second = await firstTrackPoint(page, 150)
  const third = await firstTrackPoint(page, 250)
  // The canvas can appear before the clips accept input. Probe the first cut.
  await expect.poll(async () => {
    await page.mouse.move(first.x, first.y)
    await page.mouse.move(cut.x, cut.y)
    return canvas.evaluate((el) => getComputedStyle(el).cursor)
  }).toBe('ew-resize')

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
