// Petit état d'interface partagé : route (hash), fiche carte ouverte, notifications.
import { useSyncExternalStore } from 'react'
import type { Lang } from './types'

type Listener = () => void
function createSignal<T>(initial: T) {
  let value = initial
  const ls = new Set<Listener>()
  return {
    get: () => value,
    set: (v: T) => {
      value = v
      ls.forEach((l) => l())
    },
    subscribe: (l: Listener) => {
      ls.add(l)
      return () => ls.delete(l)
    },
  }
}

// ---------- route ----------
export type Route =
  | { name: 'collection' }
  | { name: 'series' }
  | { name: 'binder'; lang: Lang; setId: string }
  | { name: 'scan' }
  | { name: 'search'; q?: string }
  | { name: 'wishlist' }
  | { name: 'settings' }

export function parseHash(h: string): Route {
  const parts = h.replace(/^#\/?/, '').split('/').map(decodeURIComponent)
  switch (parts[0]) {
    case 'series':
      if (parts[1] && parts[2]) return { name: 'binder', lang: parts[1] as Lang, setId: parts[2] }
      return { name: 'series' }
    case 'scan':
      return { name: 'scan' }
    case 'search':
      return { name: 'search', q: parts[1] }
    case 'wishlist':
      return { name: 'wishlist' }
    case 'settings':
      return { name: 'settings' }
    default:
      return { name: 'collection' }
  }
}

export function routeHash(r: Route): string {
  switch (r.name) {
    case 'binder':
      return `#/series/${r.lang}/${encodeURIComponent(r.setId)}`
    case 'search':
      return r.q ? `#/search/${encodeURIComponent(r.q)}` : '#/search'
    default:
      return `#/${r.name}`
  }
}

const route = createSignal<Route>(parseHash(location.hash))
window.addEventListener('hashchange', () => route.set(parseHash(location.hash)))

export function navigate(r: Route, replace = false) {
  const h = routeHash(r)
  if (replace) history.replaceState(null, '', h)
  else if (location.hash !== h) location.hash = h
  route.set(r)
}

export const useRoute = () => useSyncExternalStore(route.subscribe, route.get)

// ---------- fiche carte ----------
export interface OpenCard {
  lang: Lang
  id: string
  /** Contexte d'ouverture : depuis le scanner, on met en avant l'ajout. */
  from?: 'scan' | 'binder' | 'collection' | 'search'
}
const sheet = createSignal<OpenCard | null>(null)
export const openCard = (c: OpenCard) => sheet.set(c)
export const closeCard = () => sheet.set(null)
export const useOpenCard = () => useSyncExternalStore(sheet.subscribe, sheet.get)

// ---------- notifications ----------
export interface Toast {
  id: number
  text: string
  kind?: 'ok' | 'err' | 'info'
}
const toasts = createSignal<Toast[]>([])
let tid = 0
export function toast(text: string, kind: Toast['kind'] = 'ok', ms = 2200) {
  const t = { id: ++tid, text, kind }
  toasts.set([...toasts.get(), t].slice(-3))
  setTimeout(() => toasts.set(toasts.get().filter((x) => x.id !== t.id)), ms)
}
export const useToasts = () => useSyncExternalStore(toasts.subscribe, toasts.get)

export function haptic(ms = 18) {
  try {
    navigator.vibrate?.(ms)
  } catch {
    /* iOS : pas de vibration via le web */
  }
}

export const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true
