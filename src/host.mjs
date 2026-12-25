import { join } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { pluginRoutes } from './plugin-routes.mjs'

const dist = join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh')
const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const installAnchor = join(dist, 'package.json')
const dshModule = (pkg) =>
  import(pathToFileURL(join(dist, 'node_modules', '@deepseek-ai', pkg, 'lib', 'index.js')).href)

export async function createHost(mode = 'current') {
  if (!['current', 'login', 'key'].includes(mode)) throw new Error('未知的 WorkBuddy 连接方式。')
  const { boot, createRuntimeResolution, loadProfileDirectory, PluginPackages } =
    await dshModule('dsh-app-boot')
  const { createLaunchEnvironmentSnapshot } = await dshModule('dsh-launch-environment')
  const profile = loadProfileDirectory('zcode-workbuddy', join(home, 'profiles', 'web'), installAnchor, {
    userLayer: false,
  })
  const resolution = await createRuntimeResolution({ installAnchor, profile, home })
  const standard = mode === 'current'
  const provider = standard ? 'workbuddy' : 'workbuddy-cn'
  const plugin = standard
    ? { id: 'dsh-connect-workbuddy', name: 'dsh-connect-workbuddy' }
    : {
        id: 'llm-workbuddy',
        name: '@axiaohungry/dsh-llm-workbuddy',
        config: { providers: { 'workbuddy-cn': mode === 'key' ? { apiKeyEnv: 'WORKBUDDY_API_KEY' } : {} } },
      }
  if (!existsSync(join(profile.dir, 'node_modules', plugin.name, 'package.json'))) {
    throw new Error('DeepSeek Harness 网页端缺少插件 ' + plugin.name)
  }
  // Load the model service and the selected provider only. No agent loop or tool execution.
  const tree = [
    { id: 'config-editor', name: '@deepseek-ai/dsh-config-editor' },
    { id: 'settings', name: '@deepseek-ai/dsh-settings' },
    { id: 'llm', name: '@deepseek-ai/dsh-llm' },
    { id: 'credentials', name: '@deepseek-ai/dsh-credentials-local' },
    { id: 'attachment-local', name: '@deepseek-ai/dsh-attachment-local' },
    plugin,
  ]
  const dir = join(import.meta.dirname, 'profile-' + mode)
  mkdirSync(join(dir, 'home'), { recursive: true })
  const create = (file, data) => {
    if (!existsSync(join(dir, file)))
      writeFileSync(join(dir, file), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  }
  create('package.json', {
    name: 'zcode-workbuddy-profile',
    private: true,
    dsh: { profile: { bundles: [] } },
  })
  create('cordis.yml', [])
  create('cordis.patch.yml', [{ insert: tree }])
  const localProfile = loadProfileDirectory('zcode-workbuddy', dir, installAnchor)
  const routes = standard ? await pluginRoutes() : null
  const ctx = await boot(
    'zcode-workbuddy',
    join(dir, 'cordis.yml'),
    localProfile.patches,
    async (context) => {
      context.provide('profileContext', {
        name: 'zcode-workbuddy',
        dir,
        patchPath: join(dir, 'cordis.patch.yml'),
        installAnchor,
        cwd: dir,
        home: join(dir, 'home'),
        overlayPaths: [],
        startedBundles: [],
      })
      if (routes) context.provide('webServer', routes.service)
      context.provide(
        'launchEnvironment',
        createLaunchEnvironmentSnapshot([{ source: 'process', values: process.env }])
      )
      await context.plugin(PluginPackages, { resolution })
    },
    pathToFileURL(profile.dir).href + '/'
  ).catch((e) => {
    routes?.close()
    throw e
  })
  try {
    const end = Date.now() + 20000
    while (!ctx.llm.listProviders().some((p) => p.id === provider)) {
      if (Date.now() >= end) throw new Error('WorkBuddy 模型供应商启动超时。')
      await pause(100)
    }
    async function catalog() {
      const signal = AbortSignal.timeout(25000)
      const live = await ctx.llm.discoverModels(plugin.id, { provider }, signal)
      if (!live.length) throw new Error('WorkBuddy 没有返回可用模型。')
      // Discovery and activation of the adapter catalog run independently.
      // Publish only models whose runtime metadata can actually be resolved.
      let listed
      const until = Date.now() + 7500
      do {
        listed = new Map((await ctx.llm.listModels(provider)).map((m) => [m.id, m]))
        if (!standard || live.every((m) => listed.has(m.id))) break
        await pause(180, undefined, { signal })
      } while (Date.now() < until)
      const result = []
      for (const item of live) {
        if (!/^[a-zA-Z0-9_.:/-]{1,150}$/.test(item.id) || result.some((m) => m.id === item.id)) continue
        if (standard && !listed.has(item.id)) continue
        let info
        try {
          info = await ctx.llm.resolveModelInfo(provider, item.id, signal)
        } catch (e) {
          if (e.code === 'UNKNOWN_MODEL') continue
          throw e
        }
        const row = listed.get(item.id)
        const m = {
          id: item.id,
          name: item.name,
          contextWindow: item.contextWindow ?? info.context?.contextWindow,
          maxTokens: item.maxTokens ?? info.defaultMaxTokens,
          images: (item.inputModalities ?? info.inputModalities ?? []).includes('image'),
          levels: (info.reasoning?.efforts ?? []).map((e) => e.id),
          defaultLevel: info.reasoning?.defaultEffort,
          badge: typeof row?.badge?.text === 'string' ? row.badge.text : '',
        }
        if ([m.contextWindow, m.maxTokens].every((x) => Number.isSafeInteger(x) && x > 0)) result.push(m)
      }
      if (!result.length) throw new Error('模型目录缺少上下文窗口或最大输出长度。')
      const preferred = result.findIndex((m) => m.id === 'hy4.1-flash')
      if (preferred > 0) result.unshift(result.splice(preferred, 1)[0])
      return result
    }
    return {
      ctx,
      provider,
      catalog,
      ui: routes?.call,
      close: async () => {
        routes?.close()
        await ctx.fiber.dispose()
      },
    }
  } catch (e) {
    routes?.close()
    await ctx.fiber.dispose()
    throw e
  }
}
