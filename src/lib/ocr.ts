// Lecture du texte des cartes avec Tesseract.js (OCR 100 % dans le navigateur,
// fonctionne sur iOS Safari et Android Chrome, aucune image n'est envoyée).
import { createWorker, PSM, type Worker } from 'tesseract.js'
import type { Lang } from './types'

const TESS_LANG: Record<Lang, string> = {
  fr: 'fra',
  en: 'eng',
  de: 'deu',
  it: 'ita',
  es: 'spa',
  pt: 'por',
  ja: 'jpn',
}

export interface OcrWord {
  text: string
  /** hauteur du mot en pixels : le nom de la carte est le plus gros texte du haut */
  h: number
  conf: number
}

let current: { langs: string; worker: Promise<Worker> } | null = null
let queue: Promise<unknown> = Promise.resolve()

function langsFor(lang: Lang) {
  return lang === 'en' ? 'eng' : `eng+${TESS_LANG[lang]}`
}

function getWorker(lang: Lang, onProgress?: (p: number) => void) {
  const langs = langsFor(lang)
  if (current?.langs === langs) return current.worker
  const old = current
  old?.worker.then((w) => w.terminate()).catch(() => {})
  const worker = createWorker(langs.split('+'), 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status.includes('loading') || m.status.includes('initializ')) onProgress?.(m.progress)
    },
  })
  current = { langs, worker }
  worker.catch(() => {
    if (current?.worker === worker) current = null
  })
  return worker
}

/** Précharge le moteur OCR (téléchargement des données de langue au 1er lancement). */
export function warmupOcr(lang: Lang, onProgress?: (p: number) => void) {
  return getWorker(lang, onProgress).then(() => undefined)
}

export async function readText(
  img: HTMLCanvasElement,
  lang: Lang,
  mode: 'line' | 'block' | 'sparse',
  whitelist = '',
  withWords = false,
): Promise<{ text: string; confidence: number; words: OcrWord[]; lines: OcrWord[] }> {
  // Un seul travail OCR à la fois : les appels sont mis en file.
  const job = queue.then(async () => {
    const w = await getWorker(lang)
    await w.setParameters({
      tessedit_pageseg_mode:
        mode === 'line' ? PSM.SINGLE_LINE : mode === 'sparse' ? PSM.SPARSE_TEXT : PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: whitelist,
    })
    const r = await w.recognize(img, {}, { text: true, blocks: withWords })
    const words: OcrWord[] = []
    const lines: OcrWord[] = []
    for (const b of r.data.blocks ?? [])
      for (const p of b.paragraphs)
        for (const l of p.lines) {
          lines.push({ text: l.text.trim(), h: l.bbox.y1 - l.bbox.y0, conf: l.confidence })
          for (const wd of l.words) words.push({ text: wd.text, h: wd.bbox.y1 - wd.bbox.y0, conf: wd.confidence })
        }
    return { text: r.data.text ?? '', confidence: r.data.confidence ?? 0, words, lines }
  })
  queue = job.catch(() => {})
  return job
}

// ---------- traitement d'image ----------

export const CARD_W = 900
export const CARD_H = Math.round((CARD_W * 88) / 63)

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Recadre la zone de la carte depuis la vidéo/photo et la normalise en 900×1257 px. */
export function cropCard(src: CanvasImageSource, srcRect: Rect): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = CARD_W
  c.height = CARD_H
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, srcRect.x, srcRect.y, srcRect.w, srcRect.h, 0, 0, CARD_W, CARD_H)
  return c
}

/**
 * Extrait une bande de la carte (coordonnées relatives 0..1), l'agrandit,
 * la passe en niveaux de gris et étire le contraste. `invert` pour le texte clair sur fond sombre.
 */
export function strip(
  card: HTMLCanvasElement,
  r: { x: number; y: number; w: number; h: number },
  scale = 1.6,
  invert = false,
): HTMLCanvasElement {
  const sx = r.x * card.width
  const sy = r.y * card.height
  const sw = r.w * card.width
  const sh = r.h * card.height
  const c = document.createElement('canvas')
  c.width = Math.round(sw * scale)
  c.height = Math.round(sh * scale)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(card, sx, sy, sw, sh, 0, 0, c.width, c.height)
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  const hist = new Uint32Array(256)
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000
    const v = invert ? 255 - g : g
    d[i] = v
    hist[v | 0]++
  }
  // Étirement du contraste entre les percentiles 2 % et 98 %.
  const n = d.length / 4
  let lo = 0
  let hi = 255
  for (let acc = 0, i = 0; i < 256; i++) if ((acc += hist[i]) > n * 0.02) { lo = i; break }
  for (let acc = 0, i = 255; i >= 0; i--) if ((acc += hist[i]) > n * 0.02) { hi = i; break }
  const k = hi > lo ? 255 / (hi - lo) : 1
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, (d[i] - lo) * k))
    d[i] = d[i + 1] = d[i + 2] = v
  }
  ctx.putImageData(img, 0, 0)
  return c
}

/** Luminosité moyenne (0..255) d'une zone : sert à détecter une carte vs. un fond vide. */
export function meanLuma(card: HTMLCanvasElement, r: { x: number; y: number; w: number; h: number }) {
  const ctx = card.getContext('2d', { willReadFrequently: true })!
  const img = ctx.getImageData(r.x * card.width, r.y * card.height, r.w * card.width, r.h * card.height).data
  let s = 0
  let s2 = 0
  const n = img.length / 4
  for (let i = 0; i < img.length; i += 16) {
    const g = (img[i] + img[i + 1] + img[i + 2]) / 3
    s += g
    s2 += g * g
  }
  const m = s / (n / 4)
  return { mean: m, std: Math.sqrt(Math.max(0, s2 / (n / 4) - m * m)) }
}

/** Zones de lecture sur une carte normalisée. */
export const ZONES = {
  // Bas de carte : numéro "025/165", code d'extension et langue ("MEW FR").
  bottom: { x: 0.0, y: 0.875, w: 1.0, h: 0.115 },
  bottomLeft: { x: 0.0, y: 0.89, w: 0.5, h: 0.1 },
  bottomRight: { x: 0.5, y: 0.89, w: 0.5, h: 0.1 },
  // Haut de carte : nom de la carte (toute la largeur : sa position varie selon les époques).
  name: { x: 0.02, y: 0.02, w: 0.96, h: 0.1 },
}

/**
 * Cherche les bords réels de la carte autour du cadre guide (la carte est souvent un peu plus
 * grande, plus petite ou décalée). Renvoie le rectangle de la carte, ou le cadre guide si les bords
 * ne sont pas assez nets.
 */
export function locateCard(src: CanvasImageSource, srcW: number, srcH: number, guide: Rect): Rect {
  const mx = guide.w * 0.16
  const my = guide.h * 0.12
  const ex = Math.max(0, guide.x - mx)
  const ey = Math.max(0, guide.y - my)
  const ew = Math.min(srcW, guide.x + guide.w + mx) - ex
  const eh = Math.min(srcH, guide.y + guide.h + my) - ey
  const W = 220
  const H = Math.round((W * eh) / ew)
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(src, ex, ey, ew, eh, 0, 0, W, H)
  const d = ctx.getImageData(0, 0, W, H).data
  const g = new Float32Array(W * H)
  for (let i = 0; i < W * H; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114
  const k = W / ew // échelle source → petite image
  const gl = (guide.x - ex) * k
  const gr = (guide.x + guide.w - ex) * k
  const gt = (guide.y - ey) * k
  const gb = (guide.y + guide.h - ey) * k
  const gw = gr - gl
  const gh = gb - gt

  // Profil de gradient le long d'une colonne (bord vertical) ou d'une ligne (bord horizontal).
  const colScore = (x: number) => {
    if (x < 1 || x >= W - 1) return 0
    let s = 0
    let n = 0
    for (let y = Math.max(1, Math.round(gt + gh * 0.2)); y < Math.min(H - 1, gb - gh * 0.2); y++) {
      s += Math.abs(g[y * W + x + 1] - g[y * W + x - 1])
      n++
    }
    return n ? s / n : 0
  }
  const rowScore = (y: number) => {
    if (y < 1 || y >= H - 1) return 0
    let s = 0
    let n = 0
    for (let x = Math.max(1, Math.round(gl + gw * 0.2)); x < Math.min(W - 1, gr - gw * 0.2); x++) {
      s += Math.abs(g[(y + 1) * W + x] - g[(y - 1) * W + x])
      n++
    }
    return n ? s / n : 0
  }
  // Bord le plus à l'extérieur parmi les plus nets (évite le cadre de l'illustration, à l'intérieur).
  const findEdge = (from: number, to: number, score: (v: number) => number, outward: 1 | -1) => {
    const lo = Math.max(1, Math.round(Math.min(from, to)))
    const hi = Math.min(score === colScore ? W - 2 : H - 2, Math.round(Math.max(from, to)))
    const vals: { v: number; s: number }[] = []
    for (let v = lo; v <= hi; v++) vals.push({ v, s: score(v) })
    if (!vals.length) return null
    const sorted = [...vals].map((x) => x.s).sort((a, b) => a - b)
    const max = sorted[sorted.length - 1]
    const median = sorted[Math.floor(sorted.length / 2)]
    if (max < 12 || max < median * 2.2) return null
    const strong = vals.filter((x) => x.s >= max * 0.6)
    return outward === 1 ? Math.max(...strong.map((x) => x.v)) : Math.min(...strong.map((x) => x.v))
  }
  const left = findEdge(gl - gw * 0.16, gl + gw * 0.12, colScore, -1)
  const right = findEdge(gr - gw * 0.12, gr + gw * 0.16, colScore, 1)
  const top = findEdge(gt - gh * 0.12, gt + gh * 0.1, rowScore, -1)
  const bottom = findEdge(gb - gh * 0.1, gb + gh * 0.12, rowScore, 1)

  const ratio = 63 / 88
  let L = left
  let R = right
  let T = top
  let B = bottom
  // Bords manquants : déduits des autres grâce au format de la carte.
  if (L !== null && R !== null && (T === null || B === null)) {
    const h = (R - L) / ratio
    if (T === null && B !== null) T = B - h
    else if (B === null && T !== null) B = T + h
  }
  if (T !== null && B !== null && (L === null || R === null)) {
    const w = (B - T) * ratio
    if (L === null && R !== null) L = R - w
    else if (R === null && L !== null) R = L + w
  }
  if (L === null || R === null || T === null || B === null) return guide
  const w = R - L
  const h = B - T
  // Le rectangle trouvé doit ressembler à une carte et rester proche du cadre.
  if (Math.abs(w / h / ratio - 1) > 0.09 || w < gw * 0.75 || w > gw * 1.3) return guide
  return { x: ex + L / k, y: ey + T / k, w: w / k, h: h / k }
}
