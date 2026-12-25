import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { readJson, saveJson, dir } from './common.mjs'

const preferences = join(dir, 'checkin-preferences.json')
const number = (x) => (Number.isFinite(x) ? x : null)
const allowed = (a) => a?.credentialOwner === 'plugin' && !a.enterprise
const clean = (v, n = 80) =>
  String(v ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .trim()
    .slice(0, n)
const marker = (row, n) => clean(row.accountName, 45) || '账号 ' + (n + 1)
const issue = (message) => Object.assign(new Error(message), { ui: true })
function nextExpiry(packages, hint, now) {
  const ordered = packages.filter((p) => p.remain > 0 && p.at > now).sort((a, b) => a.at - b.at)
  if (hint?.atMs > now && hint?.amount > 0 && (!ordered.length || hint.atMs <= ordered[0].at))
    return { at: hint.atMs, amount: hint.amount }
  if (!ordered.length) return null
  const at = ordered[0].at
  return { at, amount: ordered.filter((p) => p.at === at).reduce((s, p) => s + p.remain, 0) }
}
export function summarize(doc, credits, models, auto, now = Date.now()) {
  const selected = doc.accountId ?? doc.accounts?.find((a) => a.selected)?.id ?? ''
  const accounts = (doc.accounts ?? []).map((row, n) => {
    const account = credits?.find((c) => c.id === row.id)
    const member = doc.pool?.accounts?.find((a) => a.accountId === row.id)
    const current = selected === row.id
    return {
      id: row.id,
      name: marker(row, n),
      selected: current,
      canCheckin: allowed(row),
      enterprise: !!row.enterprise,
      removable: !current && row.credentialOwner === 'plugin',
      balance: number((current ? doc.credits?.total : undefined) ?? account?.credits ?? member?.credits),
      checked: (current ? doc.checkin?.todayCheckedIn : undefined) ?? member?.checkedInToday ?? null,
    }
  })
  const active = accounts.find((a) => a.selected)
  const packages = (doc.credits?.packages ?? [])
    .map((p) => ({
      name: clean(p.packageName) || '积分包',
      remain: number(p.remain),
      at: number(p.monthly ? (p.cycleRefreshMs ?? p.expiresAtMs) : p.expiresAtMs),
      monthly: !!p.monthly,
    }))
    .filter((p) => p.remain > 0)
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
  const expiry = nextExpiry(packages, doc.credits?.nextExpiry, now)
  const check = doc.checkin
  let checkin = check?.todayCheckedIn
    ? '今日已签到' + (check.todayCredit > 0 ? '，获得 ' + check.todayCredit + ' 积分' : '')
    : check?.active === false
      ? '签到活动未开放'
      : active?.canCheckin
        ? check
          ? '今日未签到'
          : '签到状态暂不可用'
        : '请先授权个人账号'
  if (active?.enterprise) checkin = '企业账号不支持每日签到'
  const progress = doc.pool?.autoCheckinToday
  let notice = !active
    ? '请点击“添加账号”完成登录。'
    : active.balance === null
      ? '暂未读到积分，请稍后刷新。'
      : active.enterprise
        ? '此账号不参加个人签到。'
        : !active.canCheckin
          ? '当前账号仅允许查询积分。点击“添加账号”，在浏览器中授权同一账号即可使用签到。'
          : auto && progress?.total
            ? '今日已签到 ' + progress.done + ' / ' + progress.total + ' 个账号。'
            : ''
  const list = models.map((m) => ({ ...m, busy: doc.busyLevels?.[m.id] || '' }))
  return {
    balance: active?.balance ?? null,
    active: active?.name ?? '未登录',
    activeId: selected,
    expiry,
    updated: now,
    auto,
    notice,
    checkin,
    accounts,
    packages,
    models: list,
  }
}
export function edgeTarget(uri, env = process.env, hasFile = existsSync) {
  let address
  try {
    address = new URL(uri)
  } catch {
    throw issue('登录网址未通过检查。')
  }
  if (
    address.protocol !== 'https:' ||
    address.username ||
    address.password ||
    address.port ||
    !/(^|\.)(codebuddy\.cn|workbuddy\.cn|tencent\.com|qq\.com|codebuddy\.ai|workbuddy\.ai)$/i.test(
      address.hostname
    )
  )
    throw issue('登录网址未通过检查。')
  // The ZCode extension host forwards a reduced environment to the service.
  const roots = [
    env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    env.ProgramFiles || 'C:\\Program Files',
    env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
  ]
  const file = roots
    .map((folder) => join(folder, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find((f) => hasFile(f))
  if (!file) throw issue('找不到 Microsoft Edge，请检查浏览器是否已安装。')
  return { file, args: [address.href] }
}
async function openLogin(uri) {
  const { file, args } = edgeTarget(uri)
  const failed = () => issue('Edge 没有正常启动，请打开 Edge 后再试。')
  await new Promise((resolve, reject) => {
    let child, timer
    try {
      child = spawn(file, args, { shell: false, detached: true, windowsHide: false, stdio: 'ignore' })
    } catch {
      reject(failed())
      return
    }
    child.once('error', () => {
      clearTimeout(timer)
      reject(failed())
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (code === 0 || code === 21) resolve()
      else reject(failed())
    })
    child.once('spawn', () => {
      child.unref()
      timer = setTimeout(resolve, 1300)
    })
  })
}

export function accountManager({
  host,
  models,
  refreshModels,
  busy,
  open = openLogin,
  settingsFile = preferences,
}) {
  let automatic = existsSync(settingsFile) ? readJson(settingsFile).enabled === true : true
  let login = null,
    last = null,
    stale = true,
    serial = Promise.resolve(),
    changing = false
  const ui = host.ui
  const fast = () => ui('usage', undefined, { detail: 'fast' })
  const find = (doc, id) => {
    const a = (doc.accounts ?? []).find((a) => a.id === id)
    if (!a) throw issue('找不到该账号，请先刷新账号列表。')
    return a
  }
  async function configurePool(doc, enabled = automatic) {
    const ids = (doc.accounts ?? []).filter(allowed).map((a) => a.id)
    const prev = doc.pool ?? {}
    const same =
      ids.length === (prev.memberAccountIds?.length ?? 0) &&
      ids.every((id) => prev.memberAccountIds.includes(id))
    const want = enabled && ids.length > 0
    if (same && !!prev.autoCheckin === want && !prev.enabled) return
    const pool = { enabled: false, memberAccountIds: ids, orderAccountIds: ids, autoCheckin: want }
    const result = await ui('__save', { field: 'regions', value: { cn: { pool } } })
    if (!result.ok || !!result.value?.cn?.pool?.autoCheckin !== want) throw issue('自动签到设置没有保存。')
  }
  async function read(force = false) {
    if (!force && !stale && last && Date.now() - last.updated < 240000) return last
    const doc = await ui('usage')
    const credits = (doc.accounts?.length ?? 0) > 1 ? await ui('account-credits').catch(() => null) : null
    const view = summarize(doc, credits?.accounts, models(), automatic)
    stale = false
    last = view
    return view
  }
  async function run(action, payload) {
    if (!ui) throw issue('当前连接没有账号面板。请在管理菜单中选择已有的 WorkBuddy 国内通道。')
    if (action === 'status' || action === 'overview') {
      let result
      try {
        result = await read()
      } catch (e) {
        if (!last) throw e
        result = { ...last, notice: '余额刷新失败，页面显示上次查询结果。' }
      }
      if (action === 'overview') return result
      const { balance, active, expiry, updated, auto, notice } = result
      return { balance, active, expiry, updated, auto, notice }
    }
    if (action === 'cancelLogin') {
      login = null
      return { cancelled: true }
    }
    if (action === 'reopenLogin') {
      if (!login || login.until <= Date.now()) {
        login = null
        throw issue('登录已过期，请重新添加账号。')
      }
      await open(login.address)
      return { pending: true }
    }
    if (action === 'login') {
      if (login && login.until > Date.now()) {
        await open(login.address)
        return { pending: true }
      }
      login = null
      const result = await ui('oauth', {}, { action: 'start' })
      if (!result.loginId || !result.verificationUri) throw issue('未收到 WorkBuddy 登录地址。')
      const life = Number.isFinite(result.expiresIn) ? Math.min(result.expiresIn, 600) : 600
      if (life <= 0) throw issue('登录已经过期，请重新添加账号。')
      login = { id: result.loginId, address: result.verificationUri, until: Date.now() + life * 1000 }
      await open(result.verificationUri)
      return { pending: true }
    }
    if (action === 'loginStatus') {
      if (!login || login.until < Date.now()) {
        login = null
        throw issue('登录已过期，请重新添加账号。')
      }
      const answer = await ui('oauth', { loginId: login.id }, { action: 'poll' })
      if (!answer.done) return { pending: true }
      login = null
      if (answer.error) throw issue('登录未完成，请重新添加账号。')
      last = null
      stale = true
      const doc = await ui('usage')
      await configurePool(doc)
      try {
        await refreshModels()
      } catch {
        return {
          pending: false,
          done: true,
          notice: '账号已授权，但模型目录暂时不可用。请在“模型目录”中点击刷新。',
        }
      }
      return { pending: false, done: true }
    }
    if (action === 'refresh') return read(true)
    if (action === 'catalog') {
      await refreshModels()
      return read(true)
    }
    if (action === 'auto') {
      if (typeof payload.enabled !== 'boolean') throw issue('请选择是否自动签到。')
      await configurePool(await ui('usage'), payload.enabled)
      saveJson(settingsFile, { enabled: payload.enabled })
      automatic = payload.enabled
      return read(true)
    }
    if (action === 'checkin') {
      const doc = await ui('usage')
      const a = find(doc, doc.accountId)
      if (doc.checkin?.todayCheckedIn) return read(true)
      if (!allowed(a)) throw issue('请先点击“添加账号”，用浏览器授权个人账号。')
      if (doc.checkin?.active === false) throw issue('签到活动暂未开放。')
      await ui('checkin', {})
      const view = await read(true)
      if (!view.accounts.some((a) => a.selected && a.checked))
        throw issue('上游尚未确认签到结果，请刷新查询。')
      return view
    }
    if (action !== 'select' && action !== 'remove') throw issue('未知操作。')
    if (busy()) throw issue('当前正在生成回复，请等回复结束后再操作。')
    changing = true
    try {
      const doc = await fast()
      const row = find(doc, payload.id)
      if (action === 'select') {
        if (doc.accountId !== row.id) {
          const saved = await ui('__save', { field: 'accounts', value: { cn: row.id } })
          if (!saved.ok) throw issue('插件未能保存所选账号。')
          last = null
          stale = true
          if ((await fast()).accountId !== row.id) throw issue('账号切换未生效，请刷新后重试。')
          try {
            await refreshModels()
          } catch {
            const v = await read(true)
            return { ...v, notice: '已切换账号，但模型目录刷新失败。请打开模型页重新刷新。' }
          }
        }
      } else {
        if (doc.accountId === row.id || row.credentialOwner !== 'plugin')
          throw issue('仅可移除未在使用的插件登录账号。')
        const r = await ui('pool', {}, { action: 'remove', accountId: row.id })
        if (!r.removed) throw issue('未能移除该账号。')
        last = null
        stale = true
        await configurePool(await ui('usage'))
      }
      return read(true)
    } finally {
      changing = false
    }
  }
  function queue(fn) {
    const task = serial.then(fn, fn)
    serial = task.catch(() => {})
    return task
  }
  return {
    get changing() {
      return changing
    },
    invalidate() {
      stale = true
    },
    init: () =>
      queue(async () => {
        if (ui) {
          const doc = await ui('usage')
          await configurePool(doc)
          if (doc.accounts?.length <= 1) {
            last = summarize(doc, [], models(), automatic)
            stale = false
          }
        }
      }),
    call: (a, p = {}) => queue(() => run(a, p)),
  }
}
