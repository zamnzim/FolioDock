import { chromium } from 'playwright'
import { networks } from '../shared/model.ts'
import { makeApp } from '../server/app.ts'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const pass = randomUUID()
const app = await makeApp(await mkdtemp(join(tmpdir(), 'fd-ui-')), pass)
const url = await app.listen({ host: '127.0.0.1', port: 0 })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const field = (name, value) => page.getByLabel(name, { exact: true }).fill(value)
  const text = (label) => page.getByText(label, { exact: true }).first()
  const nav = (name) => page.getByRole('link', { name, exact: true }).click()
  await page.goto(url)
  await text('Total balance').waitFor()
  await click('7D')
  await click('Hide balances')
  await click('Show balances')
  await page.getByLabel('Group allocation by').selectOption('Network')
  await page.locator('.mover').first().click()
  await click('Close')
  await nav('DeFi positions')
  await text('Net DeFi value').waitFor()
  await page.locator('.position-row').first().click()
  await click('Close')
  await page.locator('nav a[href="#wallets"]').click()
  await page.locator('.account-card').first().click()
  await text('Total balance').waitFor()
  await nav('Overview')
  await click('Add account')
  await text('Add wallet').click()
  await field('Server password', pass)
  await click('Unlock portfolio')
  await page.locator('.select-network').click()
  const logos = page.locator('.results img.logo')
  await logos.first().waitFor()
  const decoded = await logos.evaluateAll(async (images) => {
    await Promise.all(images.map((i) => i.decode()))
    return images.map((i) => i.getAttribute('src'))
  })
  assert.equal(decoded.length, networks.length - 2, 'All named networks have a local image')
  for (const src of [
    '/icons/chain/base.svg',
    '/icons/chain/arbitrum-one.svg',
    '/icons/chain/optimism.svg',
    '/icons/chain/injective.svg',
    '/icons/chain/near-protocol.svg',
  ])
    assert.ok(decoded.includes(src), src)
  await field('Find a network', 'Base')
  await page.locator('.results button').first().click()
  assert.equal(await page.locator('.select-network img').getAttribute('src'), '/icons/chain/base.svg')
  await page.locator('.select-network').click()
  await field('Find a network', 'Bitcoin')
  await page.locator('.results button').first().click()
  await field(
    'Public address or extended public key',
    'xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ',
  )
  await page.getByRole('combobox', { name: 'Bitcoin address type' }).selectOption('taproot')
  await page.setViewportSize({ width: 375, height: 810 })
  assert.ok(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
  await page.setViewportSize({ width: 1366, height: 900 })
  for (const [network, label] of [
    ['Cardano', 'Payment or stake address'],
    ['NEAR', 'NEAR account or public key'],
  ]) {
    await page.locator('.select-network').click()
    await field('Find a network', network)
    await page.locator('.results button').first().click()
    assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), '')
  }
  await page.locator('.select-network').click()
  await field('Find a network', 'Solana')
  await page.locator('.results button').first().click()
  await field('Wallet name', 'UI example')
  await field('Public address', 'So11111111111111111111111111111111111111112')
  await page.getByLabel('Manual tracking only').check()
  await click('Add wallet')
  await text('UI example').waitFor()
  await click('Position')
  await field('Asset or pair', 'SOL')
  await field('Quantity', '2')
  await field('Unit price (USD)', '170')
  await click('Save position')
  await text('$340.00').waitFor()
  await page.reload()
  await text('$340.00').waitFor()
  await click('Position')
  await page.getByRole('combobox', { name: 'Type' }).selectOption('defi')
  await field('Protocol', 'Kamino')
  await field('Asset or pair', 'USDC')
  await field('Quantity', '-40')
  await field('Unit price (USD)', '1')
  await click('Save position')
  await page.locator('.big-number').filter({ hasText: '$300.00' }).waitFor()
  await nav('API keys')
  await page.locator('.integration').filter({ hasText: 'Helius' }).getByRole('button').click()
  await field('API key', randomUUID())
  await click('Save key')
  await text('Saved').waitFor()
  await page.locator('[title="Remove Helius"]').click()
  await click('Remove key')
  await text('Saved').waitFor({ state: 'hidden' })
  await nav('Overview')
  await click('Settings')
  await page.getByRole('combobox', { name: 'Automatic refresh' }).selectOption('0')
  await click('Save settings')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await page.locator('.workspace').click()
  await text('Lock portfolio').click()
  await click('Lock portfolio')
  await text('Demo portfolio').waitFor()
  await page.setViewportSize({ width: 375, height: 810 })
  await click('Menu')
  await page.locator('nav a[href="#exchanges"]').click()
  await page.locator('.new-account').waitFor()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await navMobile('Overview')
  for (const width of [320, 390, 768, 1024, 1152, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    await page.locator('.balance').waitFor()
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'overflow at ' + width)
  }
  async function navMobile(title) {
    await click('Menu')
    await nav(title)
  }
  assert.deepEqual(errors, [])
  console.log('Browser checks passed on desktop and mobile.')
} finally {
  await browser.close()
  await app.close()
}
