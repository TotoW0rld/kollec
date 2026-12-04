import type { CardDetail, CardMeta, Currency, Lang, Pricing, PriceMap, TcgplayerPrice, Variant } from './types'
import { setIdFromCardId } from './tcgdex'

const num = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined)

/** Prix Cardmarket (EUR) d'une variante. Cardmarket appelle "holo" les reverse. */
function cardmarketPrice(p: Pricing, v: Variant): number | undefined {
  const cm = p.cardmarket
  if (!cm) return undefined
  if (v === 'reverse') return num(cm['avg-holo']) ?? num(cm['trend-holo']) ?? num(cm['avg30-holo'])
  return num(cm.avg) ?? num(cm.trend) ?? num(cm.avg30)
}

const TCGP_KEYS: Record<Variant, string[]> = {
  normal: ['normal', 'unlimited'],
  reverse: ['reverse-holofoil', 'reverseHolofoil'],
  holo: ['holofoil', 'unlimitedHolofoil'],
  firstEdition: ['1stEditionHolofoil', '1stEditionNormal', '1st-edition-holofoil', '1st-edition-normal'],
  wPromo: ['normal', 'holofoil'],
}

function tcgplayerPrice(p: Pricing, v: Variant): number | undefined {
  const tp = p.tcgplayer
  if (!tp) return undefined
  for (const k of TCGP_KEYS[v]) {
    const e = tp[k] as TcgplayerPrice | undefined
    if (e && typeof e === 'object') {
      const n = num(e.marketPrice) ?? num(e.midPrice) ?? num(e.lowPrice)
      if (n) return n
    }
  }
  return undefined
}

export function pricesFromDetail(d: CardDetail): { EUR: PriceMap; USD: PriceMap } {
  const EUR: PriceMap = {}
  const USD: PriceMap = {}
  const variants = (Object.keys(d.variants ?? { normal: true }) as Variant[]).filter((v) => d.variants?.[v] ?? true)
  const all: Variant[] = variants.length ? variants : ['normal']
  for (const v of all) {
    if (!d.pricing) break
    const e = cardmarketPrice(d.pricing, v)
    const u = tcgplayerPrice(d.pricing, v)
    if (e) EUR[v] = e
    if (u) USD[v] = u
  }
  return { EUR, USD }
}

export function metaFromDetail(lang: Lang, d: CardDetail, serieId?: string): CardMeta {
  const setId = d.set?.id ?? setIdFromCardId(d.id, d.localId)
  return {
    id: d.id,
    lang,
    localId: d.localId,
    name: d.name,
    image: d.image ?? (serieId ? `https://assets.tcgdex.net/${lang}/${serieId}/${setId}/${d.localId}` : undefined),
    setId,
    setName: d.set?.name ?? setId,
    rarity: d.rarity,
    variants: d.variants,
    prices: pricesFromDetail(d),
    cmId: d.pricing?.cardmarket?.idProduct,
    pricedAt: Date.now(),
  }
}

/** Prix d'une variante, avec repli sur un autre prix connu de la carte. */
export function priceOf(meta: CardMeta | undefined, v: Variant, cur: Currency): number | undefined {
  const m = meta?.prices?.[cur]
  if (!m) return undefined
  return m[v] ?? (v === 'reverse' ? undefined : m.holo ?? m.normal) ?? Object.values(m)[0]
}

export function formatMoney(v: number | undefined, cur: Currency, opts: { compact?: boolean } = {}) {
  if (v == null || Number.isNaN(v)) return '—'
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: cur,
    maximumFractionDigits: opts.compact && v >= 100 ? 0 : 2,
  }).format(v)
}

export function cardmarketUrl(meta: Pick<CardMeta, 'cmId' | 'name'>, lang: Lang) {
  const l = ['fr', 'en', 'de', 'it', 'es'].includes(lang) ? lang : 'en'
  if (meta.cmId) return `https://www.cardmarket.com/${l}/Pokemon/Products?idProduct=${meta.cmId}`
  return `https://www.cardmarket.com/${l}/Pokemon/Products/Search?searchString=${encodeURIComponent(meta.name)}`
}
