# Tomato Relay architecture

The single deployed image starts four services plus one to eight gateway processes. Only the gateway accepts public connections. Control and agent bind to loopback. Two workers have no listening socket. The supervisor initializes the ledger, passes only the required tokens to each child, relays trace events over IPC and stops the group if a process exits.

```mermaid
flowchart LR
  Client[SDK or browser] --> L[Round-robin TCP listener]
  L --> G[Gateway pool]
  G <-->|Permit and release| D[Admission supervisor]
  G -->|Optional exact hit| H[(Private Redis)]
  G -->|HTTP| C[Control API, admin UI and MCP]
  G -->|HTTP| A[Refund agent]
  A -->|Bearer and tools| G
  G -->|redacted chat or SSE| P[Groq or Gemini]
  G -->|metadata over IPC| Q[Supervisor queue]
  Q --> T[Trace worker]
  T -->|batches| S[(SQLite WAL)]
  G -->|key, policy, hold, cache, settlement| S
  C -->|configuration, metrics and jobs| S
  A -->|mock ledger| S
  R[Eval and shadow worker] -->|claim jobs| S
  R -->|authenticated chat| G
```

## Follow one request

1. **Authenticate and meter.** Hash the bearer token, join the active key to its team, then apply a rolling 60-second per-key window. A rejected request gets an SDK-compatible error and request ID. The live gateway also checks a shared RPM ceiling.
2. **Resolve input.** Validate the supported chat surface, optionally expand a pinned or active prompt and apply topic policy plus PII replacement to input values. The traces contain counts and flags. MiniLM runs on the host. Redacted prompts reach the external API.
3. **Choose a route.** An explicit model pins the primary. For auto and unknown models, the policy chooses price, a 0.8/0.2 latency EWMA, or a configured quality preference. A randomized request-ID bucket optionally switches to the alternate arm. Chaos bypasses reuse and targets a separate test circuit.
4. **Check cache.** Short single-user questions with stable settings are eligible. On a hit, emit a fresh completion ID and zero new usage. Cache isolation includes team, selected provider, generation settings and policy context. Review privacy.js for exact exclusions.
5. **Reserve atomically.** A short BEGIN IMMEDIATE transaction re-reads capacity and outstanding holds, then reserves token and rupee headroom. The request waits for the upstream outside the transaction. Parallel keys draw from the same team pool. A conservative size allowance can reject a request that would have had a cheap, short answer.
6. **Complete or stream.** Dispatch with a deadline. Parse SSE across byte boundaries, retain tool argument fragments and observe final usage. Apply write backpressure. A JSON-schema request buffers the result, validates it and can ask once for repair. A second failure returns 422. Settlement releases the hold and increments the team ledger under one transaction, including valid usage from the first repair attempt.
7. **Finish.** The HTTP path includes policy decisions, cache search, capacity reservation, forwarding, optional repair, settlement and response writes. Normal text streams reach the caller before completion. The gateway sends one small trace object via IPC in finally. The trace writer batches at most 256 items every 40 ms. The client never waits for trace insertion, percentiles or background eval completion.

## Failure behavior

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Open: Three consecutive transient attempt failures
  Open --> Probe: First request after 15 seconds
  Probe --> Closed: Success resets counters
  Probe --> Open: Failure restarts cooldown
  Closed --> Closed: Successful completion
```

Each provider normally gets at most two attempts. The delay before retry is jittered between 25 and 60 ms. At most one half-open probe proceeds. While it is in flight, other requests can use the alternate. A pinned provider can fall back. Client input errors short-circuit. An injected outage uses its own failure counter and skips cache reads, keeping actual provider health independent.

Before the first event the upstream is replaceable. After the first delta, switching could duplicate text or tool calls. An interrupted stream ends with an error and records partial accounting. If no exact usage is available, the attempt marks an estimate. Unknown provider billing after a timeout needs reconciliation with provider invoices.

## Cache correctness

Short text goes through a local 384-dimensional MiniLM mean-pooled, normalized encoder with a configurable cosine threshold. Demo without weights uses a sparse concept embedding. The cache inspects up to 100 current rows per scope. It requires matching normalized terms in order, preserving entity and direction. Numbers, negation, time-sensitive terms, detected PII, tools, structured output, active experiments, multiple turns and sampling above zero trigger bypass. Scope and expiry live in the database. Policy runs before lookup, so newly blocked questions cannot leak through a hit. Completed, eligible, nonstreamed replies without fallback can populate the cache. Reuse may serve a later streaming request as buffered chunks.

This deliberately sacrifices recall. A narrow vocabulary and a finite list of risky markers leave language-dependent edge cases. Disable TTL for sensitive teams. A threshold can only trade recall for precision on the eligible set. See [the measured paraphrase examples](RESEARCH.md).

## Control data and privacy

| Table | Important state | Consistency boundary |
| --- | --- | --- |
| teams, keys | budgets, cumulative counters, policy, hash, prefix, active bit | One database lookup authenticates a request. Keys are generated randomly and shown once. |
| holds | trace ID, team, rupees, token allowance, timestamp | Serialize admission and settlement per database. A ten-minute reap handles abandoned holds. |
| cache | scope hash, question, vector, answer, expiry | Tenant-specific entries. Cacheable text and generated answers persist on the volume until expiry. |
| prompts, datasets | immutable versions, live pointer, labeled cases | Transactional version allocation and promotion. Pin a version to reproduce a run. |
| jobs | kind, state, payload, result, timestamp | One worker claims pending work. Eval rows persist sample trace IDs, latency, cost and errors. Shadow stores eligible redacted inputs temporarily, then clears payload. Interrupted work is marked explicitly. |
| traces | timestamps, status, team, model, tokens, INR, latency, hit, fallback, attempt details | Eventual, duplicate-resistant inserts indexed by time and team. |
| orders | item, amount, state, receipt | A bounded tool loop checks the exact order ID and prior lookup. One write transaction checks eligibility and the existing receipt. |
| audit, workspace | configuration changes, mode, service-key fingerprint | Durable admin history and mode guard. Demo history and live traffic use distinct directories. |

The dashboard is a public challenge view. It exposes sanitized traces, aggregates, prompt examples and test cases. The admin bearer protects mutations, full policy configuration, key controls and MCP. Team keys only authorize model endpoints. The viewer can mint short-budget eval keys when enabled. Filtered patterns cover common Indian identifiers and Devanagari digits. Pattern detection misses obfuscation and context-dependent personal information. Avoid real customer data in this public demo.

## Gateway pool

One Node cluster primary distributes new connections round-robin. Each keep-alive connection stays with its worker through every SSE delta. GATEWAY_WORKERS defaults to one and supports up to eight. Each worker has its own MiniLM encoder, provider latency estimates and circuit breakers. Extra workers increase memory consumption. A worker failure stops the group so the container supervisor can restart it consistently.

The supervisor grants team and host slots via IPC. The same sliding RPM window applies to a key across workers. A single team can occupy at most 64 active and 32 waiting calls by default. The scheduler cycles through eligible teams and preserves arrival order within each team. A full team queue gives 429. A full host queue or an expired wait gives 503. QUEUE_CAPACITY defaults to 512, QUEUE_TIMEOUT_MS to 5000. Setting QUEUE_CAPACITY=0 restores immediate rejection. A disconnect cancels pending work. Waiting holds no funds, provider connection or embedding computation. The gateway reloads authorization after waiting and rechecks the wallet transactionally before dispatch. Trace credits are divided across workers and returned to the sender after commit.

Redis is optional. Eligible exact requests first check a hashed key scoped to the ledger session, team, route, settings, topics and cache policy. An exact SQLite lookup avoids running MiniLM on a repeat even with Redis disabled. Semantic matching follows only on an exact miss. A Redis hit never extends expiry. A disconnected or slow server falls back to SQLite with a 35 ms per-command timeout. The sidecar stores answer data, uses bounded memory and runs only on the internal Compose network. SQLite retains the budget ledger. Multi-host writes still require a shared transactional database and a cross-host scheduler.

## Capacity and shutdown

- **Admission.** One gateway process owns the counters. It authenticates the key and checks the team ID across all active keys before incrementing RPM, computing an embedding or reserving money. TEAM_MAX_IN_FLIGHT defaults to 64. MAX_IN_FLIGHT defaults to 96. A busy team receives HTTP 429 and a busy host receives HTTP 503. Both send Retry-After of one second. Wait at least that long and add jitter. A stream holds its slot through retries, repair and fallback. The finally block releases it on every exit.
- **Trace capacity.** Each chat handler reserves one of 4,096 slots before dispatch. A slot includes work in progress, supervisor IPC and pending writes. The trace process returns the batch count only after the transaction commits. At saturation a new call receives HTTP 503 with trace_backlog before spending money. Those refusals have a counter only. A blocked writer can therefore pause new dispatch without an unbounded queue.
- **Stop.** SIGTERM or supervisor disconnect closes the HTTP listener. Existing calls settle, then the gateway waits for every trace commit receipt. A 25-second deadline forces termination with a failing exit code. Compose grants 30 seconds. A forced exit can lose uncommitted metadata. The shutdown test observes a real hold before requesting a drain, reads the SSE terminator and reopens the ledger state after exit.
- **Dashboard.** Aggregate series are reused for one second for each of three supported ranges. The asOf field identifies the aggregation time. Traces, keys, authorization, policies and jobs are read on each request. Capacity is an admin-only sample sent once a second. Counters reset at process startup.

## Where it breaks at 10× traffic

| Likely constraint | Evidence to collect | Next change |
| --- | --- | --- |
| Vendor throttles and sustained connections | 429s, retries, TTFT and open probes by provider | Contract more upstream capacity, tune queue deadlines and add a fixed retry budget. |
| One SQLite writer | Lock wait, hold age and WAL size | Put atomic holds and charge reconciliation in Postgres. Add request-ID uniqueness to a durable settlement journal. |
| CPU and linear similarity search | Embedding p95 and rows scanned per hit | Run batched inference outside the event loop and use a tenant-filtered ANN index followed by the same guard checks. |
| Process memory | Per-key windows, shadow lag and IPC backlog | Move rolling windows into centralized atomic storage, replace process-local trace credits with a durable broker with deduplicating consumers. |
| Dashboard queries | Rows in range, query time and trace lag | Replace one-second summary reuse with preaggregated time buckets. Store full analytical events separately from transactional writes. |

The deployed topology assumes one replica with a durable local filesystem. SQLite WAL coordinates processes on one host. Multiple replicas would each see independent circuit state, RPM windows and evaluation workers, and a network-mounted SQLite file would break the local-lock assumption. A crash between upstream completion and settlement may leave vendor usage outside the ledger. The diagnostic queue favors availability over guaranteed delivery.

## Source map

| Module | Responsibility |
| --- | --- |
| start.js, db.js | Supervisor, environment checks, seed records, prepared statements, SQL transactions |
| admission.js, capacity.js | Fair scheduling, host-wide quotas, trace credits and worker counters |
| hot-cache.js | Optional exact Redis reuse, expiry, fallback and telemetry |
| gateway.js | Contract, rate admission, holds, schema repair, SSE, response and trace lifecycle |
| providers.js | Route ranking, billing rates, upstream HTTP and SSE, circuit states and explicit simulation |
| privacy.js | Language normalization, redaction, topic enforcement and similarity search |
| control.js, public/ | Admin actions, dashboard aggregation, MCP, interactive checks and UI |
| traces.js | Trace queue consumer and retention |
| runner.js | Evaluation and shadow jobs that call the gateway |
| agent.js | Tool definitions, order identity, eligibility, receipts and response loop |
| fixtures.js | Local demo history only |
| tests/ | Contract and upstream fault tests, load harness |


## Pinned comparisons and receipt isolation

Benchmark samples carry X-Tomato-Pin with value strict. The runner never grades a fallback as the original model. It can wait once for an explicitly returned cooldown up to 90 seconds and keeps the first attempt ID. The breaker honors a positive Retry-After from a 429. Ordinary user traffic retains alternate dispatch before any emitted event. Provider health counts attempts, excluding cache hits and injected failures. Served traffic counts final destinations. Recovery drills appear separately.

Routing lab sends two concurrent calls with cache disabled. First visible text uses the browser clock. The trace timer reports the first upstream event, which can be a role delta. The lab joins each stream with a delayed trace receipt. Its export excludes the team key, user prompt and generated text. Thirty-day spend scales a single pair at the selected daily volume. A longer answer, price change or currency movement changes the estimate.

Refund sessions use one random UUID per browser tab. A new sandbox creates an independent receipt namespace. The payment tool verifies a prior lookup in the current loop, the original order ID, request intent and eligibility inside the ledger flow. Receipts use a unique session and order pair. Agent startup reaps mock receipts older than 30 days. Clients omitting session use the original shared example ledger. Tool declarations and results pass through the gateway. Only an issue_refund receipt from the current turn qualifies as a newly issued refund.
