import { createHash } from 'node:crypto'
import { withAliases, rawModelId } from './alias.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { providerId as id, url, dir, saveJson } from './common.mjs'
const root = join(homedir(), '.zcode')
export const providerFile = join(root, 'v2', 'provider_config.json')
const cliFile = join(root, 'cli', 'config.json')
const hook = join(dir, 'activate.mjs')
const legacyHook = join(
  process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
  'ZCodeWorkBuddy',
  'activate.mjs'
)
const owns = (h) => h?.type === 'process' && h.args?.length === 1 && [hook, legacyHook].includes(h.args[0])
function update(file, transform) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : undefined
  const doc = text == null ? {} : JSON.parse(text.replace(/^\uFEFF/, ''))
  const before = JSON.stringify(doc)
  transform(doc)
  if (JSON.stringify(doc) !== before) saveJson(file, doc, text)
}
export function configureHook(remove = false) {
  mkdirSync(join(root, 'cli'), { recursive: true })
  update(cliFile, (doc) => {
    if (remove && !doc.hooks?.events?.SessionStart) return
    const hooks = (doc.hooks ??= { enabled: true, events: {} })
    if (!remove && hooks.enabled === false) throw new Error('ZCode 用户钩子已停用，已保留原设置。')
    const events = (hooks.events ??= {})
    const list = (events.SessionStart ??= [])
    for (const group of list) group.hooks = group.hooks.filter((h) => !owns(h))
    events.SessionStart = list.filter((g) => g.hooks.length)
    if (remove) {
      if (!events.SessionStart.length) delete events.SessionStart
      if (!Object.keys(events).length && Object.keys(hooks).length === 2 && hooks.enabled === true)
        delete doc.hooks
      return
    }
    hooks.enabled = true
    events.SessionStart.push({
      matcher: 'startup|resume',
      hooks: [{ type: 'process', command: process.execPath, args: [hook], enabled: true, timeoutMs: 55000 }],
    })
  })
}
export function section(s, models) {
  if (!models?.length || new Set(models.map((m) => m.id)).size !== models.length)
    throw new Error('模型目录无效。')
  const ids = models.map((m) => m.id)
  const rule = {
    providerId: id,
    providerName: 'WorkBuddy',
    config: {
      group: 'standard-personal',
      access: { type: 'api-key', apiKey: s.key },
      api: { type: 'openai-chat-completions', baseUrl: url(s) + '/v1' },
      personalModelIds: ids,
      modelOrder: [...ids],
    },
  }
  const rows = models.map((m) => {
    const values = m.levels
      .map((x) => (x === 'off' ? 'disabled' : x))
      .filter((x) => ['disabled', 'low', 'medium', 'high', 'xhigh', 'max', 'minimal'].includes(x))
    const opts = { maxOutputTokens: { max: m.maxTokens } }
    opts.reasoningLevel = values.length
      ? {
          values,
          map: 'reasoningLevel == "disabled" ? {"reasoning_effort":"off"} : {"reasoning_effort": reasoningLevel}',
        }
      : { values: ['disabled'], map: '{}' }
    return {
      providerId: id,
      modelId: m.id,
      config: {
        enabled: true,
        properties: {
          contextWindow: m.contextWindow,
          inputFormat: { supportsImage: m.images },
          supportsToolCall: true,
          supportsNativeWebSearch: false,
        },
        optionSpecs: opts,
      },
    }
  })
  return { rule, rows }
}
export function configureProvider(s, models, remove = false) {
  update(providerFile, (doc) => {
    const c = doc.config
    if (
      doc.schemaVersion !== 1 ||
      !Array.isArray(c?.providerConfigRules?.providerRules) ||
      !Array.isArray(c?.modelConfigRules?.providerModelRules)
    )
      throw new Error('ZCode 配置结构不兼容。')
    const rules = c.providerConfigRules.providerRules
    const belongs = (k) => k === id || /^workbuddy-local-dsh-[a-f0-9]{12}$/.test(k)
    const ours = rules.filter((x) => belongs(x.providerId))
    if (ours.some((x) => x.config?.access?.apiKey !== s.key))
      throw new Error('已有其他同名供应商，本次未修改。')
    const active = belongs(c.defaultModelSelection?.providerId)
    if (remove) {
      if (active) {
        const prev = s.previous
        if (
          prev &&
          !belongs(prev.providerId) &&
          (rules.some((r) => r.providerId === prev.providerId) || /^(builtin|account):/.test(prev.providerId))
        )
          c.defaultModelSelection = prev
        else delete c.defaultModelSelection
      }
      c.providerConfigRules.providerRules = rules.filter((x) => !belongs(x.providerId))
      if (Array.isArray(c.providerOrder)) c.providerOrder = c.providerOrder.filter((k) => !belongs(k))
      for (const key of ['manualProviderModelRules', 'providerModelRules'])
        if (Array.isArray(c.modelConfigRules[key]))
          c.modelConfigRules[key] = c.modelConfigRules[key].filter((x) => !belongs(x.providerId))
      return
    }
    const named = withAliases(models)
    const groupId =
      id +
      '-' +
      createHash('sha256')
        .update(JSON.stringify(named.map((m) => m.id).sort()))
        .digest('hex')
        .slice(0, 12)
    const { rule, rows } = section(s, named)
    rule.providerId = groupId
    const last = ours.find((r) => r.config.visibility !== 'hidden')?.providerId
    const oldRows = c.modelConfigRules.providerModelRules
    const choices = new Map(
      oldRows.filter((m) => m.providerId === last).map((m) => [rawModelId(m.modelId), m.config.enabled])
    )
    for (const row of rows) {
      row.providerId = groupId
      if (choices.get(rawModelId(row.modelId)) === false) row.config.enabled = false
    }
    // Preserve the exact identifiers of earlier chats, even after a price changes.
    for (const p of ours) if (p.providerId !== groupId) p.config.visibility = 'hidden'
    const pos = rules.findIndex((r) => r.providerId === groupId)
    if (pos >= 0) rules[pos] = rule
    else rules.push(rule)
    const order = (c.providerOrder ??= [])
    if (!order.includes(groupId)) order.push(groupId)
    c.modelConfigRules.providerModelRules = [...oldRows.filter((m) => m.providerId !== groupId), ...rows]
    if (active) {
      const selected = named.find((m) => m.realId === rawModelId(c.defaultModelSelection.modelId))
      if (selected) {
        c.defaultModelSelection.providerId = groupId
        c.defaultModelSelection.modelId = selected.id
      }
    }
  })
}
