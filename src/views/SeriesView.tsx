import { useEffect, useMemo, useState } from 'react'
import { getShelf, type Shelf } from '../lib/tcgdex'
import { norm } from '../lib/identify'
import { ownershipIndex, setFollowed, setKey, setSettings, useAppState } from '../lib/store'
import { navigate } from '../lib/ui'
import { LANGS, type SetBrief } from '../lib/types'
import { formatMoney } from '../lib/price'
import { Progress } from '../components/Progress'

export function SeriesView() {
  const state = useAppState()
  const lang = state.settings.lang
  const [shelves, setShelves] = useState<Shelf[] | null>(null)
  const [err, setErr] = useState(false)
  const [tab, setTab] = useState<'mine' | 'all'>(() => (Object.keys(state.followed).length ? 'mine' : 'all'))
  const [q, setQ] = useState('')

  useEffect(() => {
    let alive = true
    setShelves(null)
    setErr(false)
    getShelf(lang)
      .then((s) => alive && setShelves(s))
      .catch(() => alive && setErr(true))
    return () => {
      alive = false
    }
  }, [lang])

  const idx = ownershipIndex(state)
  const filtered = useMemo(() => {
    if (!shelves) return []
    const nq = norm(q)
    return shelves
      .map((sh) => ({
        ...sh,
        sets: sh.sets.filter((s) => {
          const k = setKey(lang, s.id)
          if (tab === 'mine' && !state.followed[k] && !idx.has(k)) return false
          return !nq || norm(s.name).includes(nq) || norm(sh.serie.name).includes(nq) || s.id.includes(nq)
        }),
      }))
      .filter((sh) => sh.sets.length)
  }, [shelves, q, tab, state.followed, idx, lang])

  return (
    <div className="page">
      <header className="page-head">
        <h1>Séries</h1>
        <div className="lang-select">
          <select
            value={lang}
            onChange={(e) => setSettings({ lang: e.target.value as typeof lang })}
            aria-label="Langue des cartes"
          >
            {LANGS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.flag} · {l.label}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="segmented">
        <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>
          Mes classeurs
        </button>
        <button className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>
          Toutes les extensions
        </button>
      </div>
      <input
        className="search-input"
        type="search"
        placeholder="Filtrer une extension (ex. 151, Évolutions…)"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />

      {err && !shelves ? <p className="muted center">Impossible de charger les extensions. Vérifie ta connexion.</p> : null}
      {!shelves && !err ? <div className="loader" /> : null}

      {shelves && !filtered.length ? (
        <div className="empty">
          {tab === 'mine' ? (
            <>
              <p>Ton étagère est vide.</p>
              <p className="muted">Scanne une carte ou ajoute une extension depuis « Toutes les extensions ».</p>
              <button className="btn" onClick={() => setTab('all')}>
                Parcourir les extensions
              </button>
            </>
          ) : (
            <p className="muted">Aucune extension ne correspond.</p>
          )}
        </div>
      ) : null}

      {filtered.map((sh) => (
        <section key={sh.serie.id} className="shelf">
          <h2 className="shelf-title">{sh.serie.name}</h2>
          <div className="shelf-row">
            {sh.sets.map((s) => (
              <Spine
                key={s.id}
                set={s}
                lang={lang}
                followed={!!state.followed[setKey(lang, s.id)]}
                master={!!state.master[setKey(lang, s.id)]}
                own={idx.get(setKey(lang, s.id))}
                showFollow={tab === 'all'}
                currency={state.settings.currency}
              />
            ))}
          </div>
        </section>
      ))}
      <p className="muted tiny center">Données : TCGdex (licence MIT).</p>
    </div>
  )
}

function hue(id: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

function Spine({
  set,
  lang,
  followed,
  master,
  own,
  showFollow,
  currency,
}: {
  set: SetBrief
  lang: (typeof LANGS)[number]['id']
  followed: boolean
  master: boolean
  own?: { unique: number; slots: number; value: number }
  showFollow: boolean
  currency: 'EUR' | 'USD'
}) {
  const cc = set.cardCount ?? { total: 0, official: 0 }
  const masterTotal = (cc.normal ?? 0) + (cc.reverse ?? 0) + (cc.holo ?? 0) + (cc.firstEd ?? 0)
  const done = master ? own?.slots ?? 0 : own?.unique ?? 0
  const total = master && masterTotal ? masterTotal : cc.total || cc.official
  const h = hue(set.id)
  return (
    <div
      className="spine"
      style={{ ['--h' as string]: h }}
      role="button"
      tabIndex={0}
      onClick={() => navigate({ name: 'binder', lang, setId: set.id })}
      onKeyDown={(e) => e.key === 'Enter' && navigate({ name: 'binder', lang, setId: set.id })}
    >
      <div className="spine-logo">
        {set.logo ? <img src={`${set.logo}.webp`} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} /> : null}
        <span className="spine-fallback">{set.name}</span>
      </div>
      <div className="spine-body">
        <div className="spine-name">
          {set.symbol ? <img className="sym" src={`${set.symbol}.webp`} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} /> : null}
          {set.name}
          {master ? <span className="badge gold">Master</span> : null}
        </div>
        <Progress value={done} max={total} />
        <div className="spine-meta">
          <span>
            {done}/{total || '?'}
          </span>
          {own?.value ? <span>{formatMoney(own.value, currency, { compact: true })}</span> : null}
        </div>
      </div>
      {showFollow ? (
        <button
          className={`spine-follow ${followed ? 'on' : ''}`}
          aria-label={followed ? "Retirer de l'étagère" : "Ajouter à l'étagère"}
          onClick={(e) => {
            e.stopPropagation()
            setFollowed(lang, set.id, !followed)
          }}
        >
          {followed ? '✓' : '+'}
        </button>
      ) : null}
    </div>
  )
}
