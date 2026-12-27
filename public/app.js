import { views, actions } from './views.js'
const $ = (s) => document.querySelector(s)
let data,
  range = '24h',
  circuits,
  route,
  toastTimer
const nav = {
  Monitor: [
    ['overview', 'Overview', 'layout-dashboard'],
    ['traces', 'Traces', 'activity'],
    ['scale', 'Capacity', 'layers'],
    ['providers', 'Providers', 'waypoints'],
    ['spend', 'Spend', 'wallet']
  ],
  Manage: [
    ['teams', 'Teams & keys', 'users'],
    ['policies', 'Routing policies', 'split'],
    ['guardrails', 'Guardrails', 'shield-check']
  ],
  Develop: [
    ['lab', 'Routing lab', 'git-compare-arrows'],
    ['playground', 'Playground', 'square-terminal'],
    ['prompts', 'Prompts', 'file-text'],
    ['evals', 'Evaluations', 'flask-conical'],
    ['agent', 'Refund agent', 'bot'],
    ['experiments', 'Experiments', 'git-branch'],
    ['verify', 'Verification', 'list-checks']
  ]
}
const links = Object.values(nav).flat()
export const esc = (x) =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
export const icon = (name) => '<i data-lucide="' + name + '"></i>'
export const btn = (action, text, symbol = '', style = '') =>
  '<button type="button" class="' +
  style +
  '" data-action="' +
  action +
  '">' +
  (symbol ? icon(symbol) : '') +
  text +
  '</button>'
export const panel = (title, content, extra = '') =>
  '<section class="panel"><div class="panelhead"><h2>' +
  title +
  '</h2>' +
  extra +
  '</div>' +
  content +
  '</section>'
export const badge = (s, style = '') => '<span class="badge ' + style + '">' + esc(s) + '</span>'
export const fmt = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 1 })
export const money = (n) => '₹' + Number(n || 0).toFixed(n > 0 && n < 0.1 ? 5 : 2)
export const time = (t) => new Date(t).toLocaleTimeString('en-GB', { hour12: false })
export const model = (p) => (p === 'gemini' ? 'Gemini' : p === 'groq' ? 'Groq' : '—')
const logo = (p) =>
  p === 'gemini'
    ? '<span class="symbol"><img src="/gemini.svg" alt=""></span>'
    : '<span class="symbol groq">g</span>'
export const table = (cols, rows, ids = []) =>
  rows.length
    ? '<div class="scroll"><table><thead><tr>' +
      cols.map((c) => '<th>' + c + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows
        .map(
          (row, i) =>
            '<tr ' +
            (ids[i] ? 'tabindex="0" data-id="' + ids[i] + '"' : '') +
            '>' +
            row.map((c) => '<td>' + c + '</td>').join('') +
            '</tr>'
        )
        .join('') +
      '</tbody></table></div>'
    : '<div class="empty">No records in this view</div>'
export const pre = (x) => '<pre>' + esc(typeof x === 'string' ? x : JSON.stringify(x, null, 2)) + '</pre>'
export const get = () => data
export const open = (title, content) => {
  $('#modal').innerHTML =
    '<div class="stack"><div class="split"><h2>' +
    esc(title) +
    '</h2>' +
    btn('close', '', 'x', 'plain') +
    '</div>' +
    content +
    '</div>'
  icons()
  $('#modal').showModal()
}
export const close = () => $('#modal').close()
export const notice = (msg) => {
  const el = $('#notice')
  el.textContent = msg
  el.className = 'show'
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (el.className = ''), 3800)
}
export async function api(path, body, token = sessionStorage.admin) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  })
  const json = await res.json()
  if (!res.ok) throw Error(json.error?.message || 'Request failed')
  return json
}
export const icons = () => lucide.createIcons()
export async function refresh() {
  const [d, c] = await Promise.all([api('/api/snapshot?range=' + range), api('/api/circuits')])
  data = d
  circuits = c
  if (d.demo && !sessionStorage.admin && !sessionStorage.logout) {
    sessionStorage.admin = 'local-demo-admin'
    return refresh()
  }
  const entry = links.find((x) => x[0] === location.hash.slice(1)) || links[0]
  route = entry[0]
  $('#side').innerHTML =
    '<a class="brand" href="#overview"><img src="mark.svg" alt="">Tomato</a><nav>' +
    Object.entries(nav)
      .map(
        ([group, items]) =>
          '<label>' +
          group +
          '</label>' +
          items
            .map(
              ([id, label, symbol]) =>
                '<a href="#' +
                id +
                '" class="' +
                (route === id ? 'active' : '') +
                '">' +
                icon(symbol) +
                label +
                '</a>'
            )
            .join('')
      )
      .join('') +
    '</nav><a class="foot" href="#docs">' +
    icon('book-open') +
    'API docs' +
    icon('arrow-up-right') +
    '</a><button class="user plain" data-action="login"><span class="avatar">TA</span><span>Tomato AI<br><small>' +
    (data.admin ? 'Administrator' : 'Viewer') +
    '</small></span>' +
    icon('chevrons-up-down') +
    '</button>'
  $('#bar').innerHTML =
    '<div class="flex breadcrumb">' +
    '<button class="plain" id="menu" data-action="menu" aria-label="Toggle navigation">' +
    icon('menu') +
    '</button>' +
    icon('panels-top-left') +
    'Workspace ' +
    icon('chevron-right') +
    '<strong>' +
    entry[1] +
    '</strong></div><div class="flex">' +
    (d.demo ? badge('Simulation', 'warn dot') : badge('Live', 'dot')) +
    '<span class="sep"></span>' +
    btn('copy', 'API endpoint', 'copy', 'plain') +
    '</div>'
  const controls =
    '<div class="actions"><select aria-label="Time range" id="range">' +
    Object.entries({ '1h': 'Last hour', '24h': 'Last 24 hours', '7d': 'Last 7 days' })
      .map(
        ([id, l]) => '<option value="' + id + '" ' + (range === id ? 'selected' : '') + '>' + l + '</option>'
      )
      .join('') +
    '</select>' +
    btn('refresh', '', 'refresh-cw') +
    (route === 'overview'
      ? '<a class="button primary" href="#lab">' + icon('git-compare-arrows') + 'Routing lab</a>'
      : '') +
    '</div>'
  const [description, body, action] = route === 'overview' ? overview() : views[route](d, circuits)
  $('#page').innerHTML =
    '<div class="heading"><div><h1>' +
    entry[1] +
    '</h1><p>' +
    description +
    '</p></div>' +
    (action ?? controls) +
    '</div>' +
    body
  icons()
  const chart = $('.hover')
  if (chart) {
    chart.onpointermove = (e) => {
      const x = Math.max(0, Math.min(1, (e.clientX - chart.getBoundingClientRect().left) / chart.clientWidth))
      const b = data.buckets[Math.round(x * 47)]
      chart.innerHTML =
        '<span style="left:' +
        Math.min(x * 100, Math.max(0, 100 - 16000 / chart.clientWidth)) +
        '%">' +
        time(b.ts).slice(0, 5) +
        ' · ' +
        b.count +
        ' requests</span>'
    }
    chart.onpointerleave = () => chart.replaceChildren()
  }
}
function graph(values, color, id, large = false, ceiling = 0) {
  const max = ceiling || Math.max(...values, 1),
    min = large ? 0 : Math.min(...values) * 0.89
  const points = values.map((v, i) => [(100 * i) / (values.length - 1), 100 - ((v - min) / (max - min)) * 94])
  let path = 'M0 ' + points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i],
      [a, b] = points[i - 1],
      dx = (x - a) * 0.32
    path += ' C ' + (a + dx) + ' ' + b + ' ' + (x - dx) + ' ' + y + ' ' + x + ' ' + y
  }
  return (
    '<svg class="' +
    (large ? '' : 'spark') +
    '" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="' +
    id +
    '" x2="0" y2="1"><stop stop-color="' +
    color +
    '" stop-opacity=".21"/><stop offset="1" stop-color="' +
    color +
    '" stop-opacity=".015"/></linearGradient></defs>' +
    (large
      ? [0, 25, 50, 75, 100]
          .map(
            (y) =>
              '<path d="M0 ' +
              y +
              'H100" stroke="#e4e5e7" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>'
          )
          .join('')
      : '') +
    '<path fill="url(#' +
    id +
    ')" d="' +
    path +
    ' L100 100 H0Z"/><path d="' +
    path +
    '" fill="none" stroke="' +
    color +
    '" stroke-linecap="round" stroke-width="' +
    (large ? 2.4 : 1.7) +
    '" vector-effect="non-scaling-stroke"/></svg>'
  )
}
function chart() {
  const buckets = data.buckets
  const max = Math.max(...buckets.map((b) => b.count), 4)
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(max)) - 1)
  const top = Math.ceil(max / 4 / unit) * 4 * unit
  let html = graph(
    buckets.map((b) => b.count),
    '#fa4c35',
    'traffic',
    true,
    top
  )
  for (let i = 0; i <= 4; i++)
    html +=
      '<span class="y" style="top:calc(7px + (100% - 31px) * ' +
      (1 - i / 4) +
      ')">' +
      fmt((top * i) / 4) +
      '</span>'
  const n = innerWidth < 600 ? 4 : 6
  for (let i = 0; i <= n; i++) {
    const dt = new Date(buckets[0].ts + ((Date.now() - buckets[0].ts) * i) / n)
    const label =
      range === '7d'
        ? dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        : time(dt).slice(0, 5)
    html += '<span class="x" style="left:' + (i / n) * 100 + '%">' + (i === n ? 'Now' : label) + '</span>'
  }
  return panel(
    'Request volume',
    '<div class="chart">' + html + '<div class="hover"></div></div>',
    '<div class="legend"><i></i>Requests</div>'
  )
}
function health() {
  return panel(
    'Provider health',
    Object.entries(circuits)
      .map(([name, c]) => {
        const r = data.attemptsByProvider.find((r) => r.name === name)
        const bars = data.buckets
          .map((b) => {
            const ratio = b[name + 'Errors'] / b[name]
            return (
              '<i title="' +
              time(b.ts) +
              ' · ' +
              b[name] +
              ' requests, ' +
              b[name + 'Errors'] +
              ' errors" class="' +
              (!b[name] ? 'none' : ratio > 0.1 ? 'out' : ratio > 0.022 ? 'fail' : '') +
              '"></i>'
            )
          })
          .join('')
        const state = c.until > Date.now() ? 'Open' : c.until ? 'Probe' : r ? 'Healthy' : 'Idle'
        return (
          '<div class="provider"><div class="split"><div class="flex">' +
          logo(name) +
          '<div><strong>' +
          model(name) +
          '</strong><div class="muted">' +
          esc(c.model) +
          '</div></div></div>' +
          badge(state, 'dot ' + (state === 'Healthy' ? '' : state === 'Idle' ? 'pale' : 'warn')) +
          '</div><div class="bars">' +
          bars +
          '</div><div class="split muted"><span>' +
          (r ? (100 - r.errors).toFixed(2) + '% success' : 'No requests') +
          '</span><span>' +
          (r ? r.p50 + ' ms p50' : '') +
          '</span></div></div>'
        )
      })
      .join(''),
    '<a class="link" href="#providers">View all ' + icon('arrow-right') + '</a>'
  )
}
function overview() {
  const m = data.metrics
  const stats = [
    ['Requests', 'layers', fmt(m.requests), fmt(m.tokens) + ' tokens', '#f4523d', (b) => b.count],
    [
      'P95 latency',
      'timer',
      fmt(m.p95) + '<small>ms</small>',
      fmt(m.p50) + ' ms median',
      '#8270ed',
      (b) => b.ms / (b.count || 1)
    ],
    [
      'Cache hit rate',
      'database',
      m.hits.toFixed(1) + '%',
      fmt(data.buckets.reduce((s, b) => s + b.hits, 0)) + ' cache hits',
      '#11ac82',
      (b) => b.hits
    ],
    ['Total spend', 'wallet', money(m.spend), fmt(m.fallbacks) + ' fallbacks', '#f59a25', (b) => b.spend]
  ]
  const cards = stats
    .map(
      ([label, i, v, caption, color, f], j) =>
        '<section class="panel stat"><div class="flex label">' +
        icon(i) +
        label +
        '</div><div class="value">' +
        v +
        '</div><small>' +
        caption +
        '</small>' +
        graph(data.buckets.slice(-23).map(f), color, 's' + j) +
        '</section>'
    )
    .join('')
  return [
    'Monitor gateway traffic, performance, and spend.',
    '<div class="grid stats">' +
      cards +
      '</div><div class="grid wide">' +
      chart() +
      health() +
      '</div>' +
      panel(
        'Recent traces',
        traces(data.traces.slice(0, 7)),
        '<a class="link" href="#traces">View all traces ' + icon('arrow-right') + '</a>'
      )
  ]
}
export function traces(rows) {
  return table(
    ['Trace ID', 'Team', 'Model', 'Status', 'Latency', 'Tokens', 'Cost', 'Time'],
    rows.map((t) => [
      '<code>' + t.id.slice(0, 8) + '</code>',
      esc(t.name),
      '<div class="flex">' + (t.provider ? logo(t.provider) : '') + esc(t.model || '—') + '</div>',
      t.status !== 200
        ? badge(t.status, 'bad dot')
        : t.hit
          ? badge('Cached', 'pale dot')
          : t.fallback
            ? badge('Fallback', 'warn dot')
            : badge('Success', 'dot'),
      Math.round(t.ms) + ' ms',
      fmt(t.tokens),
      money(t.cost),
      '<span class="muted">' + time(t.ts) + '</span>'
    ]),
    rows.map((t) => t.id)
  )
}
function timeline(t) {
  const d = t.detail
  const steps = [
    ['Worker ' + (d.worker || 1) + ' queue', d.queueMs],
    ['Key and limits', d.admittedMs],
    ['Guardrails' + (d.redacted ? ' · PII removed' : ''), d.guardedMs],
    [t.hit ? 'Cache · ' + esc(d.cacheLayer || 'hit') : 'Cache decision', d.cacheMs],
    ['First provider event', d.ttft],
    ['Ledger settled', d.settledMs],
    ['HTTP complete', t.ms]
  ]
    .filter(([, v]) => Number.isFinite(v))
    .sort((a, b) => a[1] - b[1])
  const width = Math.max(1, ...steps.map(([, ms]) => ms))
  return (
    '<div class="timeline"><h3>Critical path · cumulative</h3>' +
    steps
      .map(
        ([title, ms]) =>
          '<div class="milestone"><span>' +
          title +
          '</span><div><i style="width:' +
          Math.max(0.6, (100 * ms) / width) +
          '%"></i></div><code>' +
          ms +
          ' ms</code></div>'
      )
      .join('') +
    '</div>'
  )
}
export function detail(id) {
  const t = data.traces.find((t) => t.id === id) || window.recentReceipts?.find((t) => t.id === id)
  if (!t) return notice('Refresh the traces to load this request')
  open(
    'Trace details',
    pre(t.id) +
      '<div class="split">' +
      badge(t.status + ' · ' + t.name, t.status === 200 ? '' : 'bad') +
      '<span>' +
      t.ms +
      ' ms · ' +
      t.tokens +
      ' tokens · ' +
      money(t.cost) +
      '</span></div><h3>Provider attempts</h3>' +
      (t.detail.attempts || [])
        .map(
          (a) =>
            '<div class="line split"><strong>' +
            model(a.provider) +
            '</strong>' +
            badge(a.status || a.state, a.status === 200 ? '' : 'warn') +
            '<span>' +
            fmt(a.ms || 0) +
            ' ms</span></div>'
        )
        .join('') +
      timeline(t) +
      '<details><summary>Raw trace metadata</summary>' +
      pre(t.detail) +
      '</details>'
  )
}
let busy = false
document.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-action]'),
    tr = e.target.closest('[data-id]')
  if (!e.target.closest('aside') && !e.target.closest('#menu')) $('#side').classList.remove('open')
  if (tr) return detail(tr.dataset.id)
  if (!a || busy) return
  const [action, arg] = a.dataset.action.split(':')
  try {
    if (action === 'menu') return $('#side').classList.toggle('open')
    if (action === 'close') return close()
    if (action === 'refresh') return await refresh()
    if (action === 'copy') {
      await navigator.clipboard.writeText(location.origin + '/v1')
      return notice('Base URL copied')
    }
    a.disabled = true
    busy = true
    await actions[action](arg)
  } catch (err) {
    notice(err.message)
  } finally {
    a.disabled = false
    busy = false
  }
})
document.addEventListener('change', (e) => {
  if (e.target.id === 'range') {
    range = e.target.value
    refresh()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset.id) detail(e.target.dataset.id)
})
window.onhashchange = () => {
  $('#side').classList.remove('open')
  close()
  scrollTo(0, 0)
  refresh().catch((e) => notice(e.message))
}
links.push(['docs', 'API docs'])
refresh().catch((e) => notice(e.message))
setInterval(() => {
  if (
    !busy &&
    !document.hidden &&
    !$('#modal').open &&
    (['overview', 'providers'].includes(route) ||
      (route === 'evals' && data.jobs.some((j) => ['running', 'queued'].includes(j.state)))) &&
    !document.activeElement.matches('select')
  )
    refresh().catch(() => notice('Connection interrupted'))
}, 15000)
