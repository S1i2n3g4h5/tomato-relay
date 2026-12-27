import { readHot, writeHot } from './hot-cache.js'
import { one, all, hash, run, check } from './db.js'
const digits = '०१२३४५६७८९'
export const normalize = (s) =>
  s
    .normalize('NFKC')
    .replace(/[०-९]/g, (x) => digits.indexOf(x))
    .replace(/[\u200b-\u200f\ufeff]/g, '')
export function redact(text) {
  return normalize(text)
    .replace(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi, '[EMAIL]')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[PAN]')
    .replace(/(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/g, '[AADHAAR]')
    .replace(/(?<!\d)(?:(?:\+?91|0)[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}(?!\d)/g, '[PHONE]')
    .replace(/(?<!\d)(?:\+?91[ .-]?)?(?:\d[ .-]?){9}\d(?!\d)/g, '[PHONE]')
}
export function clean(v) {
  if (typeof v === 'string') return redact(v)
  if (Array.isArray(v)) return v.map(clean)
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [redact(k), clean(x)]))
  return v
}
export function enforce(body, team) {
  const source = JSON.stringify(body)
  const folded = normalize(source).toLowerCase()
  for (const topic of JSON.parse(team.topics)) {
    const word = normalize(topic).trim().toLowerCase()
    const variants = { gambling: ['betting', 'casino', 'जुआ', 'सट्टा'], politics: ['political', 'राजनीति'] }
    check(
      ![word, ...(Object.hasOwn(variants, word) ? variants[word] : [])].some((t) => folded.includes(t)),
      'blocked_topic',
      403
    )
  }
  const safe = clean(body)
  return { safe, pii: source !== JSON.stringify(safe) }
}

// A sparse concept embedding keeps the gateway usable on CPU-only installations.
const concepts = [
  'refund refunds reimburse reimbursement repayments',
  'policy rules guidelines policies',
  'get obtain receive',
  'cancel cancellation cancelling canceling',
  'buy purchase purchasing',
  'order orders booking',
  'reset resetting change',
  'password passcode',
  'hi hello hey greetings',
  'cost price pricing',
  'delivery shipping shipment',
  'where location',
  'capital capitalcity',
  'return returns returning',
  'slow delayed late',
  'quick fast speedy',
  'cat cats',
  'dog dogs',
  'weather forecast',
  'today current',
  'money cash',
  'help assistance assist',
  'track tracking'
]
const terms = new Map(concepts.flatMap((g) => g.split(' ').map((w) => [w, g.split(' ')[0]])))
function words(q) {
  return (
    q
      .toLowerCase()
      .replace(/money back/g, 'refund')
      .replace(
        /how do i|how can i|what is|what's|please|could you|can you|tell me|explain|give me|describe|how to/g,
        ' '
      )
      .match(/[\p{L}\p{N}\p{M}]+/gu)
      ?.filter(
        (w) => !['a', 'the', 'my', 'an', 'i', 'to', 'is', 'of', 'for', 'you', 'your', 'me'].includes(w)
      )
      .map((w) => terms.get(w) || w) || []
  )
}
let encoder
export async function loadEncoder() {
  if (!process.env.EMBED_PATH) return
  const { pipeline } = await import('@huggingface/transformers')
  encoder = await pipeline('feature-extraction', process.env.EMBED_PATH, {
    dtype: 'q8',
    local_files_only: true,
    session_options: { intraOpNumThreads: 2 }
  })
}
async function vector(q, terms) {
  if (encoder) return Array.from((await encoder(q, { pooling: 'mean', normalize: true })).data)
  const v = Array(384).fill(0)
  for (const w of terms) v[parseInt(hash(w).slice(0, 6), 16) % v.length]++
  const length = Math.hypot(...v) || 1
  return v.map((x) => x / length)
}
export async function lookup(body, team, route, skip) {
  if (
    skip ||
    !team.ttl ||
    body.messages.length !== 1 ||
    body.messages[0].role !== 'user' ||
    Object.keys(body.messages[0]).some((field) => field !== 'role' && field !== 'content') ||
    body.tools ||
    body.response_format ||
    body.temperature > 0 ||
    body.tool_choice
  )
    return {}
  const { stream, stream_options, messages, ...rest } = body
  const q = messages[0].content
  if (
    typeof q !== 'string' ||
    q.length > 512 ||
    /\d|\b(not|no|never|except|without|today|now|current|latest|yesterday|tomorrow|live|my account)\b|n't|नहीं/i.test(
      q
    )
  )
    return {}
  const tokens = words(q)
  if (!tokens.length) return {}
  const scope = hash(JSON.stringify([team.id, route, rest, team.topics, team.ttl, !!encoder]))
  const key = 'tomato:' + process.env.CACHE_EPOCH + ':' + hash(JSON.stringify([scope, team.threshold, q]))
  const exact = await readHot(key)
  if (exact) return { answer: exact, score: 1, layer: 'redis' }
  const direct = one(
    'SELECT answer,expires FROM cache WHERE scope=? AND question=? AND expires>?',
    scope,
    q,
    Date.now()
  )
  if (direct) {
    const answer = JSON.parse(direct.answer)
    await writeHot(key, answer, direct.expires)
    return { answer, score: 1, layer: 'sqlite-exact' }
  }
  const v = await vector(q, tokens)
  const rows = all(
    'SELECT * FROM cache WHERE scope=? AND expires>? ORDER BY expires DESC LIMIT 100',
    scope,
    Date.now()
  )
  let score = 0,
    answer
  for (const row of rows) {
    const other = words(row.question)
    // Preserve content terms. Dense similarity alone often merges distinct entities.
    if (other.join(' ') !== tokens.join(' ')) continue
    const vec = JSON.parse(row.vector)
    const sim = row.question === q ? 1 : v.reduce((sum, x, i) => sum + x * vec[i], 0)
    if (sim >= team.threshold && sim > score) {
      score = sim
      answer = JSON.parse(row.answer)
    }
  }
  return {
    score,
    answer,
    layer: answer ? 'semantic' : 'miss',
    async save(result) {
      if (
        result.message.content &&
        result.finish === 'stop' &&
        !result.message.tool_calls &&
        !JSON.stringify(result).match(/\[(PHONE|EMAIL|PAN|AADHAAR)\]/)
      ) {
        const expires = Date.now() + team.ttl * 1000
        run(
          'INSERT OR REPLACE INTO cache VALUES(?,?,?,?,?)',
          scope,
          q,
          JSON.stringify(v),
          JSON.stringify(result),
          expires
        )
        await writeHot(key, result, expires)
      }
    }
  }
}
