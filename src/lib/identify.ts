// Identification d'une carte à partir du texte lu par l'OCR :
// 1) le numéro "025/165" (+ code d'extension "MEW" et langue "FR" sur les cartes récentes)
//    → extensions dont le nombre officiel de cartes vaut 165 → carte n°25 ;
// 2) le nom lu en haut de la carte départage les candidats ;
// 3) sans numéro lisible, recherche par nom.
import type { CardBrief, Lang, SetBrief, SetDetail } from './types'
import { getSet, getSets, guessImage, isPocketCard, mapLimit, searchCards, setIdFromCardId } from './tcgdex'
import { visualScores } from './visual'

export interface NumberMatch {
  prefix: string
  num: string
  total: number
  totalPrefix: string
}

export interface ParsedBottom {
  numbers: NumberMatch[]
  promo?: { setId: string; localId: string }
  setCode?: string
  langCode?: Lang
  raw: string
}

const LANG_CODES: Record<string, Lang> = { FR: 'fr', EN: 'en', DE: 'de', IT: 'it', ES: 'es', PT: 'pt' }
const PROMO_SETS: Record<string, string> = {
  SWSH: 'swshp',
  SM: 'smp',
  XY: 'xyp',
  BW: 'bwp',
  DP: 'dpp',
  HGSS: 'hgssp',
}

/** Corrige les confusions classiques de l'OCR dans une suite de chiffres. */
export function fixDigits(s: string) {
  return s
    .replace(/[OQDU]/g, '0')
    .replace(/[IL!|\]\[T]/g, '1')
    .replace(/S/g, '5')
    .replace(/B/g, '8')
    .replace(/Z/g, '2')
    .replace(/G/g, '6')
    .replace(/A/g, '4')
}

const DIG = '[0-9OQDUIL!SBZGA]'

export function parseBottom(text: string): ParsedBottom {
  const raw = text
  const t = text
    .toUpperCase()
    .replace(/[“”"'`’]/g, '')
    .replace(/\s+/g, ' ')
  const numbers: NumberMatch[] = []
  const seen = new Set<string>()
  const re = new RegExp(
    `(TG|GG|RC|SV|SH)?\\s?(${DIG}{1,3})\\s?[/\\\\|]\\s?(TG|GG|RC|SV|SH)?\\s?(${DIG}{2,3})(?![0-9])`,
    'g',
  )
  for (const m of t.matchAll(re)) {
    // Au moins un vrai chiffre de chaque côté : « Creatures / GAME » ne doit pas devenir « 5/64 ».
    const realDigits = (x: string) => (x.match(/[0-9]/g)?.length ?? 0)
    if (!realDigits(m[2]) || realDigits(m[4]) < Math.ceil(m[4].length / 2)) continue
    const num = fixDigits(m[2])
    const totalStr = fixDigits(m[4])
    if (!/^\d+$/.test(num) || !/^\d+$/.test(totalStr)) continue
    const total = parseInt(totalStr, 10)
    if (total < 2) continue
    const key = `${m[1] ?? ''}${num}/${m[3] ?? ''}${total}`
    if (seen.has(key)) continue
    seen.add(key)
    numbers.push({ prefix: m[1] ?? '', num, total, totalPrefix: m[3] ?? '' })
  }
  let promo: ParsedBottom['promo']
  const pm = t.match(new RegExp(`\\b(SWSH|HGSS|SM|XY|BW|DP)\\s?-?\\s?(${DIG}{2,3})\\b`))
  if (pm) {
    const digits = fixDigits(pm[2])
    if (/^\d+$/.test(digits)) promo = { setId: PROMO_SETS[pm[1]], localId: pm[1] + digits }
  }
  // Code d'extension + langue ("MEW FR 025/165") : uniquement en MAJUSCULES dans le texte
  // d'origine et juste avant le numéro, pour ne pas confondre avec "de", "es"… du texte de la carte.
  let setCode: string | undefined
  let langCode: Lang | undefined
  const flat = raw.replace(/\s+/g, ' ')
  const sc = flat.match(/\b([A-Z]{3}|[A-Z]{2}\d)\s?(FR|EN|DE|IT|ES|PT)\b\s?[A-Z]{0,2}\s?\d{1,3}\s?\//)
  if (sc) {
    setCode = sc[1]
    langCode = LANG_CODES[sc[2]]
  } else {
    const lc = flat.match(/\b(FR|EN|DE|IT|ES|PT)\b\s?[A-Z]{0,2}\s?\d{1,3}\s?\//)
    if (lc) langCode = LANG_CODES[lc[1]]
  }
  return { numbers, promo, setCode, langCode, raw }
}

// ---------- similarité de noms ----------

export function norm(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9぀-ヿ一-龯]+/g, ' ')
    .trim()
}

function bigrams(s: string) {
  const out = new Map<string, number>()
  const x = s.replace(/ /g, '')
  for (let i = 0; i < x.length - 1; i++) {
    const b = x.slice(i, i + 2)
    out.set(b, (out.get(b) ?? 0) + 1)
  }
  return out
}

function dice(a: string, b: string) {
  if (!a || !b) return 0
  if (a === b) return 1
  const A = bigrams(a)
  const B = bigrams(b)
  let inter = 0
  let na = 0
  let nb = 0
  A.forEach((v) => (na += v))
  B.forEach((v) => (nb += v))
  A.forEach((v, k) => (inter += Math.min(v, B.get(k) ?? 0)))
  return na + nb ? (2 * inter) / (na + nb) : 0
}

/** Similarité 0..1 entre le nom d'une carte et le texte OCR (meilleure fenêtre de mots). */
export function nameScore(cardName: string, ocr: string) {
  const target = norm(cardName)
    .replace(/\b(ex|gx|v|vmax|vstar|vunion|lv x|break|prime|legend|star)\b/g, '')
    .trim()
  const tokens = norm(ocr).split(' ').filter(Boolean)
  if (!target || !tokens.length) return 0
  if (` ${tokens.join(' ')} `.includes(` ${target} `)) return 1
  let best = 0
  for (let i = 0; i < tokens.length; i++) {
    for (let j = i + 1; j <= Math.min(tokens.length, i + 4); j++) {
      best = Math.max(best, dice(target, tokens.slice(i, j).join(' ')))
    }
  }
  return best
}

const NOISE = new Set(
  [
    'pv', 'hp', 'kp', 'ps', 'base', 'basic', 'niveau', 'stage', 'stade', 'evolution', 'evolue', 'trainer',
    'dresseur', 'supporter', 'objet', 'item', 'stadium', 'energie', 'energy', 'pokemon', 'outil', 'tool',
    'basis', 'phase', 'evolves', 'from', 'de', 'du', 'la', 'le', 'des', 'ex', 'gx', 'vmax', 'vstar',
  ].map(norm),
)

/** Termes de recherche probables (dans l'ordre du texte OCR, donc les plus gros mots d'abord). */
export function guessNameQueries(ocr: string, max = 3): string[] {
  const out: string[] = []
  for (const t of norm(ocr).split(' ')) {
    if (t.length < 4 || NOISE.has(t) || /\d/.test(t) || /^.?evolu/.test(t)) continue
    const q = t.slice(0, Math.min(t.length, 6))
    if (!out.includes(q)) out.push(q)
    if (out.length >= max) break
  }
  return out
}

export const guessNameQuery = (ocr: string) => guessNameQueries(ocr, 1)[0]

// ---------- identification ----------

export interface Candidate {
  lang: Lang
  card: CardBrief
  set: Pick<SetDetail, 'id' | 'name' | 'logo' | 'symbol' | 'cardCount'> & { serieId?: string; abbreviation?: string }
  score: number
  /** similarité visuelle avec la photo (−1..1), si calculée */
  visual?: number
  why: string
}

/** Nombre max. de cartes comparées visuellement (images ~15 Ko, gardées en cache). */
const MAX_VISUAL = 110

const normLocal = (s: string) => s.toUpperCase().replace(/^([A-Z]*)0*(\d)/, '$1$2')

function setInfo(s: SetDetail): Candidate['set'] {
  return {
    id: s.id,
    name: s.name,
    logo: s.logo,
    symbol: s.symbol,
    cardCount: s.cardCount,
    serieId: s.serie?.id,
    abbreviation: s.abbreviation?.official,
  }
}

export async function identify(
  parsed: ParsedBottom,
  nameText: string,
  lang: Lang,
  photo?: HTMLCanvasElement,
): Promise<Candidate[]> {
  const out = new Map<string, Candidate>()
  const push = (c: Candidate) => {
    const prev = out.get(c.card.id)
    if (!prev || prev.score < c.score) out.set(c.card.id, c)
  }

  let sets: SetBrief[] = []
  try {
    sets = (await getSets(lang)).filter((s) => !isPocketCard(s.id + '-'))
  } catch {
    sets = []
  }
  const newestFirst = [...sets].reverse()

  // 1) Par numéro "n/total".
  for (const m of parsed.numbers.slice(0, 3)) {
    const target = normLocal(m.prefix + m.num)
    const candidates = newestFirst
      .filter((s) => s.cardCount?.official === m.total || (m.totalPrefix && s.cardCount?.total === m.total))
      .slice(0, 14)
    const details = await mapLimit(candidates, 6, (s) => getSet(lang, s.id).catch(() => null))
    for (const set of details) {
      if (!set?.cards) continue
      const card = set.cards.find((c) => normLocal(c.localId) === target)
      if (!card) continue
      const ns = nameText ? nameScore(card.name, nameText) : 0
      const codeMatch =
        parsed.setCode && set.abbreviation?.official && parsed.setCode === set.abbreviation.official.toUpperCase()
      push({
        lang,
        card,
        set: setInfo(set),
        score: 1 + ns * 2 + (codeMatch ? 1.5 : 0) - candidates.indexOf(candidates.find((x) => x.id === set.id)!) * 0.01,
        why: `${m.prefix}${m.num}/${m.totalPrefix}${m.total}${codeMatch ? ' · ' + parsed.setCode : ''}`,
      })
    }
  }

  // 2) Promos noires "SWSH050".
  if (parsed.promo) {
    const set = await getSet(lang, parsed.promo.setId).catch(() => null)
    const card = set?.cards.find((c) => normLocal(c.localId) === normLocal(parsed.promo!.localId))
    if (set && card) {
      push({
        lang,
        card,
        set: setInfo(set),
        score: 1.2 + (nameText ? nameScore(card.name, nameText) * 2 : 0),
        why: parsed.promo.localId,
      })
    }
  }

  // 3) Par nom, si le numéro n'a rien donné de convaincant.
  const best = [...out.values()].sort((a, b) => b.score - a.score)[0]
  const queries = guessNameQueries(nameText)
  if (queries.length && (!best || best.score < 2.5)) {
    const lists = await Promise.all(queries.map((q) => searchCards(lang, q).catch(() => [] as CardBrief[])))
    const seenIds = new Set<string>()
    const found = lists.flat().filter((c) => !seenIds.has(c.id) && seenIds.add(c.id))
    const nums = new Set(parsed.numbers.map((m) => normLocal(m.prefix + m.num)))
    const scored = found
      .map((c) => ({ c, s: nameScore(c.name, nameText) }))
      .filter((x) => x.s > 0.45)
      .sort((a, b) => b.s - a.s)
    const withNum = scored.filter((x) => nums.has(normLocal(x.c.localId)))
    // Avec une photo, on garde toutes les impressions plausibles : la comparaison visuelle départagera.
    // À score de nom égal, les extensions récentes d'abord (les plus courantes dans un tiroir).
    const rank = new Map(sets.map((s, i) => [s.id, i]))
    const recency = (c: CardBrief) => rank.get(setIdFromCardId(c.id, c.localId)) ?? -1
    const strong = scored
      .filter((x) => x.s >= 0.7)
      .sort((a, b) => b.s - a.s || recency(b.c) - recency(a.c))
    // Le numéro lu peut être du bruit : avec une photo, on garde aussi les autres impressions.
    const keep = photo
      ? [...withNum, ...strong.filter((x) => !withNum.includes(x))].slice(0, MAX_VISUAL)
      : withNum.length
        ? withNum
        : scored.slice(0, 12)
    const setsById = new Map(sets.map((s) => [s.id, s]))
    for (const { c, s } of keep) {
      const setId = setIdFromCardId(c.id, c.localId)
      const sb = setsById.get(setId)
      if (!sb && sets.length && isPocketCard(c.id)) continue
      push({
        lang,
        card: c,
        set: {
          id: setId,
          name: sb?.name ?? setId,
          logo: sb?.logo,
          symbol: sb?.symbol,
          cardCount: sb?.cardCount ?? { total: 0, official: 0 },
        },
        score: s * 1.6 + (nums.has(normLocal(c.localId)) ? 1.2 : 0),
        why: `nom ≈ ${c.name}`,
      })
    }
  }

  const list = [...out.values()].sort((a, b) => b.score - a.score)

  // 4) Comparaison visuelle avec les images officielles pour départager.
  if (photo && list.length > 1) {
    const top = list.slice(0, MAX_VISUAL)
    const sims = await visualScores(
      photo,
      top.map((c) => c.card.image ?? guessImage(lang, c.set.serieId, c.set.id, c.card.localId)),
    ).catch(() => [] as (number | null)[])
    top.forEach((c, i) => {
      const v = sims[i]
      if (v == null) return
      c.visual = v
      c.score += Math.max(0, v) * 3
    })
    list.sort((a, b) => b.score - a.score)
  }

  return list.slice(0, 10)
}

/** Le meilleur candidat est-il assez sûr pour être proposé directement ? */
export function isConfident(c: Candidate[]) {
  if (!c.length) return false
  const [a, b] = c
  if (!b) return a.score >= 1
  // La photo ressemble nettement plus à une carte qu'aux autres.
  if (a.visual != null && b.visual != null && a.visual >= 0.55 && a.visual - b.visual >= 0.15 && a.score - b.score > 0.4)
    return true
  return a.score >= 2.4 && a.score - b.score > 0.5
}

const AUTO_LANGS: Lang[] = ['fr', 'en', 'de', 'it', 'es', 'pt']

/**
 * Mode « Auto » : identifie la carte puis vérifie sa langue en comparant le nom lu
 * avec le nom de la carte dans chaque langue (« Dracaufeu » → FR, « Charizard » → EN…).
 */
export async function identifyAutoLang(
  parsed: ParsedBottom,
  nameText: string,
  preferred: Lang,
  photo?: HTMLCanvasElement,
): Promise<Candidate[]> {
  const first = parsed.langCode ?? preferred
  const res = await identify(parsed, nameText, first, photo)
  const top = res[0]
  const hasName = guessNameQueries(nameText).length > 0
  if (!hasName || (top && nameScore(top.card.name, nameText) >= 0.75)) return res
  const others = AUTO_LANGS.filter((l) => l !== first)
  if (top) {
    // Carte trouvée (par le numéro) mais le nom ne correspond pas : on cherche la langue du nom.
    for (const l of others) {
      const set = await getSet(l, top.set.id).catch(() => null)
      const card = set?.cards.find((c) => c.id === top.card.id)
      if (card && nameScore(card.name, nameText) >= 0.75) return identify(parsed, nameText, l, photo)
    }
    return res
  }
  // Rien trouvé : le nom est peut-être dans une autre langue.
  for (const l of others) {
    const r = await identify(parsed, nameText, l, photo)
    if (r[0] && nameScore(r[0].card.name, nameText) >= 0.75) return r
  }
  return res
}
