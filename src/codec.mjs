import { randomUUID } from 'node:crypto'

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400, code: 'invalid_request_error' })
}

function badStream(message, failure = {}) {
  const status = Number(failure.status)
  const error = Object.assign(new Error(failure.message || message), {
    code: failure.code || 'bad_upstream_stream',
    status: Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502,
  })
  if (Number.isFinite(failure.providerRetryAfterMs)) error.retryAfterMs = failure.providerRetryAfterMs
  throw error
}

const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const named = (x) => typeof x === 'string' && x.trim().length > 0
const text = (value) => ({ type: 'text', text: value })
const validArgs = (raw) => {
  if (typeof raw !== 'string') return false
  try {
    return object(JSON.parse(raw))
  } catch {
    return false
  }
}

function contentOf(message, info) {
  if (message.content == null && message.role === 'assistant') return []
  if (typeof message.content === 'string') return [text(message.content)]
  if (!Array.isArray(message.content)) invalid('消息正文必须是文本或内容数组。')
  return message.content.map((part) => {
    if (['text', 'input_text', 'output_text'].includes(part?.type) && typeof part.text === 'string') {
      return text(part.text)
    }
    if (!['image_url', 'input_image'].includes(part?.type) || !['user', 'tool'].includes(message.role)) {
      invalid('消息包含无法转换的内容。')
    }
    if (info.inputModalities && !info.inputModalities.includes('image')) {
      invalid('所选模型不支持图片输入。')
    }
    const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url
    const header = typeof url === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.exec(url)
    if (!header) invalid('图片须随请求发送完整的图片数据。')
    const data = url.slice(header[0].length)
    if (
      !data ||
      data.length % 4 ||
      !/^[a-z0-9+/]+=*$/i.test(data) ||
      Buffer.from(data, 'base64').toString('base64') !== data
    )
      invalid('图片编码无效。')
    return { type: 'image', mediaType: 'image/' + header[1].toLowerCase().replace(/^jpg$/, 'jpeg'), data }
  })
}

function fromMessage(m, provider, model, info) {
  if (!object(m)) invalid('请求中的消息格式无效。')
  const id = randomUUID()
  const content = contentOf(m, info)
  switch (m.role) {
    case 'system':
    case 'developer':
      return { id, role: 'system', source: { kind: 'system-prompt' }, content }
    case 'user':
      return { id, role: 'user', source: { kind: 'user' }, content }
    case 'tool': {
      const callId = m.tool_call_id
      if (!named(callId)) invalid('工具结果缺少调用编号。')
      return {
        id,
        role: 'tool',
        source: { kind: 'tool', callId },
        toolCallId: callId,
        content,
        isError: m.is_error === true,
      }
    }
    case 'assistant': {
      const reasoning = m.reasoning_content ?? m.reasoning
      if (named(reasoning)) content.unshift({ type: 'reasoning', text: reasoning })
      if (!Array.isArray(m.tool_calls ?? [])) invalid('工具调用必须是数组。')
      for (const call of m.tool_calls ?? []) {
        const fn = call?.function
        const args = object(fn?.arguments) ? JSON.stringify(fn.arguments) : fn?.arguments
        if (!named(call?.id) || !named(fn?.name) || !validArgs(args))
          invalid('历史工具调用缺少编号、名称或有效参数。')
        content.push({ type: 'tool-call', id: call.id, name: fn.name, arguments: args })
      }
      return { id, role: 'assistant', source: { kind: 'model', provider, model }, content }
    }
    default:
      invalid('消息角色无效。')
  }
}

function toolsOf(body) {
  if (body.tool_choice === 'none') return []
  if (!Array.isArray(body.tools ?? [])) invalid('工具定义必须是数组。')
  const tools = (body.tools ?? []).map((tool) => {
    const fn = tool?.function
    const parameters = fn?.parameters ?? { type: 'object', properties: {} }
    if (
      tool?.type !== 'function' ||
      !named(fn?.name) ||
      !object(parameters) ||
      typeof (fn.description ?? '') !== 'string'
    )
      invalid('函数工具的定义无效。')
    return { name: fn.name, description: fn.description ?? '', parameters }
  })
  if (object(body.tool_choice)) {
    const selected = tools.filter((t) => t.name === body.tool_choice.function?.name)
    if (selected.length !== 1) invalid('找不到指定的工具。')
    return selected
  }
  return tools
}

/** Only the calling service chooses the provider, model, and attachment store. */
export async function toGenerate(body, { provider, model, info = {}, signal, attachments }) {
  signal?.throwIfAborted()
  if (!Array.isArray(body?.messages) || !body.messages.length) invalid('请求缺少对话消息。')
  if (body.n != null && body.n !== 1) invalid('一次请求只能生成一条回复。')
  if (body.stop?.length) invalid('此供应商不支持自定义停止词。')
  const messages = body.messages.map((m) => fromMessage(m, provider, model, info))
  const options = { provider, model, messages, signal }
  const tools = toolsOf(body)
  if (tools.length) options.tools = tools
  const limit = body.max_completion_tokens ?? body.max_tokens
  if (limit != null && (!Number.isSafeInteger(limit) || limit <= 0)) invalid('最大输出长度必须是正整数。')
  const caps = [info.defaultMaxTokens, info.maxTokens, info.context?.contextWindow, limit].filter(
    (n) => Number.isSafeInteger(n) && n > 0
  )
  if (limit != null || info.defaultMaxTokens || info.maxTokens) options.maxTokens = Math.min(...caps)
  if (body.temperature != null) {
    if (!Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2)
      invalid('采样温度必须在 0 到 2 之间。')
    options.temperature = body.temperature
  }
  const effort =
    body.reasoning_effort ??
    body.reasoning?.effort ??
    (body.thinking?.type === 'disabled' || body.enable_thinking === false ? 'off' : undefined)
  const levels = info.reasoning?.efforts?.map((e) => e.id) ?? []
  const level = effort === 'none' ? 'off' : effort
  if (levels.includes(level)) options.reasoningEffort = level
  else if (
    effort != null &&
    !['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'].includes(effort)
  ) {
    invalid('推理强度无效。')
  }

  for (const message of messages) {
    if (!message.content.some((b) => b.type === 'image')) continue
    if (typeof attachments?.admitPromptContent !== 'function') invalid('当前服务未挂载图片附件存储。')
    signal?.throwIfAborted()
    try {
      message.content = await attachments.admitPromptContent(message.content)
    } catch (error) {
      if (!attachments.isAttachmentError?.(error)) throw error
      invalid('图片解码失败或图片超过附件存储限制。')
    }
  }
  signal?.throwIfAborted()
  return options
}

function usageOf(u) {
  const prompt = u.inputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0)
  return {
    prompt_tokens: prompt,
    completion_tokens: u.outputTokens,
    total_tokens: u.totalTokens ?? prompt + u.outputTokens,
    ...(u.cacheReadTokens != null && { prompt_tokens_details: { cached_tokens: u.cacheReadTokens } }),
    ...(u.reasoningTokens != null && { completion_tokens_details: { reasoning_tokens: u.reasoningTokens } }),
  }
}

/** Tool arguments are committed by block-end. Deltas can lack an id or carry noncanonical spacing. */
export async function* toChat(
  chunks,
  { model, stream, includeUsage = false, id = 'chatcmpl-' + randomUUID() }
) {
  const base = {
    id,
    created: Math.floor(Date.now() / 1000),
    model,
    object: stream ? 'chat.completion.chunk' : 'chat.completion',
  }
  const chunk = (delta, reason = null) => ({ ...base, choices: [{ index: 0, delta, finish_reason: reason }] })
  const fields = { content: '', reasoning_content: '' }
  const streamed = new Set()
  const calls = new Map()
  let started = false
  let usage
  for await (const c of chunks) {
    if (c.type === 'usage') {
      usage = usageOf(c.usage)
      continue
    }
    if (c.type === 'finish') {
      const kind = c.reason?.kind
      if (kind === 'aborted' || kind === 'error') badStream('模型请求失败。', c.reason.failure)
      if (!['stop', 'tool-calls', 'max-tokens'].includes(kind)) badStream('模型返回了未知的结束状态。')
      const tools = []
      if (kind !== 'max-tokens') {
        for (const call of calls.values()) {
          if (!call || !named(call.id) || !named(call.name) || !validArgs(call.arguments)) {
            badStream('模型返回的工具调用不完整。')
          }
          tools.push({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          })
        }
        if (kind === 'tool-calls' && !tools.length) badStream('模型没有返回工具调用参数。')
      }
      const finish_reason = kind === 'max-tokens' ? 'length' : tools.length ? 'tool_calls' : 'stop'
      if (stream) {
        if (!started) yield chunk({ role: 'assistant' })
        for (const [index, tool] of tools.entries()) yield chunk({ tool_calls: [{ index, ...tool }] })
        yield chunk({}, finish_reason)
        if (includeUsage && usage) yield { ...base, choices: [], usage }
      } else {
        const message = { role: 'assistant', content: fields.content || (tools.length ? null : '') }
        if (fields.reasoning_content) message.reasoning_content = fields.reasoning_content
        if (tools.length) message.tool_calls = tools
        yield { ...base, choices: [{ index: 0, message, finish_reason }], ...(usage && { usage }) }
      }
      return
    }
    if (c.type === 'tool-call-delta' || (c.type === 'block-start' && c.blockType === 'tool-call')) {
      if (!calls.has(c.index)) calls.set(c.index, null)
      continue
    }
    if (c.type === 'block-end' && c.block.type === 'tool-call') {
      calls.set(c.index, c.block)
      continue
    }
    const end = c.type === 'block-end'
    if (end && streamed.has(c.index)) continue
    const part = end ? c.block : c
    const field = ['text', 'text-delta'].includes(part.type)
      ? 'content'
      : ['reasoning', 'reasoning-delta'].includes(part.type)
        ? 'reasoning_content'
        : null
    if (!field || !part.text) continue
    streamed.add(c.index)
    if (stream) {
      if (!started) {
        yield chunk({ role: 'assistant' })
        started = true
      }
      yield chunk({ [field]: part.text })
    } else {
      fields[field] += part.text
    }
  }
  badStream('模型连接提前结束。')
}
