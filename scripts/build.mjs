import { runtimeFiles, marketFiles, checkMarket } from '../install.mjs'
import './compose.mjs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { mkdirSync, lstatSync, readFileSync, writeFileSync, realpathSync, renameSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { deflateRawSync, inflateRawSync, crc32 } from 'node:zlib'
import assert from 'node:assert/strict'

const root = dirname(import.meta.dirname),
  out = join(root, 'dist')
const src = join(root, 'src')
const entries = [
  ...['Install.cmd', 'install.mjs', 'WorkBuddy.cmd', '使用说明.md', 'README.md', 'LICENSE'].map((f) => [
    f,
    root,
  ]),
  ...[...runtimeFiles, ...marketFiles].map((f) => ['src/' + f, src, f]),
]
const version = checkMarket(src)
mkdirSync(out, { recursive: true })
const stage = new Map()
for (const [name, base, file = name] of entries) {
  assert(!stage.has(name) && !name.split('/').some((part) => part === '..' || part === '.' || !part))
  assert(
    !/(?:^|\/)(?:profile[^/]*|cache|credentials[^/]*|[.]env|state[.]json|control[.]json|service[.]json|usage[.]jsonl|checkin-preferences[.]json)(?:\/|$)/i.test(
      name
    )
  )
  const path = join(base, file)
  assert(
    lstatSync(path).isFile() && realpathSync(path) === join(realpathSync(base), file),
    'Invalid source ' + name
  )
  const data = readFileSync(path)
  const text = data.toString('utf8')
  assert(text.length > 0 && !text.includes('\x00') && Buffer.from(text).equals(data), 'Bad text ' + name)
  assert(
    !/[\w]:[\\/]+Users[\\/]+[^%]|["'](?:key|authorization|accessToken|refreshToken|apiKey|sessionKey)["']\s*:\s*["'][A-Za-z0-9_.=-]{20,}|(?:^|[^\da-f])[a-f0-9]{64}(?:$|[^\da-f])/im.test(
      text
    ),
    'Unexpected personal or key-like data in ' + name
  )
  if (name.endsWith('.mjs')) {
    const result = spawnSync(process.execPath, ['--check', path], { windowsHide: true })
    assert.equal(result.status, 0, 'Script parse failure ' + name)
    for (const m of text.matchAll(/(?:from\s+|import\()\s*['"]\.\/([a-z0-9.-]+\.mjs)['"]/g))
      assert(
        entries.some(([p]) => p === name.slice(0, name.lastIndexOf('/') + 1) + m[1]),
        'Missing module ' + m[1]
      )
  }
  if (name.endsWith('panel.html')) {
    assert(
      text.includes('window.wb') &&
        text.includes('ui/initialize') &&
        !/<script\s+src=|<link rel="stylesheet"/i.test(text),
      'Run compose first'
    )
    for (const m of text.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(m[1])
  }
  if (name.endsWith('.json')) JSON.parse(text)
  if (name.endsWith('.cmd')) {
    if (name === 'WorkBuddy.cmd')
      assert(text.includes('workbuddy-local\\manage.mjs'), 'Wrong installation path in menu')
    stage.set(name, Buffer.from(text.replace(/\r?\n/g, '\r\n')))
  } else stage.set(name, Buffer.from(text.replace(/\r\n/g, '\n')))
}
// ZIP32, all entries explicitly listed above. No recursive directory scan or temporary copy.
function u16(v) {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(v)
  return b
}
function u32(v) {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(v)
  return b
}
const local = [],
  directory = []
let offset = 0
// A fixed timestamp makes repeat builds byte-identical on the same Node.js release.
const now = new Date(2000, 0, 1)
const stamp = [
  u16((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)),
  u16(((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()),
]
for (const [name, body] of stage) {
  const filename = Buffer.from(name),
    data = deflateRawSync(body, { level: 9 })
  assert(inflateRawSync(data).equals(body))
  const shared = Buffer.concat([
    u16(20),
    u16(0x800),
    u16(8),
    ...stamp,
    u32(crc32(body)),
    u32(data.length),
    u32(body.length),
    u16(filename.length),
    u16(0),
  ])
  const part = Buffer.concat([u32(0x04034b50), shared, filename, data])
  directory.push(
    Buffer.concat([u32(0x02014b50), u16(20), shared, u16(0), u16(0), u16(0), u32(0), u32(offset), filename])
  )
  local.push(part)
  offset += part.length
}
const center = Buffer.concat(directory)
const result = Buffer.concat([
  ...local,
  center,
  u32(0x06054b50),
  u16(0),
  u16(0),
  u16(stage.size),
  u16(stage.size),
  u32(center.length),
  u32(offset),
  u16(0),
])
const target = join(out, 'ZCode-WorkBuddy.zip')
writeFileSync(target + '.tmp', result)
renameSync(target + '.tmp', target)
const digest = createHash('sha256').update(result).digest('hex')
writeFileSync(target + '.sha256', digest + '  ZCode-WorkBuddy.zip\n')
console.log(JSON.stringify({ target, version, files: stage.size, bytes: result.length }))
