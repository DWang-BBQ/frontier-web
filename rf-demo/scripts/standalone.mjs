import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Package Vite's single entry point as a portable, self-contained demo.
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const read = file => readFileSync(resolve(dist, file), 'utf8')
const icon = 'data:image/svg+xml;base64,' + Buffer.from(read('frontier.svg')).toString('base64')
let page = read('index.html')
const js = page.match(/<script [^>]*src="\/(assets\/[^"]+\.js)"[^>]*><\/script>/)
const css = page.match(/<link rel="stylesheet"[^>]*href="\/(assets\/[^"]+\.css)"[^>]*>/)
if (!js || !css) throw new Error('Expected one script and stylesheet in the Vite output')
const script = read(js[1]).replace(/<\/script/gi, '<\\/script')
const styles = read(css[1]).replace(/url\(["']?\/(fonts\/[\w-]+\.woff2)["']?\)/g, (_, file) => {
  const bytes = readFileSync(resolve(dist, file))
  return 'url("data:font/woff2;base64,' + bytes.toString('base64') + '")'
})
const licenses = readdirSync(resolve(dist, 'fonts')).filter(f=>f.endsWith('-OFL.txt'))
  .map(file => file + '\n\n' + read('fonts/' + file)).join('\n\n')
page = page.replace(js[0], () => '<script type="module">' + script + '</script>')
  .replace(css[0], () => '<style>' + styles + '</style>')
  .replace('</head>', () => '<script type="text/plain" id="font-licenses">' + licenses + '</script></head>')
  .replaceAll('/frontier.svg', icon)
if (page.includes('/assets/') || /<script [^>]*src=/.test(page) || /url\([^)]*\.woff2/.test(styles))
  throw new Error('Unbundled assets detected')
writeFileSync(resolve(dist, 'Frontier-RF.html'), page)
// Direct offline entries. The main demo still opens on Home.
for (const [tool, route] of [['Review', 'review/example'], ['SDD', 'sdd/example'], ['SDD-Entry', 'sdd'], ['DT', 'dt/example'], ['Graphify', 'graphify/example']]) {
  writeFileSync(resolve(dist, `Frontier-${tool}.html`), page.replace('</head>',
    `<script>if (!location.hash) history.replaceState(null, "", "#${route}")</script></head>`))
}
// Keep the preview URL and the former offline link usable after the homepage switch.
writeFileSync(resolve(dist, 'cover.html'), read('index.html'))
writeFileSync(resolve(dist, 'Frontier-Cover.html'), page)
console.log('Portable demo ready in dist/Frontier-RF.html')
