import fs from 'node:fs'
import { join, dirname } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import test from 'node:test'
import { activate, deactivate, statusItem } from '../plugin/main.mjs'
test('composer status, expiry, panel handshake and 12 account and model actions', async (t) => {
  const dir = import.meta.dirname
  const base = fs.mkdtempSync(join(tmpdir(), 'workbuddy-panel-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  process.env.USERPROFILE = process.env.HOME = base
  assert.equal(homedir(), base)
  const root = join(base, '.zcode', 'workbuddy-local')
  fs.mkdirSync(root, { recursive: true })
  const key = randomBytes(32).toString('hex')
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + key)
    assert.equal(req.url, '/workbuddy/control')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { action, payload } = JSON.parse(Buffer.concat(chunks))
    if (action === 'remove') {
      res.writeHead(400)
      return res.end(JSON.stringify({ message: '已取消' }))
    }
    const result =
      action === 'status'
        ? {
            active: '测试',
            balance: 2500,
            updated: Date.now(),
            expiry: { at: Date.now() + 3600000 * 12, amount: 199 },
          }
        : { action, payload }
    res.end(JSON.stringify(result))
  })
  t.after(() => {
    deactivate()
    server.close()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  fs.writeFileSync(join(root, 'state.json'), JSON.stringify({ port: server.address().port }))
  fs.writeFileSync(join(root, 'control.json'), JSON.stringify({ key }))
  const now = Date.now()
  assert.equal(statusItem({ balance: 0, expiry: { at: now - 1, amount: 1 } }, now).badge, null)
  assert.equal(statusItem({ balance: 1, expiry: { at: now + 72 * 3600000, amount: 1 } }, now).badge, 'dot')
  assert.equal(statusItem({ balance: 1, expiry: { at: now + 72 * 3600000 + 1, amount: 1 } }, now).badge, null)
  assert(statusItem({ balance: 0 }).text.includes('0 积分'))
  assert(statusItem({ balance: null }).text.includes('待更新'))
  const updates = [],
    cmds = {},
    views = {},
    opened = []
  activate({
    slots: {
      update: (id, data) => {
        assert.equal(id, 'balance')
        updates.push(data)
      },
    },
    views: { register: (id, v) => (views[id] = v), open: (id, scope) => opened.push([id, scope]) },
    commands: { register: (name, cb) => (cmds[name] = cb) },
  })
  for (let i = 0; i < 100 && updates.length < 2; i++) await pause(10)
  assert.equal(updates.at(-1).badge, 'dot')
  assert.match(updates.at(-1).text, /2,500 积分/)
  assert.match(updates.at(-1).tooltip, /199 积分/)
  await cmds.open({ scope: { kind: 'session', sessionId: 'mock' } })
  assert.deepEqual(opened, [['credits', 'app']])
  const events = []
  const hooks = {}
  const parent = {
    postMessage(payload) {
      events.push(payload.method)
      const { method, params, id } = payload
      if (!id) return
      const reply = (result) => hooks.message({ source: parent, data: { jsonrpc: '2.0', id, result } })
      queueMicrotask(async () => {
        if (method === 'ui/initialize') reply({ appCapabilities: {}, protocolVersion: '2026-01-26' })
        else {
          try {
            const obj = await views.credits.tools[params.name].run(params.arguments, { view: {} })
            reply({ content: [{ type: 'text', text: JSON.stringify(obj) }], structuredContent: obj })
          } catch (e) {
            reply({ isError: true, content: [{ type: 'text', text: e.message }] })
          }
        }
      })
    },
  }
  const window = { parent, addEventListener: (name, cb) => (hooks[name] = cb) }
  vm.runInNewContext(fs.readFileSync(join(dirname(dir), 'plugin/panel-bridge.js'), 'utf8'), {
    window,
    setTimeout,
    clearTimeout,
  })
  const one = await window.wb.call('status')
  assert.equal(one.balance, 2500)
  assert.deepEqual(events, ['ui/initialize', 'ui/notifications/initialized', 'tools/call'])
  const res = await window.wb.call('select', { id: 321 })
  assert.equal(res.payload.id, 321)
  await assert.rejects(window.wb.call('remove'), /已取消/)
  await assert.rejects(window.wb.call('bad'), /不支持/)
  await Promise.all(
    [
      'status',
      'overview',
      'refresh',
      'select',
      'checkin',
      'auto',
      'login',
      'reopenLogin',
      'cancelLogin',
      'loginStatus',
      'catalog',
    ].map((x) => window.wb.call(x))
  )
})
