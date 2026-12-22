import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { svgs } from '@web3icons/core'
import { readFileSync, readdirSync } from 'node:fs'

// Keep the SVG catalog out of the JS bundle. Only visible logos are fetched,
// always from FolioDock itself. Asset names come solely from installed packages.
function localIcons(): Plugin {
  const files = new Map<string, string>()
  const paths: Record<string, string> = {}
  function add(group: string, name: string, svg: string) {
    const key = group + '/' + name.toLowerCase()
    if (!/^[a-z0-9_./-]+$/.test(key) || key.includes('..')) return
    const path = '/icons/' + key + '.svg'
    files.set(path, svg)
    paths[key] = path
  }
  const dir = 'node_modules/cryptocurrency-icons/svg/color/'
  for (const name of readdirSync(dir))
    if (name.endsWith('.svg')) add('coin', name.slice(0, -4), readFileSync(dir + name, 'utf8'))
  for (const [key, icon] of Object.entries(svgs.tokens.background)) add('coin', key, icon.default)
  for (const [key, icon] of Object.entries(svgs.networks.background)) add('chain', key, icon.default)
  for (const key of ['coinbase', 'kraken'] as const)
    add('exchange', key, svgs.exchanges.background[key].default)
  for (const name of readdirSync('public/coins'))
    if (name.endsWith('.png')) paths['coin/' + name.slice(0, -4)] = '/coins/' + name
  return {
    name: 'foliodock-icons',
    config: () => ({ define: { __ICON_PATHS__: JSON.stringify(paths) } }),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const icon = files.get(req.url ?? '')
        if (!icon) return next()
        res.setHeader('Content-Type', 'image/svg+xml')
        res.end(icon)
      })
    },
    generateBundle() {
      for (const [path, source] of files) this.emitFile({ type: 'asset', fileName: path.slice(1), source })
    },
  }
}

export default defineConfig({
  plugins: [react(), localIcons()],
  // Keep React cached separately when the application UI changes.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/data/**',
        '**/access-code',
        '**/setup-code',
        '**/users.json*',
        '**/*.enc*',
      ],
    },
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
})
