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
): Promise<{ text: string; confidence: number; words: OcrWord[] }> {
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
    for (const b of r.data.blocks ?? [])
      for (const p of b.paragraphs)
        for (const l of p.lines)
          for (const wd of l.words)
            words.push({ text: wd.text, h: wd.bbox.y1 - wd.bbox.y0, conf: wd.confidence })
    return { text: r.data.text ?? '', confidence: r.data.confidence ?? 0, words }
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
