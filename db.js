import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'

const dir = process.env.DATA_DIR || './data'
mkdirSync(dir, { recursive: true })
export const db = new DatabaseSync(dir + '/relay.sqlite')
db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS teams(
 id INTEGER PRIMARY KEY,name TEXT UNIQUE,budget REAL,tokens INTEGER,rpm INTEGER,topics TEXT,
 policy TEXT,threshold REAL,ttl INTEGER,ab INTEGER,shadow INTEGER,
 spent REAL DEFAULT 0,used INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS keys(hash TEXT PRIMARY KEY,team INTEGER,prefix TEXT,active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS holds(id TEXT PRIMARY KEY,team INTEGER,money REAL,tokens INTEGER,ts INTEGER);
CREATE TABLE IF NOT EXISTS cache(scope TEXT,question TEXT,vector TEXT,answer TEXT,expires INTEGER,PRIMARY KEY(scope,question));
CREATE TABLE IF NOT EXISTS prompts(name TEXT,version INTEGER,body TEXT,live INTEGER,PRIMARY KEY(name,version));
CREATE TABLE IF NOT EXISTS datasets(name TEXT PRIMARY KEY,cases TEXT);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,kind TEXT,payload TEXT,state TEXT,result TEXT,ts INTEGER);
CREATE TABLE IF NOT EXISTS traces(id TEXT PRIMARY KEY,ts INTEGER,team INTEGER,status INTEGER,provider TEXT,model TEXT,
 tokens INTEGER,cost REAL,ms REAL,hit INTEGER,fallback INTEGER,detail TEXT);
CREATE INDEX IF NOT EXISTS trace_time ON traces(ts);
CREATE INDEX IF NOT EXISTS trace_team ON traces(team,ts);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,item TEXT,amount INTEGER,state TEXT,refund TEXT);
CREATE TABLE IF NOT EXISTS audit(ts INTEGER,action TEXT,target TEXT);`)
const statements = new Map()
function prepared(sql) {
  if (!statements.has(sql)) statements.set(sql, db.prepare(sql))
  return statements.get(sql)
}
export const run = (sql, ...args) => prepared(sql).run(...args)
export const one = (sql, ...args) => prepared(sql).get(...args)
export const all = (sql, ...args) => prepared(sql).all(...args)
export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
export const hash = (s) => createHash('sha256').update(s).digest('hex')
export function check(ok, code = 'invalid_request', status = 400) {
  if (!ok) throw Object.assign(new Error(code), { status, code })
}
export function issue(team, key = 'tm_' + randomBytes(24).toString('hex')) {
  run('INSERT INTO keys(hash,team,prefix) VALUES(?,?,?)', hash(key), team, key.slice(0, 10))
  return key
}
export function config(b) {
  const {
    budget_inr = 10,
    token_budget = 100000,
    rpm = 60,
    blocked_topics = [],
    policy = 'cheapest',
    threshold = 0.9,
    ttl = 600,
    ab = 0,
    shadow = false
  } = b
  const valid = (n, max) => Number.isInteger(n) && n >= 0 && n <= max
  check(
    Number.isFinite(budget_inr) &&
      budget_inr >= 0 &&
      budget_inr <= 1000000 &&
      valid(token_budget, 1e9) &&
      valid(rpm, 100000)
  )
  check(
    Array.isArray(blocked_topics) &&
      blocked_topics.length <= 50 &&
      blocked_topics.every((t) => typeof t === 'string' && t.trim() && t.length <= 80)
  )
  check(
    ['cheapest', 'fastest', 'quality'].includes(policy) &&
      threshold >= 0.75 &&
      threshold <= 1 &&
      typeof threshold === 'number' &&
      valid(ttl, 86400) &&
      valid(ab, 100)
  )
  return [
    budget_inr,
    token_budget,
    rpm,
    JSON.stringify(blocked_topics),
    policy,
    threshold,
    ttl,
    ab,
    Number(!!shadow)
  ]
}
export function createTeam(b = {}, key) {
  const name = b.name ?? 'Eval ' + randomBytes(5).toString('hex')
  check(typeof name === 'string' && name.trim().length > 0 && name.length <= 60)
  const id = Number(
    run(
      'INSERT INTO teams(name,budget,tokens,rpm,topics,policy,threshold,ttl,ab,shadow) VALUES(?,?,?,?,?,?,?,?,?,?)',
      name,
      ...config(b)
    ).lastInsertRowid
  )
  return { id, api_key: issue(id, key) }
}
export function seed() {
  transaction(() => {
    if (one('SELECT id FROM teams LIMIT 1')) return
    const names = ['Customer Support', 'Order Ops', 'Discovery', 'Payments', 'Delivery', 'Growth']
    names.forEach((name, i) =>
      createTeam(
        {
          name,
          budget_inr: 250,
          rpm: 240,
          token_budget: 2000000,
          policy: i % 2 ? 'fastest' : 'quality',
          blocked_topics: ['gambling'],
          ab: i === 2 ? 50 : 0
        },
        i ? undefined : process.env.SERVICE_TOKEN
      )
    )
    run(
      "INSERT INTO prompts VALUES('refund-intent',1,?,1)",
      'Classify the customer message. Reply with one label only: refund or other. Message: {{message}}'
    )
    run(
      "INSERT INTO prompts VALUES('refund-intent',2,?,0)",
      'Output exactly refund for a request to reverse a payment or get money back. For status, delivery, or replacement alone output other. No punctuation. Input: {{message}}'
    )
    run(
      'INSERT INTO datasets VALUES(?,?)',
      'support',
      JSON.stringify(
        [
          ['My food was missing, refund me', 'refund'],
          ['Where is the driver?', 'other'],
          ['Please reverse this charge', 'refund'],
          ['Replace my drink', 'other'],
          ['I want my money back', 'refund'],
          ['Where is my refund?', 'other']
        ].map(([message, expected]) => ({ message, expected }))
      )
    )
    for (const row of [
      ['T101', 'Paneer bowl', 349, 'missing'],
      ['T102', 'Masala dosa', 179, 'delivered'],
      ['T103', 'Mango lassi', 119, 'cancelled']
    ])
      run('INSERT INTO orders VALUES(?,?,?,?,NULL)', ...row)
  })
}
// Status checks should never be classified as requests to create another refund.
export function seedCandidate() {
  run(
    "INSERT OR IGNORE INTO prompts VALUES('refund-intent',3,?,0)",
    'Choose the action the customer wants now. If they ask about the progress or timing of a prior refund, return other. If they request a new payment reversal or want their money back, return refund. All other messages are other. Return a single lowercase label only. Customer: {{message}}'
  )
}
export function render(name, version, vars) {
  const p = version
    ? one('SELECT * FROM prompts WHERE name=? AND version=?', name, version)
    : one('SELECT * FROM prompts WHERE name=? AND live=1', name)
  check(p, 'unknown_prompt')
  return {
    ...p,
    body: p.body.replace(/{{(\w+)}}/g, (_, v) => {
      check(typeof vars?.[v] === 'string', 'missing_variable')
      return vars[v]
    })
  }
}
export const internal = () => ({
  Authorization: 'Bearer ' + process.env.SERVICE_TOKEN,
  'Content-Type': 'application/json'
})
export const origin = 'http://127.0.0.1:' + (process.env.PORT || 8080)
export function protect(req, res, next) {
  if (req.headers.authorization !== 'Bearer ' + process.env.ADMIN_TOKEN || !process.env.ADMIN_TOKEN)
    return res.status(401).json({ error: { message: 'Admin token required' } })
  next()
}
export function errors(err, req, res, next) {
  if (res.headersSent) return res.end()
  const status = err.status || 500
  res.status(status).json({
    error: {
      type: status === 429 ? 'rate_limit_error' : status >= 500 ? 'server_error' : 'invalid_request_error',
      message: err.status && err.code && /^[a-z_]+$/.test(err.code) ? err.code : 'request_failed',
      code: err.status ? status : 500
    }
  })
}
