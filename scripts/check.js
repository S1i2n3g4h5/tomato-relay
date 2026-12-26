import { existsSync, accessSync, constants } from 'node:fs'
import { execFileSync } from 'node:child_process'
if (existsSync('.env')) process.loadEnvFile('.env')
const env = process.env
let failed = false
const inspect = (name, pass) => {
  console.log((pass ? 'PASS  ' : 'NEEDS ') + name)
  if (!pass) failed = true
}
const [major, minor] = process.versions.node.split('.').map(Number)
inspect('Node 24.15 or newer', major > 24 || (major === 24 && minor >= 15))
inspect('Node dependencies', existsSync('node_modules/express/package.json'))
inspect('MiniLM model', existsSync((env.EMBED_PATH || './data/mini') + '/onnx/model_quantized.onnx'))
inspect(
  'Administrator and service secrets',
  env.ADMIN_TOKEN?.length >= 32 && env.SERVICE_TOKEN?.length >= 32 && env.SERVICE_TOKEN !== env.ADMIN_TOKEN
)
for (const k of ['GROQ_API_KEY', 'GEMINI_API_KEY']) inspect(k, !!env[k]?.trim())
inspect('Evaluation hooks', env.ENABLE_EVAL === 'true')
inspect('Spend limit', Number(env.GLOBAL_BUDGET_INR || 500) > 0)
const dir = env.DATA_DIR || './data'
if (existsSync(dir)) {
  try {
    accessSync(dir, constants.W_OK)
    inspect('Writable data directory', true)
  } catch {
    inspect('Writable data directory', false)
  }
}
if (existsSync('.git')) {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0')
  inspect(
    'Private files excluded from index',
    !files.some(
      (f) => f === '.env' || f.startsWith('data/') || f.startsWith('node_modules/') || /\.sqlite/.test(f)
    )
  )
}
if (env.GEMINI_MODEL) inspect('Gemini model configured', /^gemini-/.test(env.GEMINI_MODEL))
if (env.GROQ_MODEL) inspect('Groq model configured', !!env.GROQ_MODEL.trim())
process.exitCode = failed ? 1 : 0
