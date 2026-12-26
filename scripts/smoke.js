import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
const base = new URL(process.argv[2] || 'http://127.0.0.1:8080')
const offline = process.argv.includes('--simulation')
assert.ok(base.protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(base.hostname))
async function send(path, body, key, custom = {}) {
  const res = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
      ...custom
    }
  })
  const text = await res.text()
  try {
    return { status: res.status, h: res.headers, data: JSON.parse(text) }
  } catch {
    return { status: res.status, h: res.headers, data: text }
  }
}
const health = await send('/health')
assert.equal(
  health.data.mode,
  offline ? 'simulation' : 'live',
  'Check deployment mode. Use --simulation only for explicit fixture tests.'
)
const discovery = await send('/api/eval/providers')
assert.equal(discovery.status, 200, 'Set ENABLE_EVAL=true on the target deployment')
const { providers } = discovery.data
assert.deepEqual([...providers].sort(), ['gemini','groq'])
const create = async (config = {}) => {
  const r = await send('/api/eval/team', config)
  assert.equal(r.status, 200)
  assert.ok(r.data.api_key)
  return r.data.api_key
}
const key = await create({ blocked_topics: ['gambling'] })
const chat = (message, extra = {}, headers = {}, token = key) =>
  send(
    '/v1/chat/completions',
    {
      model: 'auto',
      messages: [{ role: 'user', content: message }],
      max_tokens: 100,
      temperature: 0,
      ...extra
    },
    token,
    headers
  )
assert.equal((await chat('gambling')).status, 403)
assert.equal((await chat('hello', {}, {}, await create({ budget_inr: 0 }))).status, 429)
const limited = await create({ rpm: 1 })
assert.equal((await chat('Hello', {}, {}, limited)).status, 200)
assert.equal((await chat('Hello', {}, {}, limited)).status, 429)
console.log('PASS · blocking, zero budget and sliding RPM')
for (const name of providers) {
  const normal = await chat('Reply with the capital of France.', { model: name })
  assert.equal(normal.status, 200)
  assert.equal(
    normal.h.get('x-tomato-provider'),
    name,
    'Pinned model failed. Inspect upstream status in traces.'
  )
  assert.ok(normal.data.usage.total_tokens > 0)
  const fallback = await chat(
    'Reply with the capital of France.',
    { model: name, stream: true },
    { 'X-Tomato-Chaos': 'fail-provider=' + name }
  )
  assert.equal(fallback.status, 200)
  assert.equal(fallback.h.get('x-tomato-fallback'), 'true')
  assert.notEqual(fallback.h.get('x-tomato-provider'), name)
  assert.match(fallback.data, /data: \[DONE\]/)
  const call = await chat('Look up order T101.', {
    model: name,
    tools: [
      {
        type: 'function',
        function: {
          name: 'lookup_order',
          description: 'Find an order',
          parameters: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] }
        }
      }
    ],
    tool_choice: { type: 'function', function: { name: 'lookup_order' } }
  })
  assert.equal(call.h.get('x-tomato-provider'), name)
  assert.equal(call.data.choices[0].message.tool_calls[0].function.name, 'lookup_order')
  console.log('PASS · ' + name + ' · pinned reply, streaming failover, tool call')
}
const q = 'What is the refund policy? Answer in one short sentence.'
const first = await chat(q)
assert.equal(first.status, 200)
assert.equal(first.data.choices[0].finish_reason, 'stop', 'A partial answer must stay out of the cache')
assert.equal((await chat(q)).h.get('x-tomato-cache'), 'HIT')
assert.equal((await chat(q, {}, {}, await create())).h.get('x-tomato-cache'), 'MISS')
const id = first.h.get('x-request-id')
await sleep(600)
const dashboard = await send('/api/snapshot')
assert.ok(dashboard.data.traces.find((t) => t.id === id))
const agent = await send('/api/refund', { message: 'Check whether T102 is eligible for a refund.' })
assert.equal(agent.status, 200)
assert.ok(agent.data.steps.some((s) => s.tools.some((t) => t.name === 'lookup_order')))
assert.equal(agent.data.order.refund, null)
console.log('PASS · isolated cache, asynchronous trace and refund lookup. Mode: ' + health.data.mode)
