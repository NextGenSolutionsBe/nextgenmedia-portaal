// Bundelt de agent met esbuild naar dist/ en kopieert de statische bestanden.
// Het protocol uit ../lib/remote wordt mee gebundeld (één bron, geen kopie).
import { build } from 'esbuild'
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const hier = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(hier, '..')
const dist = path.join(root, 'dist')
const productie = process.env.NODE_ENV !== 'development'

await rm(dist, { recursive: true, force: true })
await mkdir(dist, { recursive: true })

const gedeeld = {
  bundle: true,
  sourcemap: productie ? false : 'inline',
  minify: productie,
  legalComments: 'none',
  logLevel: 'info',
  absWorkingDir: root,
}

await Promise.all([
  // Hoofdproces: Node, modules uit node_modules blijven extern (native modules, electron-updater …).
  build({
    ...gedeeld,
    entryPoints: ['src/main.ts'],
    outfile: 'dist/main.js',
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    packages: 'external',
    external: ['electron'],
    define: { __BOUWDATUM__: JSON.stringify(new Date().toISOString().slice(0, 10)) },
  }),
  // Preloads: sandbox, enkel electron extern.
  build({
    ...gedeeld,
    entryPoints: ['src/preload.ts'],
    outfile: 'dist/preload.js',
    platform: 'node',
    format: 'cjs',
    target: 'chrome140',
    external: ['electron'],
  }),
  build({
    ...gedeeld,
    entryPoints: ['src/preload-ui.ts'],
    outfile: 'dist/preload-ui.js',
    platform: 'node',
    format: 'cjs',
    target: 'chrome140',
    external: ['electron'],
  }),
  // Vensters: alles gebundeld (supabase-js mee), geen require.
  build({
    ...gedeeld,
    entryPoints: ['src/renderer.ts'],
    outfile: 'dist/renderer.js',
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
  }),
  build({
    ...gedeeld,
    entryPoints: ['src/ui/ui.ts'],
    outfile: 'dist/ui.js',
    platform: 'browser',
    format: 'iife',
    target: 'chrome140',
  }),
])

for (const naam of await readdir(path.join(root, 'static'))) {
  await cp(path.join(root, 'static', naam), path.join(dist, naam))
}

let totaal = 0
for (const naam of await readdir(dist)) totaal += (await stat(path.join(dist, naam))).size
console.log(`dist/ klaar (${Math.round(totaal / 1024)} kB)`)
