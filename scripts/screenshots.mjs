// Capture the built app against an isolated, synthetic installation. No
// existing data volume, real API keys or external market feeds are used.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeApp } from '../server/app.ts'
import { openStore } from '../server/store.ts'
import { demo } from '../src/demo.ts'
import { day } from '../shared/model.ts'

const now = Date.parse('2026-12-19T16:00:00Z')
const dir = await mkdtemp(join(tmpdir(), 'fd-screenshots-'))
const password = randomUUID()
const store = openStore(dir, password)
const primary = store.active()
const { accounts, history } = structuredClone(demo(now))
const sol = accounts.find((a) => a.id === 'solana')
const bitcoin = accounts[0].positions[0]
Object.assign(bitcoin, { market: 'Coinbase:BTC', priceSource: 'Coinbase' })
// Show a mix of 24-hour gains and losses.
for (const [symbol, name, quantity, price, change] of [
  ['NVDAx', 'NVIDIA', 9.6, 189.22, 2.31],
  ['TSLAx', 'Tesla', 3.75, 395.12, -1.76],
  ['MSFTx', 'Microsoft', 2.8, 432.5, 0.72],
  ['SPYx', 'S&P 500 ETF', 1.16, 668.4, -0.28],
]) {
  sol.positions.push({
    symbol,
    name: name + ' xStock',
    id: symbol,
    assetClass: 'stock',
    chain: 'Solana',
    quantity,
    price,
    change,
  })
  for (const point of history) {
    const time = (now - point.at) / day
    const v =
      (price * (1 + Math.sin(time * 27 + quantity) * 0.003 * Math.sin(Math.PI * time))) /
      (1 + (change / 100) * Math.min(time, 1))
    point.values.solana += quantity * v
    if (time <= 1) point.prices['stock:' + symbol] = v
  }
}
store.rename(primary, 'Personal')
store.save({ accounts, history, keys: {}, interval: 30 })
store.create('Trading')
store.save({ accounts: accounts.filter((a) => a.exchange), history: [], keys: {}, interval: 30 })
store.create('Long term')
store.save({ accounts: [accounts[0]], history: [], keys: {}, interval: 30 })
store.activate(primary)
const app = await makeApp(dir)
const url = await app.listen({ host: '127.0.0.1', port: 0 })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-US' })
  await page.route('**/api/history', (route) => route.fulfill({ json: {} }))
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.clock.setFixedTime(now)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const resize = (width, height) => page.setViewportSize({ width, height })
  const visit = async (route, width = 1320, height = 850) => {
    await resize(width, height)
    await page.goto(url + '/#' + route, { waitUntil: 'networkidle' })
    await page.locator('.workspace').waitFor({ state: 'attached' })
  }
  async function chooseTheme(name) {
    if (await button('Menu').isVisible()) await button('Menu').click()
    await button('Settings').click()
    await page.getByRole('radio', { name, exact: true }).check()
    await button('Close').click()
    const logo = name === 'Light' ? 'FolioDock.svg' : 'FolioDock-on-dark.svg'
    await page.locator('aside img.wordmark[src="/' + logo + '"]').waitFor({ state: 'attached' })
  }
  async function shot(name, selector, { inspectBalance = false, ...options } = {}) {
    await page.mouse.move(0, 0)
    if (inspectBalance) {
      const plot = await page.locator('.balance .plot').boundingBox()
      await page.mouse.move(plot.x + plot.width * 0.57, plot.y + plot.height / 2)
      await page.locator('.balance .tooltip').waitFor()
    }
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(Array.from(document.images, (i) => i.decode().catch(() => {})))
    })
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      'Horizontal overflow in ' + name,
    )
    const path = name === 'overview' ? 'docs/overview.png' : 'docs/screenshots/' + name + '.png'
    const target = selector ? page.locator(selector) : page
    await target.screenshot({ path, animations: 'disabled', caret: 'hide', ...options })
    console.log(name)
  }
  await page.goto(url)
  await page.locator('.lock-card input').first().waitFor()
  await shot('unlock', '.lock-card')
  const login = await page.request.post(url + '/api/login', {
    headers: { 'x-foliodock': '1' },
    data: { username: 'admin', password },
  })
  assert.equal(login.status(), 200)
  const view = await login.json()
  await page.reload({ waitUntil: 'networkidle' })
  await visit('overview', 1440, 920)
  await shot('overview', null, { fullPage: true })
  const movers = await page.locator('.movers').boundingBox()
  await resize(1440, Math.ceil(movers.y + movers.height + 26))
  const allocation = page.getByLabel('Group allocation by')
  await allocation.selectOption('Network')
  await shot('dashboard', null, { inspectBalance: true })
  await chooseTheme('Light')
  await shot('dashboard-light', null, { inspectBalance: true })
  await allocation.selectOption('Asset')
  await resize(1440, 920)
  await shot('overview-light', null, { fullPage: true })
  await chooseTheme('Dark')
  for (const [label, file] of [
    ['Profile Settings', 'profile-settings'],
    ['Security Settings', 'security-settings'],
  ]) {
    await button('Account menu for admin').click()
    await button(label).click()
    await shot(file, 'dialog')
    await button('Close').click()
  }
  await button('Trade P&L').click()
  await page.locator('.trading-chart select').selectOption('7d')
  await shot('trade-chart', '.trading-chart')
  await page.locator('.trading-chart select').selectOption('24h')
  await button('Balance').click()
  await page.locator('.workspace').click()
  await shot('portfolios', 'dialog')
  await button('Create portfolio').click()
  await page.getByLabel('Portfolio name').fill('Travel fund')
  await shot('create-portfolio', 'dialog')
  await button('Close').click()
  await resize(1440, 1260)
  await button('Settings').click()
  await page.getByLabel('Minimum asset value (USD)').fill('0.10')
  await shot('settings', 'dialog')
  await button('Close').click()
  await visit('assets', 1440, 900)
  await shot('assets', null, { fullPage: true })
  await resize(1440, 1370)
  await page
    .locator('tbody tr')
    .filter({ has: page.getByText('ETH', { exact: true }) })
    .click()
  await shot('asset-locations', 'dialog')
  await button('Override average entry').click()
  await page.getByLabel('Average entry (USD per unit)').fill('2985.50')
  await shot('manual-entry', 'dialog')
  await button('Cancel').click()
  await page.locator('dialog').getByRole('button', { name: 'P&L', exact: true }).click()
  await page.locator('dialog select').selectOption('7d')
  await page.locator('dialog summary').click()
  await shot('trade-detail', 'dialog')
  await button('Close').click()
  await page
    .locator('tbody tr')
    .filter({ has: page.getByText('BTC', { exact: true }) })
    .click()
  await page.locator('dialog').getByRole('button', { name: 'From entry', exact: true }).click()
  await page.locator('dialog .receipt-details summary').click()
  await shot('wallet-entry', 'dialog')
  await page.locator('dialog select').selectOption('24h')
  await page.locator('dialog').getByRole('button', { name: 'Price', exact: true }).click()
  await button('Close').click()
  await resize(1440, 900)
  await page.getByRole('button', { name: /^Stocks/ }).click()
  await chooseTheme('Light')
  await shot('stocks')
  await chooseTheme('Dark')
  await page.getByRole('button', { name: /^NFTs/ }).click()
  await shot('nfts')
  await visit('defi')
  await chooseTheme('Light')
  await page.locator('.pool-toggle').click()
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await shot('defi', null, { fullPage: true })
  await chooseTheme('Dark')
  await visit('staking')
  await shot('staking', null, { fullPage: true })
  await page.locator('.stake').filter({ hasText: 'DOT · Kraken Earn' }).click()
  await shot('kraken-earn', 'dialog')
  await button('Close').click()
  await visit('account/ethereum')
  await button('7D').click()
  await page.getByLabel('Group allocation by').selectOption('Network')
  await shot('wallet', null, { fullPage: true })
  const networks = page.getByRole('combobox', { name: 'Filter by network' })
  await networks.selectOption('base')
  await shot('filtered-wallet', null, { fullPage: true })
  await button('Clear network filter').click()
  await visit('account/coinbase')
  await button('3M').click()
  await shot('exchange', null, { fullPage: true })
  await visit('overview', 390, 880)
  const mobileMovers = await page.locator('.movers').boundingBox()
  await resize(390, Math.ceil(mobileMovers.y + mobileMovers.height + 16))
  await shot('mobile')
  await chooseTheme('Light')
  await shot('mobile-light')
  await button('Menu').click()
  await shot('mobile-menu')
  await page.keyboard.press('Escape')
  await visit('wallets', 390, 915)
  await shot('wallets-mobile')
  await chooseTheme('Dark')
  await visit('keys', 390, 945)
  await shot('api-keys')
  await visit('wallets')
  await button('Add wallet').click()
  await shot('add-wallet', 'dialog')
  await button('Close').click()
  await page.locator('.workspace').click()
  await page.locator('.portfolio-select').filter({ hasText: 'Long term' }).click()
  await page.locator('.who').getByText('Long term').waitFor()
  await visit('exchanges')
  await button('Connect exchange').click()
  await shot('connect-exchange', 'dialog')
  await button('Close').click()
  await page.locator('.workspace').click()
  await page.locator('.portfolio-select').filter({ hasText: 'Personal' }).click()
  await page.locator('.who').getByText('Personal').waitFor()
  await visit('overview', 1440, 920)
  // Exercise the real Live component with a reproducible trade sequence.
  await page.route('**/api/prices', (r) => r.fulfill({ json: view }))
  await page.evaluate(() => {
    window.EventSource = class {
      constructor() {
        window.feed = this
      }
      close() {}
    }
  })
  await page.getByRole('switch', { name: 'Live prices' }).click()
  await page.waitForFunction(() => !!window.feed?.onmessage)
  for (let i = 1; i <= 64; i++) {
    const at = now + i * 3000
    await page.clock.setFixedTime(at)
    await page.evaluate(
      ({ at, i, price }) => {
        const ticks = [
          {
            market: 'Coinbase:BTC',
            price: price + i * 1.4 + 13 * Math.sin(i / 3) + 9 * Math.sin(i * 0.74) + 3 * Math.cos(i * 1.7),
            at,
            change: 1.72,
          },
        ]
        window.feed.onmessage({ data: JSON.stringify({ at, connected: ['Coinbase'], retrying: [], ticks }) })
      },
      { at, i, price: bitcoin.price },
    )
    await page.waitForFunction(
      (i) => Number(document.querySelector('.live-chart .plot')?.getAttribute('aria-valuemax')) >= i,
      i,
      { polling: 'raf' },
    )
  }
  await page.locator('.toast').waitFor({ state: 'hidden' })
  const header = await page.locator('header').boundingBox()
  const chart = await page.locator('.balance').boundingBox()
  await shot('live-prices', null, {
    clip: { x: header.x - 14, y: 0, width: header.width + 28, height: chart.y + chart.height + 15 },
  })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await app.close()
}
