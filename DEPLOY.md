# Local setup, public release and handoff

The public challenge needs a persistent link through 31 January. Use one always-on instance, a mounted disk, two active model projects and the public Git remote that you control. Publish the main branch from the local Git folder. A ZIP contains the same tracked files and excludes the local Git directory.

## What you supply

| Setting | Where it comes from | Used by |
| --- | --- | --- |
| GROQ_API_KEY | [Groq Console](https://console.groq.com/keys), with quota and model access | Gateway only |
| GEMINI_API_KEY | [Google AI Studio keys](https://aistudio.google.com/api-keys) with available billing and model access | Gateway only |
| ADMIN_TOKEN | Local setup or a generated host secret | Workspace admin sign-in and MCP |
| SERVICE_TOKEN | A second independently generated host secret | Internal calls from the agent and worker |
| Public GitHub repository | Published source linked below | Source review, CI and hosting |
| Hosting account | Render Blueprint with paid persistent disk or your own TLS-terminated Docker host | Public UI and HTTP contract |

The local .env already has generated admin and service tokens after setup. Enter only the two provider keys there. Keep provider keys, administrator tokens, clipboard exports, SQLite, embeddings and logs out of version control. Use environment-mounted secrets for deployments. A team key minted by the public hook has a small allowance. An administrator token can edit budgets and revoke keys.

### Capacity settings

Use one gateway instance per local disk. Set MAX_IN_FLIGHT, TEAM_MAX_IN_FLIGHT and TRACE_CAPACITY as positive integers. Defaults are 96, 64 and 4096. Set lower values when upstream concurrency or RAM is limited. Keep GLOBAL_RPM and the INR cap aligned with actual project quotas. Allow 30 seconds for SIGTERM. In the administrator workspace, inspect Providers → Gateway capacity after a restart. Counters refer to the current process. Run npm run burst in a disposable sandbox to check overload and recovery with simulated traffic.

### Local credentialed run

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run setup
notepad .env
npm.cmd run check
npm.cmd run live
```

Open http://127.0.0.1:8081. In another terminal run `npm.cmd run smoke -- http://127.0.0.1:8081`. Check the response for both pinned providers. Service logins use the bottom-left workspace control and ADMIN_TOKEN. For provider access a bearer key from Playground is sufficient. Provider secrets stay on the server.

### Publish a revision

The public source is [S1i2n3g4h5/tomato-relay](https://github.com/S1i2n3g4h5/tomato-relay). The local workspace tracks origin/main. A new contributor can clone it with Git. Use the branch that corresponds to the running service in the walkthrough.

```powershell
git status --short
git log -1 --oneline
git ls-files .env 'data/*' 'node_modules/*'
npm.cmd test
git push origin main
```

The third command should print nothing. Commit the intended changes before pushing. After pushing, check the [container workflow](https://github.com/S1i2n3g4h5/tomato-relay/actions/workflows/verify.yml) for the exact commit.

## Render deployment

1. Connect the public repo at [Render Blueprints](https://dashboard.render.com/blueprints). Review render.yaml. It selects a paid Standard web service, one 1 GB persistent disk at /app/data and a Docker build. Confirm the plan charge in your own account. Keep one replica.
2. Add the two provider secrets when Render requests them. The Blueprint generates independent workspace secrets and sets ENABLE_EVAL=true. Store your private administrator token in your password manager. Do not give admin access to public visitors.
3. Verify startup in the service logs, particularly the model checksum, disk initialization and live banner. Confirm /health shows live and MiniLM. The health endpoint confirms startup. Only the live smoke test checks provider credentials, model entitlements and available credits.
4. Run the public smoke command below. Repeat from an incognito browser without stored cookies. Play with the gateway, inspect Verification and run the refund comparison. The default comparison sends 24 short completions and uses the support team's allocation.
5. Confirm persistence by creating a throwaway team, restarting once from the host and checking that its policy remains available. Verify TLS and streaming response times from the public URL. Avoid scale-to-zero and keep the service, disk and provider projects funded through the judging window.

Render keeps files only under the disk mount across restarts. A disk belongs to a single service instance. A disk-backed deployment can have a short restart gap. See the [persistent disk instructions](https://render.com/docs/disks) and [Blueprint fields](https://render.com/docs/blueprint-spec).

### Other Docker hosts

The Dockerfile accepts the hosting platform's PORT variable. Expose only the public web port. Set the complete env file on the host, mount a writable directory at /app/data for the node user and configure HTTPS at the ingress. For Compose, the included file binds 127.0.0.1:8082 on the host. Point an HTTPS reverse proxy at that address. Disable response buffering, allow long-lived event streams and keep the connection timeout above the retry window. Use a named volume or a dedicated local SSD. Back up the live ledger using a SQLite-aware snapshot.

### Live acceptance

```powershell
$deployment = 'https://YOUR-SERVICE.onrender.com'
Invoke-RestMethod "$deployment/health"
npm.cmd run smoke -- $deployment
```

The command creates disposable evaluation teams and sends billable requests. It requires distinct results from both pinned providers, verifies forced tool calls and streaming failover, then checks an ineligible order. It refuses the fixture server unless explicitly invoked with --simulation. The same script is available under **Actions → Verify public gateway → Run workflow**. The workflow uses the supplied HTTPS origin. No admin token is required.

For final judging, keep ENABLE_EVAL=true and both public endpoints accessible. The trial hook is a deliberate public exception. It accepts up to 300 rpm and ₹25 per evaluation team, with conservative default limits. Each key also has a token quota. MAX_TEAMS_PER_MINUTE, GLOBAL_RPM and GLOBAL_BUDGET_INR cap deployment activity. Defaults are 60 new teams per minute, 300 calls per minute and ₹500 cumulative accounted usage. The ledger persists on restart. Revisit the limit if judges have consumed it. Forwarded clients behind a shared ingress can also share an IP limit. Set spending controls at both upstream accounts. After judging set ENABLE_EVAL=false, restart and revoke trial access if reusing the deployment. Disabling issuance leaves existing keys valid until revoked or exhausted.

## Triage by symptom

| Symptom | What to check |
| --- | --- |
| Server exits on startup | Node version, distinct tokens, provider keys, unused loopback ports, data directory ownership and embedding checksums. |
| Provider falls back on every call | Pin each name with cache bypass and open its newest trace. Check the attempt status and model access. 401/403 indicates credentials or project access. 429 indicates capacity or quota. |
| 429 before a request | Read error.message. Compare active holds, team budget and token allowance, rolling key count and the platform limit. Lower max_tokens for a small remaining allowance. |
| Frequent stale or incorrect cached response | Set TTL to zero for the team. Reproduce the pair with a bypass and compare redaction, route, scope and similarity before tuning the threshold. |
| Trace absent | Verify the request ID and range. Allow one batch interval. At high load use the latest 100 rows and inspect trace process health. |
| Evals fail or cost looks wrong | Check the scoped key, actual served provider, token availability, caller matrix and custom model pricing. The sample dataset uses exact labels. |
| Empty charts after deploying | Production begins with an empty trace table. Run Verification and the reference evaluation. The 24-hour chart updates automatically. |
| Container restarts | Check for a mounted writable disk, only one writer group, enough disk space and receiver process startup. |

## Submit

- Check the public creation timestamp, signed-out repository access and visible README, ARCHITECTURE.md and AI_USAGE.md.
- Confirm the live smoke workflow is green against the exact URL you will submit. Record the date, base URL, commit and provider IDs privately.
- Verify the judge has access to the dashboard, reference comparison, playground, service tools and traces in a clean session. The public view permits synthetic demonstrations. Keep policy writes private.
- Read [WALKTHROUGH.md](WALKTHROUGH.md) and practice the failure and cache explanations. Confirm the contest's personal authorship and understanding declaration yourself. The form locks links when submitted.
- Use [SUBMISSION.md](SUBMISSION.md) for a three-line draft. Leave the service running through the required date.

## Provider preflight after the migration

- Use GROQ_API_KEY and GEMINI_API_KEY in the host's secret panel. The Blueprint creates ADMIN_TOKEN and SERVICE_TOKEN. A deployment has its own ledger. Enable ENABLE_EVAL for the official grader.
- Review GROQ_MODEL and GEMINI_MODEL against the two projects you will actually use. The validated defaults appear in .env.example. Keep volume data and credentials outside the public checkout. The embedding download in Docker verifies hashes during build.
- Set a cost ceiling in the provider accounts and update the pricing constants in providers.js if your model pair has different rates. Sufficient headroom matters for the 24-sample eval job. A provider cooldown can delay completion or produce partial coverage.
- After deploying, run the smoke probe and node scripts/wire.js with the same public HTTPS origin. On the target, open Routing lab, issue two streams and check the receipts. Open Evaluations and run the v1 and v2 reference matrix. For v2 and v3 use the administrator comparison.
- The local environment has its own live ledger. Published workspaces seed version 1. Promotion belongs to each workspace. A Docker bind on localhost and a running desktop service are local execution targets. Use the persistent hosted service URL for judging.
