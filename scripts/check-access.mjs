// Run the complete first-launch and invitation flow in a disposable installation.
import { chromium } from 'playwright'
import { makeApp } from '../server/app.ts'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const dir = await mkdtemp(join(tmpdir(), 'fd-first-run-'))
const admin = randomUUID(),
  first = randomUUID()
const app = await makeApp(dir)
const url = await app.listen({ port: 0, host: '127.0.0.1' })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(7000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value)
  const menu = page.locator('.user-trigger')
  const verify = async (password) => {
    await fill('Current password', password)
    await click('Continue')
  }
  const signout = async () => {
    await menu.click()
    await click('Sign out')
    await page.locator('dialog').getByRole('button', { name: 'Sign out' }).click()
  }
  const preferences = async () => {
    await menu.click()
    await click('Server Settings')
    await button('Invite only').waitFor()
  }
  async function projectLinks() {
    for (const [name, suffix] of [
      ['GitHub', ''],
      ['Report an issue', '/issues'],
    ]) {
      const link = page.getByRole('link', { name, exact: true })
      assert.equal(await link.getAttribute('href'), 'https://github.com/zamnzim/FolioDock' + suffix)
      assert.equal(await link.getAttribute('target'), '_blank')
      assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
    }
  }
  const check = async () =>
    assert.ok(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog')].every((d) => d.scrollWidth <= d.clientWidth),
      ),
    )
  async function shot(name, selector) {
    if (!process.argv.includes('--screenshots')) return
    await page.mouse.move(0, 0)
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(Array.from(document.images, (i) => i.decode().catch(() => {})))
    })
    await (selector ? page.locator(selector) : page).screenshot({
      path: 'docs/screenshots/' + name + '.png',
      animations: 'disabled',
      caret: 'hide',
    })
  }
  await page.goto(url)
  await button('Continue').waitFor()
  await projectLinks()
  await check()
  await page.setViewportSize({ width: 1160, height: 1030 })
  await shot('first-run', '.lock-card')
  await fill('Setup code', (await readFile(join(dir, 'setup-code'), 'utf8')).trim())
  await fill('Username', 'Dockmaster')
  await fill('Password', admin)
  await fill('Confirm password', admin)
  await click('Continue')
  const demo = page.getByRole('switch', { name: 'Display demo portfolio' })
  assert.equal(await demo.getAttribute('aria-checked'), 'false')
  await click('Invite only')
  await demo.click()
  await click('Finish setup')
  await button('Account menu for Dockmaster').waitFor()
  await projectLinks()
  await preferences()
  await check()
  await shot('server-settings', 'dialog')
  await click('Generate invite code')
  await verify(admin)
  const invite = await page.locator('.invite-result code').innerText()
  await click('Done')
  await click('Close')
  await menu.click()
  await click('Proxy Settings')
  await button('Save proxy').waitFor()
  await shot('proxy-settings', 'dialog')
  await click('Close')
  await signout()
  await click('Use invite')
  await fill('Invitation code', invite)
  await fill('Username', 'River')
  await fill('Password', first)
  await fill('Confirm password', first)
  await click('Create account')
  await button('Account menu for River').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await menu.click()
  assert.equal(await button('Server Settings').count(), 0)
  await click('Proxy Settings')
  await check()
  await fill('Proxy URL', 'https://proxy.example.org:8443')
  await fill('Proxy username', 'sample')
  await fill('Proxy password', 'sample')
  await click('Save proxy')
  await verify(first)
  await button('Remove proxy').waitFor()
  await check()
  await click('Remove proxy')
  await verify(first)
  await button('Save proxy').waitFor()
  await click('Close')
  await signout()
  await page.locator('.demo-notice').waitFor()
  await check()
  await click('Menu')
  await projectLinks()
  await click('Close menu')
  await click('Log in')
  await fill('Username', 'Dockmaster')
  await fill('Password', admin)
  await click('Sign in')
  await preferences()
  await check()
  assert.equal(await page.locator('.invite-row').count(), 0)
  await click('Open')
  await click('Save server settings')
  await verify(admin)
  await button('Open').waitFor()
  await click('Close')
  await signout()
  await button('Sign up free').waitFor()
  await check()
  await page.setViewportSize({ width: 1440, height: 910 })
  await page.reload({ waitUntil: 'networkidle' })
  await button('Sign up free').waitFor()
  await projectLinks()
  await shot('public-demo')
  await click('Sign up free')
  assert.equal(await page.locator('input[name=invite]').count(), 0)
  await click('Close')
  await click('Log in')
  await fill('Username', 'Dockmaster')
  await fill('Password', admin)
  await click('Sign in')
  await preferences()
  await click('Closed')
  await demo.click()
  await click('Save server settings')
  await verify(admin)
  await button('Closed').waitFor()
  await click('Close')
  await signout()
  await page.locator('.lock-screen').waitFor()
  await projectLinks()
  assert.equal(await button('Create account').count(), 0)
  assert.equal(await page.locator('.demo-notice').count(), 0)
  await page.getByText('New registrations are closed.').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Passed first-run setup, admin policies, guest demo, invitation redemption, user proxy settings, GitHub links and registration shutdown.',
  )
} finally {
  await browser.close()
  await app.close()
}
