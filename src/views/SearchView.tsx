import { useEffect, useMemo, useRef, useState } from 'react'
import { getSets, searchCards, setIdFromCardId } from '../lib/tcgdex'
import { cardKey, itemKey, useAppState } from '../lib/store'
import { navigate, openCard } from '../lib/ui'
import { CardImage } from '../components/CardImage'
import { LANGS, VARIANTS, type CardBrief, type Lang, type SetBrief } from '../lib/types'

export function SearchView({ initial }: { initial?: string }) {
  const state = useAppState()
  const [lang, setLang] = useState<Lang>(state.settings.lang)
  const [q, setQ] = useState(initial ?? '')
  const [res, setRes] = useState<CardBrief[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [sets, setSets] = useState<Map<string, SetBrief>>(new Map())
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!initial) input.current?.focus()
  }, [initial])

  useEffect(() => {
    getSets(lang)
      .then((l) => setSets(new Map(l.map((s) => [s.id, s]))))
      .catch(() => {})
  }, [lang])

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) {
      setRes(null)
      return
    }
    let alive = true
    setLoading(true)
    const t = setTimeout(() => {
      searchCards(lang, term)
        .then((r) => alive && setRes(r))
        .catch(() => alive && setRes([]))
        .finally(() => alive && setLoading(false))
    }, 350)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, lang])

  // Les plus récentes d'abord (ordre inverse de la liste des extensions).
  const order = useMemo(() => new Map([...sets.keys()].map((id, i) => [id, i])), [sets])
  const sorted = useMemo(
    () =>
      (res ?? [])
        .map((c) => ({ c, setId: setIdFromCardId(c.id, c.localId) }))
        .sort((a, b) => (order.get(b.setId) ?? -1) - (order.get(a.setId) ?? -1))
        .slice(0, 150),
    [res, order],
  )

  return (
    <div className="page">
      <header className="page-head">
        <h1>Recherche</h1>
        <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label="Langue">
          {LANGS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.flag}
            </option>
          ))}
        </select>
      </header>
      <input
        ref={input}
        className="search-input big"
        type="search"
        inputMode="search"
        enterKeyHint="search"
        placeholder="Nom de la carte (ex. Dracaufeu, Pikachu…)"
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          navigate({ name: 'search', q: e.target.value }, true)
        }}
      />
      {loading ? <div className="loader small" /> : null}
      {res && !res.length && !loading ? <p className="muted center">Aucune carte trouvée.</p> : null}
      {!res && !loading ? (
        <p className="muted center small">
          Astuce : le scanner reconnaît automatiquement la carte grâce à son numéro (ex. 025/165).
        </p>
      ) : null}
      <div className="grid-cards">
        {sorted.map(({ c, setId }) => {
          const owned = VARIANTS.reduce((n, v) => n + (state.items[itemKey(lang, c.id, v)]?.qty ?? 0), 0)
          const wished = !!state.wish[cardKey(lang, c.id)]
          const set = sets.get(setId)
          return (
            <button key={c.id} className={`tile ${owned ? '' : 'not-owned'}`} onClick={() => openCard({ lang, id: c.id, from: 'search' })}>
              <CardImage image={c.image} alt={c.name} placeholder={`${c.localId}\n${c.name}`} />
              {owned ? <span className="qty-badge ok">✓{owned > 1 ? ` ×${owned}` : ''}</span> : wished ? <span className="qty-badge">★</span> : null}
              <span className="tile-foot">
                <span className="tile-set">{set?.name ?? setId}</span>
                <span className="muted">
                  {c.localId}
                  {set?.cardCount?.official ? `/${set.cardCount.official}` : ''}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
