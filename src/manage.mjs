import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { statePath, readJson, saveJson, usagePath, dir, local, state } from './common.mjs'
import { configureHook, configureProvider, providerFile } from './config.mjs'
import { ensure } from './activate.mjs'
import { report } from './report.mjs'

async function setup() {
  if (!existsSync(providerFile)) throw new Error('请先在 ZCode 中完成一次模型配置。')
  if (existsSync(statePath)) return state()
  const server = createServer()
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  const prev = readJson(providerFile).config.defaultModelSelection
  const s = {
    port,
    key: randomBytes(32).toString('hex'),
    mode: 'current',
    previous: prev ? { providerId: prev.providerId, modelId: prev.modelId } : undefined,
  }
  saveJson(statePath, s)
  return s
}
async function stop(s) {
  const h = await local(s, '/health').catch(() => null)
  if (!h) return
  if (h.active) throw new Error('模型正在生成回复，已保留当前连接。请在回复结束后再操作。')
  await local(s, '/shutdown', 'POST', 3500)
  for (let i = 0; i < 25; i++) {
    if (!(await local(s, '/health').catch(() => null))) return
    await wait(200)
  }
  throw new Error('服务没有按时退出。')
}
function usage() {
  const a = []
  if (existsSync(usagePath))
    for (const line of readFileSync(usagePath, 'utf8').split(/\r?\n/)) {
      if (!line) continue
      try {
        a.push(JSON.parse(line))
      } catch {}
    }
  return a
}
const describe = (s) =>
  s.mode === 'current'
    ? 'DeepSeek Harness 的 WorkBuddy 国内通道'
    : s.mode === 'login'
      ? '指定插件的登录账号'
      : '指定插件的开发密钥'
function removePanel() {
  const cli = join(process.env.ProgramFiles || 'C:\\Program Files', 'ZCode', 'resources', 'glm', 'zcode.cjs')
  if (!existsSync(cli)) throw new Error('找不到 ZCode 程序，无法移除插件。')
  const cmd = (...args) => {
    const run = spawnSync(process.execPath, [cli, 'plugins', ...args, '--json'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 50000,
    })
    if (run.status !== 0) throw new Error('ZCode 没有完成插件移除。请在插件管理中检查 WorkBuddy。')
    return JSON.parse(run.stdout)
  }
  const id = 'zcode-workbuddy@local-workbuddy',
    name = 'local-workbuddy'
  const market = cmd('marketplace', 'list').find((x) => x.id === name)
  if (!market) return
  if (
    market.source?.source !== 'directory' ||
    market.source?.path?.toLowerCase() !== join(dir, 'marketplace').toLowerCase()
  )
    throw Error('本地市场来源已更改，已保留插件。')
  if (cmd('list').some((x) => x.id === id)) cmd('uninstall', id, '--scope', 'user', '--keep-data', '--force')
  if (market.pluginCount === 1) cmd('marketplace', 'remove', name)
}
async function run() {
  const action = process.argv[2] || 'status'
  if (action === 'remove' && !existsSync(statePath)) {
    removePanel()
    configureHook(true)
    console.log('已检查插件与启动钩子。缺少本机连接设置，已保留现有模型配置。')
    return
  }
  let s = action === 'install' ? await setup() : state()
  if (action === 'stop') {
    await stop(s)
    return
  }
  if (action === 'remove') {
    const health = await local(s, '/health').catch(() => null)
    if (health?.active) throw new Error('WorkBuddy 正在生成回复，请在结束后再移除。')
    removePanel()
    await stop(s)
    configureHook(true)
    configureProvider(s, [], true)
    unlinkSync(statePath)
    if (existsSync(join(dir, 'control.json'))) unlinkSync(join(dir, 'control.json'))
    console.log('已停止服务并移除 WorkBuddy 插件、供应商和会话启动钩子。账号配置和用量记录保留在本机。')
    return
  }
  if (action === 'switch') {
    const mode = process.argv[3]
    if (!['current', 'login', 'key'].includes(mode)) throw new Error('请选择有效连接。')
    if (s.mode !== mode) {
      await stop(s)
      const old = s
      s = { ...s, mode }
      saveJson(statePath, s)
      try {
        await ensure(s)
        const { models } = await local(s, '/catalog')
        configureProvider(s, models)
      } catch {
        await stop(s).catch(() => {})
        saveJson(statePath, old)
        await ensure(old).catch(() => {})
        throw new Error('新通道没有就绪，已恢复原设置。请先在 DeepSeek Harness 中登录指定插件或配置密钥。')
      }
    }
  }
  if (action === 'restart') await stop(s)
  const h = await ensure(s)
  const data = action === 'refresh' ? await local(s, '/catalog', 'POST', 40000) : await local(s, '/catalog')
  if (action === 'install' || action === 'refresh') {
    // A new account may have no catalog until the user authorizes it in the panel.
    if (action === 'install' && s.mode === 'current' && Array.isArray(data.models) && !data.models.length) {
      configureHook()
      console.log('暂未取得模型目录。请在 ZCode 的 WorkBuddy 面板中添加账号，或在登录后刷新模型目录。')
      return
    }
    configureProvider(s, data.models)
    if (action === 'install') configureHook()
  }
  if (action === 'report' || action === 'install' || action === 'refresh') {
    const file = process.argv[3] || join(dir, 'WorkBuddy.html')
    writeFileSync(file, report({ ...data, usage: usage(), generatedAt: new Date().toISOString() }), 'utf8')
  }
  console.log('WorkBuddy 已连接，共 ' + data.models.length + ' 个模型。')
  console.log('当前使用 ' + describe(s) + '。')
  console.log('本机服务进程号为 ' + h.pid + '，当前有 ' + h.active + ' 个请求正在执行。')
  console.log('在 ZCode 新会话中点击模型名称，选择 WorkBuddy 和所需模型。')
}
try {
  await run()
} catch (e) {
  const message = String(e.message).replace(/[A-Za-z0-9_=-]{28,}/g, '…')
  console.error(message.slice(0, 180))
  const service = join(dir, 'service.json')
  if (existsSync(service)) {
    const h = readJson(service)
    if (h.phase === 'failed') console.error('启动失败（' + h.code + '）。')
  }
  process.exitCode = 1
}
