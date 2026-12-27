import { cacheStatus } from './hot-cache.js'
import { beginTrace, acknowledge, acquire, release, capacity, limit, workerId } from './capacity.js'
import express from 'express'
import http from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import Ajv from 'ajv'
import formats from 'ajv-formats'
import { one, run, transaction, check, hash, errors, createTeam, render } from './db.js'
import { enforce, lookup, loadEncoder, clean } from './privacy.js'
import { route, complete, providers, price, circuits } from './providers.js'
const app = express()
app.disable('x-powered-by')
const demo = process.env.SIMULATE === 'true'
const enabled = process.env.ENABLE_EVAL === 'true'
const auth = (req) =>
  one(
    'SELECT teams.*,keys.hash FROM teams JOIN keys ON team=teams.id WHERE hash=? AND active=1',
    hash(req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1] || '')
  )
app.get('/health', (_, res) =>
  res.json({
    status: 'ok',
    mode: demo ? 'simulation' : 'live',
    embeddings: process.env.EMBED_PATH ? 'MiniLM-L6-v2' : 'sparse',
    providers: providers.map((p) => p.name)
  })
)
app.get('/v1/models', (req, res) => {
  check(auth(req), 'invalid_api_key', 401)
  res.json({
    object: 'list',
    data: providers.map((p) => ({ id: p.model, object: 'model', created: 0, owned_by: p.name }))
  })
})
if (enabled) {
  app.get('/api/eval/providers', (_, res) => res.json({ providers: providers.map((p) => p.name) }))
  app.post('/api/eval/team', express.json({ limit: '8kb' }), async (req, res) => {
    await limit('eval:' + req.ip, 30)
    if (!demo) await limit('eval:global', Number(process.env.MAX_TEAMS_PER_MINUTE || 60))
    const { rpm = 60, budget_inr = 5, blocked_topics = [] } = req.body || {}
    check(budget_inr <= 25 && rpm <= 300, 'eval_cap')
    const { api_key } = transaction(() => createTeam({ rpm, budget_inr, blocked_topics }))
    res.json({ api_key })
  })
}
function reserve(team, t, body, rounds) {
  const bytes = Buffer.byteLength(JSON.stringify(body)) + 64
  // A schema is repeated as instruction text. The repair also includes a
  // previous completion. Reserve both before accepting the first request.
  const input =
    rounds === 2
      ? bytes + Buffer.byteLength(JSON.stringify(body.response_format)) + body.max_tokens * 4 + 128
      : bytes
  const output = body.max_tokens
  const money = Math.max(...providers.map((p) => price(p, input, output))) * rounds
  transaction(() => {
    const row = one('SELECT budget-spent AS funds,tokens-used AS capacity FROM teams WHERE id=?', team.id)
    if (!demo) {
      const usage = one('SELECT sum(spent) AS spent FROM teams').spent
      const pending = one('SELECT coalesce(sum(money),0) AS pending FROM holds').pending
      check(
        usage + pending + money <= Number(process.env.GLOBAL_BUDGET_INR || 500),
        'platform_budget_exceeded',
        429
      )
    }
    const held = one(
      'SELECT coalesce(sum(money),0) AS money,coalesce(sum(tokens),0) AS tokens FROM holds WHERE team=?',
      team.id
    )
    check(row.funds > 0 && row.funds >= money + held.money, 'budget_exceeded', 429)
    check(row.capacity >= rounds * (input + output) + held.tokens, 'token_budget_exceeded', 429)
    run('INSERT INTO holds VALUES(?,?,?,?,?)', t.id, team.id, money, rounds * (input + output), Date.now())
  })
}
function settle(t) {
  transaction(() => {
    run('DELETE FROM holds WHERE id=?', t.id)
    run('UPDATE teams SET spent=spent+?,used=used+? WHERE id=?', t.cost, t.tokens, t.team)
  })
}
function schemaFor(body) {
  const schema = body.response_format?.json_schema?.schema
  if (body.response_format?.type !== 'json_schema') return
  check(schema && typeof schema === 'object' && JSON.stringify(schema).length <= 8000, 'invalid_schema')
  // Public schemas are limited to bounded, local structure checks.
  const inspect = (v, depth = 0) => {
    check(depth <= 15, 'schema_too_deep')
    if (v && typeof v === 'object')
      for (const [k, child] of Object.entries(v)) {
        check(
          !['$ref', '$dynamicRef', 'pattern', 'patternProperties'].includes(k),
          'unsupported_schema_keyword'
        )
        inspect(child, depth + 1)
      }
  }
  inspect(schema)
  try {
    return formats(new Ajv({ strict: false, validateFormats: true })).compile(schema)
  } catch {
    check(false, 'invalid_schema')
  }
}
function valid(validate, message) {
  try {
    return validate(JSON.parse(message.content))
  } catch {
    return false
  }
}
function sendHeaders(res) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no'
  })
}
async function sse(res, part) {
  if (res.destroyed) throw Error('closed')
  if (!res.write('data: ' + (typeof part === 'string' ? part : JSON.stringify(part)) + '\n\n'))
    await once(res, 'drain', { signal: AbortSignal.timeout(5000) })
}
function adapt(req) {
  const b = req.body
  check(
    b &&
      typeof b.model === 'string' &&
      b.model.length <= 150 &&
      Array.isArray(b.messages) &&
      b.messages.length > 0 &&
      b.messages.length <= 80
  )
  for (const m of b.messages)
    check(
      m &&
        ['system', 'assistant', 'developer', 'user', 'tool'].includes(m.role) &&
        (typeof m.content === 'string' ||
          m.tool_calls ||
          (Array.isArray(m.content) &&
            m.content.every((x) => x?.type === 'text' && typeof x.text === 'string')))
    )
  check(b.n === undefined || b.n === 1, 'only_one_choice')
  check(b.stream == null || typeof b.stream === 'boolean')
  const body = {
    model: b.model,
    // Treat text parts as one message before topic checks, redaction and routing.
    messages: b.messages.map((m) =>
      Array.isArray(m.content) ? { ...m, content: m.content.map((part) => part.text).join('') } : m
    ),
    max_tokens: b.max_completion_tokens ?? b.max_tokens ?? 512,
    stream: b.stream || false
  }
  check(
    Number.isInteger(body.max_tokens) && body.max_tokens > 0 && body.max_tokens <= 8192,
    'invalid_max_tokens'
  )
  for (const key of [
    'tools',
    'tool_choice',
    'response_format',
    'temperature',
    'top_p',
    'stream_options',
    'stop',
    'seed',
    'parallel_tool_calls',
    'frequency_penalty',
    'presence_penalty'
  ])
    if (b[key] != null) body[key] = b[key]
  if (b.tools != null)
    check(
      Array.isArray(b.tools) &&
        b.tools.length <= 32 &&
        b.tools.every((x) => x?.type === 'function' && typeof x.function?.name === 'string')
    )
  if (body.tools?.length === 0) delete body.tools
  return body
}
app.post('/v1/chat/completions', express.json({ limit: '96kb' }), async (req, res, next) => {
  if (!beginTrace()) {
    res.set('Retry-After', '1')
    return next(Object.assign(new Error('trace_backlog'), { status: 503, code: 'trace_backlog' }))
  }
  const t = {
    id: randomUUID(),
    ts: Date.now(),
    status: 500,
    team: null,
    provider: null,
    model: null,
    tokens: 0,
    cost: 0,
    hit: false,
    fallback: false,
    detail: { attempts: [], worker: workerId }
  }
  const start = performance.now()
  const controller = new AbortController()
  res.on('close', () => {
    if (!res.writableEnded) controller.abort()
  })
  res.set({ 'X-Request-Id': t.id, 'X-Relay-Worker': String(workerId) })
  let held = false
  let admitted = false
  const elapsed = () => Math.round((performance.now() - start) * 10) / 10
  try {
    let team = auth(req)
    check(team, 'invalid_api_key', 401)
    t.team = team.id
    const grant = await acquire(team, t.id, controller.signal)
    admitted = true
    if (grant.queued) {
      t.detail.queueMs = grant.waitMs
      res.set('X-Relay-Queue-Ms', String(grant.waitMs))
      // A key may be revoked or a policy edited during a wait.
      team = auth(req)
      check(team && team.id === t.team, 'invalid_api_key', 401)
    }
    controller.signal.throwIfAborted()
    res.set('X-RateLimit-Remaining-Requests', String(grant.remaining))
    check(team.spent < team.budget, 'budget_exceeded', 429)
    check(team.used < team.tokens, 'token_budget_exceeded', 429)
    t.detail.admittedMs = elapsed()
    const original = adapt(req)
    if (team.name.startsWith('Eval ')) check(original.max_tokens <= 2048, 'eval_completion_cap')
    const prompt = req.body.tomato_prompt
    if (prompt) {
      const p = render(prompt.name, prompt.version, prompt.variables)
      original.messages.unshift({ role: 'system', content: p.body })
      t.detail.prompt = p.name + '@' + p.version
    }
    const { safe: body, pii } = enforce(original, team)
    t.detail.redacted = pii
    t.detail.stream = body.stream
    t.detail.toolCount = body.tools?.length || 0
    t.detail.guardedSchema = !!body.response_format?.json_schema
    t.detail.guardedMs = elapsed()
    const order = route(body, team, req, t)
    t.detail.route = order.map((p) => p.name)
    // Enforce a deployment-wide ceiling even across independently minted keys.
    if (!demo) await limit('global', Number(process.env.GLOBAL_RPM || 300))
    const chaos = enabled && req.get('X-Tomato-Chaos')?.match(/^fail-provider=([\w-]+)$/)?.[1]
    if (!chaos && req.get('X-Tomato-Pin') === 'strict') {
      check(
        providers.some((p) => body.model === p.name || body.model === p.model),
        'explicit_model_required'
      )
      t.detail.pinOnly = true
    }
    if (chaos) t.detail.chaos = providers.find((p) => p.name === chaos)?.name
    const validate = schemaFor(body)
    const cache = await lookup(
      body,
      team,
      order[0].name,
      pii ||
        chaos ||
        t.detail.pinOnly ||
        team.ab ||
        req.get('X-Tomato-Cache') === 'bypass' ||
        req.get('X-Relay-Job')
    )
    t.detail.cacheLayer = cache.layer || 'bypass'
    res.set('X-Relay-Cache-Layer', t.detail.cacheLayer)
    t.detail.similarity = cache.score
    t.detail.cacheMs = elapsed()
    t.hit = !!cache.answer
    res.set('X-Tomato-Cache', t.hit ? 'HIT' : 'MISS')
    if (body.stream) sendHeaders(res)
    async function emit(part) {
      if (!t.started) {
        res.set({ 'X-Tomato-Provider': t.provider, 'X-Tomato-Fallback': String(t.fallback) })
        t.detail.ttft = Math.round(performance.now() - start)
        t.started = true
      }
      await sse(res, part)
    }
    let result = cache.answer
    if (result) {
      t.provider = result.provider
      t.model = result.model
      result.usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    } else {
      // Re-read the team in the transaction after the asynchronous embedding.
      reserve(team, t, body, validate ? 2 : 1)
      held = true
      const upstream = { ...body }
      // A fixed demo-only delay lets a browser reproduce simultaneous slow streams.
      if (demo && req.get('X-Relay-Drill') === 'capacity' && team.name.startsWith('Eval ')) {
        upstream.fixtureDelay = 700
        t.detail.drill = 'capacity'
      }
      if (validate) {
        upstream.stream = false
        delete upstream.stream_options
        upstream.messages = [
          ...body.messages,
          {
            role: 'user',
            content:
              'Return only valid JSON matching this schema: ' +
              JSON.stringify(body.response_format.json_schema.schema)
          }
        ]
      }
      const call = () => complete(order, upstream, t, chaos, emit, controller.signal)
      result = await call()
      if (validate && !valid(validate, result.message)) {
        t.detail.repaired = true
        upstream.messages.push(
          { role: 'assistant', content: clean(result.message.content || '') },
          { role: 'user', content: 'Repair the previous JSON to match the schema exactly. Return JSON only.' }
        )
        const previous = result.usage
        result = await call()
        for (const k of ['prompt_tokens', 'completion_tokens', 'total_tokens']) result.usage[k] += previous[k]
        check(valid(validate, result.message), 'schema_validation_failed', 422)
      }
      result.provider = t.provider
      result.model = t.model
      if (!t.fallback && !body.stream) await cache.save?.(result)
      if (
        team.shadow &&
        !req.get('X-Relay-Job') &&
        !pii &&
        !chaos &&
        !body.stream &&
        !body.tools &&
        !validate &&
        body.messages.length === 1
      ) {
        const candidate = providers.find((p) => p.name !== t.provider)
        run(
          "INSERT INTO jobs VALUES(?, 'shadow', ?, 'queued',NULL,?)",
          t.id,
          JSON.stringify({
            team: team.id,
            body: { ...body, model: candidate.model },
            original: hash(result.message.content || ''),
            primary: t.provider,
            cost: t.cost,
            ms: Math.round(performance.now() - start)
          }),
          t.ts
        )
      }
    }
    if (held) {
      settle(t)
      held = false
    }
    t.detail.settledMs = elapsed()
    const meta = { id: 'chatcmpl-' + t.id, created: Math.floor(t.ts / 1000), model: t.model }
    if (body.stream) {
      if (!t.started) {
        meta.object = 'chat.completion.chunk'
        await emit({ ...meta, choices: [{ index: 0, delta: result.message, finish_reason: null }] })
        await emit({ ...meta, choices: [{ index: 0, delta: {}, finish_reason: result.finish }] })
        if (body.stream_options?.include_usage) await emit({ ...meta, choices: [], usage: result.usage })
      }
      await sse(res, '[DONE]')
      res.end()
    } else {
      res.set({
        'X-Tomato-Provider': t.provider,
        'X-Tomato-Fallback': String(t.fallback),
        'X-Tomato-Cost-Inr': String(t.cost)
      })
      res.json({
        ...meta,
        object: 'chat.completion',
        choices: [{ message: result.message, index: 0, finish_reason: result.finish, logprobs: null }],
        usage: result.usage
      })
    }
    t.status = 200
  } catch (e) {
    t.status = e.status || 500
    t.detail.error = e.status ? e.code : 'internal'
    if (t.status === 429) res.set('Retry-After', '60')
    if (['gateway_busy', 'team_concurrency_exceeded', 'queue_timeout'].includes(e.code))
      res.set('Retry-After', '1')
    if (t.status === 503 && t.detail.pinOnly) {
      const c = circuits[t.detail.route[0]]
      if (c?.until > Date.now()) res.set('Retry-After', String(Math.ceil((c.until - Date.now()) / 1000)))
    }
    if (res.headersSent) {
      if (!res.destroyed) res.end('data: {"error":{"message":"stream_interrupted"}}\n\n')
    } else {
      res.removeHeader('Content-Type')
      next(e)
    }
  } finally {
    if (admitted) release(t.id)
    if (held) settle(t)
    t.ms = Math.round((performance.now() - start) * 10) / 10
    process.send?.(t)
  }
})
app.get('/api/circuits', (req, res) =>
  res.json(
    Object.fromEntries(
      providers.map((p) => [p.name, { ...circuits[p.name], latency: Math.round(p.latency), model: p.model }])
    )
  )
)
app.use(async (req, res) => {
  if (req.path === '/api/refund') await limit('agent:' + req.ip, 30)
  const port =
    req.path === '/api/refund'
      ? Number(process.env.AGENT_PORT || 7303)
      : Number(process.env.CONTROL_PORT || 7301)
  const proxied = http.request(
    { hostname: '127.0.0.1', port, path: req.originalUrl, method: req.method, headers: req.headers },
    (r) => {
      res.writeHead(r.statusCode, r.headers)
      r.pipe(res)
    }
  )
  proxied.on('error', () => res.status(503).end())
  req.pipe(proxied)
})
app.use(errors)
await loadEncoder()
const server = app.listen(Number(process.env.PORT || 8080), process.env.BIND, () =>
  console.log(
    'Tomato Relay · http://localhost:' + (process.env.PORT || 8080) + ' · ' + (demo ? 'simulation' : 'live')
  )
)

let draining = false
let closed = false
function finishDrain() {
  // An aborted connection can close before its provider call has settled.
  if (closed && capacity().outstanding === 0) process.send({ drained: true })
}
function report() {
  if (process.connected) process.send({ capacity: { ...capacity(), cache: cacheStatus() } })
}
setInterval(report, 1000).unref()
process.on('message', (message) => {
  if (message.committed) {
    acknowledge(message.committed)
    finishDrain()
  }
  if (message.drain && !draining) {
    draining = true
    server.close(() => {
      closed = true
      finishDrain()
    })
  }
})
