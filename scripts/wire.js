// Exercise the native HTTP contract end to end with a disposable evaluation key.
import assert from 'node:assert/strict'
const base = new URL(process.argv[2] || 'http://127.0.0.1:8081')
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname) || base.protocol === 'https:')
const issue = await fetch(new URL('/api/eval/team', base), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
  redirect: 'error'
})
assert.equal(issue.status, 200)
const key = (await issue.json()).api_key
const headers = {
  'Content-Type': 'application/json',
  Authorization: 'Bearer ' + key,
  'X-Tomato-Pin': 'strict',
  'X-Tomato-Cache': 'bypass'
}
const models = await (await fetch(new URL('/v1/models', base), { headers, redirect: 'error' })).json()
const request = async (body) => {
  const r = await fetch(new URL('/v1/chat/completions', base), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(60000)
  })
  assert.equal(r.status, 200, 'HTTP ' + r.status + ' for ' + body.model + '. Review provider health.')
  assert.equal(r.headers.get('x-tomato-provider'), body.model)
  return r
}
for (const p of models.data) {
  const name = p.owned_by
  const fn = {
    name: 'lookup_order',
    description: 'Look up the order using its ID.',
    parameters: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] }
  }
  const payload = {
    model: name,
    messages: [{ role: 'user', content: 'Find order T103.' }],
    tools: [{ type: 'function', function: fn }],
    tool_choice: { type: 'function', function: { name: fn.name } },
    max_tokens: 160
  }
  const response = await request({ ...payload, stream: true, stream_options: { include_usage: true } })
  const text = await response.text()
  assert.ok(text.includes('[DONE]'))
  const packets = text
    .split('\n')
    .filter((line) => line.startsWith('data:') && !line.includes('[DONE]'))
    .map((line) => JSON.parse(line.slice(5)))
  const calls = packets.flatMap((part) => part.choices?.[0]?.delta?.tool_calls || [])
  assert.equal(calls.map((c) => c.function?.name || '').join(''), fn.name)
  const args = JSON.parse(calls.map((c) => c.function?.arguments || '').join(''))
  assert.equal(args.order_id, 'T103')
  assert.ok(
    packets.some((x) => x.usage?.total_tokens > 0),
    'usage event missing'
  )
  console.log(name, 'PASS streamed tool arguments and final usage')
  const format = {
    type: 'json_schema',
    json_schema: {
      name: 'result',
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        additionalProperties: false,
        required: ['ok']
      }
    }
  }
  const schemaReply = await request({
    model: name,
    temperature: 0,
    max_tokens: 90,
    messages: [{ role: 'user', content: 'Reply with a JSON object with ok true.' }],
    response_format: format
  })
  const obj = await schemaReply.json()
  assert.equal(JSON.parse(obj.choices[0].message.content).ok, true)
  console.log(name, 'PASS schema-validated JSON')
}
