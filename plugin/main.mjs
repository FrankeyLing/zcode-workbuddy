import { join } from 'node:path'
import { homedir } from 'node:os'
import { readFileSync, existsSync } from 'node:fs'
import { request } from 'node:http'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const actions = [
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
  'remove',
  'catalog',
]
const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const clock = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const clip = (value, n) =>
  String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .slice(0, n)
    .replace(/[\ud800-\udbff]$/, '')
const shortly = 72 * 3600 * 1000
let current = null
const dir = () => join(homedir(), '.zcode', 'workbuddy-local')
const get = (folder, file) => JSON.parse(readFileSync(join(folder, file), 'utf8').replace(/^\uFEFF/, ''))
const fault = (message, code) => Object.assign(new Error(message), { code, public: true })
const reason = (e) => (/^[A-Z][A-Z_0-9]{1,40}$/.test(e?.code) ? e.code : 'LOCAL')
function send(folder, action, payload) {
  const { port } = get(folder, 'state.json')
  const { key } = get(folder, 'control.json')
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^[a-f0-9]{64}$/.test(key))
    throw fault('本机服务配置无效。', 'CONFIG')
  const body = Buffer.from(JSON.stringify({ action, payload }))
  if (body.length > 4096) throw fault('提交内容过长。', 'SIZE')
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        method: 'POST',
        path: '/workbuddy/control',
        agent: false,
        headers: {
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (s) => {
          text += s
          if (text.length > 1048576) res.destroy(fault('本机响应过长。', 'SIZE'))
        })
        res.on('error', reject)
        res.on('end', () => {
          try {
            const data = JSON.parse(text)
            if (res.statusCode === 200) resolve(data)
            else
              reject(
                fault(
                  res.statusCode === 400 && data.message ? clip(data.message, 140) : '本机服务未就绪。',
                  'SERVICE_' + res.statusCode
                )
              )
          } catch {
            reject(fault('本机响应格式无效。', 'FORMAT'))
          }
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(65000, () => req.destroy(fault('本机服务响应超时。', 'TIMEOUT')))
    req.end(body)
  })
}
let starting
async function wake(folder) {
  const program = join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe')
  const child = spawn(program, [join(folder, 'activate.mjs')], {
    cwd: folder,
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      APPDATA: process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'),
      LOCALAPPDATA: process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
      NODE_OPTIONS: '',
      NODE_PATH: '',
      NODE_DEBUG: '',
    },
  })
  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', resolve)
  })
}
async function localCall(action, payload = {}) {
  try {
    const folder = dir()
    if (!existsSync(join(folder, 'state.json')))
      throw fault('缺少本机连接配置，请运行安装包中的 Install.cmd。', 'SETUP')
    try {
      return await send(folder, action, payload)
    } catch (e) {
      if (!['status', 'overview', 'refresh'].includes(action) || !existsSync(join(folder, 'state.json')))
        throw e
      if (e.code === 'SERVICE_503') await delay(1200)
      else if (['ENOENT', 'ECONNREFUSED'].includes(e.code)) {
        starting ??= wake(folder).finally(() => {
          starting = null
        })
        await starting
      } else throw e
      return await send(folder, action, payload)
    }
  } catch (e) {
    if (e.public) throw e
    throw fault('无法连接本机服务（' + reason(e) + '），可从管理菜单启动与检查。', reason(e))
  }
}

export function statusItem(status, now = Date.now()) {
  const expiry = status?.expiry
  const due = Number.isFinite(expiry?.at) && expiry.at > now && expiry.at - now <= shortly
  const balance = Number.isFinite(status?.balance) ? fmt.format(status.balance) + ' 积分' : '余额待更新'
  const when = due ? Math.ceil((expiry.at - now) / 3600000) : null
  const warning = due ? ' · 临期' : ''
  const lines = [
    status?.active ? 'WorkBuddy 账号 ' + clip(status.active, 48) : 'WorkBuddy',
    '剩余积分 ' + (Number.isFinite(status?.balance) ? fmt.format(status.balance) : '暂不可用'),
  ]
  if (due)
    lines.push(
      (Number.isFinite(expiry.amount) ? fmt.format(expiry.amount) + ' 积分' : '部分积分') +
        '将于 ' +
        clock.format(expiry.at) +
        ' 到期（' +
        when +
        ' 小时内）'
    )
  if (Number.isFinite(status?.updated) && status.updated > 0)
    lines.push('更新于 ' + clock.format(status.updated))
  if (status?.notice) lines.push(clip(status.notice, 65))
  lines.push('点击切换账号或管理签到')
  return {
    text: clip(balance + warning, 40),
    tooltip: clip(lines.join('　'), 200),
    visible: true,
    badge: due ? 'dot' : null,
  }
}

export function activate(ctx) {
  deactivate()
  const app = { timer: null, seq: 0 }
  current = app
  const display = (patch) => {
    if (current === app) ctx.slots.update('balance', patch)
  }
  const failed = (e) =>
    display({
      text: 'WorkBuddy · 未连接',
      tooltip: clip(e?.public ? e.message : '暂时无法读取状态（' + reason(e) + '）。', 190),
      visible: true,
      badge: null,
    })
  display({ text: 'WorkBuddy · 正在连接', tooltip: '点击查看账号和积分', visible: true, badge: null })
  const call = localCall
  const refresh = async () => {
    const revision = ++app.seq
    try {
      const result = await call('status')
      if (app.seq === revision) display(statusItem(result))
    } catch (e) {
      if (app.seq === revision) failed(e)
    }
  }
  const tools = Object.fromEntries(
    actions.map((action) => [
      action,
      {
        inputSchema: { type: 'object', properties: {}, additionalProperties: true },
        async run(payload) {
          const result = await call(action, payload)
          if (current === app) {
            if (
              (action === 'status' || action === 'overview') &&
              result &&
              Object.hasOwn(result, 'balance')
            ) {
              ++app.seq
              display(statusItem(result))
            } else if (
              !['catalog', 'login', 'reopenLogin', 'cancelLogin', 'loginStatus'].includes(action) ||
              (action === 'loginStatus' && (result?.done || result?.success))
            ) {
              void refresh()
            }
          }
          return result ?? {}
        },
      },
    ])
  )
  ctx.views.register('credits', { entry: 'panel.html', tools })
  ctx.commands.register('open', () => ctx.views.open('credits', 'app'))
  // Finish host activation immediately. A first catalog fetch can outlast the host's activation timeout.
  void refresh()
  app.timer = setInterval(() => {
    void refresh()
  }, 60000)
  app.timer.unref?.()
}

export function deactivate() {
  if (current) clearInterval(current.timer)
  current = null
}
