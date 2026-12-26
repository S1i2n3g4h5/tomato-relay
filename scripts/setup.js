import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
const template = (await readFile('.env.example', 'utf8')).replaceAll('\r\n', '\n')
const token = () => randomBytes(36).toString('base64url')
const configured = template
  .replace(/^ADMIN_TOKEN=$/m, 'ADMIN_TOKEN=' + token())
  .replace(/^SERVICE_TOKEN=$/m, 'SERVICE_TOKEN=' + token())
  .replace(/^DATA_DIR=.*$/m, 'DATA_DIR=./data/live')
  .replace(/^EMBED_PATH=.*$/m, 'EMBED_PATH=./data/mini')
try {
  await writeFile('.env', configured, { flag: 'wx', mode: 0o600 })
  console.log('Created .env with private local tokens. Set GROQ_API_KEY and OPENAI_API_KEY there.')
} catch (e) {
  if (e.code !== 'EEXIST') throw e
  console.log('Using existing .env.')
}
execFileSync(process.execPath, ['scripts/embed.js'], { stdio: 'inherit' })
