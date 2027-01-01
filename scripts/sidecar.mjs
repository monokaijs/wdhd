import { build } from 'esbuild'
import { mkdirSync, copyFileSync } from 'node:fs'
const dir = 'src-tauri/resources/'
mkdirSync(dir, { recursive: true })
copyFileSync(process.execPath, dir + (process.platform === 'win32' ? 'node.exe' : 'node'))
await build({
  entryPoints: ['apps/collector/main.ts'],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  outfile: dir + 'agent.cjs',
})
await import('./display.mjs')
