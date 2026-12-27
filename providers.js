import { setTimeout as sleep } from 'node:timers/promises'
import { check } from './db.js'
const env = process.env
export const providers = [
  {
    name: 'groq',
    model: env.GROQ_MODEL || 'Qwen/Qwen3.8-27B',
    url: 'https://api.groq.com/openai/v1',
    key: env.GROQ_API_KEY,
    input: 0.8,
    output: 4,
    latency: 400
  },
  {
    name: 'gemini',
    model: env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    key: env.GEMINI_API_KEY,
    input: 0.25,
    output: 1.5,
    latency: 900
  }
]
export const price = (p, input, output) =>
  ((p.input * input + p.output * output) * Number(env.USD_INR || 86)) / 1e6
export function route(body, team, req, t) {
  const explicit = providers.find((p) => p.model === body.model || p.name === body.model)
  const inputPolicy = req.get('X-Tomato-Route') || team.policy
  const aliases = new Map([
    ['cheapest', 'cheapest'],
    ['fastest', 'fastest'],
    ['best-quality', 'quality'],
    ['best_quality', 'quality'],
    ['quality', 'quality']
  ])
  const policy = aliases.get(inputPolicy)
  check(['cheapest', 'fastest', 'quality'].includes(policy), 'invalid_route')
  const ranks = {
    cheapest: (p) => p.input + p.output,
    fastest: (p) => p.latency,
    quality: (p) => (p.name === 'groq' ? 0 : 1)
  }
  const ordered = [...providers].sort((a, b) => ranks[policy](a) - ranks[policy](b))
  const a = explicit || ordered[0],
    b = providers.find((p) => p !== a)
  t.detail.policy = explicit ? 'pinned' : policy
  if (!explicit && team.ab) {
    const bucket = parseInt(t.id.slice(0, 6), 16) % 100
    t.detail.arm = bucket < team.ab ? 'B' : 'A'
    if (t.detail.arm === 'B') return [b, a]
  }
  return [a, b]
}
function failure(status) {
  return Object.assign(new Error('upstream'), { upstream: status })
}
async function* simulate(body, p) {
  const q = body.messages.at(-1).content || ''
  let answer =
    'I can help with that. Refunds for eligible orders return to the original payment method within 5–7 business days.'
  let tool
  if (body.tools && body.tool_choice !== 'none') {
    const id = body.messages
      .find((m) => m.role === 'user')
      .content.match(/T\d+/i)?.[0]
      ?.toUpperCase()
    const list = body.messages.filter((m) => m.role === 'tool')
    const fn = body.tools[0].function
    const name = body.tool_choice?.function?.name || fn.name
    if (!list.length) {
      const args = Object.fromEntries(
        Object.keys(fn.parameters?.properties || {}).map((k) => [k, id || 'Delhi'])
      )
      tool = {
        index: 0,
        id: 'call_' + crypto.randomUUID().slice(0, 8),
        type: 'function',
        function: { name, arguments: JSON.stringify(args) }
      }
    } else if (list.length === 1 && JSON.parse(q).eligible) {
      tool = {
        index: 0,
        id: 'call_refund',
        type: 'function',
        function: { name: 'issue_refund', arguments: JSON.stringify({ order_id: id }) }
      }
    } else answer = 'Order ' + id + ' · ' + q
  } else if (
    q.includes('Output exactly refund') ||
    q.includes('Classify the customer') ||
    q.startsWith('Choose the action')
  ) {
    answer =
      /refund me|money back/i.test(q.split(':').at(-1)) ||
      ((q.startsWith('Output') || q.startsWith('Choose the action')) && q.endsWith('reverse this charge'))
        ? 'refund'
        : 'other'
  } else if (body.response_format) {
    answer = q.startsWith('Repair the previous JSON') ? '{"ok":true}' : '{}'
  } else if (/france/i.test(q)) answer = 'Paris is the capital of France.'
  else if (/hello|^hi\b/i.test(q)) answer = 'Hello! How can I help you today?'
  const usage = {
    prompt_tokens: Math.ceil(JSON.stringify(body.messages).length / 4),
    completion_tokens: tool ? 24 : Math.ceil(answer.length / 4)
  }
  usage.total_tokens = usage.prompt_tokens + usage.completion_tokens
  const finish = tool ? 'tool_calls' : 'stop'
  const packet = {
    id: 'chatcmpl-' + crypto.randomUUID(),
    created: Math.floor(Date.now() / 1000),
    model: p.model
  }
  await sleep(Number(body.fixtureDelay || env.FIXTURE_DELAY || 12))
  if (!body.stream) {
    const message = { role: 'assistant', content: tool ? null : answer }
    if (tool) {
      delete tool.index
      message.tool_calls = [tool]
    }
    yield {
      ...packet,
      object: 'chat.completion',
      usage,
      choices: [{ index: 0, message, finish_reason: finish }]
    }
    return
  }
  const chunk = (delta, finish_reason = null) => ({
    ...packet,
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason }]
  })
  yield chunk({ role: 'assistant' })
  if (tool) yield chunk({ tool_calls: [tool] })
  else
    for (const content of answer.match(/.{1,16}/gu) || []) {
      await sleep(4)
      yield chunk({ content })
    }
  yield chunk({}, finish)
  yield { ...packet, object: 'chat.completion.chunk', choices: [], usage }
}
async function* upstream(p, body, signal) {
  if (env.SIMULATE === 'true') {
    yield* simulate(body, p)
    return
  }
  const response = await fetch(p.url + '/chat/completions', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + p.key },
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    await response.body?.cancel()
    const error = failure(response.status)
    if (response.status === 429) {
      // Retry-After is either a delta in seconds or an HTTP-date.
      const raw = response.headers.get('retry-after')
      if (raw) {
        const ms = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now()
        if (Number.isFinite(ms) && ms > 0) error.retryMs = Math.ceil(ms)
      }
    }
    throw error
  }
  if (!body.stream) {
    yield await response.json()
    return
  }
  let buffer = ''
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += part
    let nl
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') return
      const chunk = JSON.parse(data)
      if (chunk.error) throw failure(502)
      yield chunk
    }
  }
  throw failure(502)
}
function reconcileUsage(usage, body, attempt) {
  const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : undefined)
  let input = count(usage?.prompt_tokens)
  let output = count(usage?.completion_tokens)
  const total = count(usage?.total_tokens)
  if (input === undefined && total >= output) input = total - output
  // Include reasoning tokens when only the total includes them.
  if (total >= input) output = Math.max(output ?? 0, total - input)
  if (input === undefined || output === undefined) {
    attempt.estimated = true
    input ??= Math.ceil(JSON.stringify(body.messages).length / 4)
    output ??= body.max_tokens
  }
  return { ...usage, prompt_tokens: input, completion_tokens: output, total_tokens: input + output }
}
export const circuits = {}
export async function complete(order, body, t, chaos, emit, signal) {
  for (const [index, p] of order.entries()) {
    // A benchmark sample must remain on its named target.
    if (t.detail.pinOnly && index > 0) break
    // Keep injected failures independent of real production health.
    const key = (chaos === p.name ? 'test:' : '') + p.name
    const c = (circuits[key] ??= { fails: 0, until: 0, probe: false })
    if (c.until > Date.now() || c.probe) {
      t.detail.attempts.push({ provider: p.name, state: 'open' })
      continue
    }
    c.probe = !!c.until
    for (let n = 0; n < (c.probe ? 1 : 2); n++) {
      const attempt = { provider: p.name, model: p.model, state: c.probe ? 'half-open' : 'closed' }
      t.detail.attempts.push(attempt)
      const begin = performance.now()
      let usage
      try {
        if (chaos === p.name) throw failure(503)
        const request = { ...body, model: p.model }
        // Short completions and tool calls should spend their allowance on the visible reply.
        if (p.name === 'gemini' && p.model.includes('flash-lite')) request.reasoning_effort = 'minimal'
        if (p.name === 'groq' && /^qwen\//i.test(p.model)) request.reasoning_effort = 'none'
        if (body.stream) {
          if (p.name === 'groq') delete request.stream_options
          else request.stream_options = { ...body.stream_options, include_usage: true }
        }
        if (p.name === 'groq') {
          // Groq can reject optional OpenAI sampling controls even at zero.
          for (const key of ['frequency_penalty', 'presence_penalty'])
            if (request[key] === 0) delete request[key]
        }
        if (p.name === 'groq' && request.response_format?.type === 'json_schema')
          request.response_format = { type: 'json_object' }
        let message, finish
        const timeout = AbortSignal.timeout(Number(env.PROVIDER_TIMEOUT_MS || 18000))
        for await (const part of upstream(p, request, AbortSignal.any([signal, timeout]))) {
          if (part.usage || part.x_groq?.usage) usage = part.usage || part.x_groq.usage
          const choice = part.choices?.[0]
          if (choice?.message) message = choice.message
          if (choice?.finish_reason) finish = choice.finish_reason
          // Groq attaches usage to x_groq on the final delta. Normalize it to
          // the optional OpenAI usage-only event after the stream completes.
          if (body.stream && part.choices?.length) {
            t.provider = p.name
            t.model = p.model
            t.fallback ||= index > 0
            await emit(part)
          }
        }
        if (!body.stream && (!message || (!message.content && !message.tool_calls?.length)))
          throw failure(502)
        if (body.stream && !finish) throw failure(502)
        if (!body.stream && !usage) throw failure(502)
        usage = reconcileUsage(usage, body, attempt)
        attempt.ms = Math.floor((performance.now() - begin) * 10) / 10
        attempt.status = 200
        attempt.input = usage.prompt_tokens
        attempt.output = usage.completion_tokens
        attempt.cost = price(p, attempt.input, attempt.output)
        t.tokens += attempt.input + attempt.output
        t.cost += attempt.cost
        t.provider = p.name
        t.model = p.model
        t.fallback ||= index > 0
        p.latency = p.latency * 0.8 + attempt.ms * 0.2
        Object.assign(c, { fails: 0, until: 0, probe: false })
        if (body.stream && body.stream_options?.include_usage) {
          await emit({
            id: 'chatcmpl-' + t.id,
            created: Math.floor(t.ts / 1000),
            object: 'chat.completion.chunk',
            model: p.model,
            choices: [],
            usage
          })
        }
        return { message, usage, finish }
      } catch (e) {
        attempt.ms = Math.floor((performance.now() - begin) * 10) / 10
        attempt.status = e.upstream || (e.name === 'TimeoutError' ? 504 : 502)
        // A partial stream may still incur charges. Record a conservative
        // ceiling if the upstream didn't send the final usage event.
        if (t.started && attempt.cost === undefined) {
          usage = reconcileUsage(usage, body, attempt)
          attempt.input = usage.prompt_tokens
          attempt.output = usage.completion_tokens
          attempt.cost = price(p, attempt.input, attempt.output)
          t.tokens += attempt.input + attempt.output
          t.cost += attempt.cost
        }
        if (signal.aborted) {
          c.probe = false
          check(false, 'cancelled', 499)
        }
        if (attempt.status === 400 || attempt.status === 422) {
          c.probe = false
          check(false, 'upstream_rejected', 400)
        }
        if (e.retryMs) {
          attempt.retryMs = e.retryMs
          c.until = Date.now() + e.retryMs
          c.probe = false
          attempt.opened = true
        } else if (++c.fails >= 3 || c.probe) {
          c.until = Date.now() + 15000
          c.probe = false
          attempt.opened = true
        }
        if (t.started) check(false, 'stream_interrupted', 502)
        if (c.until || n || [401, 403, 404].includes(attempt.status)) break
        await sleep(25 + Math.random() * 35)
      }
    }
  }
  check(false, 'providers_unavailable', 503)
}
