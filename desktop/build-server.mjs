// Bündelt den Server (TypeScript + alle Abhängigkeiten) zu einer einzigen Datei, die die Desktop-App im Hintergrund startet.
import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
mkdirSync(join(import.meta.dirname, 'dist'), { recursive: true })

await build({
  entryPoints: [join(root, 'server', 'src', 'index.ts')],
  outfile: join(import.meta.dirname, 'dist', 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  // Manche Abhängigkeiten sind CommonJS und rufen require() für Node-Module auf.
  banner: { js: "import { createRequire as __mybotCreateRequire } from 'node:module';\nconst require = __mybotCreateRequire(import.meta.url);" },
})
