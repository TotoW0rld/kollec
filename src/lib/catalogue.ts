// Catalogue local des cartes (généré par scripts/build-catalogue.mjs depuis TCGdex) et
// empreintes d'image (scripts/build-fingerprints.mjs). Chargé à la demande, mis en cache
// par le service worker : la reconnaissance fonctionne ensuite hors-ligne et en quelques ms.
import type { Lang } from './types'
import { FP_WORDS } from './fingerprint'

export interface CatSet {
  id: string
  /** nom */
  n: string
  /** nombre officiel (dénominateur imprimé) */
  o: number
  /** total réel (avec les secrètes) */
  t: number
  /** id de la série (bloc) */
  s: string
  /** nom de la série */
  sn: string
  /** date de sortie */
  d: string
  l?: string
  y?: string
}

export interface CatCard {
  id: string
  set: CatSet
  localId: string
  /** numéro normalisé (« 025 » → « 25 », « TG05 » → « TG5 ») */
  num: string
  name: string
  /** nom normalisé (minuscules, sans accents) */
  nName: string
  hp: number
  attacks: string[]
  /** attaques normalisées (comparaisons rapides) */
  nAttacks: string[]
  /** variantes : 1 normale, 2 reverse, 4 holo, 8 1re édition, 16 promo W */
  v: number
  hasImage: boolean
  cat: 'P' | 'T' | 'E'
  /** rang chronologique de l'extension (plus grand = plus récent) */
  rank: number
}

export interface Catalogue {
  lang: Lang
  version: string
  sets: CatSet[]
  cards: CatCard[]
  byId: Map<string, CatCard>
  bySetNum: Map<string, CatCard>
  setsByOfficial: Map<number, CatSet[]>
  setRank: Map<string, number>
}

export const CATALOGUE_LANGS: Lang[] = ['fr', 'en', 'de', 'it', 'es', 'pt']

export const normText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

export const normNum = (s: string) => s.toUpperCase().replace(/^([A-Z-]*)0*(\d)/, '$1$2')

const base = () => new URL('catalogue/', document.baseURI).href

let indexP: Promise<Record<string, { v: string }>> | null = null
function getIndex() {
  indexP ??= fetch(base() + 'index.json')
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
  return indexP
}

const cats = new Map<Lang, Promise<Catalogue | null>>()

/** Charge le catalogue d'une langue (null si indisponible, ex. japonais ou hors-ligne au 1er lancement). */
export function loadCatalogue(lang: Lang): Promise<Catalogue | null> {
  if (!CATALOGUE_LANGS.includes(lang)) return Promise.resolve(null)
  let p = cats.get(lang)
  if (!p) {
    p = (async () => {
      const idx = await getIndex()
      const v = idx[lang]?.v ?? ''
      const res = await fetch(`${base()}${lang}.json${v ? `?v=${v}` : ''}`)
      if (!res.ok) return null
      const raw = (await res.json()) as {
        v: string
        sets: CatSet[]
        cards: [number, string, string, number, string, number, number, string][]
      }
      const setRank = new Map<string, number>()
      // Classement chronologique (date de sortie), pour départager au profit des extensions récentes.
      ;[...raw.sets]
        .sort((a, b) => (a.d || '0').localeCompare(b.d || '0'))
        .forEach((s, i) => setRank.set(s.id, i))
      const cards: CatCard[] = raw.cards.map(([si, localId, name, hp, atk, v, img, cat]) => {
        const set = raw.sets[si]
        return {
          id: `${set.id}-${localId}`,
          set,
          localId,
          num: normNum(localId),
          name,
          nName: normText(name),
          hp,
          attacks: atk ? atk.split('|') : [],
          nAttacks: atk ? atk.split('|').map(normText) : [],
          v,
          hasImage: !!img,
          cat: cat as CatCard['cat'],
          rank: setRank.get(set.id) ?? 0,
        }
      })
      const byId = new Map(cards.map((c) => [c.id, c]))
      const bySetNum = new Map(cards.map((c) => [`${c.set.id}|${c.num}`, c]))
      const setsByOfficial = new Map<number, CatSet[]>()
      for (const s of raw.sets) {
        const l = setsByOfficial.get(s.o) ?? []
        l.push(s)
        setsByOfficial.set(s.o, l)
      }
      return { lang, version: raw.v, sets: raw.sets, cards, byId, bySetNum, setsByOfficial, setRank }
    })().catch(() => null)
    p.then((c) => {
      if (!c) cats.delete(lang)
    })
    cats.set(lang, p)
  }
  return p
}

export interface FingerprintDb {
  ids: string[]
  data: Uint32Array
  index: Map<string, number>
}

let fpP: Promise<FingerprintDb | null> | null = null

export function loadFingerprints(): Promise<FingerprintDb | null> {
  if (!fpP) {
    fpP = (async () => {
      const idx = await getIndex()
      const v = idx.fr?.v ?? ''
      const [bin, txt] = await Promise.all([
        fetch(`${base()}fp.bin?v=${v}`).then((r) => (r.ok ? r.arrayBuffer() : null)),
        fetch(`${base()}fp-ids.txt?v=${v}`).then((r) => (r.ok ? r.text() : null)),
      ])
      if (!bin || !txt) return null
      const n = new DataView(bin).getUint32(0, true)
      const data = new Uint32Array(bin.slice(4, 4 + n * FP_WORDS * 4))
      const ids = txt.split(/\r?\n/)
      return { ids, data, index: new Map(ids.map((id, i) => [id, i])) }
    })().catch(() => null)
    fpP.then((d) => {
      if (!d) fpP = null
    })
  }
  return fpP
}

export function catImage(lang: Lang, c: CatCard) {
  // Même sans image dans cette langue, l'URL sert de base au repli vers l'anglais.
  return `https://assets.tcgdex.net/${lang}/${c.set.s}/${c.set.id}/${c.localId}`
}
