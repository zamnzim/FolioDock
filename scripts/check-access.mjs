// Run the complete first-launch and invitation flow in a disposable installation.
import { chromium } from 'playwright'
import jsQR from 'jsqr'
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
  // Keep the real system clipboard untouched.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value) => {
          window.testCopy = value
        },
      },
    })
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
  async function checkWordmark(container, scheme = 'dark') {
    const path = scheme === 'light' ? '/FolioDock.svg' : '/FolioDock-on-dark.svg'
    await page.locator(container + ' img.wordmark[src="' + path + '"]').waitFor()
    const image = page.locator(container).getByRole('img', { name: 'FolioDock', exact: true })
    assert.equal(await image.getAttribute('src'), path)
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), scheme)
    assert.equal(
      await page.locator('meta[name="theme-color"]').getAttribute('content'),
      scheme === 'light' ? '#f4f7fc' : '#0a0c10',
    )
    const fits = await image.evaluate(async (img) => {
      await img.decode()
      const box = img.getBoundingClientRect()
      const parent = img.parentElement.getBoundingClientRect()
      return (
        box.width > 0 &&
        Math.abs(box.height - (box.width * img.naturalHeight) / img.naturalWidth) < 1 &&
        box.left >= parent.left - 1 &&
        box.right <= parent.right + 1
      )
    })
    assert.ok(fits, 'Wordmark must fit without distortion in ' + container)
  }
  async function checkThemes() {
    const choice = (name) => page.getByRole('radio', { name, exact: true })
    await page.emulateMedia({ colorScheme: 'light' })
    await click('Settings')
    assert.ok(await choice('Dark').isChecked())
    await choice('Light').check()
    await click('Close')
    await checkWordmark('aside', 'light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.reload({ waitUntil: 'networkidle' })
    await checkWordmark('aside', 'light')
    await click('Log in')
    await checkWordmark('dialog', 'light')
    await click('Close')
    await click('Settings')
    assert.ok(await choice('Light').isChecked())
    await choice('Auto').check()
    await click('Close')
    await checkWordmark('aside')
    await page.emulateMedia({ colorScheme: 'light' })
    await checkWordmark('aside', 'light')
    await page.reload({ waitUntil: 'networkidle' })
    await click('Sign up free')
    await checkWordmark('dialog', 'light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await checkWordmark('dialog')
    await click('Close')
    await click('Settings')
    assert.ok(await choice('Auto').isChecked())
    await choice('Auto').press('ArrowLeft')
    assert.ok(await choice('Dark').isChecked())
    await click('Close')
    await page.emulateMedia({ colorScheme: 'light' })
    await checkWordmark('aside')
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
  await checkWordmark('.lock-card')
  for (const icon of ['/favicon.svg', '/favicon.ico', '/FolioDock-mark.png']) {
    assert.equal(await page.locator('head link[href="' + icon + '"]').count(), 1)
    const response = await page.request.get(url + icon)
    assert.equal(response.status(), 200)
    assert.match(response.headers()['content-type'], /^image\//)
  }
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
  // Decode what the donor sees without launching a wallet or submitting a transfer.
  const recipient = 'Zy7QtviHVVa8fetRf8s4QZ5QWEySNkTL9cgyiKhNABg'
  const pay = page.getByRole('link', { name: 'Open in wallet' })
  async function checkPayment(amount) {
    const uri = `solana:${recipient}?amount=${amount}&label=FolioDock`
    assert.equal(await pay.getAttribute('href'), uri)
    assert.equal(await page.locator('.donation-recipient code').textContent(), recipient)
    const qr = page.getByAltText(`Solana Pay QR code for ${amount} SOL`)
    const { pixels, size } = await qr.evaluate(async (img) => {
      await img.decode()
      const canvas = document.createElement('canvas')
      const size = (canvas.width = canvas.height = img.width)
      const ctx = canvas.getContext('2d')
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(img, 0, 0, size, size)
      return { pixels: Array.from(ctx.getImageData(0, 0, size, size).data), size }
    })
    assert.equal(jsQR(Uint8ClampedArray.from(pixels), size, size)?.data, uri)
    await check()
  }
  await click('Support FolioDock')
  await checkPayment('0.01')
  await shot('support', 'dialog')
  await click('Copy wallet address')
  assert.equal(await page.evaluate(() => window.testCopy), recipient)
  for (const amount of ['0.05', '0.1']) {
    await click(amount + ' SOL')
    await checkPayment(amount)
  }
  await click('Custom')
  for (const value of ['', '0', '.0000000001', '2&amount=1']) {
    await fill('Custom amount in SOL', value)
    assert.equal(await pay.count(), 0)
    assert.equal(await page.locator('.payment-code').count(), 0)
  }
  await fill('Custom amount in SOL', '.012345678')
  await checkPayment('0.012345678')
  await fill('Custom amount in SOL', '-2')
  assert.equal(await pay.count(), 0)
  assert.equal(await page.locator('.payment-code').count(), 0)
  await click('Close')
  await preferences()
  await check()
  await shot('server-settings', 'dialog')
  await click('Generate invite code')
  await verify(admin)
  const invite = await page.locator('.invite-result code').innerText()
  // Documentation uses a reserved hostname and a fixed illustrative code.
  const sample = '01234567-89abcdef-01234567-89abcdef'
  if (process.argv.includes('--screenshots')) {
    const card = page.locator('.invite-result')
    await card.evaluate((el, code) => {
      const copy = el.cloneNode(true)
      copy.querySelector('b').textContent = 'Invitation 31c0e84a'
      copy.querySelector('code').textContent = code
      copy.querySelector('input').value = 'https://folio.example.org/#signup?invite=' + code
      copy.classList.add('example-invitation')
      el.before(copy)
    }, sample)
    try {
      await shot('invite-link', '.example-invitation')
    } finally {
      await page.locator('.example-invitation').evaluate((e) => e.remove())
    }
  }
  await click('Copy invite link')
  await page.getByText('Invite link copied', { exact: true }).waitFor()
  const link = await page.evaluate(() => window.testCopy)
  assert.ok(link === url + '/#signup?invite=' + invite)
  assert.ok((await page.getByLabel('Invite link', { exact: true }).inputValue()) === link)
  await click('Copy code')
  assert.ok((await page.evaluate(() => window.testCopy)) === invite)
  await page.evaluate(() => {
    delete navigator.clipboard
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await click('Copy invite link')
  await page.getByText(/Link selected/).waitFor()
  assert.ok(
    await page
      .getByLabel('Invite link', { exact: true })
      .evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length),
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await check()
  await page.setViewportSize({ width: 1160, height: 1030 })
  await click('Done')
  // Opening the same link with either landing page must not consume the invite.
  async function checkGuest() {
    const visitor = await browser.newPage({ viewport: { width: 390, height: 844 } })
    visitor.setDefaultTimeout(6000)
    let leaked = false
    visitor.on('request', (req) => {
      if (
        req.url().includes(invite) ||
        req.headers().referer?.includes(invite) ||
        req.postData()?.includes(invite)
      )
        leaked = true
    })
    try {
      await visitor.goto(link)
      await visitor.getByRole('heading', { name: 'Create account' }).waitFor()
      const field = visitor.getByLabel('Invitation code', { exact: true })
      assert.ok((await field.inputValue()) === invite)
      assert.equal(await visitor.locator('.demo-notice').count(), 0)
      assert.ok(!visitor.url().includes(invite))
      assert.ok(
        await visitor.evaluate(
          (code) =>
            ![JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some((s) => s.includes(code)),
          invite,
        ),
      )
      await visitor.getByRole('button', { name: 'Sign in', exact: true }).click()
      await visitor.getByRole('button', { name: 'Create account', exact: true }).click()
      assert.ok((await field.inputValue()) === invite)
      assert.equal(leaked, false)
    } finally {
      await visitor.close()
    }
  }
  const toggleDemo = async () => {
    await demo.click()
    await click('Save server settings')
    await verify(admin)
    await button('Invite only').waitFor()
  }
  await checkGuest()
  await toggleDemo()
  await checkGuest()
  await toggleDemo()
  await click('Close')
  await menu.click()
  await click('Proxy Settings')
  await button('Save proxy').waitFor()
  await shot('proxy-settings', 'dialog')
  await click('Close')
  await signout()
  await button('Use invite').waitFor()
  if (process.argv.includes('--screenshots')) {
    await page.goto(url + '/#signup?invite=' + sample)
    await page.getByLabel('Invitation code', { exact: true }).waitFor()
    await shot('invite-signup', '.lock-card')
  }
  await page.goto(link)
  await page.getByRole('heading', { name: 'Create account' }).waitFor()
  await page.waitForFunction(
    (expected) => document.querySelector('input[name=invite]')?.value === expected,
    invite,
  )
  assert.ok(!page.url().includes(invite))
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
  const outgoing = []
  const observe = (req) => {
    if (new URL(req.url()).origin !== url || req.method() !== 'GET' || req.url().includes(recipient))
      outgoing.push(req.resourceType())
  }
  page.on('request', observe)
  await click('Menu')
  await checkWordmark('aside')
  await projectLinks()
  await click('Support FolioDock')
  await page.getByText(/Donations use real SOL/).waitFor()
  await checkPayment('0.01')
  await page.setViewportSize({ width: 320, height: 568 })
  await click('Custom')
  await fill('Custom amount in SOL', '0.000000001')
  await checkPayment('0.000000001')
  await click('Copy wallet address')
  assert.equal(await page.evaluate(() => window.getSelection().toString()), recipient)
  await click('Close')
  page.off('request', observe)
  assert.deepEqual(outgoing, [])
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Log in')
  await checkWordmark('dialog')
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
  await checkWordmark('aside')
  await projectLinks()
  await shot('public-demo')
  await checkThemes()
  await click('Sign up free')
  await checkWordmark('dialog')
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
  await page.goto(link)
  await page.waitForURL(url + '/')
  await page.getByText('New registrations are closed.').waitFor()
  assert.equal(await page.locator('input[name=invite]').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Passed first-run setup, admin policies, guest demo, Solana Pay links and QR codes, invitation copying and redemption, user proxy settings, GitHub links and registration shutdown.',
  )
} finally {
  await browser.close()
  await app.close()
}
