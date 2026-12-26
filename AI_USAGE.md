# AI usage log

The project was built with assistance from OpenAI Codex. The challenge permits AI tools and requires the entrant to explain the submitted code. This log records the scope of that assistance.

| Area | Assistance | Evidence to review |
| --- | --- | --- |
| Planning and research | Parsed the challenge, mapped M1–M8, selected a single-volume design, reviewed provider, tracing, embedding and hosting documentation. | RESEARCH.md and ARCHITECTURE.md |
| Implementation | Generated and revised the gateway, adapters, schema enforcement, control API, SQLite ledger, queue, eval worker, refund agent, MCP, dashboard and browser checks. | Source modules and their tests |
| Testing | Wrote deterministic providers, illustrative local history, integration tests, HTTP fault cases, load harness, browser checks and deployment smoke script. | tests/, public/verify.js, scripts/smoke.js |
| Corrections | Fixed playground key handling, the missing redaction endpoint, semantic threshold calibration, SSE usage normalization, transactional holds and streaming interruption behavior. | Regression cases, privacy.js, gateway.js and providers.js |
| Delivery | Wrote Docker and Render configuration, CI, setup scripts, technical documentation, benchmark notes and a rehearsal guide. | Dockerfile, render.yaml, .github/, scripts/, WALKTHROUGH.md |

**Verification boundary.** Simulation uses fixture replies and seeded history. Browser test results and local benchmarks were produced with fixtures. Adapter tests inject HTTP responses at the network boundary. Live model quality, live billing and public uptime require the entrant’s provisioned provider accounts and deployed endpoint.

**Entrant review.** The entrant supplied the problem and selected the Docker approach. Before making a personal declaration, review the code, run a credentialed smoke test, exercise promotion and failover, and be prepared to change a route or explain a failed trace during the walkthrough. Record any subsequent human edits and live measurements here.
