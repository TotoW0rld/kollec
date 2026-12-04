export type Lang = 'fr' | 'en' | 'de' | 'it' | 'es' | 'pt' | 'ja'

export const LANGS: { id: Lang; label: string; flag: string }[] = [
  { id: 'fr', label: 'Français', flag: 'FR' },
  { id: 'en', label: 'Anglais', flag: 'EN' },
  { id: 'ja', label: 'Japonais', flag: 'JP' },
  { id: 'de', label: 'Allemand', flag: 'DE' },
  { id: 'it', label: 'Italien', flag: 'IT' },
  { id: 'es', label: 'Espagnol', flag: 'ES' },
  { id: 'pt', label: 'Portugais', flag: 'PT' },
]

export type Variant = 'normal' | 'reverse' | 'holo' | 'firstEdition' | 'wPromo'
export const VARIANTS: Variant[] = ['normal', 'reverse', 'holo', 'firstEdition', 'wPromo']
export const VARIANT_LABEL: Record<Variant, string> = {
  normal: 'Normale',
  reverse: 'Reverse',
  holo: 'Holo',
  firstEdition: '1re édition',
  wPromo: 'Promo W',
}
export const VARIANT_SHORT: Record<Variant, string> = {
  normal: 'N',
  reverse: 'R',
  holo: 'H',
  firstEdition: '1',
  wPromo: 'W',
}

export type Currency = 'EUR' | 'USD'

export interface CardCount {
  total: number
  official: number
  normal?: number
  reverse?: number
  holo?: number
  firstEd?: number
}

export interface SetBrief {
  id: string
  name: string
  logo?: string
  symbol?: string
  cardCount: CardCount
}

export interface CardBrief {
  id: string
  localId: string
  name: string
  image?: string
}

export interface SetDetail extends SetBrief {
  releaseDate?: string
  serie: { id: string; name: string }
  abbreviation?: { official?: string; localized?: string }
  cards: CardBrief[]
}

export interface SerieBrief {
  id: string
  name: string
  logo?: string
}

export interface SerieDetail extends SerieBrief {
  releaseDate?: string
  sets: SetBrief[]
}

export interface CardmarketPricing {
  unit?: string
  idProduct?: number
  avg?: number | null
  low?: number | null
  trend?: number | null
  avg30?: number | null
  'avg-holo'?: number | null
  'trend-holo'?: number | null
  'avg30-holo'?: number | null
}

export interface TcgplayerPrice {
  marketPrice?: number | null
  midPrice?: number | null
  lowPrice?: number | null
}

export interface Pricing {
  cardmarket?: CardmarketPricing | null
  tcgplayer?: (Record<string, TcgplayerPrice | string | undefined> & { unit?: string }) | null
}

export interface CardDetail extends CardBrief {
  category?: string
  illustrator?: string
  rarity?: string
  hp?: number
  types?: string[]
  set: { id: string; name: string; logo?: string; symbol?: string; cardCount: CardCount }
  variants?: Partial<Record<Variant, boolean>>
  pricing?: Pricing
}

export type PriceMap = Partial<Record<Variant, number>>

/** Infos minimales gardées localement pour afficher une carte possédée, même hors-ligne. */
export interface CardMeta {
  id: string
  lang: Lang
  localId: string
  name: string
  image?: string
  setId: string
  setName: string
  rarity?: string
  variants?: Partial<Record<Variant, boolean>>
  prices?: { EUR?: PriceMap; USD?: PriceMap }
  cmId?: number
  pricedAt?: number
}

export interface Owned {
  qty: number
  addedAt: number
}

export interface Settings {
  lang: Lang
  currency: Currency
  ghostMissing: boolean
  binderCols: 3 | 4
  autoScan: boolean
}

export interface AppState {
  v: 1
  /** clé `${lang}|${cardId}|${variant}` */
  items: Record<string, Owned>
  /** clé `${lang}|${cardId}` */
  meta: Record<string, CardMeta>
  /** clé `${lang}|${cardId}` → date d'ajout */
  wish: Record<string, number>
  /** classeurs affichés sur l'étagère, clé `${lang}|${setId}` → date */
  followed: Record<string, number>
  /** classeurs en mode masterset, clé `${lang}|${setId}` */
  master: Record<string, boolean>
  /** valeur totale de la collection, un point par jour */
  history: { d: string; v: number; c: Currency }[]
  settings: Settings
}
