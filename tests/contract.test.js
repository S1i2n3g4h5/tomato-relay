import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { admin, service, sandbox, headers, packet } from './harness.js'
let instance
before(async () => {
  instance = await sandbox(17380)
})
after(async () => instance?.close())
async function request(path, body, key = '', extra = {}) {
  const response = await fetch(instance.root + path, {
    headers: { ...headers(key), ...extra },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  })
  const data = response.headers.get('content-type')?.includes('event-stream')
    ? await response.text()
    : await response.json()
  return { status: response.status, h: response.headers, data }
}
const chat = (key, content, params, extra) =>
  request('/v1/chat/completions', packet(content, params), key, extra)
async function team(config = {}) {
  const r = await request('/api/eval/team', config)
  assert.equal(r.status, 200)
  assert.ok(r.data.api_key)
  return r.data.api_key
}
async function snapshot() {
  return (await request('/api/snapshot', null, admin)).data
}
async function waitFor(find) {
  for (let i = 0; i < 60; i++) {
    const result = find(await snapshot())
    if (result) return result
    await sleep(100)
  }
  throw Error('Background result timed out')
}
test('contract, authentication, unknown model and mandatory chaos hook', async () => {
  assert.equal((await chat('invalid')).status, 401)
  const key = await team()
  const { providers } = (await request('/api/eval/providers')).data
  assert.deepEqual(providers, ['groq', 'gemini'])
  for (const provider of providers) {
    const r = await chat(
      key,
      'Where is France?',
      { model: provider },
      { 'X-Tomato-Chaos': 'fail-provider=' + provider }
    )
    assert.equal(r.status, 200)
    assert.notEqual(r.h.get('x-tomato-provider'), provider)
    assert.equal(r.h.get('x-tomato-fallback'), 'true')
  }
  const r = await chat(key, 'How are you?', { model: 'unknown' })
  assert.equal(r.h.get('x-tomato-provider'), 'gemini')
  assert.equal(
    (await chat(key, 'quality', {}, { 'X-Tomato-Route': 'quality' })).h.get('x-tomato-provider'),
    'groq'
  )
})
test('per-key sliding RPM, concurrent budget holds, topic policy and zero budgets', async () => {
  const key = await team({ rpm: 1 })
  const results = await Promise.all([chat(key), chat(key)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429])
  assert.equal((await chat(await team({ budget_inr: 0 }))).status, 429)
  assert.equal((await chat(await team({ blocked_topics: ['gambling'] }), 'सट्टा')).status, 403)
  const r = await request('/api/admin/team', { name: 'Small', token_budget: 730 }, admin)
  const race = await Promise.all([chat(r.data.api_key), chat(r.data.api_key)])
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 429])
})
test('cosine reuse with team, negation, amount, entity and model boundaries', async () => {
  const key = await team()
  const hit = async (q, k = key, body = {}) => (await chat(k, q, body)).h.get('x-tomato-cache')
  assert.equal(await hit('What is the refund policy?'), 'MISS')
  assert.equal(await hit('Explain the refund policy.'), 'HIT')
  assert.equal(await hit('What is the refund policy?', await team()), 'MISS')
  assert.equal(await hit('What is the refund policy?', key, { model: 'groq' }), 'MISS')
  const named = (name) => ({ messages: [{ role: 'user', content: 'Hello', name }] })
  assert.equal(await hit('Hello', key, named('Anu')), 'MISS')
  assert.equal(await hit('Hello', key, named('Sam')), 'MISS')
  assert.equal(await hit('What is not the refund policy?'), 'MISS')
  assert.equal(await hit('What is the return policy?'), 'MISS')
  assert.equal(await hit('refund 100 rupees'), 'MISS')
  assert.equal(await hit('refund 101 rupees'), 'MISS')
})
test('SSE, forced function calls and streamed tool deltas across models', async () => {
  const key = await team()
  const tools = [
    {
      type: 'function',
      function: { name: 'weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } }
    }
  ]
  for (const model of ['gemini', 'groq']) {
    const response = await chat(key, 'Delhi weather', { model, tools })
    assert.equal(response.data.choices[0].message.tool_calls[0].function.name, 'weather')
    const r = await chat(key, 'Delhi weather', {
      model,
      tools,
      stream: true,
      stream_options: { include_usage: true }
    })
    assert.match(r.data, /"tool_calls"/)
    assert.match(r.data, /"total_tokens"/)
    assert.ok(r.data.endsWith('data: [DONE]\n\n'))
  }
})
test('Hindi and English PII removal precedes dispatch and traces omit content', async () => {
  const text = 'नाम ९८७६५४३२१०, 1234 5678 9012, ABCDE1234F, test@example.com'
  const r = await request('/api/redact', { text })
  for (const tag of ['PHONE', 'AADHAAR', 'PAN', 'EMAIL']) assert.ok(r.data.text.includes('[' + tag + ']'))
  const response = await chat(await team(), text)
  const trace = await waitFor((d) => d.traces.find((t) => t.id === response.h.get('x-request-id')))
  assert.equal(trace.detail.redacted, true)
  assert.doesNotMatch(JSON.stringify(trace), /test@example|ABCDE1234F|९८७/)
})
test('schema repair bills both calls, rejects invalid second response', async () => {
  const key = await team()
  const format = (field) => ({
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'answer',
        schema: { type: 'object', properties: { [field]: { type: 'boolean' } }, required: [field] }
      }
    }
  })
  const r = await chat(key, 'Return JSON', format('ok'))
  assert.equal(r.status, 200)
  assert.deepEqual(JSON.parse(r.data.choices[0].message.content), { ok: true })
  const trace = await waitFor((d) => d.traces.find((t) => t.id === r.h.get('x-request-id')))
  assert.equal(trace.detail.attempts.length, 2)
  assert.equal(trace.tokens, r.data.usage.total_tokens)
  assert.equal((await chat(key, 'Return JSON', format('absent'))).status, 422)
})
test('versioned prompts, background matrix and promotion', async () => {
  const d = await snapshot()
  const name = d.prompts[0].name
  const r = await request('/api/admin/run', { name, dataset: 'support', a: 1, b: 2 }, admin)
  assert.equal(r.status, 200)
  const job = await waitFor((d) => d.jobs.find((j) => j.id === r.data.job && j.state === 'complete'))
  assert.equal(job.result.length, 4)
  assert.ok(job.result.every((row) => row.samples.every((s) => s.provider && s.expected && s.status === 200)))
  const ids = job.result[0].samples.map((s) => s.trace)
  const evidence = await request('/api/receipts', { ids })
  assert.ok(evidence.data.traces.length === 6 && evidence.data.traces.every((r) => r.detail.pinOnly))
  assert.equal((await request('/api/receipts', { ids: ['bad'] })).status, 400)
  assert.ok(job.result.every((x) => x.errors === 0 && x.cost > 0 && x.ms > 0))
  assert.equal((await request('/api/admin/promote', { name, version: 2 }, admin)).status, 200)
  const c = await chat(service, 'Choose a label', {
    tomato_prompt: { name, variables: { message: 'refund me' } }
  })
  const trace = await waitFor((d) => d.traces.find((t) => t.id === c.h.get('x-request-id')))
  assert.equal(trace.detail.prompt, name + '@2')
})
test('agent executes tools through the gateway with an idempotent ledger', async () => {
  const resolve = (id) => request('/api/refund', { message: 'Please refund ' + id })
  const result = await resolve('T101')
  assert.equal(result.status, 200)
  assert.equal(result.data.steps.length, 3)
  assert.ok(result.data.order.refund)
  assert.equal((await resolve('T101')).data.order.refund, result.data.order.refund)
  assert.equal((await resolve('T102')).data.order.refund, null)
})
test('control authorization, MCP discovery, key issuance and revoke', async () => {
  assert.equal((await request('/api/admin/team', { name: 'no' })).status, 401)
  const tools = await request('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, admin)
  assert.equal(tools.data.result.tools.length, 2)
  const r = await request('/api/admin/key', { id: 2 }, admin)
  const key = r.data.api_key
  assert.equal((await chat(key)).status, 200)
  await request('/api/admin/revoke', { id: 2, prefix: key.slice(0, 10) }, admin)
  assert.equal((await chat(key)).status, 401)
})
test('A/B arm reporting and shadow result', async () => {
  const r = await request('/api/admin/team', { name: 'Canary', ab: 100, shadow: true }, admin)
  const result = await chat(r.data.api_key, 'Test shadow route')
  const id = result.h.get('x-request-id')
  assert.equal(result.h.get('x-tomato-provider'), 'groq')
  const job = await waitFor((d) => d.jobs.find((j) => j.id === id && j.state === 'complete'))
  assert.equal(job.result.candidate, 'gemini')
  const trace = await waitFor((d) => d.traces.find((t) => t.id === job.result.trace))
  assert.equal(trace.detail.pinOnly, true)
  assert.equal(job.result.status, 200)
  assert.ok((await snapshot()).arms.some((a) => a.name === 'B'))
})
test('updating a routing policy preserves previously configured topic and spend limits', async () => {
  const create = await request(
    '/api/admin/team',
    { name: 'Limited', blocked_topics: ['gambling'], rpm: 2, budget_inr: 0.01 },
    admin
  )
  const { id, api_key } = create.data
  const update = await request('/api/admin/policy', { id, policy: 'quality' }, admin)
  assert.equal(update.status, 200)
  const row = (await snapshot()).teams.find((team) => team.id === id)
  assert.equal(row.policy, 'quality')
  assert.equal(row.budget, 0.01)
  assert.equal(row.rpm, 2)
  assert.equal((await chat(api_key, 'gambling')).status, 403)
  assert.equal((await chat(api_key, 'hello', { max_tokens: 8192 })).status, 429)
  assert.equal((await chat(api_key)).status, 429)
})
test('text parts use the same topic checks, redaction and tools as strings', async () => {
  const key = await team({ blocked_topics: ['gambling'] })
  const parts = (...values) => values.map((text) => ({ type: 'text', text }))
  assert.equal((await chat(key, parts('gam', 'bling'))).status, 403)
  assert.equal((await chat(key, [null])).status, 400)
  const r = await chat(key, parts('call 98765', '43210'), { tools: [] })
  assert.equal(r.status, 200)
  const trace = await waitFor((d) => d.traces.find((t) => t.id === r.h.get('x-request-id')))
  assert.equal(trace.detail.redacted, true)
})
