// Moteur de reconnaissance à indices multiples (inspiré de l'approche de Klasso, réécrit pour le web).
// Chaque carte candidate reçoit un score qui additionne des preuves indépendantes :
// numéro + total, préfixe (TG, GG, SWSH…), code d'extension, nom, PV, attaques,
// indices de langue (PV/HP, Faiblesse/Weakness…) et empreinte d'image.
// Les candidats viennent du numéro, du nom, des attaques ET d'une recherche par image sur tout le catalogue :
// même si l'OCR ne lit rien, l'empreinte propose les cartes les plus ressemblantes.
import {
  CATALOGUE_LANGS,
  catImage,
  loadCatalogue,
  loadFingerprints,
  normNum,
  normText,
  type CatCard,
  type Catalogue,
  type FingerprintDb,
} from './catalogue'
import { fpDistance, type Fingerprint } from './fingerprint'
import { guessNameQueries, nameScore, type Candidate, type ParsedBottom } from './identify'
import type { Lang } from './types'

export interface Reading {
  bottom: ParsedBottom
  /** texte du nom (plus gros mots d'abord) */
  name: string
  hp?: number
  attacks: string[]
  /** tout le texte lu (pour les indices de langue) */
  allText: string
  fp?: Fingerprint
}

export type Status = 'sure' | 'doubt' | 'fail'

export interface Recognition {
  status: Status
  cands: Candidate[]
  lang: Lang
  langReason: string
}

// ---------- réglages ----------
const W = {
  numberFull: 0.34,
  numberPartial: 0.17,
  totalContradicts: -0.08,
  numberMismatch: -0.04,
  setCode: 0.06,
  setCodeContradicts: -0.06,
  nameWithNumber: 0.26,
  nameWithoutNumber: 0.44,
  nameIncompatible: -0.14,
  hpMatch: 0.07,
  hpContradicts: -0.07,
  attacksMax: 0.13,
  attacksNoName: 0.24,
  attacksContradict: -0.12,
  langMatch: 0.05,
  langContradicts: -0.12,
}
/** Distances d'empreinte (0..224) : calibrées sur des photos simulées (voir scripts de test). */
const FP = { strong: 42, veryClose: 58, close: 70, plausible: 82, far: 98 }
const STATUS = { minSure: 0.6, gapSure: 0.07, minFail: 0.36 }

/** Codes d'extension imprimés (cartes récentes) → identifiant TCGdex. */
const SET_CODES: Record<string, string> = {
  SVI: 'sv01', PAL: 'sv02', OBF: 'sv03', MEW: 'sv03.5', PAR: 'sv04', PAF: 'sv04.5', TEF: 'sv05',
  TWM: 'sv06', SFA: 'sv06.5', SCR: 'sv07', SSP: 'sv08', PRE: 'sv08.5', JTG: 'sv09', DRI: 'sv10',
  BLK: 'sv10.5b', WHT: 'sv10.5w', SVP: 'svp', SVE: 'sve', MEG: 'me01', PFL: 'me02', ASC: 'me02.5',
  POR: 'me03', MEP: 'mep', MEE: 'mee', CRZ: 'swsh12.5', SIT: 'swsh12', LOR: 'swsh11', PGO: 'swsh10.5',
  ASR: 'swsh10', BRS: 'swsh9', FST: 'swsh8', CEL: 'cel25', EVS: 'swsh7', CRE: 'swsh6', BST: 'swsh5',
  SHF: 'swsh4.5', VIV: 'swsh4', CPA: 'swsh3.5', DAA: 'swsh3', RCL: 'swsh2', SSH: 'swsh1',
}

// ---------- indices de langue ----------
const HINTS: [Lang, RegExp, number][] = [
  ['fr', /\bPV\b|\bFaiblesse\b|\bR[ée]sistance\b|\bRetraite\b|[ÉE]volution de|\bNiveau\b|\bDresseur\b|\bd[ée]g[aâ]ts\b|\bvotre\b|\bStade\b|\bObjet\b|\bOutil\b|[ÉE]nergie\b|\bde base\b|\bpioche[zr]?\b|\badversaire\b/i, 1],
  ['en', /\bHP\b|\bWeakness\b|\bRetreat\b|Evolves from|\bStage\b|\bTrainer\b|\bdamage\b|\byour\b|\bopponent\b|\bStadium\b|\bItem\b|\bTool\b|\bEnergy\b|\bBasic\b|\bdraw\b|\bcards?\b/i, 1],
  ['de', /\bKP\b|\bSchw[äa]che\b|\bR[üu]ckzug\b|Entwickelt sich|\bSchaden\b|\bdeines?\b/i, 1],
  ['it', /\bDebolezza\b|\bRitirata\b|\bResistenza\b|Si evolve da|\bdanni\b|\btuo\b/i, 1],
  ['es', /\bDebilidad\b|\bRetirada\b|Evoluciona de|\bda[ñn]o\b|\btu\b|\brival\b/i, 1],
  ['pt', /\bFraqueza\b|\bRecuo\b|Evolui de|\bdano\b|\bseu\b|\boponente\b/i, 1],
]

export function languageHints(text: string): Partial<Record<Lang, number>> {
  const out: Partial<Record<Lang, number>> = {}
  for (const [lang, re] of HINTS) {
    const m = text.match(new RegExp(re.source, 'gi'))
    if (m) out[lang] = (out[lang] ?? 0) + m.length
  }
  // « PS » = italien, espagnol ou portugais.
  if (/\bPS\s*\d{2,3}\b|\b\d{2,3}\s*PS\b/.test(text)) for (const l of ['it', 'es', 'pt'] as Lang[]) out[l] = (out[l] ?? 0) + 0.5
  return out
}

function bestHint(h: Partial<Record<Lang, number>>): { lang?: Lang; strength: number } {
  const e = Object.entries(h).sort((a, b) => b[1] - a[1]) as [Lang, number][]
  if (!e.length) return { strength: 0 }
  const [l, n] = e[0]
  const second = e[1]?.[1] ?? 0
  return n - second >= 1 ? { lang: l, strength: n - second } : { strength: 0 }
}

// ---------- comparaison de textes ----------
function lev(a: string, b: string) {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (!m || !n) return m || n
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[n]
}

/** Similarité 0..1 entre deux textes déjà normalisés (distance d'édition). */
function simNorm(x: string, y: string) {
  if (!x || !y) return 0
  if (Math.abs(x.length - y.length) > Math.max(x.length, y.length) * 0.4) return 0
  return 1 - lev(x, y) / Math.max(x.length, y.length)
}

/** Nombre d'attaques de la carte retrouvées dans les lignes lues (déjà normalisées). */
function attackMatches(card: CatCard, nLines: string[]) {
  let n = 0
  for (const atk of card.nAttacks) {
    if (nLines.some((l) => (atk.length >= 5 && l.includes(atk)) || simNorm(atk, l) >= 0.72)) n++
  }
  return n
}

// ---------- génération des candidats ----------
interface Raw {
  lang: Lang
  card: CatCard
  score: number
  why: string[]
  fpd?: number
  numberMatched: boolean
  nameSim: number
  attackHits: number
}

function numberTargets(b: ParsedBottom) {
  const t = b.numbers.slice(0, 3).map((m) => ({ num: normNum(m.prefix + m.num), total: m.total, prefix: m.prefix }))
  if (b.promo) t.push({ num: normNum(b.promo.localId), total: 0, prefix: b.promo.localId.replace(/\d+/g, '') })
  return t
}

function candidatesFor(cat: Catalogue, r: Reading & { nAttacks: string[] }, fpTop: string[]): Set<CatCard> {
  const set = new Set<CatCard>()
  // 1) numéro : extensions dont le total officiel correspond, sinon toutes les cartes de même numéro.
  for (const t of numberTargets(r.bottom)) {
    const sets = t.total ? [...(cat.setsByOfficial.get(t.total) ?? [])] : []
    for (const s of cat.sets) if (t.total && s.t === t.total && !sets.includes(s)) sets.push(s)
    for (const s of sets) {
      const c = cat.bySetNum.get(`${s.id}|${t.num}`)
      if (c) set.add(c)
    }
    if (!set.size || t.prefix) {
      let n = 0
      for (const c of cat.cards) if (c.num === t.num && n++ < 250) set.add(c)
    }
  }
  // 2) nom : cartes dont le nom contient un des termes lus.
  const queries = guessNameQueries(r.name, 3).map(normText).filter((q) => q.length >= 4)
  if (queries.length) {
    for (const c of cat.cards) if (queries.some((q) => c.nName.includes(q))) set.add(c)
  }
  // 3) attaques + PV (quand le nom n'est pas lisible).
  if (!queries.length && r.nAttacks.length) {
    for (const c of cat.cards) {
      if (c.cat !== 'P' || (r.hp && c.hp !== r.hp)) continue
      if (attackMatches(c, r.nAttacks)) set.add(c)
    }
  }
  // 4) image : les plus ressemblantes de tout le catalogue.
  for (const id of fpTop) {
    const c = cat.byId.get(id)
    if (c) set.add(c)
  }
  return set
}

function scoreCard(
  lang: Lang,
  c: CatCard,
  r: Reading & { nAttacks: string[] },
  hints: Partial<Record<Lang, number>>,
  fpd: number | undefined,
): Raw {
  let s = 0
  const why: string[] = []
  const targets = numberTargets(r.bottom)
  let numberMatched = false
  if (targets.length) {
    const t = targets.find((x) => x.num === c.num)
    if (t) {
      numberMatched = true
      if (!t.total || c.set.o === t.total || c.set.t === t.total) {
        s += W.numberFull
        why.push(`n° ${c.localId}/${t.total || '—'}`)
      } else {
        s += W.numberPartial + W.totalContradicts
        why.push(`n° ${c.localId} (total ≠)`)
      }
    } else s += W.numberMismatch
  }
  const code = r.bottom.setCode
  if (code && SET_CODES[code]) {
    if (SET_CODES[code] === c.set.id) {
      s += W.setCode
      why.push(code)
    } else s += W.setCodeContradicts
  }
  const hasName = guessNameQueries(r.name, 1).length > 0
  let nameSim = 0
  if (hasName) {
    nameSim = nameScore(c.name, r.name)
    s += nameSim * (numberMatched ? W.nameWithNumber : W.nameWithoutNumber)
    if (nameSim < 0.35) s += W.nameIncompatible
    else why.push(`nom ${Math.round(nameSim * 100)} %`)
  }
  if (r.hp && c.hp) {
    if (r.hp === c.hp) {
      s += W.hpMatch
      why.push(`${c.hp} PV`)
    } else s += W.hpContradicts
  }
  let attackHits = 0
  if (r.nAttacks.length && c.attacks.length) {
    attackHits = attackMatches(c, r.nAttacks)
    if (attackHits) {
      s += (hasName && nameSim >= 0.5 ? W.attacksMax : W.attacksNoName) * (attackHits / c.attacks.length)
      why.push(`attaques ${attackHits}/${c.attacks.length}`)
    } else if (r.nAttacks.length >= 2) s += W.attacksContradict
  }
  const hint = bestHint(hints)
  if (hint.lang && hint.strength >= 1) s += hint.lang === lang ? W.langMatch : W.langContradicts
  if (fpd !== undefined) {
    if (fpd <= FP.strong) s += 0.34
    else if (fpd <= FP.veryClose) s += 0.24
    else if (fpd <= FP.close) s += 0.12
    else if (fpd <= FP.plausible) s += 0.04
    else if (fpd >= FP.far) s -= 0.15
    why.push(`image ${Math.round(fpd)}`)
  }
  return { lang, card: c, score: s, why, fpd, numberMatched, nameSim, attackHits }
}

function fpNearest(db: FingerprintDb, fp: Fingerprint, k: number) {
  const n = db.ids.length
  const best: { i: number; d: number }[] = []
  let worst = Infinity
  for (let i = 0; i < n; i++) {
    const d = fpDistance(fp, db.data, i * 8)
    if (best.length < k || d < worst) {
      best.push({ i, d })
      if (best.length > k) {
        best.sort((a, b) => a.d - b.d)
        best.length = k
      }
      worst = best.length === k ? Math.max(...best.map((x) => x.d)) : Infinity
    }
  }
  return best.sort((a, b) => a.d - b.d)
}

function hasProof(c: Raw) {
  if (c.numberMatched) return true
  if (c.nameSim >= 0.65 && (c.attackHits > 0 || (c.fpd !== undefined && c.fpd <= FP.close))) return true
  return c.fpd !== undefined && c.fpd <= FP.strong
}

/**
 * Reconnaît une carte dans les catalogues locaux.
 * `preferred` : langue réglée dans l'app ; `fixedLang` : langue imposée par l'utilisateur.
 * Renvoie null si aucun catalogue n'est disponible (l'app retombe alors sur la recherche en ligne).
 */
export async function recognize(r: Reading, preferred: Lang, fixedLang?: Lang): Promise<Recognition | null> {
  const hints = languageHints(r.allText + '\n' + r.name)
  const hint = bestHint(hints)
  let langs: Lang[]
  if (fixedLang) langs = [fixedLang]
  else {
    langs = [preferred]
    if (r.bottom.langCode) langs.unshift(r.bottom.langCode)
    if (hint.lang) langs.unshift(hint.lang)
    langs.push('fr', 'en')
    langs = [...new Set(langs)].filter((l) => CATALOGUE_LANGS.includes(l)).slice(0, 3)
  }
  const [cats, db] = await Promise.all([Promise.all(langs.map(loadCatalogue)), r.fp ? loadFingerprints() : null])
  const loaded = cats.filter((c): c is Catalogue => !!c)
  if (!loaded.length) return null

  const near = db && r.fp ? fpNearest(db, r.fp, 40) : []
  const fpTop = near.map((x) => db!.ids[x.i])
  const fpOf = (id: string) => {
    if (!db || !r.fp) return undefined
    const i = db.index.get(id)
    return i === undefined ? undefined : fpDistance(r.fp, db.data, i * 8)
  }

  const rn = { ...r, nAttacks: r.attacks.map(normText).filter((x) => x.length >= 3) }
  const all: Raw[] = []
  for (const cat of loaded) {
    for (const c of candidatesFor(cat, rn, fpTop)) all.push(scoreCard(cat.lang, c, rn, hints, fpOf(c.id)))
  }
  if (!all.length) return { status: 'fail', cands: [], lang: preferred, langReason: 'aucun candidat' }

  // Une même carte dans plusieurs langues : on garde la meilleure (à égalité, la langue préférée).
  const langOrder = (l: Lang) => (l === (hint.lang ?? r.bottom.langCode ?? preferred) ? 0 : l === preferred ? 1 : 2)
  all.sort((a, b) => b.score - a.score || langOrder(a.lang) - langOrder(b.lang) || b.card.rank - a.card.rank)
  const seen = new Set<string>()
  const best: Raw[] = []
  for (const c of all) {
    if (seen.has(c.card.id)) continue
    seen.add(c.card.id)
    best.push(c)
    if (best.length >= 10) break
  }

  const [a, b] = best
  // La même carte existe-t-elle dans une autre langue avec un score presque égal ? (langue non tranchée)
  const langTie =
    !fixedLang && all.some((c) => c.card.id === a.card.id && c.lang !== a.lang && a.score - c.score < STATUS.gapSure)
  let status: Status
  if (a.score < STATUS.minFail) status = 'fail'
  else if (a.score >= STATUS.minSure && (!b || a.score - b.score >= STATUS.gapSure) && hasProof(a) && !langTie)
    status = 'sure'
  else status = 'doubt'

  const lang = a.lang
  const langReason = langTie
    ? 'à confirmer'
    : hint.lang
    ? `mots ${hint.lang.toUpperCase()} lus`
    : a.nameSim >= 0.65
      ? 'nom'
      : fixedLang
        ? 'choisie'
        : 'réglage'

  const cands: Candidate[] = best.map((c) => ({
    lang: c.lang,
    card: { id: c.card.id, localId: c.card.localId, name: c.card.name, image: catImage(c.lang, c.card) },
    set: {
      id: c.card.set.id,
      name: c.card.set.n,
      logo: c.card.set.l,
      symbol: c.card.set.y,
      cardCount: { official: c.card.set.o, total: c.card.set.t },
      serieId: c.card.set.s,
    },
    score: Math.round(c.score * 100) / 100,
    visual: c.fpd,
    why: c.why.join(' · '),
  }))
  return { status, cands, lang, langReason }
}
