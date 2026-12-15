import { readFileSync, writeFileSync } from 'node:fs'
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
const styles = read(css[1])
page = page.replace(js[0], () => '<script type="module">' + script + '</script>')
  .replace(css[0], () => '<style>' + styles + '</style>')
  .replaceAll('/frontier.svg', icon)
if (page.includes('/assets/') || /<script [^>]*src=/.test(page)) throw new Error('Unbundled assets detected')
writeFileSync(resolve(dist, 'Frontier-RF.html'), page)
console.log('Portable demo ready in dist/Frontier-RF.html')
