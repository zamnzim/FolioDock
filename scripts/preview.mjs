import { chromium } from 'playwright'
import { seededApp } from '../test/fixture.ts'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const server = await seededApp(await mkdtemp(join(tmpdir(), 'fd-preview-')), randomUUID(), true)
const url = await server.listen({ host: '127.0.0.1', port: 0 })
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  page.on('pageerror', (err) => console.error(err.message))
  for (const width of [1440, 1280, 390, 900]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 980 })
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForTimeout(850)
    await page.screenshot({ path: '/tmp/foliodock-' + width + '.png', fullPage: true })
  }
} finally {
  await browser.close()
  await server.close()
}
