// État de l'application (collection, wishlist, classeurs, réglages), sauvegardé
// dans IndexedDB sur l'appareil. Aucun compte n'est nécessaire.
import { useSyncExternalStore } from 'react'
import { createStore, get, set as idbSet } from 'idb-keyval'
import type { AppState, CardMeta, Currency, Lang, Owned, Settings, Variant } from './types'
import { VARIANTS } from './types'
import { priceOf } from './price'

const dataStore = createStore('kollec-data', 'state')
const KEY = 'state-v1'

function defaultLang(): Lang {
  // Français par défaut ; un téléphone réglé dans une autre langue prise en charge la reprend.
  const l = (navigator.language || 'fr').slice(0, 2)
  return (['de', 'it', 'es', 'pt'].includes(l) ? l : 'fr') as Lang
}

export const initialState = (): AppState => ({
  v: 1,
  items: {},
  meta: {},
  wish: {},
  followed: {},
  master: {},
  history: [],
  settings: {
    lang: defaultLang(),
    currency: 'EUR',
    ghostMissing: true,
    binderCols: 3,
    autoScan: true,
  },
})

let state: AppState = initialState()
const listeners = new Set<() => void>()
let saveTimer: ReturnType<typeof setTimeout> | undefined

function emit() {
  listeners.forEach((l) => l())
}

function persist() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    idbSet(KEY, state, dataStore).catch((e) => console.error('Sauvegarde impossible', e))
  }, 250)
}

export function flushSave() {
  clearTimeout(saveTimer)
  return idbSet(KEY, state, dataStore)
}

function normalize(s: Partial<AppState>): AppState {
  const base = initialState()
  return {
    ...base,
    ...s,
    v: 1,
    settings: { ...base.settings, ...(s.settings ?? {}) },
    items: s.items ?? {},
    meta: s.meta ?? {},
    wish: s.wish ?? {},
    followed: s.followed ?? {},
    master: s.master ?? {},
    history: s.history ?? [],
  }
}

export async function loadState() {
  try {
    const saved = await get<AppState>(KEY, dataStore)
    if (saved) state = normalize(saved)
  } catch (e) {
    console.error('Lecture des données impossible', e)
  }
  // Demande au navigateur de ne pas effacer les données (important sur iOS).
  navigator.storage?.persist?.().catch(() => {})
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave().catch(() => {})
  })
}

export function getState() {
  return state
}

export function update(fn: (s: AppState) => AppState) {
  state = fn(state)
  emit()
  persist()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState)
}

// ---------- clés ----------
export const cardKey = (lang: Lang, cardId: string) => `${lang}|${cardId}`
export const itemKey = (lang: Lang, cardId: string, v: Variant) => `${lang}|${cardId}|${v}`
export const setKey = (lang: Lang, setId: string) => `${lang}|${setId}`
export function parseItemKey(k: string) {
  const [lang, cardId, variant] = k.split('|') as [Lang, string, Variant]
  return { lang, cardId, variant }
}

// ---------- actions ----------
export function upsertMeta(metas: CardMeta[]) {
  if (!metas.length) return
  update((s) => {
    const meta = { ...s.meta }
    for (const m of metas) meta[cardKey(m.lang, m.id)] = { ...meta[cardKey(m.lang, m.id)], ...m }
    return { ...s, meta }
  })
}

export function setQty(meta: CardMeta, v: Variant, qty: number) {
  update((s) => {
    const k = itemKey(meta.lang, meta.id, v)
    const items = { ...s.items }
    const prev = items[k]
    if (qty <= 0) delete items[k]
    else items[k] = { qty, addedAt: prev?.addedAt ?? Date.now() } satisfies Owned
    const mk = cardKey(meta.lang, meta.id)
    const metaMap = { ...s.meta, [mk]: { ...s.meta[mk], ...meta } }
    // Ajouter une carte la retire de la wishlist et place son classeur sur l'étagère.
    const wish = { ...s.wish }
    if (qty > 0) delete wish[mk]
    const followed = { ...s.followed }
    const sk = setKey(meta.lang, meta.setId)
    if (qty > 0 && !followed[sk]) followed[sk] = Date.now()
    return { ...s, items, meta: metaMap, wish, followed }
  })
}

export function addQty(meta: CardMeta, v: Variant, delta: number) {
  const cur = state.items[itemKey(meta.lang, meta.id, v)]?.qty ?? 0
  setQty(meta, v, Math.max(0, cur + delta))
}

export function toggleWish(meta: CardMeta) {
  update((s) => {
    const k = cardKey(meta.lang, meta.id)
    const wish = { ...s.wish }
    if (wish[k]) delete wish[k]
    else wish[k] = Date.now()
    return { ...s, wish, meta: { ...s.meta, [k]: { ...s.meta[k], ...meta } } }
  })
}

export function setFollowed(lang: Lang, setId: string, on: boolean) {
  update((s) => {
    const followed = { ...s.followed }
    if (on) followed[setKey(lang, setId)] = Date.now()
    else delete followed[setKey(lang, setId)]
    return { ...s, followed }
  })
}

export function setMaster(lang: Lang, setId: string, on: boolean) {
  update((s) => ({ ...s, master: { ...s.master, [setKey(lang, setId)]: on } }))
}

export function setSettings(p: Partial<Settings>) {
  update((s) => ({ ...s, settings: { ...s.settings, ...p } }))
}

// ---------- dérivés ----------
export interface SetOwnership {
  /** cardId → quantités par variante */
  cards: Map<string, Partial<Record<Variant, number>>>
  unique: number
  slots: number
  qty: number
  value: number
}

let idxCache: { items: AppState['items']; meta: AppState['meta']; cur: Currency; idx: Map<string, SetOwnership> } | null =
  null

/** Index de la collection par extension (mémoïsé tant que la collection ne change pas). */
export function ownershipIndex(s: AppState): Map<string, SetOwnership> {
  const cur = s.settings.currency
  if (idxCache && idxCache.items === s.items && idxCache.meta === s.meta && idxCache.cur === cur) return idxCache.idx
  const idx = new Map<string, SetOwnership>()
  for (const [k, o] of Object.entries(s.items)) {
    const { lang, cardId, variant } = parseItemKey(k)
    const m = s.meta[cardKey(lang, cardId)]
    const sk = setKey(lang, m?.setId ?? cardId.split('-')[0])
    let e = idx.get(sk)
    if (!e) idx.set(sk, (e = { cards: new Map(), unique: 0, slots: 0, qty: 0, value: 0 }))
    let c = e.cards.get(cardId)
    if (!c) {
      e.cards.set(cardId, (c = {}))
      e.unique++
    }
    if (!c[variant]) e.slots++
    c[variant] = (c[variant] ?? 0) + o.qty
    e.qty += o.qty
    e.value += (priceOf(m, variant, cur) ?? 0) * o.qty
  }
  idxCache = { items: s.items, meta: s.meta, cur, idx }
  return idx
}

export function totals(s: AppState) {
  let qty = 0
  let value = 0
  let unique = 0
  let doubles = 0
  for (const e of ownershipIndex(s).values()) {
    qty += e.qty
    value += e.value
    unique += e.unique
    for (const c of e.cards.values()) {
      for (const v of VARIANTS) if ((c[v] ?? 0) > 1) doubles += (c[v] ?? 0) - 1
    }
  }
  return { qty, value, unique, doubles }
}

/** Enregistre la valeur du jour pour la courbe d'évolution. */
export function recordValue() {
  const s = state
  const { value } = totals(s)
  const d = new Date().toISOString().slice(0, 10)
  const c = s.settings.currency
  const last = s.history[s.history.length - 1]
  if (last && last.d === d && last.c === c && Math.abs(last.v - value) < 0.005) return
  update((st) => {
    const h = st.history.filter((p) => !(p.d === d && p.c === c))
    h.push({ d, v: Math.round(value * 100) / 100, c })
    return { ...st, history: h.slice(-400) }
  })
}

// ---------- sauvegarde / restauration ----------
export function exportJson(): string {
  return JSON.stringify({ app: 'kollec', exportedAt: new Date().toISOString(), state }, null, 1)
}

export function importJson(text: string, mode: 'replace' | 'merge') {
  const data = JSON.parse(text)
  const incoming = normalize(data.state ?? data)
  if (typeof incoming.items !== 'object') throw new Error('Fichier invalide')
  update((s) => {
    if (mode === 'replace') return { ...incoming, settings: s.settings }
    const items = { ...s.items }
    for (const [k, o] of Object.entries(incoming.items)) {
      items[k] = { qty: Math.max(items[k]?.qty ?? 0, o.qty), addedAt: Math.min(items[k]?.addedAt ?? o.addedAt, o.addedAt) }
    }
    return {
      ...s,
      items,
      meta: { ...incoming.meta, ...s.meta },
      wish: { ...incoming.wish, ...s.wish },
      followed: { ...incoming.followed, ...s.followed },
      master: { ...incoming.master, ...s.master },
    }
  })
}
