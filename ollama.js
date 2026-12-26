import { request } from 'node:http'
import { redact } from './extract.js'

const MODEL = 'bge-m3'
const BATCH = 24
const MAX_NEW_VECTORS = 72

function embed(texts, keepAlive, signal) {
  const body = JSON.stringify({ model: MODEL, input: texts, keep_alive: keepAlive })
  return new Promise((resolve, reject) => {
    const call = request({
      hostname: '127.0.0.1',
      port: 11434,
      path: '/api/embed',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('error', reject)
      response.on('end', () => {
        try {
          if (response.statusCode !== 200) throw new Error('Ollama embedding request failed')
          const { embeddings } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!Array.isArray(embeddings) || embeddings.length !== texts.length || embeddings.some(vector =>
            !Array.isArray(vector) || vector.length === 0 || !vector.every(Number.isFinite))) {
            throw new Error('Ollama returned an incomplete vector batch')
          }
          resolve(embeddings)
        } catch (error) {
          reject(error)
        }
      })
    })
    call.on('error', reject)
    call.end(body)
  })
}

export async function searchWithVectors(archive, workspace, query, exclude, signal, encode=embed) {
  const pending = archive.pendingVectors(workspace, MODEL, exclude, MAX_NEW_VECTORS + 1)
  const rows = pending.slice(0, MAX_NEW_VECTORS)
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    const text = batch.map(row => redact(row.question).slice(0, 650) + '\n' + (row.interrupted ? '' : redact(row.reply).slice(0, 1000)))
    const vectors = await encode(text, '30s', signal)
    signal.throwIfAborted()
    archive.saveVectors(MODEL, batch, vectors)
  }
  const [vector] = await encode([redact(query)], 0, signal)
  signal.throwIfAborted()
  const keyword = archive.keywords(workspace, query, exclude)
  const semantic = archive.semantic(workspace, MODEL, vector, exclude, 16)
  const scores = new Map()
  for (const ranking of [keyword, semantic]) {
    ranking.forEach((id, index) => scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + index + 1)))
  }
  const ids = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a))
  return { ids, semantic, pending: pending.length > MAX_NEW_VECTORS }
}
