import { api, badge, btn, esc, get, model, money, panel, notice } from './app.js'

const ids = ['groq', 'gemini']
const $ = (id) => document.getElementById(id)
let report
const examples = {
  Support:
    'An order arrived 45 minutes late. Write a two-sentence apology and ask for the missing detail before offering a refund.',
  Hindi:
    'ग्राहक ने कहा कि उनका खाना नहीं पहुँचा। दो छोटे वाक्यों में हिंदी में जवाब दें। रिफ़ंड का वादा करने से पहले ऑर्डर आईडी माँगें।',
  Privacy:
    'My email is demo@example.com and my phone is 98765 43210. Which placeholders do you see? Reply with the placeholder names only.',
  Reasoning:
    'A restaurant rejects 12 of 80 orders. After a change it rejects 9 of 90. Give the change in percentage points and the relative reduction in one sentence.'
}
function metrics(r) {
  return [
    ['First text', r.first != null ? r.first + ' ms' : '—'],
    ['End to end', r.ms != null ? r.ms + ' ms' : '—'],
    ['Tokens', r.tokens ?? '—'],
    ['Spend', r.cost != null ? money(r.cost) : '—']
  ]
    .map(([label, x]) => '<div><small>' + label + '</small><strong>' + x + '</strong></div>')
    .join('')
}
function lane(name, circuit) {
  return (
    '<article class="panel lane" id="lane-' +
    name +
    '"><div class="split"><div class="flex"><span class="laneLogo ' +
    name +
    '">' +
    (name === 'groq' ? 'g' : '<img alt="" src="/gemini.svg">') +
    '</span><div><h2>' +
    model(name) +
    '</h2><small>' +
    esc(circuit.model) +
    '</small></div></div><span id="state-' +
    name +
    '">' +
    badge('Ready', 'pale') +
    '</span></div>' +
    '<div class="laneAnswer" id="text-' +
    name +
    '" aria-live="polite">Waiting for a request.</div>' +
    '<div id="measure-' +
    name +
    '" class="labMetric">' +
    metrics({}) +
    '</div>' +
    '<div class="runPath" id="path-' +
    name +
    '">Attempts and retries will appear here.</div></article>'
  )
}
export function lab(d, c) {
  const key = sessionStorage.teamKey || (d.demo ? 'local-demo-support' : '')
  return [
    'Stream the same prompt through Groq and Gemini, then measure the cost of an outage.',
    '<div id="lab">' +
      panel(
        'Request setup',
        '<div class="stack composeLab"><div class="flex wrap">' +
          Object.keys(examples)
            .map((x) => btn('example:' + x, x, '', 'plain preset'))
            .join('') +
          '</div>' +
          '<textarea aria-label="Comparison prompt" id="labMessage" maxlength="1200">' +
          esc(examples.Support) +
          '</textarea>' +
          '<div class="labSettings"><label class="field">Team key<input id="labKey" autocomplete="off" type="password" placeholder="' +
          (d.enabled ? 'Auto-create evaluation key' : 'Team API key') +
          '" value="' +
          esc(key) +
          '"></label>' +
          '<label class="field">Failure injection<select id="labChaos"><option value="">Both online</option><option value="groq">Fail Groq</option><option value="gemini">Fail Gemini</option></select></label>' +
          '<label class="field">Daily requests<input id="labDaily" min="1" max="1000000" type="number" value="10000"></label>' +
          btn('race', 'Compare streams', 'play', 'primary') +
          '</div></div>',
        badge(d.demo ? 'Simulation' : 'Uses live quota', d.demo ? 'warn' : 'dot')
      ) +
      '<div class="grid labLanes">' +
      ids.map((id) => lane(id, c[id])).join('') +
      '</div>' +
      '<div class="panel labVerdict" id="labVerdict">Timing starts when the browser sends each request. Both calls bypass cache.</div></div>',
    '<div class="flex">' +
      btn('report', 'Export evidence', 'download') +
      '<a class="button" href="#verify">Verification</a></div>'
  ]
}
function results() {
  const [a, b] = report.runs
  const count = Number($('labDaily').value)
  const el = $('labVerdict')
  if (report.runs.some((r) => !r.ok || r.cost == null)) {
    el.textContent = 'Comparison incomplete. Check each provider’s result and trace.'
    return
  }
  if (a.provider === b.provider) {
    const alternate = report.runs.find((r) => r.fallback)
    const direct = report.runs.find((r) => !r.fallback)
    el.innerHTML =
      '<strong>Both streams finished on ' +
      model(a.provider) +
      '.</strong> ' +
      (alternate && direct
        ? 'The rerouted stream took ' +
          Math.abs(alternate.ms - direct.ms) +
          ' ms ' +
          (alternate.ms > direct.ms ? 'longer' : 'less') +
          ' than the direct stream.'
        : 'Check provider health before comparing distinct models.')
    return
  }
  const cheaper = a.cost <= b.cost ? a : b
  const faster = a.first <= b.first ? a : b
  const estimate =
    Number.isInteger(count) && count > 0 && count <= 1000000
      ? 'At ' +
        count.toLocaleString('en-IN') +
        ' similar daily calls, the monthly difference is approximately <strong>' +
        money(Math.abs(a.cost - b.cost) * count * 30) +
        '</strong>.'
      : 'Enter a daily volume between 1 and 1,000,000.'
  el.innerHTML =
    '<div class="flex wrap">' +
    badge(model(faster.provider) + ' · first text') +
    badge(model(cheaper.provider) + ' · lower cost', 'pale') +
    '</div><h2>' +
    model(faster.provider) +
    ' started ' +
    Math.abs(a.first - b.first) +
    ' ms earlier</h2><div>' +
    estimate +
    ' Based on this pair of responses and a 30-day month.</div>'
}
async function laneRequest(name, key, prompt, chaos, root, signal) {
  const result = { primary: name, ok: false }
  const begin = performance.now()
  const render = (id, html) => {
    if (root.isConnected) $(id + '-' + name).innerHTML = html
  }
  const output = $('text-' + name)
  output.textContent = ''
  render('state', badge('Connecting', 'warn dot'))
  render('measure', metrics({}))
  render('path', 'Waiting for the provider…')
  try {
    const headers = {
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      'X-Tomato-Cache': 'bypass'
    }
    if (chaos === name) headers['X-Tomato-Chaos'] = 'fail-provider=' + name
    const response = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: name,
        stream: true,
        temperature: 0,
        max_tokens: 210,
        stream_options: { include_usage: true },
        messages: [{ role: 'user', content: prompt }]
      })
    })
    result.trace = response.headers.get('x-request-id')
    result.provider = response.headers.get('x-tomato-provider')
    result.fallback = response.headers.get('x-tomato-fallback') === 'true'
    if (!response.ok) throw Error((await response.json()).error?.message || 'HTTP ' + response.status)
    let pending = '',
      done = false
    for await (const bytes of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + bytes).split('\n')
      pending = lines.pop()
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') {
          done = true
          continue
        }
        const packet = JSON.parse(data)
        if (packet.error) throw Error('Interrupted stream')
        const text = packet.choices?.[0]?.delta?.content
        if (text) {
          if (result.first == null) {
            result.first = Math.round(performance.now() - begin)
            render('state', badge('Streaming', 'dot'))
            render('measure', metrics(result))
          }
          output.textContent += text
        }
        if (packet.usage) result.tokens = packet.usage.total_tokens
      }
    }
    if (!done || !output.textContent) throw Error('No complete text received')
    result.ok = true
  } catch (e) {
    result.error = e.message
    output.textContent += (output.textContent ? '\n' : '') + e.message
  }
  result.ms = Math.round(performance.now() - begin)
  render(
    'state',
    result.ok
      ? badge(result.fallback ? 'Recovered' : 'Complete', result.fallback ? 'warn dot' : 'dot')
      : badge('Failed', 'bad')
  )
  render('measure', metrics(result))
  render('path', 'Waiting for trace ' + esc(result.trace?.slice(0, 8)) + '…')
  return result
}
function pathView(r) {
  const steps = r.attempts.map(
    (a) =>
      '<span class="attempt ' +
      (a.status === 200 ? 'passed' : 'failed') +
      '">' +
      model(a.provider) +
      ' · ' +
      esc(a.status || a.state) +
      ' · ' +
      Math.round(a.ms || 0) +
      ' ms</span>'
  )
  return (
    '<div class="flex wrap">' +
    (r.redacted ? badge('PII removed') : '') +
    steps.join(' → ') +
    '</div><button type="button" class="plain link" data-id="' +
    esc(r.trace) +
    '">Inspect trace ↗ ' +
    esc(r.trace.slice(0, 8)) +
    '</button>'
  )
}
export const labActions = {
  example(id) {
    $('labMessage').value = examples[id]
  },
  async race() {
    const root = $('lab')
    const prompt = $('labMessage').value.trim()
    if (!prompt) throw Error('Enter a message')
    let key = $('labKey').value.trim()
    if (!key && get().enabled) {
      key = (await api('/api/eval/team', {}, '')).api_key
      sessionStorage.teamKey = key
      if (!root.isConnected) return
      $('labKey').value = key
    }
    if (!key) throw Error('Enter a team key')
    const chaos = $('labChaos').value
    const active = new AbortController()
    const stop = () => active.abort()
    window.addEventListener('hashchange', stop, { once: true })
    const button = root.querySelector('[data-action="race"]')
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.textContent = 'Stop streams'
    cancel.onclick = stop
    button.style.display = 'none'
    button.after(cancel)
    $('labVerdict').textContent = 'Comparing two concurrent streams. Usage will settle when each finishes.'
    try {
      const signal = AbortSignal.any([active.signal, AbortSignal.timeout(90000)])
      const runs = await Promise.all(ids.map((name) => laneRequest(name, key, prompt, chaos, root, signal)))
      if (!root.isConnected) return
      report = {
        at: new Date().toISOString(),
        mode: get().demo ? 'simulation' : 'live',
        injectedFailure: chaos || null,
        runs
      }
      // Trace writing is asynchronous. Read only the two IDs created here.
      for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100 + i * 35))
        if (!root.isConnected) return
        const lookup = runs.map((r) => r.trace).filter(Boolean)
        if (!lookup.length) break
        const { traces } = await api('/api/receipts', { ids: lookup }, '')
        window.recentReceipts = traces
        for (const r of runs) {
          const t = traces.find((t) => t.id === r.trace)
          if (!t) continue
          r.tokens = t.tokens
          r.cost = t.cost
          r.model = t.model
          r.redacted = t.detail.redacted
          r.attempts = t.detail.attempts
          $('measure-' + r.primary).innerHTML = metrics(r)
          $('path-' + r.primary).innerHTML = pathView(r)
        }
        if (runs.every((r) => r.attempts)) break
      }
      for (const r of runs)
        if (!r.attempts) $('path-' + r.primary).textContent = 'Trace pending. Inspect the trace log.'
      $('labDaily').oninput = results
      results()
    } finally {
      window.removeEventListener('hashchange', stop)
      cancel.remove()
      button.style.display = ''
    }
  },
  report() {
    if (!report) return notice('Compare the two streams first')
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'tomato-routing-evidence.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
}
