# Local verification record

[Browser report with observed statuses and timings](verification.png)

A clean Git export also passed a lockfile-only dependency install, all 19 Node tests and the setup script. The same setup provisioned MiniLM from the public model files.

| Run | Result | Upstream |
| --- | --- | --- |
| Linux production image | 19/19 passing with network disabled, CPU MiniLM enabled | Fixtures and local adapter responses |
| Browser verification | 11/11 passed in Chromium. Includes policy failures, semantic cache, scoped key reuse, forced chaos, tool selection and trace arrival | Fixtures |
| Browser workflow | Desktop and mobile layout inspected. Exposed then fixed an incorrect session storage key and missing PII preview endpoint. Verified streamed output, simulated fallback, evaluation matrix, policy modal, order receipt and MCP reply | Fixtures |
| Isolated production entrypoint | Startup health, live flag, MiniLM, empty traffic, public viewer, eval team provisioning and zero-budget rejection passed in a network-disabled container with placeholder settings | No provider inference |
| Python OpenAI client | Model discovery, normal and streamed tool requests with usage, and pinned fallback passed on loopback | Fixtures |
| HTTP deployment smoke | Local --simulation mode passed. The default mode requires a real deployment with both keys | Fixtures |
| Sustained burst | 50 of 50 completed. See README for timer boundaries, p50/p95/p99 and the slower client measurements | 100 ms fixture |

To reproduce the container result from the repo root, run the following in order.

```sh
docker build -t tomato-relay:verified .
docker run --rm --init --network none tomato-relay:verified npm test
docker run --rm --init --network none tomato-relay:verified npm run load
```

For an independent client check start the demo, install the official Python package via python -m pip install openai, then run python scripts/sdk_check.py. The script defaults to loopback and requests a disposable key. Set TOMATO_URL for another gateway. A pointed live instance will incur model usage.

Keep the distinction between synthetic request history, new simulation requests, HTTP adapter fixtures and successful external inference explicit in the walkthrough. Live verification, repo publication and the public uptime window are recorded by the entrant after those account actions.
