import { useEffect, useMemo, useState } from 'react'
import { getSet, getSetVariants, guessImage, peekSetVariants } from '../lib/tcgdex'
import { ownershipIndex, setFollowed, setKey, setMaster, setSettings, useAppState } from '../lib/store'
import { haptic, navigate, openCard, toast } from '../lib/ui'
import { formatMoney } from '../lib/price'
import { CardImage } from '../components/CardImage'
import { Progress } from '../components/Progress'
import { VARIANTS, VARIANT_LABEL, VARIANT_SHORT, type Lang, type SetDetail, type Variant } from '../lib/types'

type Filter = 'all' | 'missing' | 'owned' | 'doubles'

export function BinderView({ lang, setId }: { lang: Lang; setId: string }) {
  const state = useAppState()
  const [set, setSet] = useState<SetDetail | null>(null)
  const [err, setErr] = useState(false)
  const [variants, setVariants] = useState<Record<string, Partial<Record<Variant, boolean>>> | null>(null)
  const [vProgress, setVProgress] = useState<[number, number] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')

  const sk = setKey(lang, setId)
  const master = !!state.master[sk]
  const followed = !!state.followed[sk]
  const cols = state.settings.binderCols
  const perPage = cols === 3 ? 9 : 12

  useEffect(() => {
    let alive = true
    setSet(null)
    setErr(false)
    getSet(lang, setId)
      .then((s) => {
        if (!alive) return
        setSet(s)
        peekSetVariants(lang, s).then((v) => alive && v && setVariants(v))
      })
      .catch(() => alive && setErr(true))
    return () => {
      alive = false
    }
  }, [lang, setId])

  // Le mode masterset a besoin des variantes de chaque carte (chargées une fois puis gardées en cache).
  useEffect(() => {
    if (!master || !set || variants) return
    let alive = true
    setVProgress([0, set.cards.length])
    getSetVariants(lang, set, (d, t) => alive && setVProgress([d, t]))
      .then((v) => {
        if (!alive) return
        setVariants(v)
        setVProgress(null)
      })
      .catch(() => alive && setVProgress(null))
    return () => {
      alive = false
    }
  }, [master, set, variants, lang])

  const own = ownershipIndex(state).get(sk)
  const cards = set?.cards ?? []

  const stats = useMemo(() => {
    let slotsTotal = 0
    let slotsOwned = 0
    if (variants) {
      for (const c of cards) {
        const vs = variants[c.id] ?? { normal: true }
        for (const v of VARIANTS) {
          if (!vs[v]) continue
          slotsTotal++
          if ((own?.cards.get(c.id)?.[v] ?? 0) > 0) slotsOwned++
        }
      }
    }
    const officialOwned = cards.filter((c, i) => i < (set?.cardCount.official ?? 0) && own?.cards.has(c.id)).length
    return { slotsTotal, slotsOwned, officialOwned }
  }, [cards, variants, own, set])

  const visible = cards.filter((c) => {
    const o = own?.cards.get(c.id)
    const n = o ? Object.values(o).reduce((a, b) => a + (b ?? 0), 0) : 0
    if (filter === 'missing') {
      if (master && variants) {
        const vs = variants[c.id] ?? { normal: true }
        return VARIANTS.some((v) => vs[v] && !(o?.[v] ?? 0))
      }
      return n === 0
    }
    if (filter === 'owned') return n > 0
    if (filter === 'doubles') return o ? Object.values(o).some((q) => (q ?? 0) > 1) : false
    return true
  })

  const copyMissing = async () => {
    const missing = cards.filter((c) => !own?.cards.has(c.id))
    const text = `Manquantes — ${set?.name} (${missing.length})\n` + missing.map((c) => `${c.localId} ${c.name}`).join('\n')
    try {
      if (navigator.share && /iphone|ipad|android/i.test(navigator.userAgent)) await navigator.share({ text })
      else {
        await navigator.clipboard.writeText(text)
        toast('Liste des manquantes copiée')
      }
    } catch {
      /* partage annulé */
    }
  }

  if (err && !set)
    return (
      <div className="page">
        <BackBar />
        <p className="muted center">Extension introuvable ou hors-ligne.</p>
      </div>
    )
  if (!set)
    return (
      <div className="page">
        <BackBar />
        <div className="loader" />
      </div>
    )

  const total = set.cardCount.total || cards.length
  const pages: (typeof visible)[] = []
  for (let i = 0; i < visible.length; i += perPage) pages.push(visible.slice(i, i + perPage))

  return (
    <div className="page binder">
      <BackBar />
      <header className="binder-head">
        {set.logo ? <img className="binder-logo" src={`${set.logo}.webp`} alt={set.name} onError={(e) => (e.currentTarget.style.display = 'none')} /> : null}
        <div>
          <h1>{set.name}</h1>
          <div className="muted small">
            {set.serie?.name}
            {set.releaseDate ? ` · ${new Date(set.releaseDate).toLocaleDateString('fr-FR', { year: 'numeric', month: 'short' })}` : ''}
            {set.abbreviation?.official ? ` · ${set.abbreviation.official}` : ''}
          </div>
        </div>
      </header>

      <div className="binder-stats">
        <div>
          <div className="stat-label">Collection</div>
          <div className="stat-value">
            {own?.unique ?? 0}
            <small>/{total}</small>
          </div>
          <Progress value={own?.unique ?? 0} max={total} />
          {set.cardCount.official !== total ? (
            <div className="muted tiny">
              Set de base {stats.officialOwned}/{set.cardCount.official}
            </div>
          ) : null}
        </div>
        <div>
          <div className="stat-label">Masterset</div>
          {master && variants ? (
            <>
              <div className="stat-value">
                {stats.slotsOwned}
                <small>/{stats.slotsTotal}</small>
              </div>
              <Progress value={stats.slotsOwned} max={stats.slotsTotal} gold />
            </>
          ) : master && vProgress ? (
            <div className="muted small">
              Chargement des variantes… {vProgress[0]}/{vProgress[1]}
              <Progress value={vProgress[0]} max={vProgress[1]} />
            </div>
          ) : (
            <button className="btn small gold" onClick={() => setMaster(lang, setId, true)}>
              Activer
            </button>
          )}
        </div>
        <div>
          <div className="stat-label">Valeur</div>
          <div className="stat-value">{formatMoney(own?.value ?? 0, state.settings.currency, { compact: true })}</div>
          <div className="muted tiny">{own?.qty ?? 0} cartes</div>
        </div>
      </div>

      <div className="toolbar">
        <div className="segmented small">
          {(
            [
              ['all', 'Toutes'],
              ['missing', 'Manquantes'],
              ['owned', 'Possédées'],
              ['doubles', 'Doubles'],
            ] as [Filter, string][]
          ).map(([f, l]) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {l}
            </button>
          ))}
        </div>
        <details className="menu">
          <summary aria-label="Options">⋯</summary>
          <div className="menu-pop">
            <button onClick={() => setFollowed(lang, setId, !followed)}>
              {followed ? "Retirer de l'étagère" : "Ajouter à l'étagère"}
            </button>
            <button onClick={() => setMaster(lang, setId, !master)}>
              {master ? 'Désactiver le mode masterset' : 'Activer le mode masterset'}
            </button>
            <button onClick={() => setSettings({ binderCols: cols === 3 ? 4 : 3 })}>
              Pages de {cols === 3 ? '12 (4 colonnes)' : '9 (3 colonnes)'}
            </button>
            <button onClick={() => setSettings({ ghostMissing: !state.settings.ghostMissing })}>
              {state.settings.ghostMissing ? 'Masquer' : 'Afficher'} les images des manquantes
            </button>
            <button onClick={copyMissing}>Partager la liste des manquantes</button>
          </div>
        </details>
      </div>

      {master ? (
        <div className="legend muted tiny">
          {VARIANTS.filter((v) => v !== 'wPromo').map((v) => (
            <span key={v}>
              <i className={`dot v-${v}`}>{VARIANT_SHORT[v]}</i> {VARIANT_LABEL[v]}
            </span>
          ))}
        </div>
      ) : null}

      {!visible.length ? <p className="muted center">Aucune carte dans ce filtre.</p> : null}

      {pages.map((page, pi) => (
        <section key={pi} className="binder-page">
          <div className="page-label">Page {pi + 1}</div>
          <div className={`pockets cols-${cols}`}>
            {page.map((c) => {
              const o = own?.cards.get(c.id)
              const n = o ? Object.values(o).reduce((a, b) => a + (b ?? 0), 0) : 0
              const vs = variants?.[c.id]
              const image = c.image ?? guessImage(lang, set.serie?.id, set.id, c.localId)
              const isSecret = cards.indexOf(c) >= set.cardCount.official
              return (
                <button
                  key={c.id}
                  className={`pocket ${n ? 'owned' : 'missing'} ${isSecret ? 'secret' : ''}`}
                  onClick={() => {
                    haptic(8)
                    openCard({ lang, id: c.id, from: 'binder' })
                  }}
                  aria-label={`${c.localId} ${c.name}${n ? ` (possédée ×${n})` : ' (manquante)'}`}
                >
                  {n || state.settings.ghostMissing ? (
                    <CardImage image={image} alt={c.name} ghost={!n} placeholder={`${c.localId}\n${c.name}`} />
                  ) : (
                    <div className="pocket-empty">
                      <b>{c.localId}</b>
                      <span>{c.name}</span>
                    </div>
                  )}
                  {n > 1 ? <span className="qty-badge">×{n}</span> : null}
                  {master && vs ? (
                    <span className="vdots">
                      {VARIANTS.filter((v) => vs[v]).map((v) => (
                        <i key={v} className={`dot v-${v} ${(o?.[v] ?? 0) > 0 ? 'on' : ''}`}>
                          {VARIANT_SHORT[v]}
                        </i>
                      ))}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

function BackBar() {
  return (
    <div className="backbar">
      <button
        className="link"
        onClick={() => (history.length > 1 ? history.back() : navigate({ name: 'series' }))}
      >
        ‹ Séries
      </button>
    </div>
  )
}
