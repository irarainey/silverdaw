import { expect, test } from '../fixtures/silverdaw'
import { startNewProject } from '../helpers/startup'
import { closeMenu, invokeMenuItem, menuItem, openMenu } from '../helpers/menu'
import { windowHitTest } from '../helpers/windowHitTest'

test('Light theme dims the menu shortcut with its disabled command', async ({ launchApp }) => {
  const { page } = await launchApp({ preferences: { ui: { theme: 'light' } } })
  await startNewProject(page)
  await openMenu(page, 'Edit')
  const undo = menuItem(page, 'Undo')
  const shortcut = undo.getByText('Ctrl+Z')
  await expect(undo).toBeDisabled()
  const disabled = await undo.evaluate(el => getComputedStyle(el).color)
  await expect(shortcut).toHaveCSS('color', disabled)
  await closeMenu(page)

  await page.getByRole('button', { name: 'Add Track', exact: true }).click()
  await openMenu(page, 'Edit')
  await expect(undo).toBeEnabled()
  await expect(undo).not.toHaveCSS('color', disabled)
  await expect(shortcut).not.toHaveCSS('color', disabled)
})

test('Help and About open the Silverdaw YouTube tutorial channel', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  await startNewProject(page)
  const opened = await electronApp.evaluateHandle(({ shell }) => {
    const urls: string[] = []
    shell.openExternal = async url => { urls.push(url) }
    return urls
  })
  const channel = 'https://www.youtube.com/@silverdaw_app'
  await invokeMenuItem(page, 'Help', 'YouTube Tutorials')
  await expect.poll(() => opened.jsonValue()).toEqual([channel])
  await invokeMenuItem(page, 'Help', 'About Silverdaw')
  await page.getByRole('dialog').getByRole('button', { name: /tutorials on YouTube/ }).click()
  await expect.poll(() => opened.jsonValue()).toEqual([channel, channel])
})

test('inline links stay borderless and underline on keyboard focus', async ({ silverdaw: { page } }) => {
  await startNewProject(page)
  const importLink = page.locator('.library-panel-body').getByRole('button', { name: 'Import', exact: true })
  await expect(importLink).toHaveCSS('border-top-width', '0px')

  await openMenu(page, 'Help')
  await menuItem(page, 'About Silverdaw').click()
  const dialog = page.getByRole('dialog')
  const website = dialog.getByRole('button', { name: 'Website' })
  await expect(website).toHaveCSS('border-top-width', '0px')
  await website.hover()
  await expect(website).toHaveCSS('text-decoration-line', 'underline')
  await website.focus()
  await page.keyboard.press('Tab')
  const source = dialog.getByRole('button', { name: 'Source code' })
  await expect(source).toBeFocused()
  await expect(source).toHaveCSS('text-decoration-line', 'underline')
  await expect(source).toHaveCSS('box-shadow', 'none')
})

test('clicking outside the menu dismisses it without consuming the click', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  await startNewProject(page)
  const titlebar = page.locator('header.titlebar')
  const about = menuItem(page, 'About Silverdaw')

  await openMenu(page, 'Help')
  await titlebar.getByRole('button', { name: 'Rename project' }).click()
  await expect(about).toBeHidden()
  await expect(titlebar.getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Escape')

  await openMenu(page, 'Help')
  const spacer = await titlebar.locator(':scope > .flex-1').boundingBox()
  if (!spacer) throw new Error('Title-bar drag spacer has no visible bounds')
  const point = { x: spacer.x + spacer.width * 0.9, y: spacer.y + spacer.height / 2 }
  // DOM clicks bypass Windows routing. The caption must actually receive this press,
  // then become a native drag region again once the menu has closed.
  await expect.poll(() => windowHitTest(electronApp, [point])).toEqual([1])
  await page.mouse.click(point.x, point.y)
  await expect(about).toBeHidden()
  await expect.poll(() => windowHitTest(electronApp, [point])).toEqual([2])

  await openMenu(page, 'Help')
  await page.getByRole('button', { name: 'Add Track', exact: true }).click()
  await expect(about).toBeHidden()
  await openMenu(page, 'Help')
  await page.getByTitle('Mute', { exact: true }).click()
  await expect(about).toBeHidden()
  await expect(page.getByTitle('Unmute', { exact: true })).toBeVisible()
})

test('Windows routes title-bar controls to the app and preserves window dragging', async ({
  silverdaw
}) => {
  const { page, electronApp } = silverdaw
  await startNewProject(page)

  for (const maximized of [false, true]) {
    await electronApp.evaluate(({ BrowserWindow }, maximized) => {
      const win = BrowserWindow.getAllWindows()[0]!
      if (maximized) win.maximize()
      else {
        win.unmaximize()
        win.setSize(1100, 750)
      }
    }, maximized)

    await expect.poll(async () => {
      const titlebar = page.locator('header.titlebar')
      const controls = [
        ...['File', 'Edit', 'View', 'Help'].map((name) =>
          titlebar.getByRole('button', { name, exact: true })
        ),
        titlebar.getByRole('button', { name: 'Untitled', exact: true }),
        titlebar.getByRole('button', { name: 'Rename project', exact: true }),
        ...['Minimise', 'Maximise or restore', 'Close'].map((name) =>
          titlebar.getByRole('button', { name, exact: true })
        ),
        titlebar.getByLabel('Silverdaw', { exact: true })
      ]
      const points = await Promise.all(controls.map(async (control) => {
        const box = await control.boundingBox()
        if (!box) throw new Error('Title-bar control has no visible bounds')
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }))
      const spacer = await titlebar.locator(':scope > .flex-1').boundingBox()
      if (!spacer) throw new Error('Title-bar drag spacer has no visible bounds')
      points.push({ x: spacer.x + spacer.width * 0.9, y: spacer.y + spacer.height / 2 })
      return windowHitTest(electronApp, points)
    }, { message: `Windows hit regions (maximised: ${maximized})` }).toEqual([
      1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2 // HTCLIENT for controls; HTCAPTION for drag areas.
    ])

    for (const { menu, item } of [
      { menu: 'File', item: 'Open Project' },
      { menu: 'Edit', item: 'Preferences' },
      { menu: 'View', item: 'Zoom In' },
      { menu: 'Help', item: 'About Silverdaw' }
    ]) {
      await openMenu(page, menu)
      await expect(menuItem(page, item)).toBeVisible()
      await closeMenu(page)
    }
    await openMenu(page, 'Help')
    await menuItem(page, 'About Silverdaw').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  }
})
