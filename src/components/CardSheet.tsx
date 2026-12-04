import { useEffect, useState } from 'react'
import { Sheet } from './Sheet'
import { CardImage } from './CardImage'
import { getCard } from '../lib/tcgdex'
import { cardmarketUrl, formatMoney, metaFromDetail, priceOf } from '../lib/price'
import { addQty, cardKey, getState, itemKey, toggleWish, upsertMeta, useAppState } from '../lib/store'
import { closeCard, haptic, navigate, toast, useOpenCard } from '../lib/ui'
import { LANGS, VARIANTS, VARIANT_LABEL, type CardDetail, type CardMeta, type Variant } from '../lib/types'

export function CardSheet() {
  const open = useOpenCard()
  const state = useAppState()
  const [detail, setDetail] = useState<CardDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDetail(null)
    setError(null)
    if (!open) return
    let alive = true
    getCard(open.lang, open.id)
      .then((d) => {
        if (!alive) return
        setDetail(d)
        // Met à jour les prix et infos stockés si la carte est déjà dans la collection/wishlist.
        const k = cardKey(open.lang, d.id)
        const known = getState().meta[k]
        if (known) upsertMeta([{ ...metaFromDetail(open.lang, d), image: d.image ?? known.image }])
      })
      .catch(() => alive && setError('Impossible de charger la carte (hors-ligne ?)'))
    return () => {
      alive = false
    }
  }, [open?.lang, open?.id])

  if (!open) return null
  const k = cardKey(open.lang, open.id)
  const stored = state.meta[k]
  const meta: CardMeta | undefined = detail
    ? { ...metaFromDetail(open.lang, detail), image: detail.image ?? stored?.image }
    : stored
  const cur = state.settings.currency

  const available: Variant[] = meta?.variants
    ? VARIANTS.filter((v) => meta.variants?.[v])
    : ['normal', 'reverse', 'holo']
  if (!available.length) available.push('normal')
  // Variantes possédées mais absentes de la liste (données incomplètes) : on les montre quand même.
  for (const v of VARIANTS) {
    if (!available.includes(v) && state.items[itemKey(open.lang, open.id, v)]) available.push(v)
  }

  const totalQty = VARIANTS.reduce((n, v) => n + (state.items[itemKey(open.lang, open.id, v)]?.qty ?? 0), 0)
  const wished = !!state.wish[k]
  const langLabel = LANGS.find((l) => l.id === open.lang)?.flag ?? open.lang.toUpperCase()

  const change = (v: Variant, d: number) => {
    if (!meta) return
    addQty(meta, v, d)
    haptic()
    if (d > 0) toast(`${meta.name} · ${VARIANT_LABEL[v]} ajoutée`)
  }

  return (
    <Sheet open onClose={closeCard} title={meta?.name ?? 'Carte'} className="card-sheet">
      {!meta && !error ? <div className="loader" aria-label="Chargement" /> : null}
      {error && !meta ? <p className="muted center">{error}</p> : null}
      {meta ? (
        <>
          <div className="cs-top">
            <CardImage image={meta.image} alt={meta.name} quality="high" className="cs-img" />
            <div className="cs-info">
              <button
                className="link"
                onClick={() => {
                  closeCard()
                  navigate({ name: 'binder', lang: open.lang, setId: meta.setId })
                }}
              >
                {meta.setName} ›
              </button>
              <div className="cs-num">
                n° {meta.localId}
                {detail?.set?.cardCount?.official ? ` / ${detail.set.cardCount.official}` : ''}
                <span className="badge">{langLabel}</span>
              </div>
              {meta.rarity ? <div className="muted">{meta.rarity}</div> : null}
              {detail?.illustrator ? <div className="muted small">Illus. {detail.illustrator}</div> : null}
              <div className="cs-owned">
                {totalQty > 0 ? (
                  <span className="pill ok">Possédée ×{totalQty}</span>
                ) : (
                  <span className="pill">Pas encore possédée</span>
                )}
              </div>
              <button
                className={`btn small ${wished ? 'active' : 'ghost'}`}
                onClick={() => {
                  toggleWish(meta)
                  haptic()
                }}
              >
                {wished ? '★ Dans ma wishlist' : '☆ Ajouter à la wishlist'}
              </button>
            </div>
          </div>

          <h3 className="section-title">Variantes</h3>
          <ul className="variant-list">
            {available.map((v) => {
              const q = state.items[itemKey(open.lang, open.id, v)]?.qty ?? 0
              const p = priceOf(meta, v, cur)
              return (
                <li key={v} className={q > 0 ? 'owned' : ''}>
                  <div className="vl-label">
                    <strong>{VARIANT_LABEL[v]}</strong>
                    <span className="muted small">{p ? formatMoney(p, cur) : 'prix —'}</span>
                  </div>
                  <div className="stepper">
                    <button onClick={() => change(v, -1)} disabled={q === 0} aria-label={`Retirer ${VARIANT_LABEL[v]}`}>
                      −
                    </button>
                    <span className="qty">{q}</span>
                    <button onClick={() => change(v, +1)} aria-label={`Ajouter ${VARIANT_LABEL[v]}`}>
                      +
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>

          <div className="cs-links">
            <a className="btn ghost small" href={cardmarketUrl(meta, open.lang)} target="_blank" rel="noreferrer">
              Voir sur Cardmarket ↗
            </a>
          </div>
          <p className="muted tiny center">
            Prix indicatifs {cur === 'EUR' ? 'Cardmarket (moyenne)' : 'TCGplayer (market)'} via TCGdex.
          </p>
        </>
      ) : null}
    </Sheet>
  )
}
