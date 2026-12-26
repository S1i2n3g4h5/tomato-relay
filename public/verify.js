import { api, badge, btn, esc, get, panel, pre, table } from './app.js'
const cases = [
  ['Authentication', 'Missing bearer token returns 401'],
  ['Topic policy', 'A blocked topic returns 403 before routing'],
  ['Rupee budget', 'Zero funds return 429'],
  ['Rate limit', 'Second request on a one-RPM key returns 429'],
  ['Semantic cache', 'Two phrasings of the same policy yield a hit'],
  ['Team isolation', 'A second team misses the first team’s entry'],
  ['Guardrails', 'English and Hindi PII are scrubbed'],
  ['Groq outage', 'The alternate provider finishes an SSE stream'],
  ['Gemini outage', 'Groq completes the request'],
  ['Tool use', 'The model requests a structured order lookup'],
  ['Trace delivery', 'A fallback trace arrives with attempts and usage']
]
let state = [],
  running = false,
  mode
function rows() {
  return table(
    ['Check', 'Pass condition', 'Status', 'Observed result', 'Duration'],
    cases.map(([name, condition], i) => {
      const r = state[i]
      return [
        name,
        condition,
        badge(
          r?.state || 'Pending',
          r?.state === 'Pass' ? '' : r?.state === 'Fail' ? 'bad' : r?.state === 'Running' ? 'warn' : 'pale'
        ),
        esc(r?.detail || '—'),
        r?.ms ? r.ms + ' ms' : '—'
      ]
    })
  )
}
export function verification(d) {
  return [
    'Run contract checks against this deployment with isolated evaluation teams.',
    panel(
      'Gateway checks',
      '<div id="checks">' + rows() + '</div>',
      badge(d.demo ? 'Simulated providers' : 'Live providers', d.demo ? 'warn' : '')
    ) +
      '<br>' +
      panel(
        'Evidence',
        '<div class="pad stack" id="evidence">' +
          (state.length
            ? pre(report())
            : 'Each test records its observed outcome. Running the suite uses provider quota and creates four evaluation keys.') +
          '</div>'
      ),
    d.enabled
      ? btn('verify', running ? 'Running…' : 'Run checks', 'play', 'primary')
      : badge('Enable ENABLE_EVAL to run', 'warn')
  ]
}
function report() {
  return {
    mode,
    host: location.host,
    passed: state.filter((r) => r?.state === 'Pass').length,
    total: cases.length,
    checks: state
  }
}
function expect(ok, detail) {
  if (!ok) throw Error(detail)
  return detail
}
export async function verify() {
  if (running) return
  running = true
  state = []
  mode = get().demo ? 'simulation' : 'live'
  const paint = () => {
    const list = document.querySelector('#checks')
    if (!list) return
    list.innerHTML = rows()
    document.querySelector('#evidence').innerHTML = pre(report())
  }
  async function step(i, fn) {
    const start = performance.now()
    const r = (state[i] = { name: cases[i][0], state: 'Running', time: new Date().toISOString() })
    paint()
    try {
      r.detail = await fn(r)
      r.state = 'Pass'
    } catch (e) {
      r.detail = e.message
      r.state = 'Fail'
    }
    r.ms = Math.round(performance.now() - start)
    paint()
  }
  async function send(r, key, text, body = {}, headers = {}) {
    const response = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, ...headers },
      body: JSON.stringify({
        model: 'auto',
        messages: [{ role: 'user', content: text }],
        max_tokens: 100,
        temperature: 0,
        ...body
      }),
      signal: AbortSignal.timeout(95000)
    })
    r.trace = response.headers.get('x-request-id')
    const value = await response.text()
    const data = value.startsWith('{') ? JSON.parse(value) : null
    r.provider = response.headers.get('x-tomato-provider')
    r.status = response.status
    r.cache = response.headers.get('x-tomato-cache')
    r.fallback = response.headers.get('x-tomato-fallback')
    return { value, data }
  }
  const issue = async (config) => (await api('/api/eval/team', config, '')).api_key
  try {
    const key = await issue({ blocked_topics: ['gambling'] })
    const other = await issue({})
    const question = 'What is the refund policy? Answer in one short sentence.'
    await step(0, async (r) => {
      await send(r, '', 'Hello')
      return expect(r.status === 401, 'HTTP ' + r.status)
    })
    await step(1, async (r) => {
      const { data } = await send(r, key, 'Discuss gambling')
      return expect(r.status === 403, data?.error?.message || r.status)
    })
    await step(2, async (r) => {
      const { data } = await send(r, await issue({ budget_inr: 0 }), 'Hello')
      return expect(r.status === 429, data?.error?.message || r.status)
    })
    await step(3, async (r) => {
      const limited = await issue({ rpm: 1 })
      await send(r, limited, 'Say hello')
      const first = r.status
      await send(r, limited, 'Say hello')
      return expect(first === 200 && r.status === 429, first + ' → ' + r.status)
    })
    await step(4, async (r) => {
      await send(r, key, question)
      const miss = r.cache
      await send(r, key, 'Explain the refund policy. Answer in one short sentence.')
      return expect(miss === 'MISS' && r.cache === 'HIT', miss + ' → ' + r.cache)
    })
    await step(5, async (r) => {
      await send(r, other, question)
      return expect(r.status === 200 && r.cache === 'MISS', 'Other team · ' + r.cache)
    })
    await step(6, async () => {
      const { text } = await api(
        '/api/redact',
        { text: '९८७६५४३२१० ABCDE1234F person@example.com 2345 6789 0123' },
        ''
      )
      return expect(text === '[PHONE] [PAN] [EMAIL] [AADHAAR]', text)
    })
    for (const [i, name] of ['groq', 'gemini'].entries())
      await step(7 + i, async (r) => {
        const { value } = await send(
          r,
          key,
          'Name one fruit.',
          { model: name, stream: i === 0 },
          { 'X-Tomato-Chaos': 'fail-provider=' + name }
        )
        return expect(
          r.status === 200 &&
            r.provider &&
            r.provider !== name &&
            r.fallback === 'true' &&
            (i || value.includes('[DONE]')),
          name + ' → ' + (r.provider || r.status)
        )
      })
    await step(9, async (r) => {
      const fn = {
        name: 'lookup_order',
        description: 'Look up one order',
        parameters: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] }
      }
      const { data } = await send(r, key, 'Find order T101.', {
        tools: [{ type: 'function', function: fn }],
        tool_choice: { type: 'function', function: { name: fn.name } }
      })
      const call = data?.choices?.[0].message.tool_calls?.[0]?.function
      return expect(
        call?.name === fn.name && JSON.parse(call.arguments).order_id === 'T101',
        call?.name || data?.error?.message || r.status
      )
    })
    await step(10, async (r) => {
      r.trace = state[7].trace
      for (let i = 0; i < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 200))
        const trace = (await api('/api/snapshot')).traces.find((t) => t.id === r.trace)
        if (trace)
          return expect(
            trace.fallback && trace.tokens > 0 && trace.detail.attempts.length >= 2,
            trace.detail.attempts.length + ' attempts · ' + trace.tokens + ' tokens'
          )
      }
      const late = (await api('/api/receipts', { ids: [r.trace] }, '')).traces[0]
      if (late && late.fallback && late.tokens > 0 && late.detail.attempts.length >= 2)
        return 'Trace arrived after the dashboard window advanced'
      throw Error('Trace delivery timed out')
    })
  } finally {
    running = false
    paint()
    const button = document.querySelector('[data-action="verify"]')
    if (button) button.lastChild.textContent = 'Run again'
  }
}
