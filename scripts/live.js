// An isolated loopback profile alongside the public demo on port 8080.
import { loadEnvFile } from 'node:process'
loadEnvFile('.env')
if (!process.env.GROQ_API_KEY || !process.env.GEMINI_API_KEY) {
  console.error('Set GROQ_API_KEY and GEMINI_API_KEY in .env. Run npm run check to verify settings.')
  process.exit(1)
}
process.env.PORT = String(process.env.LOCAL_LIVE_PORT || 8081)
process.env.CONTROL_PORT = '7401'
process.env.AGENT_PORT = '7403'
process.env.RELAY_LOCAL = '1'
await import('../start.js')
