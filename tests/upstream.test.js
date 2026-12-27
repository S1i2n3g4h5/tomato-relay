import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'tomato-wire-'))
process.env.SIMULATE = 'false'
const { complete, providers, circuits } = await import('../providers.js')
const { db } = await import('../db.js')
after(() => {
  db.close()
  rmSync(process.env.DATA_DIR, { recursive: true, force: true })
})
const { redact } = await import('../privacy.js')
const original = globalThis.fetch
const usage = { prompt_tokens: 45, completion_tokens: 4, total_tokens: 49 }
const ok = () =>
  Response.json({
    choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
    usage
  })
const next = () => ({ id: 'sample', ts: Date.now(), detail: { attempts: [] }, cost: 0, tokens: 0 })
const invoke = (trace, stream = false, emit = async () => {}) =>
  complete(
    providers,
    {
      messages: [{ role: 'user', content: 'Hello' }],
      max_tokens: 64,
      stream,
      stream_options: stream ? { include_usage: true } : undefined
    },
    trace,
    null,
    emit,
    new AbortController().signal
  )
afterEach(() => {
  globalThis.fetch = original
  for (const k of Object.keys(circuits)) delete circuits[k]
})
test('real adapter handles 429 and 503, opens, skips and probes once', async () => {
  let calls = 0
  globalThis.fetch = async (url) =>
    url.includes('groq') ? new Response('', { status: ++calls === 1 ? 429 : 503 }) : ok()
  const first = next()
  await invoke(first)
  assert.deepEqual(
    first.detail.attempts.map((a) => a.status),
    [429, 503, 200]
  )
  await invoke(next())
  assert.ok(circuits.groq.until > Date.now())
  const skipped = next()
  await invoke(skipped)
  assert.equal(skipped.detail.attempts[0].state, 'open')
  circuits.groq.until = Date.now() - 1
  globalThis.fetch = async () => ok()
  const recovery = next()
  await invoke(recovery)
  assert.equal(recovery.detail.attempts[0].state, 'half-open')
  assert.equal(circuits.groq.until, 0)
})
test('adapter handles timeout before first event and exact SSE usage across fragmented chunks', async () => {
  const packet = {
    model: 'gemini-3.1-flash-lite',
    choices: [{ delta: { content: 'reply' }, index: 0, finish_reason: 'stop' }]
  }
  const source =
    'data: ' +
    JSON.stringify(packet) +
    '\r\n\r\ndata: ' +
    JSON.stringify({ choices: [], usage }) +
    '\n\ndata: [DONE]\n\n'
  globalThis.fetch = async (url) => {
    if (url.includes('groq')) throw new DOMException('timeout', 'TimeoutError')
    const bytes = new TextEncoder().encode(source)
    return new Response(
      new ReadableStream({
        start(c) {
          for (const b of bytes) c.enqueue(Uint8Array.of(b))
          c.close()
        }
      })
    )
  }
  const t = next(),
    out = []
  await invoke(t, true, async (chunk) => out.push(chunk))
  assert.equal(t.detail.attempts[0].status, 504)
  assert.equal(t.tokens, 49)
  assert.equal(out.length, 2)
  assert.deepEqual(out[1].usage, usage)
  assert.equal(t.provider, 'gemini')
})
test('after any emitted delta a broken stream cannot replay through another provider', async () => {
  let count = 0
  globalThis.fetch = async () => {
    count++
    return new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')
  }
  const t = next()
  await assert.rejects(
    invoke(t, true, async () => {
      t.started = true
    }),
    /stream_interrupted/
  )
  assert.equal(count, 1)
  assert.equal(t.detail.attempts[0].estimated, true)
  assert.ok(t.cost > 0)
})
test('a terminal marker without a finish reason cannot commit a truncated stream', async () => {
  globalThis.fetch = async () =>
    new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\ndata: [DONE]\n\n')
  const t = next()
  await assert.rejects(
    invoke(t, true, async () => {
      t.started = true
    }),
    /stream_interrupted/
  )
  assert.equal(t.detail.attempts.length, 1)
  assert.ok(t.cost > 0)
})
test('an empty stream retries before sending any bytes', async () => {
  let count = 0
  globalThis.fetch = async () =>
    new Response(
      ++count === 1
        ? 'data: [DONE]\n\n'
        : 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
    )
  const t = next()
  const result = await invoke(t, true)
  assert.equal(result.finish, 'stop')
  assert.deepEqual(
    t.detail.attempts.map((a) => a.status),
    [502, 200]
  )
})
test('partial upstream usage is reconciled before pricing and charging', async () => {
  for (const counts of [
    { prompt_tokens: 45, total_tokens: 49 },
    { completion_tokens: 4, total_tokens: 49 },
    { prompt_tokens: 45, completion_tokens: 4 }
  ]) {
    globalThis.fetch = async () => Response.json({ ...(await ok().json()), usage: counts })
    const t = next()
    const result = await invoke(t)
    assert.deepEqual(result.usage, usage)
    assert.equal(t.tokens, 49)
    assert.ok(Number.isFinite(t.cost) && t.cost > 0)
  }
})
test('PII examples with common separators', () => {
  for (const sample of [
    'person+label@tomato.in',
    '+91 98765-43210',
    '987-654-3210',
    'ABCDE1234F',
    '१२३४ ५६७८ ९०१२'
  ])
    assert.match(redact(sample), /^\[\w+\]$/)
})

test('honor upstream Retry-After, preserve evaluation pin and skip cooldown traffic', async () => {
  let count = 0
  globalThis.fetch = async (url) => {
    count++
    if (url.includes('groq')) return new Response('', { status: 429, headers: { 'retry-after': '35' } })
    return ok()
  }
  const restricted = next()
  restricted.detail.pinOnly = true
  await assert.rejects(invoke(restricted), (e) => e.status === 503)
  assert.equal(count, 1)
  assert.equal(restricted.detail.attempts[0].retryMs, 35000)
  assert.ok(circuits.groq.until > Date.now() + 30000)
  const regular = next()
  await invoke(regular)
  assert.equal(regular.provider, 'gemini')
  assert.equal(count, 2)
})
