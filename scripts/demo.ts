import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chemistryTour } from './chemistry-tour.ts'

const root = resolve(import.meta.dirname, '..')
const site = join(root, 'site')
const read = (file: string) => readFileSync(join(root, file))
const { outputFiles } = await build({
  absWorkingDir: root,
  entryPoints: ['apps/demo/main.tsx'],
  outdir: site,
  write: false,
  bundle: true,
  minify: true,
  jsx: 'automatic',
  target: 'es2022',
  format: 'iife',
  loader: { '.woff2': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'offline-tour',
      setup(build) {
        build.onResolve({ filter: /\/client\.ts$/ }, ({ importer }) => {
          return importer.startsWith(join(root, 'apps', 'web'))
            ? { path: join(root, 'apps/demo/session.ts') }
            : undefined
        })
      },
    },
  ],
})
const css = outputFiles.find((file) => file.path.endsWith('.css'))!.text
const js = outputFiles.find((file) => file.path.endsWith('.js'))!.text
const policy =
  "default-src 'none'; connect-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
const icon = read('apps/web/index.html')
  .toString()
  .match(/<link\s+rel="icon"[^>]+>/)![0]
const lesson = JSON.stringify(chemistryTour()).replaceAll('<', '\\u003c')
const data = (name: string, type: string) =>
  'data:' + type + ';charset=utf-8;base64,' + read(name).toString('base64')
const page = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>벼락각 · 화학 예시로 따라 하기</title>
${icon}
<style>${css}</style>
</head>
<body>
<div id="app"></div>
<noscript>화학 예시를 체험하려면 JavaScript를 켜 주세요.</noscript>
<script type="application/json" id="lesson">${lesson}</script>
<script type="text/plain" id="note">${data('examples/chemistry.md', 'text/markdown')}</script>
<script type="text/plain" id="license">${data('LICENSE', 'text/plain')}</script>
<script type="text/plain" id="notices">${data('THIRD_PARTY_NOTICES.md', 'text/plain')}</script>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script>
</body>
</html>`
mkdirSync(site, { recursive: true })
writeFileSync(join(site, 'index.html'), page)
