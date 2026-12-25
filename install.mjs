import {
  existsSync,
  constants,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  lstatSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

export const runtimeFiles = [
  'accounts.mjs',
  'activate.mjs',
  'alias.mjs',
  'codec.mjs',
  'common.mjs',
  'config.mjs',
  'extension-api.mjs',
  'host.mjs',
  'manage.mjs',
  'plugin-routes.mjs',
  'report.mjs',
  'server.mjs',
]
export const marketFiles = [
  'marketplace/marketplace.json',
  'marketplace/wb-plugin/.zcode-plugin/plugin.json',
  'marketplace/wb-plugin/main.mjs',
  'marketplace/wb-plugin/panel.html',
]
const marketName = 'local-workbuddy',
  pluginName = 'zcode-workbuddy',
  pluginId = pluginName + '@' + marketName
const json = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
function requireCondition(ok, message) {
  if (!ok) throw Error(message)
}
function samePath(a, b) {
  return typeof a === 'string' && resolve(a).toLowerCase() === resolve(b).toLowerCase()
}
function normalFile(path) {
  return existsSync(path) && lstatSync(path).isFile() && !lstatSync(path).isSymbolicLink()
}
function copyAtomically(source, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  if (existsSync(dest)) {
    requireCondition(normalFile(dest), '目标位置已被其他文件占用，无法安装 ' + dest)
    if (readFileSync(dest).equals(readFileSync(source))) return
  }
  const tmp = dest + '.' + randomUUID() + '.tmp'
  copyFileSync(source, tmp)
  renameSync(tmp, dest)
}
export function checkMarket(src) {
  const market = json(join(src, marketFiles[0])),
    manifest = json(join(src, marketFiles[1]))
  const entry = market.plugins?.[0]
  requireCondition(
    market.name === marketName &&
      market.plugins.length === 1 &&
      entry?.name === pluginName &&
      entry.source === './wb-plugin' &&
      entry.version === manifest.version &&
      manifest.name === pluginName &&
      /^\d+\.\d+\.\d+/.test(manifest.version) &&
      manifest.extension?.main === 'main.mjs' &&
      manifest.slots?.['composer.status']?.length > 0,
    '插件清单和市场目录不一致。'
  )
  return manifest.version
}

export async function install() {
  requireCondition(
    Number(process.versions.node.split('.')[0]) >= 24 && typeof import.meta.main === 'boolean',
    '请先安装 Node.js 24.2 或更高版本。'
  )
  const src = join(import.meta.dirname, 'src')
  requireCondition(process.platform === 'win32', '安装程序仅支持 Windows。')
  requireCondition(
    normalFile(join(src, 'marketplace', 'marketplace.json')),
    '请先在源码目录运行 npm run build，或下载并解压完整的发行包。'
  )
  const dir = join(homedir(), '.zcode', 'workbuddy-local')
  const legacy = join(process.env.LOCALAPPDATA, 'ZCodeWorkBuddy')
  const market = join(dir, 'marketplace')
  const cli = join(process.env.ProgramFiles, 'ZCode', 'resources', 'glm', 'zcode.cjs')
  const state = join(dir, 'state.json')
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const providerFile = join(homedir(), '.zcode', 'v2', 'provider_config.json')
  const files = [...runtimeFiles, ...marketFiles]
  const legacyState = join(legacy, 'state.json')
  const migrating = !existsSync(state) && normalFile(legacyState)
  const previous = migrating ? json(legacyState) : existsSync(state) ? json(state) : undefined
  if (previous)
    requireCondition(
      Number.isInteger(previous.port) &&
        previous.port >= 1024 &&
        previous.port <= 65535 &&
        ['current', 'login', 'key'].includes(previous.mode) &&
        /^[a-f0-9]{64}$/.test(previous.key),
      '现有连接的本机设置无效，已保留原文件。'
    )
  const mode = previous?.mode ?? 'current'
  const adapter = mode === 'current' ? 'dsh-connect-workbuddy' : '@axiaohungry/dsh-llm-workbuddy'
  for (const f of [
    cli,
    ...files.map((s) => join(src, s)),
    join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    join(dshHome, 'profiles', 'web', 'node_modules', adapter, 'package.json'),
  ]) {
    requireCondition(normalFile(f), '缺少安装所需的文件 ' + f)
  }
  const version = checkMarket(src)
  const run = (args, step, service = false) => {
    const job = spawnSync(process.execPath, args, {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 120000,
      stdio: service ? ['ignore', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    })
    let result
    if (!service)
      try {
        result = JSON.parse(job.stdout)
      } catch {}
    const issue = result?.diagnostics?.find((row) => row.severity === 'error')?.code
    const detail = /^[A-Za-z0-9_-]{1,80}$/.test(issue ?? '') ? '（' + issue + '）' : ''
    requireCondition(
      !job.error && job.status === 0 && (service || (result != null && result.ok !== false)),
      step + '失败' + detail + '。'
    )
    return result
  }
  const plugins = (step, ...args) => run([cli, 'plugins', ...args, '--json'], step)
  const checkLocal = (m) =>
    requireCondition(
      m?.source?.source === 'directory' && samePath(m.source.path, market),
      '名为 local-workbuddy 的市场已经指向其他目录，安装程序保留了原有市场。'
    )
  const findPlugin = () => plugins('读取插件列表', 'list').find((m) => m.id === pluginId)
  const findMarket = () => plugins('读取插件市场', 'marketplace', 'list').find((m) => m.id === marketName)
  mkdirSync(dir, { recursive: true })
  console.log('正在核对 WorkBuddy 组件和本机环境。')
  const existing = findMarket()
  if (existing) {
    requireCondition(
      existing.source?.source === 'directory' && existing.isOfficial === false,
      '已存在同名的远程市场，无法替换。'
    )
    if (!migrating || !samePath(existing.source.path, join(legacy, 'marketplace'))) checkLocal(existing)
  }
  const before = findPlugin()
  requireCondition(!before || existing, '已安装的 WorkBuddy 插件缺少对应市场。请先在 ZCode 中检查它的来源。')
  if (before?.version)
    requireCondition(
      before.version.localeCompare(version, 'en', { numeric: true }) <= 0,
      '本机插件版本更新，已取消降级。'
    )
  requireCondition(
    before?.scope == null || before.scope === 'user',
    '同名插件已安装在其他范围。请先在 ZCode 中检查插件来源。'
  )
  const { local } = await import('./src/common.mjs')
  if (previous) {
    const health = await local(previous, '/health', 'GET', 2000).catch(() => null)
    requireCondition(!health?.active, '本机模型正在生成回复，请等本轮对话结束后再更新。')
  }
  for (const f of files) copyAtomically(join(src, f), join(dir, f))
  const validate = (folder) =>
    requireCondition(plugins('校验 ZCode 插件', 'validate', folder).ok === true, 'ZCode 未通过插件校验。')
  validate(join(market, 'wb-plugin'))
  console.log('正在注册当前用户的本地插件市场。')
  if (!existing || !samePath(existing.source.path, market))
    plugins('添加本地插件市场', 'marketplace', 'add', market, '--scope', 'user')
  if (existing) plugins('刷新本地插件市场', 'marketplace', 'update', marketName)
  checkLocal(findMarket())
  console.log(before ? '正在更新 WorkBuddy 插件。' : '正在安装 WorkBuddy 插件。')
  const job = plugins('安装或更新 WorkBuddy 插件', before ? 'update' : 'install', pluginId, '--scope', 'user')
  const installed = job.installed?.find((p) => p.id === pluginId)
  requireCondition(
    installed?.scope === 'user' && installed.version === version,
    'ZCode 未确认当前用户的插件版本。'
  )
  if (before?.enabled === false && installed.enabled === true)
    plugins('恢复原有停用状态', 'disable', pluginId, '--scope', 'user')
  const after = findPlugin()
  requireCondition(
    after?.version === version &&
      after.rootPath &&
      after.marketplace === marketName &&
      (!installed.installPath || samePath(installed.installPath, after.rootPath)),
    'ZCode 没有列出本次安装的 WorkBuddy 插件。'
  )
  validate(after.rootPath)
  for (const file of ['main.mjs', 'panel.html', '.zcode-plugin/plugin.json']) {
    const activated = join(after.rootPath, file)
    requireCondition(
      normalFile(activated) &&
        readFileSync(activated).equals(readFileSync(join(src, 'marketplace', 'wb-plugin', file))),
      'ZCode 中的 ' + file + ' 与安装包内容不一致。'
    )
  }
  if (migrating) {
    console.log('正在迁移旧版连接和用量记录。')
    const h = await local(previous, '/health', 'GET', 2000).catch(() => null)
    if (h) {
      requireCondition(h.service === 'ZCodeWorkBuddy' && !h.active, '旧版本机服务正在使用，请稍后再试。')
      await local(previous, '/shutdown', 'POST', 4000)
      for (let i = 0; i < 30; i++) {
        if (!(await local(previous, '/health').catch(() => null))) break
        await new Promise((r) => setTimeout(r, 200))
      }
      requireCondition(
        !(await local(previous, '/health').catch(() => null)),
        '旧版服务尚未退出，请稍后再试。'
      )
    }
    for (const file of ['usage.jsonl', 'checkin-preferences.json', 'state.json']) {
      const old = join(legacy, file),
        target = join(dir, file)
      if (normalFile(old) && !existsSync(target)) copyFileSync(old, target, constants.COPYFILE_EXCL)
    }
  }
  if (!existsSync(providerFile)) {
    mkdirSync(dirname(providerFile), { recursive: true })
    writeFileSync(
      providerFile,
      JSON.stringify(
        {
          schemaVersion: 1,
          config: {
            providerOrder: [],
            providerConfigRules: { providerRules: [] },
            modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
          },
        },
        null,
        2
      ) + '\n',
      { flag: 'wx' }
    )
  }
  const service = (action, step) => run([join(dir, 'manage.mjs'), action], step, true)
  if (previous) service('restart', '重启本机服务')
  service('install', '初始化 ZCode 模型连接')
  console.log('WorkBuddy ' + version + ' 已安装，ZCode 已通过插件校验。')
  if (!after.enabled) console.log('插件当前处于停用状态。你可以在 ZCode 的插件管理中启用 WorkBuddy。')
  console.log('如 ZCode 提示扩展权限，请在客户端中核对并自行确认。新建会话后即可查看输入框旁的积分。')
  console.log('如果正在运行的客户端没有显示插件，可以在退出并重新启动 ZCode 后再打开新会话。')
}
if (typeof import.meta.main !== 'boolean') throw new Error('请先安装 Node.js 24.2 或更高版本。')
if (import.meta.main) {
  try {
    await install()
  } catch (e) {
    const msg = String(e.message).replace(/[A-Za-z0-9_=-]{32,}/g, '…')
    console.error(
      e instanceof SyntaxError ? '配置文件格式无效，请检查插件清单和现有连接。' : msg.slice(0, 260)
    )
    process.exitCode = 1
  }
}
