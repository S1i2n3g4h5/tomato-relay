# Start and present the live gateway

On this Windows machine, the live Node profile is at http://127.0.0.1:8081 and the persistent Compose profile is at http://127.0.0.1:8082. Port 8080 is the simulation workspace. Look for the green **Live** indicator and the provider names on /health.

For the deployed version, [open Railway](https://relay-production-35c8df25.up.railway.app/#lab). It operates independently of the local processes below.

## Restart after a reboot

1. Open the project in PowerShell. Run npm.cmd run check and then npm.cmd run live. Use another terminal for tests. The local configuration uses the private ignored .env and the existing model directory.
2. For Docker, start Docker Desktop and run docker compose -p tomato-relay-live up -d --build --wait. The named volume is associated with that Compose project.
3. For administrator actions use the local ADMIN_TOKEN through the bottom-left account picker. New viewers can run Routing lab with an automatically provisioned capped trial key. The prompt registry and evaluation history persist on the selected volume.
4. A second copy of the project needs npm.cmd ci --ignore-scripts, npm.cmd run setup, and two API keys. The public source ZIP deliberately excludes private configuration and account data. Render will generate distinct administrator and service secrets. Configure only the two upstream credentials manually.

## Three-minute demo

| Time | Action | What to show |
| --- | --- | --- |
| 0:00 | Routing lab → Compare streams | First visible text arrives at different times. The estimates come from the recorded usage. Change daily volume to recompute the projection. |
| 0:40 | Fail Groq → Compare streams | Observe the recovered lane and the unchanged direct Gemini lane. Inspect the receipt and critical path. |
| 1:15 | Evaluations → Review | Locate case six. Compare the v2 status error and the corrected v3 result. Show the exact model and latency. |
| 2:05 | Refund agent → New sandbox → Resolve request twice | Show the tool calls, prior receipt and one ledger reference. A delivered order requires manual review. |
| 2:45 | Verification | Run checks and inspect the evidence report. An incognito browser can run the same contract. |

See DEPLOY.md for the publishing commands. The public origin must outlive the local machine. Keep the evaluation hooks enabled for the judging window.
