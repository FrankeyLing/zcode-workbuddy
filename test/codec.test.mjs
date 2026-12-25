import test from 'node:test'
import assert from 'node:assert/strict'
import { toGenerate, toChat } from '../src/codec.mjs'

const route = {
  provider: 'workbuddy-cn',
  model: 'demo',
  info: {
    defaultMaxTokens: 100,
    inputModalities: ['text', 'image'],
    reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] },
  },
}
const request = { messages: [{ role: 'user', content: '你好' }] }
const tool = {
  type: 'function',
  function: { name: 'read', description: 'read note', parameters: { type: 'object' } },
}
const toolBlock = { type: 'tool-call', name: 'read', id: 'call_1', arguments: '{"name":"note"}' }
const output = [
  { type: 'block-start', index: 0, blockType: 'reasoning' },
  { type: 'reasoning-delta', index: 0, text: 'r' },
  { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'r' } },
  { type: 'text-delta', index: 1, text: 'A' },
  { type: 'text-delta', index: 1, text: 'B' },
  { type: 'block-end', index: 1, block: { type: 'text', text: 'AB' } },
  { type: 'block-end', index: 2, block: { type: 'text', text: 'C' } },
]
const calls = [
  { type: 'block-start', index: 3, blockType: 'tool-call' },
  { type: 'tool-call-delta', index: 3, argumentsDelta: '{ "na' },
  { type: 'block-start', index: 4, blockType: 'tool-call' },
  { type: 'block-end', index: 4, block: { ...toolBlock, id: 'call_2' } },
  { type: 'tool-call-delta', index: 3, argumentsDelta: 'me": "note"}' },
  { type: 'block-end', index: 3, block: toolBlock },
]
const usage = {
  type: 'usage',
  usage: { inputTokens: 10, cacheReadTokens: 6, cacheWriteTokens: 4, outputTokens: 8, reasoningTokens: 5 },
}
const finish = (kind) => ({ type: 'finish', reason: { kind } })
async function run(chunks, stream = false) {
  const result = []
  for await (const item of toChat(chunks, {
    model: route.model,
    stream,
    includeUsage: true,
    id: 'chatcmpl-test',
  }))
    result.push(item)
  return result
}

test('system, developer, model routing, caps, tools and reasoning', async () => {
  const body = {
    model: 'ignored',
    temperature: 0,
    max_tokens: 999,
    reasoning_effort: 'high',
    tools: [tool],
    messages: [
      { role: 'system', content: 's' },
      { role: 'developer', content: [{ type: 'text', text: 'd' }] },
      ...request.messages,
    ],
  }
  const options = await toGenerate(body, route)
  assert.equal(options.model, route.model)
  assert.equal(options.temperature, 0)
  assert.equal(options.maxTokens, 100)
  assert.equal(options.reasoningEffort, 'high')
  assert.deepEqual(options.tools, [tool.function])
  assert.deepEqual(
    options.messages.map((m) => m.role),
    ['system', 'system', 'user']
  )
  assert.equal(options.messages[1].content[0].text, 'd')
  const noTool = await toGenerate({ ...body, max_completion_tokens: 1, tool_choice: 'none' }, route)
  assert.equal(noTool.maxTokens, 1)
  assert.equal(noTool.tools, undefined)
})

test('tool arguments survive non-stream output and history round trip', async () => {
  const [obj] = await run([...calls, usage, finish('tool-calls')])
  const { message, finish_reason } = obj.choices[0]
  assert.equal(finish_reason, 'tool_calls')
  assert.equal(message.content, null)
  assert.equal(message.tool_calls[0].function.arguments, toolBlock.arguments)
  const replies = message.tool_calls.map((c) => ({ role: 'tool', content: 'file', tool_call_id: c.id }))
  const history = await toGenerate({ messages: [...request.messages, message, ...replies] }, route)
  assert.deepEqual(history.messages[1].content[0], toolBlock)
  assert.equal(history.messages[2].source.callId, 'call_1')
  assert.equal(history.messages[3].toolCallId, 'call_2')
  assert.equal(obj.usage.total_tokens, 28)
})

test('stream uses consecutive tool indexes and separate usage without repeated text', async () => {
  const list = await run([...output, ...calls, usage, finish('tool-calls')], true)
  assert.ok(list.every((x) => x.id === 'chatcmpl-test'))
  const pieces = list.flatMap((x) => x.choices.map((c) => c.delta))
  assert.equal(pieces[0].role, 'assistant')
  assert.equal(pieces.map((p) => p.content).join(''), 'ABC')
  assert.equal(pieces.map((p) => p.reasoning_content).join(''), 'r')
  assert.deepEqual(
    pieces.flatMap((p) => p.tool_calls || []).map((t) => [t.index, t.id]),
    [
      [0, 'call_1'],
      [1, 'call_2'],
    ]
  )
  assert.equal(list.at(-2).choices[0].finish_reason, 'tool_calls')
  assert.deepEqual(list.at(-1).choices, [])
  assert.equal(list.at(-1).usage.prompt_tokens, 20)
  assert.equal(list.at(-1).usage.prompt_tokens_details.cached_tokens, 6)
  assert.equal(list.at(-1).usage.completion_tokens_details.reasoning_tokens, 5)
})

test('truncated calls never execute, malformed calls and unfinished streams fail', async () => {
  const [short] = await run([...output, ...calls.slice(0, 2), finish('max-tokens')])
  assert.equal(short.choices[0].finish_reason, 'length')
  assert.equal(short.choices[0].message.content, 'ABC')
  assert.equal(short.choices[0].message.tool_calls, undefined)
  await assert.rejects(run([...calls.slice(0, 2), finish('tool-calls')]), { status: 502 })
  await assert.rejects(run(output, true), { code: 'bad_upstream_stream' })
  const failure = {
    type: 'finish',
    reason: { kind: 'error', failure: { status: 429, code: 'rate', message: 'slow' } },
  }
  await assert.rejects(run([usage, failure], true), { status: 429, code: 'rate' })
})

test('images only use validated attachments, with no remote fetch', async () => {
  const img = (url) => ({
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url } }] }],
  })
  const attachments = {
    async admitPromptContent(parts) {
      assert.deepEqual(parts, [{ type: 'image', mediaType: 'image/png', data: 'YQ==' }])
      return [{ type: 'image', attachment: { attachmentId: 'a' } }]
    },
  }
  const body = img('data:image/png;base64,YQ==')
  const request = await toGenerate(body, { ...route, attachments })
  assert.equal(request.messages[0].content[0].attachment.attachmentId, 'a')
  await assert.rejects(toGenerate(img('https://example.invalid/no.png'), { ...route, attachments }), {
    status: 400,
  })
  await assert.rejects(toGenerate(body, route), { status: 400 })
  await assert.rejects(toGenerate(body, { ...route, attachments, info: { inputModalities: ['text'] } }), {
    status: 400,
  })
})

test('reject invalid requests and honor cancellation before any work', async () => {
  for (const change of [{ messages: [] }, { max_tokens: 0 }, { n: 2 }, { tools: [{}] }]) {
    await assert.rejects(toGenerate({ ...request, ...change }, route), {
      status: 400,
      code: 'invalid_request_error',
    })
  }
  await assert.rejects(toGenerate(request, { ...route, signal: AbortSignal.abort() }), { name: 'AbortError' })
})
