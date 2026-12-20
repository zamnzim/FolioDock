import { makeApp } from './app.ts'
const dir = process.env.DATA_DIR || './data'
const app = await makeApp(dir, process.env.FOLIODOCK_PASSWORD)
const url = await app.listen({
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3000),
})
console.log('FolioDock is listening at ' + url)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
