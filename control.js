import express from 'express'
import { randomUUID } from 'node:crypto'
import {
  origin,
  one,
  all,
  run,
  transaction,
  check,
  config,
  createTeam,
  issue,
  errors,
  protect,
  render
} from './db.js'
import { clean } from './privacy.js'
const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '96kb' }))
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"
  })
  next()
})
app.use(express.static('public', { maxAge: 0 }))
app.get('/icons.js', (_, res) => res.sendFile('lucide/dist/umd/lucide.min.js', { root: 'node_modules' }))
app.get('/inter.woff2', (_, res) =>
  res.sendFile('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', { root: 'node_modules' })
)
const demo = process.env.SIMULATE === 'true'
const isAdmin = (req) => req.get('authorization') === 'Bearer ' + process.env.ADMIN_TOKEN
const percent = (n, d) => (d ? (n * 100) / d : 0)
function metrics(rows) {
  const lat = rows.map((r) => r.ms).sort((a, b) => a - b)
  const p = (n) => lat[Math.max(0, Math.ceil(n * lat.length) - 1)] || 0
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0)
  return {
    requests: rows.length,
    p50: p(0.5),
    p95: p(0.95),
    spend: sum('cost'),
    tokens: sum('tokens'),
    errors: percent(rows.filter((r) => r.status >= 400).length, rows.length),
    hits: percent(sum('hit'), rows.length),
    fallbacks: sum('fallback')
  }
}
function groups(rows, field) {
  return Object.entries(Object.groupBy(rows, (r) => r[field]))
    .map(([name, part]) => ({ name, ...metrics(part) }))
    .sort((a, b) => b.spend - a.spend)
}
function yesterday() {
  const now = Date.now() + 19800000
  const end = now - (now % 86400000) - 19800000
  return all(
    'SELECT name, sum(cost) AS inr FROM traces JOIN teams ON teams.id=team WHERE ts>=? AND ts<? GROUP BY team ORDER BY inr DESC',
    end - 86400000,
    end
  )
}
// One local simulation at a time. Browsers otherwise serialize a burst through
// their per-origin connection pool. The token and prompts stay on loopback.
let testingCapacity = false
if (demo)
  app.post('/api/admin/drill', protect, async (req, res) => {
    check(!testingCapacity, 'drill_running', 409)
    const teams = transaction(() => Array.from({ length: 3 }, () => createTeam({ rpm: 60, ttl: 0 })))
    testingCapacity = true
    res.set({
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no'
    })
    const signal = AbortSignal.timeout(20000)
    const cancel = new AbortController()
    res.on('close', () => cancel.abort())
    const combined = AbortSignal.any([signal, cancel.signal])
    async function stream(i) {
      const start = performance.now()
      const row = { i, ok: false }
      try {
        const upstream = await fetch(origin + '/v1/chat/completions', {
          method: 'POST',
          signal: combined,
          redirect: 'error',
          headers: {
            Authorization: 'Bearer ' + teams[i % 3].api_key,
            'Content-Type': 'application/json',
            'X-Relay-Drill': 'capacity'
          },
          body: JSON.stringify({
            model: 'auto',
            stream: true,
            stream_options: { include_usage: true },
            messages: [{ role: 'user', content: 'Support check ' + i }],
            max_tokens: 64
          })
        })
        const body = await upstream.text()
        row.ok = upstream.ok && body.includes('data: [DONE]') && body.includes('completion_tokens')
        row.worker = upstream.headers.get('x-relay-worker')
        row.wait = Number(upstream.headers.get('x-relay-queue-ms') || 0)
        row.queued = upstream.headers.has('x-relay-queue-ms')
      } catch {
        row.ok = false
      }
      row.ms = Math.round(performance.now() - start)
      if (!res.destroyed) res.write(JSON.stringify(row) + String.fromCharCode(10))
    }
    try {
      await Promise.all(Array.from({ length: 144 }, (_, i) => stream(i)))
    } finally {
      testingCapacity = false
      transaction(() => {
        for (const t of teams) run('DELETE FROM keys WHERE team=?', t.id)
      })
      res.end()
    }
  })
app.get('/api/admin/capacity', protect, (_, res) => {
  res.set('Cache-Control', 'no-store')
  res.json(capacity || { pool: [] })
})
let capacity
process.on('message', (message) => {
  if (message.capacity) capacity = message.capacity
})

// Only three numeric time ranges are accepted. Never cache bearer-specific data.
const summaries = new Map()
function summarize(span, asOf) {
  const cached = summaries.get(span)
  if (cached && asOf - cached.asOf < 1000) return cached
  const since = asOf - span
  const rows = all(
    "SELECT ts,team,status,provider,ms,cost,tokens,hit,fallback,json_extract(detail,'$.arm') AS arm,json_extract(detail,'$.attempts') AS attempts,json_extract(detail,'$.chaos') AS chaos FROM traces WHERE ts>=? ORDER BY ts DESC LIMIT 50000",
    since
  )
  const buckets = Array.from({ length: 48 }, (_, i) => ({
    ts: since + (span * i) / 48,
    count: 0,
    failed: 0,
    spend: 0,
    ms: 0,
    hits: 0,
    gemini: 0,
    groq: 0,
    geminiErrors: 0,
    groqErrors: 0
  }))
  // Separate attempt health from end-user availability. A 200 after a
  // fallback is a recovered user and also a failed primary request.
  const upstream = []
  const drills = { requests: 0, recovered: 0, totalMs: 0, failures: 0 }
  for (const r of rows) {
    const slot = buckets[Math.min(47, Math.floor(((r.ts - since) * 48) / span))]
    slot.count++
    slot.spend += r.cost
    slot.ms += r.ms
    slot.hits += r.hit
    if (r.chaos) {
      drills.requests++
      if (r.fallback && r.status === 200) {
        drills.recovered++
        drills.totalMs += r.ms
      }
    }
    if (r.status >= 400) slot.failed++
    for (const attempt of JSON.parse(r.attempts || '[]')) {
      const provider = attempt.provider
      if (!['groq', 'gemini'].includes(provider) || !attempt.status) continue
      if (provider === r.chaos) {
        drills.failures++
        continue
      }
      slot[provider]++
      if (attempt.status >= 400) slot[provider + 'Errors']++
      upstream.push({
        provider,
        status: attempt.status,
        ms: attempt.ms || 0,
        hit: 0,
        fallback: 0,
        tokens: 0,
        cost: 0
      })
    }
  }
  const summary = {
    asOf,
    metrics: metrics(rows),
    attemptsByProvider: groups(upstream, 'provider'),
    drills,
    buckets,
    teamMetrics: groups(rows, 'team'),
    arms: groups(
      rows.filter((r) => r.arm),
      'arm'
    ),
    byProvider: groups(
      rows.filter((r) => r.provider),
      'provider'
    )
  }
  summaries.set(span, summary)
  return summary
}
app.get('/api/snapshot', (req, res) => {
  const admin = isAdmin(req)
  const span =
    new Map([
      ['1h', 3600000],
      ['7d', 604800000]
    ]).get(req.query.range) || 86400000
  const now = Date.now()
  const since = now - span
  const { teamMetrics, ...summary } = summarize(span, now)
  const teams = all("SELECT * FROM teams WHERE name NOT LIKE 'Eval %' ORDER BY id LIMIT 100")
  const names = Object.fromEntries(teams.map((t) => [t.id, t.name]))
  const byTeam = teamMetrics.map((t) => ({
    ...t,
    name: names[t.name] || 'Eval ' + (t.name === 'null' ? '· anonymous' : t.name)
  }))
  const traces = all('SELECT * FROM traces WHERE ts>=? ORDER BY ts DESC LIMIT 100', since).map((t) => ({
    ...t,
    name: names[t.team] || 'Evaluation',
    detail: JSON.parse(t.detail)
  }))
  const jobs = all('SELECT id,kind,state,result,ts FROM jobs ORDER BY ts DESC LIMIT 100').map((j) => ({
    ...j,
    result: JSON.parse(j.result)
  }))
  res.json({
    admin,
    demo,
    enabled: process.env.ENABLE_EVAL === 'true',
    ...summary,
    capacity: admin ? capacity : undefined,
    byTeam,
    traces,
    teams: admin
      ? teams
      : teams.map(({ id, name, policy, spent, budget }) => ({ id, name, policy, spent, budget })),
    jobs,
    prompts: all('SELECT * FROM prompts ORDER BY name,version DESC'),
    datasets: all('SELECT * FROM datasets').map((d) => ({ ...d, cases: JSON.parse(d.cases) })),
    keys: admin
      ? all(
          "SELECT prefix,team,active FROM keys WHERE team IN (SELECT id FROM teams WHERE name NOT LIKE 'Eval %') AND prefix<>?",
          process.env.SERVICE_TOKEN.slice(0, 10)
        )
      : [],
    audit: all('SELECT * FROM audit ORDER BY ts DESC LIMIT 30'),
    orders: all('SELECT * FROM orders'),
    yesterday: yesterday()
  })
})
// Match the public trace view, but allow late receipts after a busy period.
app.post('/api/receipts', (req, res) => {
  const ids = req.body?.ids
  check(
    Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= 8 &&
      ids.every((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id)),
    'invalid_trace_ids'
  )
  const traces = ids
    .map((id) =>
      one('SELECT id,model,provider,status,ms,tokens,cost,hit,fallback,detail FROM traces WHERE id=?', id)
    )
    .filter(Boolean)
  res.json({ traces: traces.map((r) => ({ ...r, name: 'Routing lab', detail: JSON.parse(r.detail) })) })
})
app.post('/api/redact', (req, res) => {
  check(typeof req.body?.text === 'string' && req.body.text.length <= 4096)
  res.json({ text: clean(req.body.text) })
})
app.post('/api/reference-eval', (req, res) => {
  check(process.env.ENABLE_EVAL === 'true', 'disabled', 404)
  const job = transaction(() => {
    const existing = one(
      "SELECT id FROM jobs WHERE kind='eval' AND ts>? ORDER BY ts DESC LIMIT 1",
      Date.now() - 300000
    )
    if (existing) return existing.id
    const id = randomUUID()
    const cases = JSON.parse(one("SELECT cases FROM datasets WHERE name='support'").cases)
    run(
      "INSERT INTO jobs VALUES(?,'eval',?,'queued',NULL,?)",
      id,
      JSON.stringify({ name: 'refund-intent', versions: [1, 2], cases, team: 1 }),
      Date.now()
    )
    return id
  })
  res.json({ job })
})
app.post('/api/admin/:action', protect, (req, res) => {
  const b = clean(req.body)
  const action = req.params.action
  const id = Number(b.id)
  const result = transaction(() => {
    run(
      'INSERT INTO audit VALUES(?,?,?)',
      Date.now(),
      action,
      String(b.name || b.id || b.prefix || '').slice(0, 60)
    )
    switch (action) {
      case 'team':
        return createTeam(b)
      case 'policy': {
        const team = one('SELECT * FROM teams WHERE id=?', id)
        check(team)
        run(
          'UPDATE teams SET budget=?,tokens=?,rpm=?,topics=?,policy=?,threshold=?,ttl=?,ab=?,shadow=? WHERE id=?',
          ...config({
            budget_inr: team.budget,
            token_budget: team.tokens,
            rpm: team.rpm,
            blocked_topics: JSON.parse(team.topics),
            policy: team.policy,
            threshold: team.threshold,
            ttl: team.ttl,
            ab: team.ab,
            shadow: team.shadow,
            ...b
          }),
          id
        )
        break
      }
      case 'key':
        check(one('SELECT id FROM teams WHERE id=?', id))
        return { api_key: issue(id) }
      case 'revoke':
        check(b.prefix !== process.env.SERVICE_TOKEN.slice(0, 10))
        run('UPDATE keys SET active=0 WHERE prefix=? AND team=?', b.prefix, id)
        break
      case 'prompt': {
        check(
          /^[a-z][\w-]{0,48}$/.test(b.name) &&
            typeof b.body === 'string' &&
            b.body.length > 0 &&
            b.body.length <= 4000
        )
        const version = one('SELECT coalesce(max(version),0)+1 AS v FROM prompts WHERE name=?', b.name).v
        run('INSERT INTO prompts VALUES(?,?,?,?)', b.name, version, b.body, +(version === 1))
        return { version }
      }
      case 'promote':
        check(one('SELECT version FROM prompts WHERE name=? AND version=?', b.name, b.version))
        run('UPDATE prompts SET live=(version=?) WHERE name=?', b.version, b.name)
        break
      case 'dataset':
        check(
          /^[a-z][\w-]{0,48}$/.test(b.name) &&
            Array.isArray(b.cases) &&
            b.cases.length &&
            b.cases.length <= 50 &&
            b.cases.every((c) => typeof c.message === 'string' && typeof c.expected === 'string')
        )
        run('INSERT INTO datasets VALUES(?,?)', b.name, JSON.stringify(b.cases))
        break
      case 'run': {
        const dataset = one('SELECT * FROM datasets WHERE name=?', b.dataset)
        check(dataset && b.a !== b.b)
        const cases = JSON.parse(dataset.cases)
        for (const v of [b.a, b.b]) render(b.name, v, cases[0])
        const job = randomUUID()
        run(
          "INSERT INTO jobs VALUES(?,'eval',?,'queued',NULL,?)",
          job,
          JSON.stringify({ name: b.name, versions: [b.a, b.b], cases, team: 1 }),
          Date.now()
        )
        return { job }
      }
      default:
        check(false)
    }
    return { ok: true }
  })
  res.json(result)
})
app.post('/mcp', protect, (req, res) => {
  if (req.get('origin')) check(new URL(req.get('origin')).host === req.get('host'), 'invalid_origin', 403)
  const { id, method, params } = req.body
  if (id == null) return res.status(202).end()
  const reply = (result) => res.json({ jsonrpc: '2.0', id, result })
  const tools = [
    {
      name: 'top_spend_yesterday',
      description: 'Rank teams by gateway spend in INR yesterday in Asia/Kolkata.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false }
    },
    {
      name: 'recent_failures',
      description: 'List the last ten gateway errors without message bodies.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false }
    }
  ]
  if (method === 'initialize')
    return reply({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'tomato-relay', version: '1.0.0' },
      capabilities: { tools: {} }
    })
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools })
  if (method === 'tools/call' && tools.some((t) => t.name === params?.name)) {
    const data =
      params.name === tools[0].name
        ? yesterday()
        : all('SELECT id,ts,status,team FROM traces WHERE status>=400 ORDER BY ts DESC LIMIT 10')
    return reply({ content: [{ type: 'text', text: JSON.stringify(data) }] })
  }
  res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method or tool' } })
})
app.get('/mcp', (_, res) => res.sendStatus(405))
app.use(errors)
app.listen(Number(process.env.CONTROL_PORT || 7301), '127.0.0.1')
