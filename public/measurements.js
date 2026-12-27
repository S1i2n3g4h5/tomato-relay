// Isolated Linux Docker runs. Regenerate with npm run burst:shed and npm run burst.
export const shed = {
  simulated: true,
  fixture_ms: 350,
  mode: 'shed',
  by_worker: {
    1: 240,
    2: 260
  },
  queue_p95_ms: 0,
  queued: 0,
  queue_peak: 0,
  teams: 40,
  burst: 500,
  wall_ms: 1494,
  peak_in_flight: 96,
  completed: 165,
  completed_p95_ms: 1224,
  rejected_503: 335,
  rejected_p95_ms: 642,
  recovery_status: 200,
  paced_concurrency: 50,
  paced_completed: 500,
  paced_wall_ms: 4158,
  paced_p95_ms: 453,
  dashboard_reads: 100,
  dashboard_p95_ms: 71,
  recorded: 1001,
  outstanding_holds: 0
}
export const burst = {
  simulated: true,
  fixture_ms: 350,
  mode: 'fair-queue',
  by_worker: {
    1: 258,
    2: 242
  },
  queue_p95_ms: 1537,
  queued: 404,
  queue_peak: 404,
  teams: 40,
  burst: 500,
  wall_ms: 2867,
  peak_in_flight: 96,
  completed: 500,
  completed_p95_ms: 2475,
  rejected_503: 0,
  rejected_p95_ms: null,
  recovery_status: 200,
  paced_concurrency: 50,
  paced_completed: 500,
  paced_wall_ms: 4956,
  paced_p95_ms: 604,
  dashboard_reads: 100,
  dashboard_p95_ms: 206,
  recorded: 1001,
  outstanding_holds: 0
}
export const load = {
  concurrency: 50,
  completed: 50,
  wall_ms: 256,
  node: 'v24.24.0',
  platform: 'linux',
  fixture_delay_ms: 100,
  client_ttft_ms: {
    p50: 136.49,
    p95: 161,
    p99: 161.25
  },
  client_total_ms: {
    p50: 219.28,
    p95: 248.05,
    p99: 249.05
  },
  gateway_minus_provider_ms: {
    p50: 14,
    p95: 23.2,
    p99: 26.5
  },
  client_minus_provider_ms: {
    p50: 33.67,
    p95: 51.79,
    p99: 52.32
  }
}
