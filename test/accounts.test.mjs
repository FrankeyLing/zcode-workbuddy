import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { existsSync, unlinkSync } from 'node:fs'
import { accountManager, summarize, edgeTarget } from '../src/accounts.mjs'

test('edge executable with a reduced environment and a single intact sign-in argument', () => {
  const uri = 'https://workbuddy.cn/login?foo=a%20b&x=y%2Cz#section'
  const exe = join('C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  assert.deepEqual(
    edgeTarget(uri, {}, (path) => path === exe),
    { file: exe, args: [uri] }
  )
  assert.throws(() => edgeTarget(uri, {}, () => false), /Edge/)
  for (const bad of [
    'http://workbuddy.cn',
    'https://notworkbuddy.cn',
    'https://workbuddy.cn.other.dev',
    'https://x@workbuddy.cn',
    'file:///error',
    '0',
  ]) {
    assert.throws(() => edgeTarget(bad, {}, () => true), /网址/)
  }
})
test('retry uses the pending login only and cancellation drops it without sending a link to the panel', async () => {
  const url = 'https://workbuddy.cn/login?example=yes&extra=1'
  let issued = 0
  const opened = []
  const host = {
    ui: async (route, body, params) => {
      assert.equal(route, 'oauth')
      assert.equal(params.action, 'start')
      return { loginId: 'test' + ++issued, verificationUri: url, expiresIn: 300 }
    },
  }
  const m = accountManager({ host, open: async (link) => opened.push(link), models: () => [] })
  assert.deepEqual(await m.call('login'), { pending: true })
  assert.deepEqual(await m.call('reopenLogin'), { pending: true })
  assert.equal(issued, 1)
  assert.deepEqual(opened, [url, url])
  assert.deepEqual(await m.call('cancelLogin'), { cancelled: true })
  await assert.rejects(m.call('loginStatus'), /过期/)
  await assert.rejects(m.call('reopenLogin'), /过期/)
  await m.call('login')
  assert.equal(issued, 2)
})

function fixture(t, refreshModels = async () => {}) {
  const file = join(tmpdir(), 'wb-pref-' + randomUUID() + '.json')
  t.after(() => {
    if (existsSync(file)) unlinkSync(file)
  })
  const state = {
    accountId: 'D',
    accounts: [
      { id: 'D', credentialOwner: 'desktop', accountName: 'Desktop' },
      { id: 'P', credentialOwner: 'plugin', accountName: 'Personal' },
      { id: 'E', credentialOwner: 'plugin', accountName: 'Team', enterprise: true },
    ],
    checkin: { active: true, todayCheckedIn: false },
    pool: {},
    credits: { total: 11, packages: [] },
  }
  let calls = 0,
    poll = 0,
    reads = 0,
    busy = false
  const ui = async (route, payload, params = {}) => {
    if (route === 'usage') {
      reads++
      return structuredClone(state)
    }
    if (route === 'account-credits') return { accounts: [{ id: 'P', credits: 20 }] }
    if (route === '__save') {
      if (payload.field === 'accounts') state.accountId = payload.value.cn
      else state.pool = payload.value.cn.pool
      return { ok: true, value: payload.value }
    }
    if (route === 'checkin') {
      calls++
      state.checkin.todayCheckedIn = true
      return {}
    }
    if (route === 'oauth' && params.action === 'start')
      return { verificationUri: 'https://workbuddy.cn/login', loginId: 'local-test' }
    if (route === 'oauth' && params.action === 'poll') {
      assert.equal(payload.loginId, 'local-test')
      if (++poll < 2) return { done: false }
      state.accounts.push({ id: 'X', accountName: 'Account X', credentialOwner: 'plugin' })
      return { done: true }
    }
    if (route === 'pool' && params.action === 'remove') {
      state.accounts = state.accounts.filter((a) => a.id !== params.accountId)
      return { removed: true }
    }
    throw Error('unexpected test route')
  }
  const service = accountManager({
    host: { ui },
    models: () => [],
    refreshModels,
    busy: () => busy,
    settingsFile: file,
    open: async (url) => assert.equal(url, 'https://workbuddy.cn/login'),
  })
  return { service, state, reads: () => reads, calls: () => calls, block: (flag) => (busy = flag) }
}
test('automatic checkin covers only authorized personal accounts and never changes who pays', async (t) => {
  const { service, state } = fixture(t)
  await service.init()
  assert.deepEqual(state.pool, {
    enabled: false,
    autoCheckin: true,
    memberAccountIds: ['P'],
    orderAccountIds: ['P'],
  })
  assert.equal(state.accountId, 'D')
  assert.equal((await service.call('auto', { enabled: false })).auto, false)
  assert.equal(state.pool.autoCheckin, false)
  assert.equal((await service.call('auto', { enabled: true })).auto, true)
})
test('switch verification, read-only enforcement, simultaneous sign-ins and duplicate claims', async (t) => {
  const { service, state, calls, block } = fixture(t)
  await service.init()
  await assert.rejects(() => service.call('checkin'), /授权/)
  assert.equal(calls(), 0)
  block(true)
  await assert.rejects(() => service.call('select', { id: 'P' }), /生成回复/)
  block(false)
  const next = await service.call('select', { id: 'P' })
  assert.equal(next.active, 'Personal')
  assert.equal(state.accountId, 'P')
  await Promise.all([service.call('checkin'), service.call('checkin')])
  assert.equal(calls(), 1)
  await assert.rejects(() => service.call('remove', { id: 'P' }), /移除/)
  await assert.rejects(() => service.call('remove', { id: 'D' }), /移除/)
})
test('explicit browser login and removal update the daily membership', async (t) => {
  let updates = 0
  const { service, state } = fixture(t, async () => {
    updates++
  })
  assert.equal((await service.call('login')).pending, true)
  assert.equal((await service.call('loginStatus')).pending, true)
  assert.equal((await service.call('loginStatus')).pending, false)
  assert.equal(updates, 1)
  assert.deepEqual(state.pool.memberAccountIds, ['P', 'X'])
  const answer = await service.call('remove', { id: 'X' })
  assert.equal(answer.accounts.length, 3)
  assert.deepEqual(state.pool.memberAccountIds, ['P'])
})
test('balances, earliest expiry, monthly reset and no credential fields', () => {
  const now = Date.now()
  const ui = summarize(
    {
      accounts: [
        { id: 'c', accountName: 'local', selected: true, credentialOwner: 'desktop', tokenExpiresAtMs: 100 },
      ],
      credits: {
        total: 0,
        packages: [
          { remain: 2, expiresAtMs: now + 60000 },
          { remain: 1, expiresAtMs: now + 60000 },
          { remain: 0, expiresAtMs: now + 5000 },
          { remain: 4, monthly: true, cycleRefreshMs: now + 90000 },
        ],
      },
    },
    [],
    [],
    true,
    now
  )
  assert.equal(ui.balance, 0)
  assert.equal(ui.packages.length, 3)
  assert.deepEqual(ui.expiry, { amount: 3, at: now + 60000 })
  assert.equal(JSON.stringify(ui).includes('tokenExpires'), false)
})
test('status is cached, usage invalidates the balance', async (t) => {
  const { service, reads } = fixture(t)
  await service.call('status')
  await service.call('status')
  assert.equal(reads(), 1)
  service.invalidate()
  await service.call('overview')
  assert.equal(reads(), 2)
})

test('login stays successful when the first catalog refresh is unavailable', async (t) => {
  const { service } = fixture(t, async () => {
    throw Error('offline')
  })
  await service.call('login')
  await service.call('loginStatus')
  const reply = await service.call('loginStatus')
  assert.equal(reply.done, true)
  assert.match(reply.notice, /刷新/)
  assert.equal((await service.call('overview')).accounts.length, 4)
})
