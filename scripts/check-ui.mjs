import { chromium } from 'playwright'
import { classify } from '../server/extra.ts'
import { portfolioView } from '../server/store.ts'
import { networks } from '../shared/model.ts'
import { seededApp } from '../test/fixture.ts'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const pass = randomUUID()
const app = await seededApp(await mkdtemp(join(tmpdir(), 'fd-ui-')), pass, true)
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
  await page.locator('.demo-notice').waitFor()
  await text('Total balance').waitFor()
  assert.equal(await page.locator('.overview-positions .stake').count(), 2)
  assert.equal(await page.locator('.defi-list .stake').count(), 0)
  async function checkDeFiTotal() {
    const summary = page.locator('.defi-list .defi-total')
    assert.equal(await summary.count(), 1)
    assert.equal(await page.getByText('In vaults', { exact: true }).count(), 0)
    await summary.getByText('Net value').waitFor()
    await summary.getByText('7.67%').waitFor()
    await summary.getByText('$1,200.22').waitFor()
  }
  await checkDeFiTotal()
  const stakingSummary = page.locator('.staking-list .yield-metrics')
  await stakingSummary.getByText('4.07%').waitFor()
  await stakingSummary.getByText('$610.51').waitFor()
  const vault = page.locator('.defi-list .vault')
  await vault.locator('img[src="/coins/kmno.png"]').waitFor()
  await vault.getByText('$72.41').waitFor()
  await vault.click()
  await page.locator('dialog .stake-detail').getByText('72.41 USDC').waitFor()
  await page.locator('dialog .stake-detail').getByText('Since May 11, 2026').waitFor()
  await page.locator('dialog').getByText('Wallet history.').waitFor()
  await page.locator('dialog').getByText('USDC Prime').waitFor()
  await click('Close')
  await click('Trade P&L')
  await page.locator('.trading-chart').getByLabel('Time frame').selectOption('7d')
  await page.getByRole('slider', { name: 'Trade P&L over time' }).waitFor()
  await page.locator('.trading-chart').getByLabel('Time frame').selectOption('24h')
  await click('Balance')
  await click('7D')
  await click('Hide balances')
  assert.doesNotMatch(await page.locator('.overview-positions').textContent(), /\$|72\.41|0\.1428/)
  await vault.click()
  assert.doesNotMatch(await page.locator('dialog').textContent(), /May 11|72\.41/)
  await click('Close')
  await click('Show balances')
  await page.getByLabel('Group allocation by').selectOption('Network')
  await page.locator('.mover').first().click()
  await click('Close')
  await nav('Assets')
  const filter = page.getByRole('combobox', { name: 'Filter by network' })
  const ethRow = page.locator('tbody tr').filter({ has: page.getByText('ETH', { exact: true }) })
  await page.locator('tbody').getByText('JUP', { exact: true }).waitFor()
  await ethRow.waitFor()
  assert.equal(await ethRow.count(), 1)
  assert.equal(
    await page
      .locator('tbody tr')
      .filter({ has: page.getByText('BTC', { exact: true }) })
      .count(),
    1,
  )
  assert.deepEqual(
    await ethRow.locator('[data-network]').evaluateAll((items) => items.map((e) => e.dataset.network)),
    ['ethereum', 'base', 'Coinbase', 'Kraken'],
  )
  assert.match(await ethRow.locator('td').nth(2).innerText(), /3.46%/)
  assert.doesNotMatch(await ethRow.locator('td').nth(2).innerText(), /\$/)
  await ethRow.click()
  for (const market of ['Ethereum', 'Base', 'Coinbase', 'Kraken'])
    await page.locator('dialog .option b').filter({ hasText: market }).first().waitFor()
  assert.doesNotMatch(await page.locator('dialog').innerText(), /[+-]\$/)
  await click('Close')
  await click('From entry')
  const btcRow = page.locator('tbody tr').filter({ has: page.getByText('BTC', { exact: true }) })
  assert.match(await btcRow.locator('.average-unit').innerText(), /Avg\./)
  await btcRow.click()
  await page.locator('dialog .receipt-details summary').click()
  const receiptText = await page.locator('dialog .receipt-list').innerText()
  assert.match(receiptText, /Matched transaction/)
  assert.match(receiptText, /Receipt estimate/)
  assert.match(receiptText, /60,000/)
  assert.match(receiptText, /80,000/)
  await click('Close')
  const entry = (2875 * 1.42 + 3120 * 0.74) / 2.16
  assert.match(
    await ethRow.locator('td').nth(2).innerText(),
    new RegExp((100 * (3618.52 / entry - 1)).toFixed(2) + '%'),
  )
  await ethRow.click()
  const assetModal = page.locator('dialog')
  await assetModal.getByText('Average entry', { exact: true }).waitFor()
  await assetModal
    .getByText(entry.toLocaleString('en-US', { style: 'currency', currency: 'USD' }), { exact: true })
    .waitFor()
  await assetModal.getByText(/Partial history/).waitFor()
  await assetModal.locator('summary').click()
  await assetModal.getByText('Realized P&L · all sales').waitFor()
  await assetModal.getByRole('button', { name: 'P&L', exact: true }).click()
  for (const range of ['5m', '1h', '7d', '30d', '90d', '1y']) {
    await assetModal.getByLabel('Time frame').selectOption(range)
    await assetModal.getByRole('slider', { name: 'Period P&L' }).waitFor()
    assert.match(await assetModal.locator('.identity .change').first().innerText(), /%/)
  }
  await click('Close')
  await page.getByRole('button', { name: '1 week', exact: true }).click()
  await page.locator('thead').getByText('7d P&L %').waitFor()
  await click('Price')
  await page.getByRole('button', { name: '1 day', exact: true }).click()
  await filter.selectOption('base')
  assert.equal(await ethRow.locator('[data-network]').count(), 1)
  assert.match(await ethRow.innerText(), /1\.15/)
  await ethRow.click()
  assert.equal(await page.locator('dialog .option').count(), 1)
  await click('Close')
  await nav('Overview')
  await page.locator('.balance').waitFor()
  assert.equal(await filter.inputValue(), 'base')
  assert.equal(await page.locator('.mover').count(), 1)
  const baseValue = (1.15 * 3618.52 + 6450).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
  assert.equal(await page.locator('.big-number').innerText(), baseValue)
  assert.equal(await page.locator('.overview-positions .stake').count(), 0)
  await page.locator('nav a[href="#wallets"]').click()
  await page.locator('.account-value').first().waitFor()
  assert.equal(await page.locator('.account-card:not(.new-account)').count(), 1)
  assert.equal(await page.locator('.account-value').innerText(), baseValue)
  await page.locator('.account-card:not(.new-account)').click()
  assert.equal(await page.locator('.big-number').innerText(), baseValue)
  await click('Clear network filter')
  assert.equal(await ethRow.locator('[data-network]').count(), 2)
  await nav('Assets')
  await page.locator('.asset-tabs').waitFor()
  await filter.selectOption('Kraken')
  assert.equal(await ethRow.locator('[data-network]').getAttribute('data-network'), 'Kraken')
  const spotDot = page.locator('tbody tr').filter({ has: page.getByText('DOT', { exact: true }) })
  assert.equal(await spotDot.count(), 1)
  assert.equal(await spotDot.locator('td').nth(-2).innerText(), '20')
  await click('Clear network filter')
  for (const coin of ['night', 'vvv']) {
    await page.locator('img[src="/coins/' + coin + '.png"]').evaluate((img) => img.decode())
  }
  await page.getByRole('button', { name: /^Stocks/ }).click()
  await page.locator('img[src="/coins/aaplx.png"]').evaluate((img) => img.decode())
  await page.getByRole('button', { name: /^NFTs/ }).click()
  await text('Prism #12').waitFor()
  assert.equal(await page.locator('.nft-card').count(), 3)
  await nav('DeFi positions')
  await text('Net DeFi value').waitFor()
  await checkDeFiTotal()
  assert.doesNotMatch(await page.locator('.defi-list').textContent(), /Governance token|\bJUP\b/)
  await vault.getByText('72.41 USDC').waitFor()
  await vault.getByText('$72.41').waitFor()
  await page.locator('.pool-toggle .provider-badge img[src$="/uni.svg"]').waitFor()
  const net = await page.locator('.big-number').textContent()
  const pool = page.locator('.pool-toggle')
  assert.equal(await pool.count(), 1)
  await pool.click()
  assert.equal(await pool.getAttribute('aria-expanded'), 'true')
  await text('Deposits').waitFor()
  await text('Rewards').waitFor()
  assert.equal(await page.locator('.pool-details .row-between').count(), 4)
  assert.equal(await page.locator('.big-number').textContent(), net)
  await click('Hide balances')
  assert.doesNotMatch(await page.locator('.pool-details').textContent(), /0\.42|\$/)
  await click('Show balances')
  await pool.click()
  await page.locator('.pool-details').waitFor({ state: 'hidden' })
  await page.locator('.position-row:not(.pool-toggle)').first().click()
  await click('Close')
  await nav('Staking')
  await text('Staking value').waitFor()
  await page.locator('.balance-yield').getByText('4.07%').waitFor()
  await page.locator('.balance-yield').getByText('$610.51').waitFor()
  await page.locator('.stake-earned').getByText('$516.72').waitFor()
  assert.equal(await page.locator('.stake').count(), 4)
  const earn = page.locator('.stake').filter({ hasText: 'DOT · Kraken Earn' })
  await earn.getByText('Bonded · Kraken').waitFor()
  await earn.getByText('3.18 DOT').waitFor()
  await earn.getByText('Est. APR').waitFor()
  await earn.getByText('8.00–12.00%').waitFor()
  assert.equal(await earn.locator('[data-network]').getAttribute('data-network'), 'Kraken')
  await earn.click()
  await page.locator('dialog').getByText('Earn strategy').waitFor()
  await page.locator('dialog').getByText('100 DOT').waitFor()
  await click('Close')
  await click('Hide balances')
  assert.doesNotMatch(await earn.innerText(), /3\.18 DOT|100 DOT/)
  await click('Show balances')
  await text('10.24 NEAR').waitFor()
  await page.locator('.stake').filter({ hasText: 'Sunrise Validator' }).waitFor()
  assert.equal(await page.locator('.defi-list').count(), 0)
  await text('0.1428 ETH').click()
  await page.locator('dialog .stake-detail').getByText('3.62%').waitFor()
  await click('Close')
  await page.locator('nav a[href="#wallets"]').click()
  await page.locator('.account-card').first().click()
  await text('Total balance').waitFor()
  await nav('Overview')
  await page.setViewportSize({ width: 375, height: 810 })
  await click('Menu')
  await page.locator('nav a[href="#exchanges"]').click()
  await page.locator('.new-account').waitFor()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await navMobile('Assets')
  await page.locator('.comparison-bar select').selectOption('5m')
  await page.locator('thead').getByText('5m %').waitFor()
  await click('From entry')
  await ethRow.click()
  await page.locator('dialog summary').click()
  assert.ok(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
  await click('Close')
  await click('Price')
  await page.locator('.comparison-bar select').selectOption('24h')
  await filter.selectOption('ethereum')
  assert.equal(await ethRow.locator('[data-network]').count(), 1)
  assert.ok(await ethRow.locator('td').nth(2).isVisible())
  assert.match(await ethRow.locator('td').nth(2).innerText(), /^[+−-]?[\d.]+%$/)
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await click('Clear network filter')
  await page.getByRole('button', { name: /^Stocks/ }).click()
  const mobileStockChange = page.locator('tbody tr').first().locator('td').nth(2)
  assert.ok(await mobileStockChange.isVisible())
  assert.match(await mobileStockChange.innerText(), /^[+−-]?[\d.]+%$/)
  await page.getByRole('button', { name: /^NFTs/ }).click()
  await text('Prism #12').waitFor()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await navMobile('API keys')
  await text('Test saved keys').waitFor()
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await navMobile('Staking')
  await text('0.1428 ETH').waitFor()
  await earn.click()
  await page.locator('dialog .stake-detail').getByText('8.00–12.00%').waitFor()
  assert.ok(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
  await click('Close')
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await navMobile('DeFi positions')
  await text('Net DeFi value').waitFor()
  await pool.click()
  await text('Rewards').waitFor()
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
  await page.setViewportSize({ width: 1366, height: 900 })
  await click('Add account')
  await text('Add wallet').click()
  await field('Username', 'admin')
  await field('Password', pass)
  await click('Sign in')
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
  await click('Position')
  await page.getByRole('combobox', { name: 'Type' }).selectOption('staking')
  await field('Validator or provider', 'Solana')
  await field('Asset or pair', 'SOL')
  await field('Quantity', '3')
  await field('Unit price (USD)', '170')
  await field('Total earned (tokens) · optional', '0.125')
  await field('APY (%) · optional', '5.87')
  await click('Save position')
  await page.locator('.big-number').filter({ hasText: '$810.00' }).waitFor()
  for (const [kind, symbol, price] of [
    ['nft', 'Gallery #12', '2.50'],
    ['stock', 'Apple', '.10'],
    ['token', 'DUST', '.099'],
  ]) {
    await click('Position')
    await page.getByRole('combobox', { name: 'Type' }).selectOption(kind)
    await field('Asset or pair', symbol)
    await field('Unit price (USD)', price)
    await click('Save position')
    await page.locator('dialog').waitFor({ state: 'hidden' })
  }
  await page.locator('.big-number').filter({ hasText: '$810.20' }).waitFor()
  await click('Settings')
  await page.getByLabel('Primary price source').selectOption('Kraken')
  await field('Minimum asset value (USD)', '.10')
  await page.getByRole('radio', { name: 'Light', exact: true }).check()
  assert.equal(await page.getByLabel('Primary price source').inputValue(), 'Kraken')
  assert.equal(await page.getByLabel('Minimum asset value (USD)').inputValue(), '.10')
  assert.equal(await page.getByLabel('Show NFT artwork').isChecked(), false)
  await page.getByLabel('Show NFT artwork').check()
  await page.getByLabel('Include NFT values in portfolio totals').check()
  await click('Save settings')
  await page.locator('.big-number').filter({ hasText: '$812.60' }).waitFor()
  await nav('Overview')
  await page.reload()
  await page.locator('.big-number').filter({ hasText: '$812.60' }).waitFor()
  await page.locator('aside img.wordmark[src="/FolioDock.svg"]').waitFor()
  await nav('Assets')
  await page.locator('.asset-tabs').waitFor()
  assert.equal(await text('DUST').count(), 0)
  const sol = page.locator('tbody tr').filter({ hasText: 'SOL' }).first()
  await sol.click()
  await click('Add average entry')
  await field('Average entry (USD per unit)', '125')
  await click('Save entry')
  await page
    .locator('dialog .basis-card')
    .getByText(/Manual entry/)
    .first()
    .waitFor()
  assert.match(await page.locator('dialog .basis-grid').innerText(), /36.00%/)
  await click('Close')
  await nav('Overview')
  await click('Trade P&L')
  await page.locator('.trading-chart .big-number').filter({ hasText: '$90.00' }).waitFor()
  await nav('Assets')
  await page.reload()
  await sol.click()
  await page.locator('dialog .basis-grid').getByText('$125.00').waitFor()
  await click('Edit manual entry')
  await click('Use automatic')
  await page.getByText('Average entry unavailable').waitFor()
  await click('Close')
  await page.getByRole('button', { name: /^Stocks/ }).click()
  await text('Apple').waitFor()
  await page.getByRole('button', { name: /^NFTs/ }).click()
  await text('Gallery #12').waitFor()
  await click('Settings')
  assert.ok(await page.getByRole('radio', { name: 'Light', exact: true }).isChecked())
  await page.getByRole('radio', { name: 'Dark', exact: true }).check()
  assert.equal(await page.getByLabel('Primary price source').inputValue(), 'Kraken')
  assert.equal(await page.getByLabel('Minimum asset value (USD)').inputValue(), '0.1')
  await field('Minimum asset value (USD)', '0')
  assert.equal(await page.getByLabel('Show NFT artwork').isChecked(), true)
  await page.getByLabel('Show NFT artwork').uncheck()
  await page.getByLabel('Include NFT values in portfolio totals').uncheck()
  await click('Save settings')
  await page.getByRole('button', { name: /^Tokens/ }).click()
  await text('DUST').waitFor()
  await nav('Staking')
  await page.reload()
  await text('0.125 SOL').waitFor()
  await text('5.87%').waitFor()
  assert.equal(await page.locator('.big-number').textContent(), '$510.00')
  await nav('DeFi positions')
  await text('Net DeFi value').waitFor()
  assert.equal(await page.locator('.big-number').textContent(), '-$40.00')
  await nav('API keys')
  for (const name of [
    'Jupiter',
    'NearBlocks',
    'CoinGecko',
    'Monerium',
    'OpenSea',
    'Blockscout',
    'Beaconcha.in',
    'CryptoCompare',
    'DefiLlama Pro',
  ])
    await page.locator('.integration').filter({ hasText: name }).waitFor()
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
  await click('Manage portfolio')
  await field('Portfolio name', 'Long term')
  await click('Save name')
  await click('Create portfolio')
  await field('Portfolio name', 'Trading')
  await click('Create portfolio')
  await text('Your portfolio is ready').waitFor()
  await page.reload()
  await page.locator('.who').getByText('Trading').waitFor()
  assert.equal(await page.locator('.big-number').count(), 0)
  await page.setViewportSize({ width: 375, height: 810 })
  await page.locator('.mobile-portfolio').click()
  await page.locator('.portfolio-select').filter({ hasText: 'Long term' }).click()
  await page.locator('.mobile-portfolio').getByText('Long term').waitFor()
  await page.locator('.big-number').filter({ hasText: '$810.20' }).waitFor()
  await page.locator('.mobile-portfolio').click()
  await page.locator('.portfolio-select').filter({ hasText: 'Trading' }).click()
  await text('Your portfolio is ready').waitFor()
  await page.locator('.mobile-portfolio').click()
  await click('Manage portfolio')
  await click('Delete portfolio')
  await field('Type the portfolio name to confirm', 'Trading')
  await click('Delete portfolio')
  await page.locator('.mobile-portfolio').getByText('Long term').waitFor()
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.locator('.workspace').click()
  assert.equal(await page.locator('.portfolio-select').count(), 1)
  await text('Sign out').click()
  await click('Sign out')
  await page.locator('.demo-notice').waitFor()
  await page.reload()
  await page.locator('.demo-notice').waitFor()
  await click('Log in')
  await field('Username', 'admin')
  await field('Password', pass)
  await click('Sign in')
  await page.locator('.who').getByText('Long term').waitFor()
  await page.locator('.big-number').filter({ hasText: '$810.20' }).waitFor()
  // An extreme percentage move on a small holding should not displace a visible mover.
  const positions = [
    { id: 'tiny', quantity: 0.099, price: 1, symbol: 'DUST', change: 150, name: 'Dust', chain: 'Test' },
    { id: 'edge', quantity: 10, price: 0.01, symbol: 'EDGE', change: 1, name: 'Edge', chain: 'Test' },
  ]
  const state = {
    accounts: [{ id: 'test', network: 'solana', name: 'Cutoff example', warnings: [], positions }],
    minimumUsd: 0.1,
    keys: {},
    history: [],
    interval: 0,
  }
  await page.route('**/api/state', (r) => r.fulfill({ json: portfolioView(state) }))
  await page.reload()
  await page.locator('.mover h3').filter({ hasText: 'EDGE' }).waitFor()
  assert.deepEqual(await page.locator('.mover h3').allTextContents(), ['EDGE'])
  assert.equal(await page.locator('.big-number').textContent(), '$0.10')
  state.minimumUsd = 1
  await page.reload()
  await page.locator('.big-number').filter({ hasText: '$0.00' }).waitFor()
  assert.equal(await page.locator('.mover').count(), 0)
  state.minimumUsd = 0.1
  positions.push({
    id: 'badge',
    logo: 'nft/' + 'a'.repeat(64),
    assetClass: 'nft',
    nonTransferable: true,
    contract: 'B'.repeat(44),
    quantity: 1,
    price: null,
    symbol: 'Badge',
    name: 'Membership pass',
    chain: 'Solana',
  })
  await page.reload()
  await page.locator('.mover h3').filter({ hasText: 'EDGE' }).waitFor()
  let polls = 0
  await page.route('**/api/prices', (r) => {
    polls++
    positions[1].price = 0.02
    positions[1].market = 'Kraken:EDGE'
    positions[1].priceSource = 'Kraken'
    return r.fulfill({ json: portfolioView(state) })
  })
  // Exercise successive exchange events without relying on market activity.
  await page.evaluate(() => {
    window.EventSource = class {
      constructor() {
        window.feed = this
      }
      close() {
        this.closed = true
      }
    }
  })
  const trade = (price) =>
    page.evaluate((price) => {
      const at = Date.now()
      const ticks = [{ market: 'Kraken:EDGE', price, change: 2, at }]
      window.feed.onmessage({ data: JSON.stringify({ ticks, at, connected: ['Kraken'], retrying: [] }) })
    }, price)
  const liveSwitch = page.getByRole('switch', { name: 'Live prices' })
  assert.equal(await liveSwitch.getAttribute('aria-checked'), 'false')
  await liveSwitch.click()
  await page.locator('.big-number').filter({ hasText: '$0.20' }).waitFor()
  assert.equal(await liveSwitch.getAttribute('aria-checked'), 'true')
  await page.waitForFunction(() => window.feed?.onmessage)
  await trade(0.04)
  await page.locator('.big-number').filter({ hasText: '$0.40' }).waitFor()
  await trade(0.03)
  await page.locator('.big-number').filter({ hasText: '$0.30' }).waitFor()
  await page.locator('.live-chart .plot').waitFor()
  await click('Hide balances')
  await trade(0.05)
  assert.equal(await page.locator('.big-number').textContent(), '••••••')
  await click('Show balances')
  await page.locator('.big-number').filter({ hasText: '$0.50' }).waitFor()
  await page.setViewportSize({ width: 375, height: 820 })
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1440, height: 850 })
  await liveSwitch.click()
  assert.equal(await liveSwitch.getAttribute('aria-checked'), 'false')
  await page.waitForFunction(() => window.feed.closed)
  await trade(0.07)
  assert.equal(await page.locator('.big-number').textContent(), '$0.50')
  assert.equal(polls, 1)
  await nav('Assets')
  await page.locator('.asset-tabs').waitFor()
  assert.equal(await text('Membership pass').count(), 0)
  await page.getByRole('button', { name: /^NFTs/ }).click()
  await text('Solana · Soulbound').waitFor()
  assert.equal(await page.locator('.nft-cover img').count(), 0)
  state.showNftArtwork = true
  await page.route('**/api/icons/nft/*', (r) =>
    r.fulfill({
      body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
      contentType: 'image/gif',
    }),
  )
  await page.reload()
  await page.locator('.asset-tabs').waitFor()
  await page.getByRole('button', { name: /^NFTs/ }).click()
  await page.waitForFunction(() => document.querySelector('.nft-cover img')?.naturalWidth === 1)
  await text('Membership pass').click()
  await page.waitForFunction(() => document.querySelector('.art-preview img')?.naturalWidth === 1)
  await page
    .locator('dialog')
    .getByText(/Non-transferable · No market price/)
    .waitFor()
  positions.push({
    id: 'stock',
    symbol: 'VXUSx',
    name: 'VXUS xStock',
    assetClass: 'stock',
    quantity: 2,
    chain: 'Solana',
    price: 77.139,
    change: (77.139 / 75 - 1) * 100,
    priceSource: 'Jupiter stock reference',
    stockBaseline: { at: Date.now() - 86400000, price: 75, source: 'Yahoo Finance' },
  })
  await page.reload()
  await page.locator('.asset-tabs').waitFor()
  await page.getByRole('button', { name: /^Stocks/ }).click()
  const stock = page.locator('tbody tr').filter({ hasText: 'VXUSx' })
  assert.doesNotMatch(await stock.locator('td').nth(2).innerText(), /\$/)
  await stock.getByText('2.85%').waitFor()
  await stock.click()
  await page
    .locator('dialog')
    .getByText(/24h comparison.*Yahoo Finance/)
    .waitFor()
  assert.doesNotMatch(await page.locator('dialog').innerText(), /[+-]\$|24h P&L/)
  await click('Close')
  const liquid = {
    id: 'lst',
    quantity: 2,
    price: 125,
    symbol: 'JitoSOL',
    chain: 'Solana',
    name: 'Jito Staked SOL',
    contract: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
  }
  classify(liquid)
  state.accounts[0].positions = [liquid]
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(url + '/#staking')
  await page.reload()
  await page.locator('.stake').filter({ hasText: 'Liquid staking' }).click()
  await page.locator('dialog').getByText('Jito Staked SOL').first().waitFor()
  await click('Add average entry')
  await field('Average entry (USD per unit)', '100')
  assert.ok(
    await page.evaluate(
      () =>
        document.body.scrollWidth <= innerWidth &&
        document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth,
    ),
  )
  await click('Cancel')
  await click('Close')
  assert.equal(await page.locator('.big-number').textContent(), '$250.00')
  await page.goto(url + '/#overview')
  assert.equal(await page.locator('.big-number').textContent(), '$250.00')
  assert.deepEqual(errors, [])
  console.log('Browser checks passed on desktop and mobile.')
} finally {
  await browser.close()
  await app.close()
}
