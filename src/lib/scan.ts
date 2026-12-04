// Lecture d'une carte recadrée : numéro (plusieurs passes si besoin) puis nom.
import { readText, strip, ZONES } from './ocr'
import { parseBottom, type ParsedBottom } from './identify'
import type { Lang } from './types'

export interface CardReading {
  parsed: ParsedBottom
  nameText: string
}

const hasNumber = (p: ParsedBottom) => p.numbers.length > 0 || !!p.promo

/**
 * Passes successives, de la plus rapide à la plus coûteuse :
 * 1. bande du bas entière ;
 * 2. moitiés gauche/droite agrandies (petits numéros des anciennes cartes : "4/102") ;
 * 3. bande du bas en négatif (texte clair sur fond sombre des cartes full art).
 */
export async function readNumber(card: HTMLCanvasElement, lang: Lang): Promise<ParsedBottom> {
  const passes: (() => HTMLCanvasElement)[] = [
    () => strip(card, ZONES.bottom, 1.5),
    () => strip(card, ZONES.bottomLeft, 2.6),
    () => strip(card, ZONES.bottomRight, 2.6),
    () => strip(card, ZONES.bottom, 1.5, true),
  ]
  let first: ParsedBottom | null = null
  for (const make of passes) {
    const { text } = await readText(make(), lang, 'sparse')
    const p = parseBottom(text)
    if (!first) first = p
    if (hasNumber(p)) {
      // Le code langue/extension peut avoir été lu dans une autre passe.
      return { ...p, setCode: p.setCode ?? first.setCode, langCode: p.langCode ?? first.langCode }
    }
  }
  return first!
}

/**
 * Lit le haut de la carte. Les mots sont renvoyés du plus gros au plus petit :
 * le nom de la carte est le plus gros texte (devant « Évolution de… » ou les PV).
 */
export async function readName(card: HTMLCanvasElement, lang: Lang) {
  const r = await readText(strip(card, ZONES.name, 1.4), lang, 'sparse', '', true)
  const words = r.words
    .filter((w) => w.conf > 20 && (w.text.match(/\p{L}/gu)?.length ?? 0) >= 4)
    .sort((a, b) => b.h - a.h)
    .map((w) => w.text)
  return [...words, '|', r.text].join(' ')
}

export { hasNumber }
