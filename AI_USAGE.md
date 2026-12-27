# AI usage log

The project was built with assistance from Codex. The challenge permits AI tools and requires the entrant to explain the submitted code. This log records the scope of that assistance.

| Area | Assistance | Evidence to review |
| --- | --- | --- |
| Planning and research | Parsed the challenge, mapped M1–M8, selected a single-volume design, reviewed provider, tracing, embedding and hosting documentation. | RESEARCH.md and ARCHITECTURE.md |
| Implementation | Generated and revised the gateway, adapters, schema enforcement, control API, SQLite ledger, queue, eval worker, refund agent, MCP, dashboard and browser checks. | Source modules and their tests |
| Testing | Wrote deterministic providers, illustrative local history, integration tests, HTTP fault cases, load harness, browser checks and deployment smoke script. | tests/, public/verify.js, scripts/smoke.js |
| Corrections | Fixed playground key handling, the missing redaction endpoint, semantic threshold calibration, SSE usage normalization, transactional holds and streaming interruption behavior. | Regression cases, privacy.js, gateway.js and providers.js |
| Delivery | Wrote Docker and Render configuration, CI, setup scripts, technical documentation, benchmark notes and a rehearsal guide. | Dockerfile, render.yaml, .github/, scripts/, WALKTHROUGH.md |

**Verification boundary.** Simulation uses fixture replies and seeded history. Browser test results and local benchmarks were produced with fixtures. Adapter tests inject HTTP responses at the network boundary. Live model quality, live billing and public uptime require the entrant’s provisioned provider accounts and deployed endpoint.

**Entrant review.** The entrant supplied the problem and selected the Docker approach. Before making a personal declaration, review the code, run a credentialed smoke test, exercise promotion and failover, and be prepared to change a route or explain a failed trace during the walkthrough. Record any subsequent human edits and live measurements here.


### Second iteration

Codex migrated the upstreams to Groq and Gemini and used one locally configured credential per provider. Live checks confirmed both routes. Truncated output prevented a cache fill in a first probe. A quota failure also triggered an alternate provider in an initial benchmark. Those observations led to a bounded prompt, strict target enforcement, cooldown handling and coverage reporting. Codex added the routing lab, trace evidence, prompt comparison drill-down and a session-scoped refund ledger. Live measurements are in docs/live.md.

### Release review

The entrant requested a public GitHub repository, QA with fixes, and a subsequent research-only review. Codex coordinated these in sequence. The first publication used the four existing project commits after checking tracked file paths and credential exclusions. The release process rechecks real upstream configuration separately from offline CI and records any remaining public hosting requirements in DEPLOY.md.

The QA pass added regressions for partial policy edits, cache eligibility, multipart text, empty tools, shadow routing, incomplete streams and usage reconciliation. A third, research-only agent reviewed single-host constraints after publication and QA. Codex implemented admission caps, commit receipts, drain behavior, aggregate reuse and the dashboard capacity panel. The 50-stream and 500-request experiments used isolated fixtures. Their provider and client timing boundaries are documented in README.md.

### Gateway pool and capacity review

Codex implemented a multi-process gateway, shared admission, bounded per-team queues, optional Redis exact reuse, SQLite fallback and a browser-driven simulated streaming drill. The benchmarks in public/measurements.js came from isolated Docker runs. The drill uses temporary keys and the running simulator. Both avoid external inference. Tests cover shared RPM and wallet races, cancellation, expiry, key revocation and Redis behavior.
