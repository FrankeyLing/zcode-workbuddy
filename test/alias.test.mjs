import test from 'node:test'
import assert from 'node:assert/strict'
import { modelAlias, rawModelId, resolveModelId, withAliases } from '../src/alias.mjs'

const models = [
  { id: 'fast-model', name: '快速 · x0.15' },
  { id: 'balanced-model', name: '均衡 · x0.50' },
  { id: 'deep-model', name: '极致 · x1.00' },
  { id: 'hy4std', name: 'Hy4 · x0.29 🚀' },
  { id: 'hy4.1-flash', name: 'Hy4.1 flash · x0.00', badge: '限时免费', images: true },
  { id: 'hy4.1-flash-paid', name: 'Hy4.1 flash · x0.03' },
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek-V4.1-Flash · x0.11',
    badge: { text: { 'zh-CN': '夜间折扣', en: 'Night' } },
  },
  { id: 'test', name: 'Other' },
]
test('names, multipliers and promotions', () => {
  assert.deepEqual(models.map(modelAlias), [
    '快速 · x0.15 · fast-model',
    '均衡 · x0.50 · balanced-model',
    '极致 · x1.00 · deep-model',
    'hy4std · x0.29 🚀',
    'hy4.1-flash · x0.00 限时免费',
    'hy4.1-flash-paid · x0.03 付费',
    'deepseek-v4.1-flash · x0.11 夜间折扣',
    'test',
  ])
})
test('raw ids, current aliases, and prior labels always map only to live ids', () => {
  for (const m of models) {
    const alias = modelAlias(m)
    for (const label of [m.id, alias, alias.replace(/x[0-9.]+/, 'x9.00')]) {
      assert.equal(rawModelId(label), m.id)
      assert.equal(resolveModelId(label, models), m.id)
      assert.equal(
        resolveModelId(
          label,
          models.filter((x) => x.id !== m.id)
        ),
        undefined
      )
    }
  }
  assert.equal(resolveModelId('快速 · x0.15 · balanced-model', models), undefined)
  assert.equal(rawModelId('快速 · x0.15 · lost'), undefined)
})
test('no collisions or metadata loss', () => {
  const labels = withAliases(models)
  assert.equal(labels.find((m) => m.realId === 'hy4.1-flash').images, true)
  assert.deepEqual(withAliases(labels), labels)
  assert.throws(() => withAliases([models[0], models[0]]))
  assert.throws(() => modelAlias({ id: 'bad uid' }))
  assert.equal(modelAlias({ id: 'simple', name: 'Name x0.00' }), 'simple · x0.00')
  assert.equal(
    modelAlias({ id: 'simple', name: 'Name ×0.14', badge: '×0.14 限时免费' }),
    'simple · x0.14 限时免费'
  )
})
