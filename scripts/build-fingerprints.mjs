// Précalcule l'empreinte d'image de chaque carte du catalogue (images low.webp de TCGdex).
// Pendant le scan, la photo est comparée à toutes ces empreintes en quelques millisecondes.
//
// Usage : node scripts/build-fingerprints.mjs   (après build-catalogue.mjs)
// Sortie : public/catalogue/fp.bin  ([u32 n][n × 8 u32] little-endian) + public/catalogue/fp-ids.txt
// Cache  : .cache/images/<lang>/<setId>/<localId>.webp  (relancer ne retélécharge rien)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { fingerprint, FP_WORDS } from '../src/lib/fingerprint.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CAT = join(ROOT, 'public', 'catalogue')
const CACHE = join(ROOT, '.cache', 'images')
// Ordre de préférence de l'image : l'illustration est la même, seul le texte change.
const LANG_ORDER = ['fr', 'en', 'de', 'it', 'es', 'pt']
// Prudent avec le serveur d'images de TCGdex (le cache évite de tout retélécharger ensuite).
const CONCURRENCY = 4

const index = JSON.parse(readFileSync(join(CAT, 'index.json'), 'utf8'))
const jobs = new Map() // cardId → { url, file }
for (const lang of LANG_ORDER) {
  if (!index[lang]) continue
  const cat = JSON.parse(readFileSync(join(CAT, `${lang}.json`), 'utf8'))
  for (const [si, localId, , , , , hasImage] of cat.cards) {
    const s = cat.sets[si]
    const id = `${s.id}-${localId}`
    if (!hasImage || jobs.has(id)) continue
    jobs.set(id, {
      url: `https://assets.tcgdex.net/${lang}/${s.s}/${s.id}/${encodeURIComponent(localId)}/low.webp`,
      file: join(CACHE, lang, s.id, `${localId.replace(/[^\w.-]/g, '_')}.webp`),
    })
  }
}
console.log(`${jobs.size} cartes avec image`)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function getImage({ url, file }) {
  if (existsSync(file)) return readFileSync(file)
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url)
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, buf)
      return buf
    } catch {
      await sleep(500 * attempt)
    }
  }
  return null
}

const entries = [...jobs.entries()]
const ids = []
const fps = []
let done = 0
let missing = 0
const t0 = Date.now()
let next = 0
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < entries.length) {
      const [id, job] = entries[next++]
      try {
        const buf = await getImage(job)
        if (!buf) {
          missing++
        } else {
          const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
          ids.push(id)
          fps.push(fingerprint(data, info.width, info.height))
        }
      } catch {
        missing++
      }
      if (++done % 1000 === 0) {
        const rate = done / ((Date.now() - t0) / 1000)
        console.log(`  ${done}/${entries.length} (${rate.toFixed(0)}/s, reste ~${((entries.length - done) / rate / 60).toFixed(1)} min)`)
      }
    }
  }),
)

// Tri par identifiant pour un fichier stable d'une exécution à l'autre.
const order = ids.map((_, i) => i).sort((a, b) => (ids[a] < ids[b] ? -1 : ids[a] > ids[b] ? 1 : 0))
const bin = Buffer.alloc(4 + order.length * FP_WORDS * 4)
bin.writeUInt32LE(order.length, 0)
order.forEach((i, k) => {
  for (let w = 0; w < FP_WORDS; w++) bin.writeUInt32LE(fps[i][w], 4 + (k * FP_WORDS + w) * 4)
})
writeFileSync(join(CAT, 'fp.bin'), bin)
writeFileSync(join(CAT, 'fp-ids.txt'), order.map((i) => ids[i]).join('\n'))
console.log(`${order.length} empreintes écrites (${missing} images absentes) en ${((Date.now() - t0) / 60000).toFixed(1)} min`)
