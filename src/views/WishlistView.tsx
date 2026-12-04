import { useEffect } from 'react'
import { useAppState } from '../lib/store'
import { formatMoney, priceOf } from '../lib/price'
import { refreshPrices } from '../lib/sync'
import { navigate, openCard } from '../lib/ui'
import { CardImage } from '../components/CardImage'
import type { Lang, Variant } from '../lib/types'

export function WishlistView() {
  const state = useAppState()
  const cur = state.settings.currency
  const entries = Object.entries(state.wish)
    .map(([k, t]) => {
      const [lang, id] = k.split('|') as [Lang, string]
      const meta = state.meta[k]
      const first = (Object.keys(meta?.variants ?? { normal: true }) as Variant[]).find((v) => meta?.variants?.[v] ?? true) ?? 'normal'
      return { k, lang, id, meta, t, price: priceOf(meta, first, cur) }
    })
    .sort((a, b) => b.t - a.t)
  const total = entries.reduce((a, e) => a + (e.price ?? 0), 0)

  useEffect(() => {
    refreshPrices(false).catch(() => {})
  }, [])

  return (
    <div className="page">
      <div className="backbar">
        <button className="link" onClick={() => navigate({ name: 'collection' })}>
          ‹ Collection
        </button>
      </div>
      <header className="page-head">
        <h1>Wishlist</h1>
        <span className="muted">
          {entries.length} cartes · {formatMoney(total, cur)}
        </span>
      </header>
      {!entries.length ? (
        <div className="empty">
          <p>Aucune carte recherchée.</p>
          <p className="muted">Depuis la fiche d'une carte, touche « Ajouter à la wishlist ».</p>
        </div>
      ) : null}
      <div className="grid-cards">
        {entries.map((e) => (
          <button key={e.k} className="tile" onClick={() => openCard({ lang: e.lang, id: e.id })}>
            <CardImage image={e.meta?.image} alt={e.meta?.name ?? e.id} placeholder={e.meta?.name ?? e.id} />
            <span className="tile-foot">
              <span className="tile-set">{e.meta?.setName}</span>
              <span className="price">{e.price ? formatMoney(e.price, cur, { compact: true }) : ''}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
