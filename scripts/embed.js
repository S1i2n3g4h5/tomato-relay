import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
const expected = {
  'config.json': '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
  'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
  'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'
}
const base = process.argv[2] || './data/mini'
const digest = (b) => createHash('sha256').update(b).digest('hex')
for (const [name, sum] of Object.entries(expected)) {
  const dest = base + '/' + name
  const existing = await readFile(dest).catch(() => null)
  if (existing && digest(existing) === sum) continue
  const r = await fetch('https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/' + name, {
    signal: AbortSignal.timeout(120000)
  })
  if (!r.ok) throw Error('Model download failed: ' + r.status)
  const bytes = new Uint8Array(await r.arrayBuffer())
  if (digest(bytes) !== sum)
    throw Error('Model file changed. Review upstream before updating checksums: ' + name)
  await mkdir(dirname(dest), { recursive: true })
  await writeFile(dest, bytes)
}
console.log('MiniLM files verified at ' + base)
