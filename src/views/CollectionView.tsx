import { useMemo, useState } from 'react'
import { cardKey, parseItemKey, totals, useAppState } from '../lib/store'
import { formatMoney, priceOf } from '../lib/price'
import { refreshPrices } from '../lib/sync'
import { norm } from '../lib/identify'
import { navigate, openCard, toast } from '../lib/ui'
import { CardImage } from '../components/CardImage'
import { Sparkline } from '../components/Sparkline'
import { VARIANTS, VARIANT_SHORT, type CardMeta, type Lang, type Variant } from '../lib/types'

type Sort = 'recent' | 'value' | 'name' | 'set'
type Quick = 'all' | 'doubles' | 'holo' | 'top'

interface Row {
  key: string
  lang: Lang
  meta: CardMeta
  q: Partial<Record<Variant, number>>
  qty: number
  value: number
  addedAt: number
}

export function CollectionView() {
  const state = useAppState()
  const cur = state.settings.currency
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('recent')
  const [quick, setQuick] = useState<Quick>('all')
  const [refreshing, setRefreshing] = useState<[number, number] | null>(null)

  const t = totals(state)
  const hist = state.history.filter((p) => p.c === cur)
  const prev = hist.length >= 2 ? hist[hist.length - 2] : undefined
  const delta = prev ? t.value - prev.v : 0

  const rows = useMemo(() => {
    const map = new Map<string, Row>()
    for (const [k, o] of Object.entries(state.items)) {
      const { lang, cardId, variant } = parseItemKey(k)
      const ck = cardKey(lang, cardId)
      const meta = state.meta[ck] ?? { id: cardId, lang, localId: '?', name: cardId, setId: cardId.split('-')[0], setName: cardId.split('-')[0] }
      let r = map.get(ck)
      if (!r) map.set(ck, (r = { key: ck, lang, meta, q: {}, qty: 0, value: 0, addedAt: 0 }))
      r.q[variant] = o.qty
      r.qty += o.qty
      r.value += (priceOf(meta, variant, cur) ?? 0) * o.qty
      r.addedAt = Math.max(r.addedAt, o.addedAt)
    }
    return [...map.values()]
  }, [state.items, state.meta, cur])

  const filtered = useMemo(() => {
    const nq = norm(q)
    let list = rows.filter(
      (r) => !nq || norm(r.meta.name).includes(nq) || norm(r.meta.setName).includes(nq) || r.meta.localId === q.trim(),
    )
    if (quick === 'doubles') list = list.filter((r) => Object.values(r.q).some((n) => (n ?? 0) > 1))
    if (quick === 'holo') list = list.filter((r) => r.q.holo || r.q.reverse)
    if (quick === 'top') list = [...list].sort((a, b) => b.value - a.value).slice(0, 30)
    const cmp: Record<Sort, (a: Row, b: Row) => number> = {
      recent: (a, b) => b.addedAt - a.addedAt,
      value: (a, b) => b.value - a.value,
      name: (a, b) => a.meta.name.localeCompare(b.meta.name, 'fr'),
      set: (a, b) => a.meta.setName.localeCompare(b.meta.setName, 'fr') || a.meta.localId.localeCompare(b.meta.localId, 'fr', { numeric: true }),
    }
    return [...list].sort(cmp[sort])
  }, [rows, q, quick, sort])

  // Regroupement par extension (le "mur de collection").
  const groups = useMemo(() => {
    if (sort !== 'set' && sort !== 'recent') return [{ id: 'all', name: '', lang: undefined as Lang | undefined, rows: filtered }]
    const m = new Map<string, { id: string; name: string; lang: Lang; rows: Row[] }>()
    for (const r of filtered) {
      const k = `${r.lang}|${r.meta.setId}`
      let g = m.get(k)
      if (!g) m.set(k, (g = { id: r.meta.setId, name: r.meta.setName, lang: r.lang, rows: [] }))
      g.rows.push(r)
    }
    return [...m.values()]
  }, [filtered, sort])

  const onRefresh = async () => {
    setRefreshing([0, 1])
    try {
      const n = await refreshPrices(true, (d, tot) => setRefreshing([d, tot]))
      toast(n ? `Prix mis à jour (${n} cartes)` : 'Prix déjà à jour')
    } catch {
      toast('Mise à jour impossible (hors-ligne ?)', 'err')
    } finally {
      setRefreshing(null)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <h1>Collection</h1>
        <button className="btn ghost small" onClick={() => navigate({ name: 'wishlist' })}>
          ★ Wishlist {Object.keys(state.wish).length ? `(${Object.keys(state.wish).length})` : ''}
        </button>
      </header>

      <section className="value-card">
        <div className="vc-main">
          <div className="stat-label">Valeur estimée</div>
          <div className="vc-value">
            {formatMoney(t.value, cur)}
            {prev && Math.abs(delta) >= 0.01 ? (
              <span className={`delta ${delta > 0 ? 'up' : 'down'}`} title={`depuis le ${new Date(prev.d).toLocaleDateString('fr-FR')}`}>
                {delta > 0 ? '▲ +' : '▼ −'}
                {formatMoney(Math.abs(delta), cur)}
              </span>
            ) : null}
          </div>
          <Sparkline points={hist.slice(-60).map((p) => p.v)} />
        </div>
        <div className="vc-stats">
          <div>
            <b>{t.qty}</b>
            <span>cartes</span>
          </div>
          <div>
            <b>{t.unique}</b>
            <span>uniques</span>
          </div>
          <div>
            <b>{t.doubles}</b>
            <span>doubles</span>
          </div>
        </div>
        <button className="link small vc-refresh" onClick={onRefresh} disabled={!!refreshing}>
          {refreshing ? `Mise à jour des prix… ${refreshing[0]}/${refreshing[1]}` : '↻ Actualiser les prix'}
        </button>
      </section>

      {rows.length === 0 ? (
        <div className="empty">
          <p>Ta collection est vide pour l'instant.</p>
          <p className="muted">Scanne ta première carte ou cherche-la par son nom.</p>
          <div className="row gap center">
            <button className="btn primary" onClick={() => navigate({ name: 'scan' })}>
              Scanner une carte
            </button>
            <button className="btn ghost" onClick={() => navigate({ name: 'search' })}>
              Rechercher
            </button>
          </div>
        </div>
      ) : (
        <>
          <input
            className="search-input"
            type="search"
            placeholder="Chercher dans ma collection"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="toolbar wrap">
            <div className="chips">
              {(
                [
                  ['all', 'Tout'],
                  ['doubles', 'Doubles'],
                  ['holo', 'Holo/Reverse'],
                  ['top', 'Top valeur'],
                ] as [Quick, string][]
              ).map(([k, l]) => (
                <button key={k} className={quick === k ? 'on' : ''} onClick={() => setQuick(k)}>
                  {l}
                </button>
              ))}
            </div>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Trier">
              <option value="recent">Récentes</option>
              <option value="set">Par extension</option>
              <option value="value">Valeur</option>
              <option value="name">Nom</option>
            </select>
          </div>

          {groups.map((g) => (
            <section key={`${g.lang}|${g.id}`} className="coll-group">
              {g.name ? (
                <button className="coll-group-title" onClick={() => g.lang && navigate({ name: 'binder', lang: g.lang, setId: g.id })}>
                  <span>{g.name}</span>
                  <span className="muted small">
                    {g.rows.length} · {formatMoney(g.rows.reduce((a, r) => a + r.value, 0), cur, { compact: true })} ›
                  </span>
                </button>
              ) : null}
              <div className="grid-cards">
                {g.rows.map((r) => (
                  <button key={r.key} className="tile" onClick={() => openCard({ lang: r.lang, id: r.meta.id, from: 'collection' })}>
                    <CardImage image={r.meta.image} alt={r.meta.name} placeholder={`${r.meta.localId}\n${r.meta.name}`} />
                    {r.qty > 1 ? <span className="qty-badge">×{r.qty}</span> : null}
                    <span className="tile-foot">
                      <span className="vchips">
                        {VARIANTS.filter((v) => r.q[v]).map((v) => (
                          <i key={v} className={`dot on v-${v}`}>
                            {VARIANT_SHORT[v]}
                          </i>
                        ))}
                      </span>
                      <span className="price">{r.value ? formatMoney(r.value, cur, { compact: true }) : ''}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  )
}
