import { chromium } from 'playwright'
import { seededApp } from '../test/fixture.ts'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { TOTP, Secret } from 'otpauth'
import assert from 'node:assert/strict'

const admin = randomUUID(),
  password = randomUUID(),
  updated = randomUUID()
const app = await seededApp(await mkdtemp(join(tmpdir(), 'fd-account-ui-')), admin)
const url = (await app.listen({ port: 0, host: '127.0.0.1' })).replace('127.0.0.1', 'localhost')
const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 845 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const field = (name, value) => page.getByLabel(name, { exact: true }).fill(value)
  const dialog = page.locator('dialog')
  const menu = page.locator('.user-trigger')
  const security = async () => {
    await menu.click()
    await click('Security Settings')
  }
  const verify = async (pass = password) => {
    await field('Current password', pass)
    await click('Continue')
  }
  const auth = async () => {
    await verify(updated)
    await click('Use a passkey')
  }
  const signout = async () => {
    await menu.click()
    await click('Sign out')
    await dialog.getByRole('button', { name: 'Sign out' }).click()
    await page.locator('.lock-screen').waitFor()
  }
  const checkWidth = async () =>
    assert.ok(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog')].every((d) => d.scrollWidth <= d.clientWidth),
      ),
    )
  await page.goto(url)
  await click('Create account')
  await field('Username', 'Blue-Wave')
  await field('Password', password)
  await field('Confirm password', password)
  await click('Create account')
  await menu.waitFor()
  await checkWidth()
  await menu.click()
  assert.equal(await button('Users').count(), 0)
  await click('Profile Settings')
  assert.equal(await page.locator('input[type=file]').count(), 0)
  await click('My NFTs')
  await dialog.getByText(/No eligible artwork/).waitFor()
  await click('Emoji')
  await click('🐙')
  await field('Username', 'Sky_Dock')
  await click('Save profile')
  await verify()
  await button('Account menu for Sky_Dock').waitFor()
  assert.match(await menu.innerText(), /🐙/)
  await security()
  await dialog.getByText('Change password', { exact: true }).click()
  await field('New password', updated)
  await field('Confirm new password', updated)
  await click('Next')
  await verify()
  await dialog.getByText('Two-step verification').waitFor()
  await dialog.getByText('Add passkey', { exact: true }).click()
  await field('Method name', 'Test passkey')
  await click('Next')
  await verify(updated)
  await click('Create passkey')
  await button('Remove Test passkey').waitFor()
  await checkWidth()
  await click('Close')
  const otherTab = await context.newPage()
  await otherTab.goto(url)
  await otherTab.locator('.user-trigger').waitFor()
  await page.bringToFront()
  await click('Menu')
  await click('Settings')
  await page.getByRole('radio', { name: 'Light', exact: true }).check()
  await checkWidth()
  await click('Close')
  await otherTab.locator('html[data-theme="light"]').waitFor({ state: 'attached', timeout: 4000 })
  await signout()
  await otherTab.locator('.lock-screen img.wordmark[src="/FolioDock.svg"]').waitFor({ timeout: 4000 })
  await otherTab.close()
  await field('Username', 'Sky_Dock')
  await field('Password', updated)
  await click('Sign in')
  await click('Use a passkey')
  await menu.waitFor()
  await security()
  await dialog.getByText('Add authenticator', { exact: true }).click()
  await field('Method name', 'Test authenticator')
  await click('Next')
  await auth()
  await dialog.locator('.qr').waitFor()
  assert.ok(await dialog.locator('.qr').evaluate((img) => img.naturalWidth > 0))
  const secret = await dialog.locator('code').textContent()
  const totp = new TOTP({ secret: Secret.fromBase32(secret) })
  await field('Authenticator code', totp.generate())
  await click('Verify and add')
  await button('Remove Test authenticator').waitFor()
  await dialog.getByText('Generate recovery codes', { exact: true }).click()
  await auth()
  await dialog.locator('.recovery-codes').waitFor()
  assert.equal(await dialog.locator('.recovery-codes code').count(), 8)
  await checkWidth()
  await click('Done')
  await click('Remove Test authenticator')
  await auth()
  await dialog.getByText('Two-step verification').waitFor()
  assert.equal(await button('Remove Test authenticator').count(), 0)
  await click('Remove Test passkey')
  await auth()
  await dialog.getByText('Off', { exact: true }).waitFor()
  await click('Close')
  await signout()
  await page.setViewportSize({ width: 1440, height: 850 })
  await field('Username', 'admin')
  await field('Password', admin)
  await click('Sign in')
  await menu.click()
  await click('Users')
  await click('Delete Sky_Dock')
  await field('Type Sky_Dock to confirm', 'Sky_Dock')
  await click('Delete account')
  await verify(admin)
  await dialog.locator('.users-list').waitFor()
  assert.equal(await button('Delete Sky_Dock').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Account checks passed for mobile registration, profile, password, cross-tab sign-out, virtual passkey login, authenticator setup, recovery codes, factor removal and admin deletion.',
  )
} finally {
  await browser.close()
  await app.close()
}
