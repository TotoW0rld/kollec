// Client de l'API TCGdex (https://tcgdex.dev, licence MIT) avec cache IndexedDB.
// Toutes les réponses sont gardées localement : l'app reste utilisable hors-ligne
// pour tout ce qui a déjà été consulté une fois.
import { createStore, get, set as idbSet, del, clear } from 'idb-keyval'
import type {
  CardBrief,
  CardDetail,
  Lang,
  SerieBrief,
  SerieDetail,
  SetBrief,
  SetDetail,
  Variant,
} from './types'

const API = 'https://api.tcgdex.net/v2'
const cacheStore = createStore('kollec-cache', 'http')

const HOUR = 3600_000
const DAY = 24 * HOUR

/** Séries numériques (TCG Pocket) : pas de cartes physiques à scanner. */
const EXCLUDED_SERIES = new Set(['tcgp'])

interface Entry<T> {
  t: number
  v: T
}

const inflight = new Map<string, Promise<unknown>>()

export class NotFoundError extends Error {}

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(API + path)
  if (res.status === 404) throw new NotFoundError(path)
  if (!res.ok) throw new Error(`TCGdex ${res.status} sur ${path}`)
  return (await res.json()) as T
}

/**
 * Lit une ressource : cache local s'il est assez récent, sinon réseau.
 * Si le réseau échoue, renvoie la version en cache même périmée.
 */
export async function cached<T>(path: string, ttl: number, force = false): Promise<T> {
  const key = path
  const run = async () => {
    const hit = await get<Entry<T>>(key, cacheStore).catch(() => undefined)
    if (hit && !force && Date.now() - hit.t < ttl) return hit.v
    try {
      const v = await fetchJson<T>(path)
      idbSet(key, { t: Date.now(), v } satisfies Entry<T>, cacheStore).catch(() => {})
      return v
    } catch (e) {
      if (hit && !(e instanceof NotFoundError)) return hit.v
      throw e
    }
  }
  const existing = inflight.get(key + force) as Promise<T> | undefined
  if (existing) return existing
  const p = run().finally(() => inflight.delete(key + force))
  inflight.set(key + force, p)
  return p
}

export async function peekCache<T>(path: string): Promise<T | undefined> {
  const hit = await get<Entry<T>>(path, cacheStore).catch(() => undefined)
  return hit?.v
}

export const clearApiCache = () => clear(cacheStore)
export const dropCache = (path: string) => del(path, cacheStore)

export const getSets = (lang: Lang) => cached<SetBrief[]>(`/${lang}/sets`, 2 * DAY)
export const getSet = (lang: Lang, id: string) =>
  cached<SetDetail>(`/${lang}/sets/${encodeURIComponent(id)}`, 2 * DAY)
export const getCard = (lang: Lang, id: string, force = false) =>
  cached<CardDetail>(`/${lang}/cards/${encodeURIComponent(id)}`, 20 * HOUR, force)
export const getSerieList = (lang: Lang) => cached<SerieBrief[]>(`/${lang}/series`, 3 * DAY)
export const getSerie = (lang: Lang, id: string) =>
  cached<SerieDetail>(`/${lang}/series/${encodeURIComponent(id)}`, 2 * DAY)

export async function searchCards(lang: Lang, name: string): Promise<CardBrief[]> {
  const q = name.trim()
  if (!q) return []
  const list = await cached<CardBrief[]>(`/${lang}/cards?name=${encodeURIComponent(q)}`, DAY)
  return list.filter((c) => !isPocketCard(c.id))
}

/** Identifiants des cartes TCG Pocket (A1-001, P-A-001…) : à ignorer. */
export function isPocketCard(id: string) {
  return /^(A\d|B\d|P-A|P-B)/.test(id)
}

export interface Shelf {
  serie: SerieBrief & { releaseDate?: string }
  sets: SetBrief[]
}

/** Toutes les séries et leurs extensions, de la plus récente à la plus ancienne. */
export async function getShelf(lang: Lang): Promise<Shelf[]> {
  const series = (await getSerieList(lang)).filter((s) => !EXCLUDED_SERIES.has(s.id))
  const details = await mapLimit(series, 6, (s) => getSerie(lang, s.id).catch(() => null))
  const shelves: Shelf[] = []
  details.forEach((d, i) => {
    if (!d || !d.sets?.length) return
    shelves.push({
      serie: { id: series[i].id, name: d.name, logo: d.logo, releaseDate: d.releaseDate },
      sets: [...d.sets].reverse(),
    })
  })
  // Séries datées : plus récente en premier ; séries "misc" en fin de liste.
  return shelves.sort((a, b) => (b.serie.releaseDate ?? '0').localeCompare(a.serie.releaseDate ?? '0'))
}

/** Exécute `fn` sur chaque élément avec au plus `limit` appels simultanés. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** Variantes de toutes les cartes d'une extension (nécessaire pour le mode masterset). */
export async function getSetVariants(
  lang: Lang,
  set: SetDetail,
  onProgress?: (done: number, total: number) => void,
): Promise<Record<string, Partial<Record<Variant, boolean>>>> {
  const key = `variants|${lang}|${set.id}|${set.cards.length}`
  const hit = await get<Entry<Record<string, Partial<Record<Variant, boolean>>>>>(key, cacheStore).catch(
    () => undefined,
  )
  if (hit && Date.now() - hit.t < 30 * DAY) return hit.v
  let done = 0
  const res: Record<string, Partial<Record<Variant, boolean>>> = {}
  await mapLimit(set.cards, 6, async (c) => {
    try {
      const d = await getCard(lang, c.id)
      res[c.id] = d.variants ?? { normal: true }
    } catch {
      res[c.id] = { normal: true }
    }
    onProgress?.(++done, set.cards.length)
  })
  idbSet(key, { t: Date.now(), v: res }, cacheStore).catch(() => {})
  return res
}

export function peekSetVariants(lang: Lang, set: SetDetail) {
  return get<Entry<Record<string, Partial<Record<Variant, boolean>>>>>(
    `variants|${lang}|${set.id}|${set.cards.length}`,
    cacheStore,
  ).then((e) => e?.v)
}

/** URL d'image d'une carte, avec repli sur la version anglaise si absente. */
export function cardImageUrls(image: string | undefined, quality: 'low' | 'high' = 'low'): string[] {
  if (!image) return []
  const urls = [`${image}/${quality}.webp`]
  const en = image.replace(/assets\.tcgdex\.net\/[a-z-]+\//, 'assets.tcgdex.net/en/')
  if (en !== image) urls.push(`${en}/${quality}.webp`)
  return urls
}

/** Construit l'URL d'image quand l'API ne la fournit pas (fréquent hors anglais). */
export function guessImage(lang: Lang, serieId: string | undefined, setId: string, localId: string) {
  if (!serieId) return undefined
  return `https://assets.tcgdex.net/${lang}/${serieId}/${setId}/${localId}`
}

export function setIdFromCardId(cardId: string, localId: string) {
  return cardId.endsWith('-' + localId) ? cardId.slice(0, -(localId.length + 1)) : cardId.split('-')[0]
}
