// Comparaison visuelle entre la photo et les images officielles des cartes candidates.
// Sert à départager plusieurs impressions d'une même carte (ex. 80 « Dracaufeu »)
// ou deux extensions de même taille, quand le numéro est illisible.
import { cardImageUrls, mapLimit } from './tcgdex'

const FW = 18
const FH = 25

/** Empreinte : image réduite à 18×25 en couleur, chaque canal centré-réduit. */
export function fingerprint(src: CanvasImageSource, w: number, h: number): Float32Array {
  const c = document.createElement('canvas')
  c.width = FW
  c.height = FH
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  // On ignore la bordure (couleur du cadre très proche entre cartes d'une même époque).
  const mx = w * 0.06
  const my = h * 0.05
  ctx.drawImage(src, mx, my, w - 2 * mx, h - 2 * my, 0, 0, FW, FH)
  const d = ctx.getImageData(0, 0, FW, FH).data
  const n = FW * FH
  const out = new Float32Array(n * 3)
  for (let ch = 0; ch < 3; ch++) {
    let s = 0
    for (let i = 0; i < n; i++) s += d[i * 4 + ch]
    const m = s / n
    let v = 0
    for (let i = 0; i < n; i++) v += (d[i * 4 + ch] - m) ** 2
    const sd = Math.sqrt(v / n) || 1
    for (let i = 0; i < n; i++) out[ch * n + i] = (d[i * 4 + ch] - m) / sd
  }
  return out
}

/** Corrélation entre deux empreintes : 1 = identiques, ~0 = sans rapport. */
export function similarity(a: Float32Array, b: Float32Array) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s / a.length
}

const cache = new Map<string, Promise<Float32Array | null>>()

function loadFingerprint(image: string): Promise<Float32Array | null> {
  let p = cache.get(image)
  if (!p) {
    p = (async () => {
      for (const url of cardImageUrls(image, 'low')) {
        try {
          const img = new Image()
          img.crossOrigin = 'anonymous'
          img.src = url
          await img.decode()
          return fingerprint(img, img.naturalWidth, img.naturalHeight)
        } catch {
          /* essai suivant */
        }
      }
      return null
    })()
    cache.set(image, p)
    if (cache.size > 600) cache.delete(cache.keys().next().value!)
  }
  return p
}

/** Similarité visuelle de la photo avec chaque image (null si l'image n'a pas pu être chargée). */
export async function visualScores(photo: HTMLCanvasElement, images: (string | undefined)[]) {
  const fp = fingerprint(photo, photo.width, photo.height)
  return mapLimit(images, 6, async (img) => {
    if (!img) return null
    const f = await loadFingerprint(img)
    return f ? similarity(fp, f) : null
  })
}
