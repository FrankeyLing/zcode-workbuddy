/**
 * A personal model's ID is its visible label in ZCode 4.2.1. Preserve the
 * complete routing ID in a fixed position so old prices never change routes.
 * Neither amounts nor promotions are inferred from a model name.
 */
const PRESETS = new Map([
  ['fast-model', '快速'],
  ['balanced-model', '均衡'],
  ['deep-model', '极致'],
])
const JOIN = ' · '
const ID = /^[a-zA-Z0-9_.:/-]{1,150}$/
const RATE =
  /(?:^|[\s·•|（(])(?:[xX×]\s*(\d+(?:\.\d{1,9})?)|(\d+(?:\.\d{1,9})?)\s*(?:[xX×]|倍))(?=$|[\s·•|）)\u{1F680}])/u
function labelText(value) {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}·•|$:/\\]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
function asText(value) {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return ''
  return asText(value['zh-CN'] ?? value.zh ?? value.en ?? '')
}
function pieces(model) {
  const name = asText(model.name)
  const badge = asText(model.badge?.text ?? model.badge)
  const found = (name + ' ' + badge).match(RATE)
  const raw = found?.[1] ?? found?.[2]
  const multiplier = raw === undefined ? '' : 'x' + raw
  const words = labelText(badge.replace(RATE, ' '))
  const tags = words ? [Array.from(words).slice(0, 18).join('')] : []
  for (const marker of name.match(/限时免费|夜间折扣|订阅优先|🚀/gu) ?? []) {
    if (!tags.some((t) => t.includes(marker))) tags.push(marker)
  }
  if (model.id === 'hy4.1-flash-paid' && !tags.some((t) => /免费|付费/.test(t))) tags.push('付费')
  return [multiplier, ...tags].filter(Boolean).join(' ')
}
export function modelAlias(model) {
  const id = model?.realId ?? model?.id
  if (typeof id !== 'string' || !ID.test(id)) throw new TypeError('WorkBuddy 模型编号无效。')
  const tier = PRESETS.get(id),
    details = pieces({ ...model, id })
  return (tier ? [tier, details, id] : [id, details]).filter(Boolean).join(JOIN)
}
export function rawModelId(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (ID.test(text)) return text
  const parts = text.split(JOIN)
  if (parts.length !== 2 && parts.length !== 3) return undefined
  const first = parts[0],
    last = parts.at(-1)
  if (ID.test(last) && PRESETS.get(last) === first) return last
  if (parts.length === 2 && ID.test(first) && !PRESETS.has(first)) return first
  return undefined
}
export function resolveModelId(value, models) {
  const id = rawModelId(value)
  return id && Array.isArray(models) && models.some((m) => (m.realId ?? m.id) === id) ? id : undefined
}
export function withAliases(models) {
  const used = new Set()
  return models.map((m) => {
    const realId = m.realId ?? m.id
    if (used.has(realId)) throw new Error('WorkBuddy 目录包含重复模型编号。')
    used.add(realId)
    return { ...m, id: modelAlias(m), realId }
  })
}
