import { join, dirname } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
const root = dirname(import.meta.dirname)
const marketplace = join(root, 'src', 'marketplace')
const dest = join(marketplace, 'wb-plugin')
const src = join(root, 'plugin')
const read = (f) => readFileSync(join(src, f), 'utf8')
mkdirSync(join(dest, '.zcode-plugin'), { recursive: true })
const manifest = JSON.parse(read('.zcode-plugin/plugin.json'))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (
  pkg.version !== manifest.version ||
  pkg.name !== manifest.name ||
  read('panel-bridge.js').match(/version:\s*['"]([.0-9]+)['"]/u)?.[1] !== pkg.version
)
  throw Error('Plugin and package versions must match')
const html = read('panel.html')
  .replace(/<link rel="stylesheet" href="\.\/panel\.css">/, () => '<style>' + read('panel.css') + '</style>')
  .replace(
    /<script src="\.\/(panel(?:-bridge)?\.js)"><\/script>/g,
    (_, script) => '<script>' + read(script) + '</script>'
  )
if (
  /<script src=|<link rel="stylesheet"/.test(html) ||
  !html.includes('window.wb') ||
  !html.includes('ui/initialize')
)
  throw Error('incomplete inline assets')
for (const item of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(item[1])
writeFileSync(join(dest, 'panel.html'), html)
for (const f of ['.zcode-plugin/plugin.json', 'main.mjs']) copyFileSync(join(src, f), join(dest, f))
writeFileSync(
  join(marketplace, 'marketplace.json'),
  JSON.stringify(
    {
      name: 'local-workbuddy',
      plugins: [
        {
          name: manifest.name,
          source: './wb-plugin',
          version: manifest.version,
          displayName: 'WorkBuddy',
          category: 'utilities',
          description: manifest.description,
        },
      ],
    },
    null,
    2
  )
)
console.log('ready', manifest.name, manifest.version, html.length)
