function positive(name, fallback) {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid ' + name)
  return value
}

const globalLimit = positive('MAX_IN_FLIGHT', 96)
const teamLimit = positive('TEAM_MAX_IN_FLIGHT', 64)
const traceLimit = positive('TRACE_CAPACITY', 4096)
const active = new Map()
let running = 0
let peak = 0
let teamBusy = 0
let gatewayBusy = 0
let outstanding = 0
let committed = 0
let traceBusy = 0

// Reserve space before dispatch. One slot covers the entire IPC path until commit.
export function beginTrace() {
  if (outstanding >= traceLimit) {
    traceBusy++
    return false
  }
  outstanding++
  return true
}

export function acknowledge(count) {
  outstanding -= count
  committed += count
}

export function acquire(team) {
  const current = active.get(team) || 0
  if (current >= teamLimit) {
    teamBusy++
    throw Object.assign(new Error('team_concurrency_exceeded'), {
      status: 429,
      code: 'team_concurrency_exceeded'
    })
  }
  if (running >= globalLimit) {
    gatewayBusy++
    throw Object.assign(new Error('gateway_busy'), { status: 503, code: 'gateway_busy' })
  }
  active.set(team, current + 1)
  running++
  peak = Math.max(peak, running)
}

export function release(team) {
  const remaining = active.get(team) - 1
  if (remaining) active.set(team, remaining)
  else active.delete(team)
  running--
}

export function capacity() {
  return {
    running,
    peak,
    globalLimit,
    teamLimit,
    teamBusy,
    gatewayBusy,
    outstanding,
    traceLimit,
    committed,
    traceBusy
  }
}
