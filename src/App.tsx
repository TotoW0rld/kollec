import { useEffect, useState } from 'react'
import { useRoute, navigate, useToasts, isIOS, isStandalone, type Route } from './lib/ui'
import { refreshPrices } from './lib/sync'
import { recordValue } from './lib/store'
import { CardSheet } from './components/CardSheet'
import { CollectionView } from './views/CollectionView'
import { SeriesView } from './views/SeriesView'
import { BinderView } from './views/BinderView'
import { ScanView } from './views/ScanView'
import { SearchView } from './views/SearchView'
import { WishlistView } from './views/WishlistView'
import { SettingsView } from './views/SettingsView'

const TABS: { name: Route['name']; label: string; icon: string; match: Route['name'][] }[] = [
  {
    name: 'collection',
    label: 'Collection',
    match: ['collection', 'wishlist'],
    icon: 'M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z',
  },
  {
    name: 'series',
    label: 'Séries',
    match: ['series', 'binder'],
    icon: 'M4 3h3v18H4V3Zm5 0h3v18H9V3Zm5.2 1.1 2.9-.8 4.6 17.4-2.9.8L14.2 4.1Z',
  },
  { name: 'scan', label: 'Scan', match: ['scan'], icon: '' },
  {
    name: 'search',
    label: 'Recherche',
    match: ['search'],
    icon: 'M10.5 3a7.5 7.5 0 0 1 6 12l4.3 4.2-1.4 1.4-4.2-4.3A7.5 7.5 0 1 1 10.5 3Zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z',
  },
  {
    name: 'settings',
    label: 'Réglages',
    match: ['settings'],
    icon: 'M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Zm8.4 2.3-1.9-.4a6.9 6.9 0 0 0-.7-1.7l1.1-1.6-2-2-1.6 1.1a6.9 6.9 0 0 0-1.7-.7L13.2 3h-2.4l-.4 1.9c-.6.1-1.2.4-1.7.7L7.1 4.5l-2 2 1.1 1.6c-.3.5-.6 1.1-.7 1.7l-1.9.4v2.4l1.9.4c.1.6.4 1.2.7 1.7l-1.1 1.6 2 2 1.6-1.1c.5.3 1.1.6 1.7.7l.4 1.9h2.4l.4-1.9c.6-.1 1.2-.4 1.7-.7l1.6 1.1 2-2-1.1-1.6c.3-.5.6-1.1.7-1.7l1.9-.4v-2.4Z',
  },
]

export default function App() {
  const route = useRoute()
  const toasts = useToasts()
  const [iosBanner, setIosBanner] = useState(
    () => isIOS() && !isStandalone() && !localStorage.getItem('kollec-ios-banner'),
  )

  useEffect(() => {
    // Prix mis à jour en arrière-plan une fois par jour.
    const t = setTimeout(() => {
      refreshPrices(false)
        .then(() => recordValue())
        .catch(() => {})
    }, 1500)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route.name])

  const isScan = route.name === 'scan'

  return (
    <div className={`app ${isScan ? 'is-scan' : ''}`}>
      {iosBanner && !isScan ? (
        <div className="ios-banner">
          <span>
            Installe l'app : touche <b>Partager</b> ⬆︎ puis <b>« Sur l'écran d'accueil »</b>
          </span>
          <button
            aria-label="Fermer"
            onClick={() => {
              localStorage.setItem('kollec-ios-banner', '1')
              setIosBanner(false)
            }}
          >
            ✕
          </button>
        </div>
      ) : null}

      <main className="main">
        {route.name === 'collection' && <CollectionView />}
        {route.name === 'series' && <SeriesView />}
        {route.name === 'binder' && <BinderView key={`${route.lang}|${route.setId}`} lang={route.lang} setId={route.setId} />}
        {route.name === 'scan' && <ScanView />}
        {route.name === 'search' && <SearchView initial={route.q} />}
        {route.name === 'wishlist' && <WishlistView />}
        {route.name === 'settings' && <SettingsView />}
      </main>

      <nav className="tabbar" aria-label="Navigation principale">
        {TABS.map((t) => {
          const active = t.match.includes(route.name)
          if (t.name === 'scan')
            return (
              <button
                key={t.name}
                className={`tab scan-tab ${active ? 'active' : ''}`}
                onClick={() => navigate({ name: 'scan' })}
                aria-label="Scanner"
                aria-current={active ? 'page' : undefined}
              >
                <span className="scan-btn">
                  <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden>
                    <path
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"
                    />
                    <rect x="8.5" y="7" width="7" height="10" rx="1.2" fill="currentColor" />
                  </svg>
                </span>
              </button>
            )
          return (
            <button
              key={t.name}
              className={`tab ${active ? 'active' : ''}`}
              onClick={() => navigate({ name: t.name } as Route)}
              aria-current={active ? 'page' : undefined}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
                <path fill="currentColor" d={t.icon} />
              </svg>
              <span>{t.label}</span>
            </button>
          )
        })}
      </nav>

      <CardSheet />

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  )
}
