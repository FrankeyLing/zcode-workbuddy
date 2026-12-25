import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// config.mjs resolves the home directory at import time. Fail closed if the
// platform ignores the override or another test imported the module earlier.
const temp = realpathSync(tmpdir())
const home = mkdtempSync(join(temp, 'zcode-workbuddy-test-'))
const overrides = { HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, 'Local') }
const previousEnv = new Map(Object.keys(overrides).map((key) => [key, process.env[key]]))
after(() => {
  for (const [key, value] of previousEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  assert.equal(dirname(realpathSync(home)), temp)
  assert.equal(realpathSync(home), home)
  rmSync(home, { recursive: true })
})
Object.assign(process.env, overrides)
assert.equal(resolve(homedir()), home)
const { configureHook, configureProvider, providerFile } = await import('../src/config.mjs')
assert.equal(providerFile, join(home, '.zcode', 'v2', 'provider_config.json'))
const cliFile = join(home, '.zcode', 'cli', 'config.json')
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const write = (file, doc) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(doc))
}

const original = { providerId: 'other', modelId: 'existing' }
const connection = { port: 42100, key: 'test-only', previous: original }
const catalog = (rate) => [
  {
    id: 'fast-model',
    badge: rate,
    levels: ['off', 'low'],
    contextWindow: 8192,
    maxTokens: 512,
    images: true,
  },
  { id: 'deep-model', levels: [], contextWindow: 16384, maxTokens: 1024, images: false },
]
function fixture() {
  return {
    schemaVersion: 1,
    config: {
      defaultModelSelection: { ...original },
      providerOrder: ['other'],
      providerConfigRules: { providerRules: [{ providerId: 'other', config: { group: 'existing' } }] },
      modelConfigRules: {
        providerModelRules: [{ ...original, config: { enabled: true } }],
        manualProviderModelRules: [{ ...original, config: { enabled: false } }],
      },
    },
  }
}

test('refresh keeps unrelated defaults, historical routes and disabled model choices', () => {
  write(providerFile, fixture())
  configureProvider(connection, catalog('x0.15'))
  const first = read(providerFile)
  const previous = first.config.providerConfigRules.providerRules[1]
  assert.match(previous.config.personalModelIds[0], /x0\.15/)
  first.config.modelConfigRules.providerModelRules[2].config.enabled = false
  write(providerFile, first)
  configureProvider(connection, catalog('x0.20'))
  const next = read(providerFile).config
  const [, historical, current] = next.providerConfigRules.providerRules
  assert.deepEqual(next.defaultModelSelection, original)
  assert.equal(historical.providerId, previous.providerId)
  assert.equal(historical.config.visibility, 'hidden')
  assert.deepEqual(historical.config.personalModelIds, previous.config.personalModelIds)
  assert.notEqual(current.providerId, previous.providerId)
  assert.match(current.config.personalModelIds[0], /x0\.20/)
  const rows = (id) => next.modelConfigRules.providerModelRules.filter((r) => r.providerId === id)
  assert.deepEqual(rows(previous.providerId), first.config.modelConfigRules.providerModelRules.slice(1))
  assert.equal(rows(current.providerId)[1].config.enabled, false)
  configureProvider(connection, catalog('x0.20'))
  assert.deepEqual(read(providerFile).config, next)
})

test('a provider with the same identifier and a different key survives refresh and removal', () => {
  for (const providerId of ['workbuddy-local-dsh', 'workbuddy-local-dsh-0123456789ab']) {
    const doc = fixture()
    doc.config.providerConfigRules.providerRules.push({
      providerId,
      config: { access: { apiKey: 'other-test' } },
    })
    write(providerFile, doc)
    for (const remove of [false, true]) {
      assert.throws(() => configureProvider(connection, catalog('x0.15'), remove), /同名供应商/)
      assert.equal(readFileSync(providerFile, 'utf8'), JSON.stringify(doc))
    }
  }
})

test('a selected model follows price changes and removal restores only the previous settings', () => {
  write(providerFile, fixture())
  configureProvider(connection, catalog('x0.15'))
  const first = read(providerFile)
  const { providerId, modelId } = first.config.modelConfigRules.providerModelRules[1]
  first.config.defaultModelSelection = { providerId, modelId }
  first.config.modelConfigRules.manualProviderModelRules.push({ providerId, modelId })
  write(providerFile, first)
  configureProvider(connection, catalog('x0.20'))
  const selection = read(providerFile).config.defaultModelSelection
  assert.notEqual(selection.providerId, providerId)
  assert.match(selection.modelId, /x0\.20 · fast-model$/)
  configureProvider(connection, [], true)
  assert.deepEqual(read(providerFile), fixture())
})

test('session hook installation is idempotent and removal preserves unrelated hooks', () => {
  const other = { type: 'process', command: 'other', args: [join(home, 'other', 'activate.mjs')] }
  const doc = {
    hooks: {
      enabled: true,
      events: {
        SessionStart: [{ matcher: 'startup', hooks: [other] }],
        SessionEnd: [{ hooks: [other] }],
      },
    },
  }
  write(cliFile, doc)
  configureHook()
  configureHook()
  const groups = read(cliFile).hooks.events.SessionStart
  assert.equal(groups.length, 2)
  assert.deepEqual(groups[0], doc.hooks.events.SessionStart[0])
  assert.equal(groups[1].matcher, 'startup|resume')
  assert.equal(groups[1].hooks.length, 1)
  assert.deepEqual(groups[1].hooks[0].args, [fileURLToPath(new URL('../src/activate.mjs', import.meta.url))])
  configureHook(true)
  assert.deepEqual(read(cliFile), doc)
})

test('installation respects disabled user hooks', () => {
  const doc = { hooks: { enabled: false, events: {} } }
  write(cliFile, doc)
  assert.throws(() => configureHook(), /停用/)
  assert.deepEqual(read(cliFile), doc)
})
