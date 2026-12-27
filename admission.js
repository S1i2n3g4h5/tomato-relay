// A single scheduler in the supervisor owns all gateway workers' permits.
// Only team ids, key digests and request ids cross IPC. Bodies stay on the HTTP worker.
function setting(name, fallback, minimum = 1) {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isSafeInteger(value) || value < minimum) throw Error('Invalid ' + name)
  return value
}

export const workers = setting('GATEWAY_WORKERS', 1)
if (workers > 8) throw Error('GATEWAY_WORKERS must be between 1 and 8')
const globalLimit = setting('MAX_IN_FLIGHT', 96)
const teamLimit = setting('TEAM_MAX_IN_FLIGHT', 64)
const queueLimit = setting('QUEUE_CAPACITY', 512, 0)
const teamQueue = setting('TEAM_QUEUE_CAPACITY', 32)
const maxWait = setting('QUEUE_TIMEOUT_MS', 5000)
const active = new Map()
const waiting = new Map()
const pending = new Map()
const running = new Map()
const windows = new Map()
const totals = {
  peak: 0,
  teamBusy: 0,
  gatewayBusy: 0,
  queued: 0,
  expired: 0,
  cancelled: 0,
  maxDepth: 0,
  longestWait: 0
}
setInterval(() => {
  for (const [key, hits] of windows) if (hits.at(-1) <= Date.now() - 60000) windows.delete(key)
}, 60000).unref()

function meter(key, rpm) {
  const now = Date.now()
  const hits = (windows.get(key) || []).filter((ts) => ts > now - 60000)
  if (hits.length >= rpm) return -1
  hits.push(now)
  windows.set(key, hits)
  return rpm - hits.length
}

function deny(item, status, code) {
  item.respond({ status, code })
}
function grant(item) {
  const { id, team, key, rpm } = item
  const remaining = meter(key, rpm)
  if (remaining < 0) return deny(item, 429, 'rate_limit_exceeded')
  active.set(team, (active.get(team) || 0) + 1)
  running.set(id, team)
  totals.peak = Math.max(totals.peak, running.size)
  const waitMs = Date.now() - item.entered
  totals.longestWait = Math.max(totals.longestWait, waitMs)
  item.respond({ remaining, waitMs, queued: !!item.timer })
}
function remove(item) {
  clearTimeout(item.timer)
  pending.delete(item.id)
  const line = waiting.get(item.team)
  line.delete(item.id)
  if (!line.size) waiting.delete(item.team)
}
function dispatch() {
  // Rotate the winning team to the back. Skip teams with no free slots.
  while (running.size < globalLimit && waiting.size) {
    let next
    for (const [team, line] of waiting) {
      if ((active.get(team) || 0) >= teamLimit) continue
      next = line.values().next().value
      remove(next)
      if (line.size) {
        waiting.delete(team)
        waiting.set(team, line)
      }
      break
    }
    if (!next) return
    if (Date.now() - next.entered >= maxWait) expire(next)
    else grant(next)
  }
}
function expire(item) {
  totals.expired++
  deny(item, 503, 'queue_timeout')
}
function enter(item) {
  item.entered = Date.now()
  const busy = (active.get(item.team) || 0) >= teamLimit
  if (!busy && running.size < globalLimit) return grant(item)
  const line = waiting.get(item.team) || new Map()
  if ((busy && queueLimit === 0) || line.size >= teamQueue) {
    totals.teamBusy++
    return deny(item, 429, 'team_concurrency_exceeded')
  }
  if (pending.size >= queueLimit) {
    totals.gatewayBusy++
    return deny(item, 503, 'gateway_busy')
  }
  line.set(item.id, item)
  pending.set(item.id, item)
  waiting.set(item.team, line)
  totals.queued++
  totals.maxDepth = Math.max(totals.maxDepth, pending.size)
  item.timer = setTimeout(() => {
    remove(item)
    expire(item)
  }, maxWait)
}

export function schedule(message, respond) {
  const { op, id } = message
  if (op === 'meter') {
    const remaining = meter(message.key, message.rpm)
    return remaining < 0 ? deny({ respond }, 429, 'rate_limit_exceeded') : respond({ remaining })
  }
  if (op === 'enter') return enter({ ...message, respond })
  if (op === 'release') {
    const team = running.get(id)
    if (team === undefined) return
    running.delete(id)
    const left = active.get(team) - 1
    if (left) active.set(team, left)
    else active.delete(team)
    dispatch()
  }
  if (op === 'cancel' && pending.has(id)) {
    const item = pending.get(id)
    remove(item)
    totals.cancelled++
    deny(item, 499, 'cancelled')
  }
}
export function admissionStats() {
  return {
    ...totals,
    globalLimit,
    teamLimit,
    queueLimit,
    teamQueue,
    maxWait,
    running: running.size,
    waiting: pending.size,
    waitingTeams: waiting.size
  }
}
