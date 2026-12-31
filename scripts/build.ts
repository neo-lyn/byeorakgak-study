import { build } from 'esbuild'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

const { metafile } = await build({
  metafile: true,
  entryPoints: ['apps/web/main.tsx'],
  outdir: 'dist',
  bundle: true,
  minify: true,
  target: 'es2022',
  jsx: 'automatic',
  loader: { '.woff2': 'file', '.woff': 'file' },
  assetNames: 'fonts/[name]-[hash]',
  format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
})
// Reuse the exact URL emitted for @font-face so the preload and CSS share a single request.
const font = Object.keys(metafile.outputs).find(
  (path) => basename(path).startsWith('PretendardVariable-') && path.endsWith('.woff2'),
)
if (!font) throw new Error('PretendardVariable.woff2가 빌드 결과에 없습니다.')
const html = await readFile('apps/web/index.html', 'utf8')
await writeFile('dist/index.html', html.replace('PretendardVariable.woff2', basename(font)))
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await copyFile(file, 'dist/' + file)
const bundled = new Set<string>()
for (const input of Object.keys(metafile.inputs)) {
  const name = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(input)?.[1]
  if (name) bundled.add(name)
}
await writeFile('dist/bundled-packages.json', JSON.stringify([...bundled].sort()))
