// Lecture d'une carte recadrée : numéro (plusieurs passes si besoin), en-tête (nom + PV),
// attaques, et empreinte d'image de la photo.
import { readText, strip, ZONES } from './ocr'
import { parseBottom, type ParsedBottom } from './identify'
import { fingerprint, type Fingerprint } from './fingerprint'
import type { Lang } from './types'

export const hasNumber = (p: ParsedBottom) => p.numbers.length > 0 || !!p.promo

/**
 * Passes successives, de la plus rapide à la plus coûteuse :
 * 1. bande du bas entière ;
 * 2. moitiés gauche/droite agrandies (petits numéros des anciennes cartes : "4/102") ;
 * 3. bande du bas en négatif (texte clair sur fond sombre des cartes full art).
 */
export async function readNumber(card: HTMLCanvasElement, lang: Lang, maxPasses = 4): Promise<ParsedBottom> {
  const passes: (() => HTMLCanvasElement)[] = [
    () => strip(card, ZONES.bottom, 1.5),
    () => strip(card, ZONES.bottomLeft, 2.6),
    () => strip(card, ZONES.bottomRight, 2.6),
    () => strip(card, ZONES.bottom, 1.5, true),
  ].slice(0, maxPasses)
  let first: ParsedBottom | null = null
  for (const make of passes) {
    const { text } = await readText(make(), lang, 'sparse')
    const p = parseBottom(text)
    if (!first) first = p
    else p.raw = first.raw + '\n' + p.raw
    if (hasNumber(p)) {
      // Le code langue/extension peut avoir été lu dans une autre passe.
      return { ...p, setCode: p.setCode ?? first.setCode, langCode: p.langCode ?? first.langCode }
    }
  }
  return first!
}

export interface Header {
  /** les plus gros mots (le nom de la carte) */
  name: string
  /** tout le texte lu en haut de la carte */
  text: string
  hp?: number
}

const HP_RE = /(?:\b(?:PV|HP|KP|PS|P5|PU)\s*[.:]?\s*(\d{2,3})\b)|(?:\b(\d{2,3})\s*(?:PV|HP|KP|PS)\b)/i

/**
 * Lit le haut de la carte. Le nom est le plus gros texte (devant « Évolution de… »),
 * les PV sont le nombre accolé à « PV » / « HP » / « KP » / « PS ».
 */
export async function readHeader(card: HTMLCanvasElement, lang: Lang): Promise<Header> {
  const r = await readText(strip(card, ZONES.name, 1.4), lang, 'sparse', '', true)
  const words = r.words
    .filter((w) => w.conf > 20 && (w.text.match(/\p{L}/gu)?.length ?? 0) >= 3 && !/^(PV|HP|KP|PS)$/i.test(w.text))
    .sort((a, b) => b.h - a.h)
  const maxH = words[0]?.h ?? 0
  const name = words
    .filter((w) => w.h >= maxH * 0.7)
    .map((w) => w.text)
    .join(' ')
  const flat = r.text.replace(/\s+/g, ' ')
  const m = flat.match(HP_RE)
  let hp = m ? parseInt(m[1] ?? m[2], 10) : undefined
  if (hp !== undefined && (hp < 30 || hp > 400 || hp % 10 !== 0)) hp = undefined
  if (hp === undefined) {
    // « PV » est souvent mal lu (« w50 », « "300 ») : un seul nombre plausible en haut de carte = les PV.
    const nums = [...new Set([...flat.matchAll(/(?:^|[^\d])(\d{2,3})(?!\d)/g)].map((x) => parseInt(x[1], 10)))].filter(
      (n) => n >= 30 && n <= 340 && n % 10 === 0,
    )
    if (nums.length === 1) hp = nums[0]
  }
  return { name: [name, '|', ...words.map((w) => w.text)].join(' '), text: r.text, hp }
}

/** Lit les lignes candidates à être des noms d'attaques (milieu de la carte). */
export async function readAttacks(card: HTMLCanvasElement, lang: Lang): Promise<{ lines: string[]; text: string }> {
  const r = await readText(strip(card, { x: 0.04, y: 0.5, w: 0.92, h: 0.36 }, 1.2), lang, 'sparse', '', true)
  const lines = r.lines
    .map((l) => l.text.replace(/[^\p{L}\p{N}'’ -]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 3 && t.length <= 42 && (t.match(/\p{L}/gu)?.length ?? 0) >= 3)
  return { lines, text: r.text }
}

/** Empreinte de la photo, calculée exactement comme celles du catalogue (image 245×337). */
export function photoFingerprint(card: HTMLCanvasElement): Fingerprint {
  const c = document.createElement('canvas')
  c.width = 245
  c.height = 337
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(card, 0, 0, c.width, c.height)
  return fingerprint(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height)
}

/** Ancienne API (compatibilité) : nom seul. */
export async function readName(card: HTMLCanvasElement, lang: Lang) {
  return (await readHeader(card, lang)).name
}
