# Reproducing the load tests

[Read the results](../README.md) · [Capacity and shutdown](../ARCHITECTURE.md#capacity-and-shutdown)

```sh
npm test
npm run load
npm run burst:shed
npm run burst
npm run smoke -- http://127.0.0.1:8080 --simulation
# With both keys in the host and a live server running
node scripts/wire.js http://127.0.0.1:8081
```

The suite uses isolated temporary databases. HTTP adapter tests supply synthetic upstream responses including fragmented SSE, timeouts, throttling, a broken stream and a half-open circuit. The separate live workflow exercises the external service URL.

## 50 concurrent streams

Docker on Linux with Node 24, 50 warmed connections, 100 ms simulation delay. All **50 streams completed in 256 ms**. Each stream must supply usage and a terminal event. The driver joins every request to its persisted trace.

| Interval (ms) | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| Gateway handler minus provider | 14.00 | 23.20 | 26.50 |
| Client elapsed minus provider | 33.67 | 51.79 | 52.32 |
| Client to first SSE event | 136.49 | 161.00 | 161.25 |
| Client to final event | 219.28 | 248.05 | 249.05 |

The handler starts after JSON parsing. Provider time includes dispatch, parsing and stream forwarding. The handler met the 50 ms p95 threshold. Client overhead includes transport and scheduling and exceeded it by 1.79 ms. Both calculations subtract each request’s own provider interval.

## 500 streams across 40 teams

Run **npm run burst:shed** and **npm run burst**. Each command starts an isolated temporary sandbox with two HTTP workers, a shared ceiling of 96 active calls and a simulated 350 ms upstream. Each burst launches 500 client requests immediately. The teams bypass reuse. These runs disable external networking and provider quotas.

| Admission | Completed | Retryable 503 | Completed p95 | Wall time |
| --- | ---: | ---: | ---: | ---: |
| Reject at capacity | 165/500 | 335 | 1,224 ms | 1,494 ms |
| Round-robin team queue | 500/500 | 0 | 2,475 ms | 2,867 ms |

Queueing exchanged immediate rejection for higher latency. The two workers handled 258 and 242 requests. The queue peaked at 404 and wait p95 was 1,537 ms. A recovery probe returned 200. A second phase completed 500/500 calls at 50 concurrent while 10 dashboard viewers made 100 reads. Each run reconciled 1,001 trace IDs, zero spend on refusals and zero outstanding holds. Results vary with scheduling. See [recorded runs](../public/measurements.js).
