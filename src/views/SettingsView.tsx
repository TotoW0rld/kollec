import { useEffect, useRef, useState } from 'react'
import { exportJson, importJson, setSettings, totals, useAppState } from '../lib/store'
import { clearApiCache } from '../lib/tcgdex'
import { promptInstall, useCanInstall } from '../lib/install'
import { isIOS, isStandalone, toast } from '../lib/ui'
import { LANGS, type Currency, type Lang } from '../lib/types'

export function SettingsView() {
  const state = useAppState()
  const s = state.settings
  const canInstall = useCanInstall()
  const fileRef = useRef<HTMLInputElement>(null)
  const [usage, setUsage] = useState<string>('')
  const t = totals(state)

  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((e) => setUsage(`${((e.usage ?? 0) / 1e6).toFixed(1)} Mo utilisés`))
      .catch(() => {})
  }, [])

  const doExport = async () => {
    const json = exportJson()
    const name = `kollec-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`
    const file = new File([json], name, { type: 'application/json' })
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Sauvegarde Kollec' })
        return
      }
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return
    }
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  const doImport = async (f?: File) => {
    if (!f) return
    try {
      const text = await f.text()
      const replace = confirm(
        'Remplacer entièrement ta collection actuelle par la sauvegarde ?\n\nOK = remplacer · Annuler = fusionner les deux',
      )
      importJson(text, replace ? 'replace' : 'merge')
      toast('Sauvegarde importée')
    } catch {
      toast('Fichier de sauvegarde invalide', 'err')
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="page settings">
      <header className="page-head">
        <h1>Réglages</h1>
      </header>

      {!isStandalone() ? (
        <section className="panel highlight">
          <h2>Installer l'application</h2>
          {canInstall ? (
            <>
              <p>Ajoute Kollec à ton écran d'accueil pour l'utiliser comme une vraie app, même hors-ligne.</p>
              <button className="btn primary" onClick={() => promptInstall()}>
                Installer
              </button>
            </>
          ) : isIOS() ? (
            <ol className="steps">
              <li>
                Ouvre cette page dans <b>Safari</b>.
              </li>
              <li>
                Touche le bouton <b>Partager</b> <span className="ios-share" aria-hidden>⬆︎</span> en bas de l'écran.
              </li>
              <li>
                Choisis <b>« Sur l'écran d'accueil »</b>, puis <b>Ajouter</b>.
              </li>
            </ol>
          ) : (
            <p>
              Dans le menu du navigateur (⋮), choisis <b>« Installer l'application »</b> ou{' '}
              <b>« Ajouter à l'écran d'accueil »</b>.
            </p>
          )}
        </section>
      ) : null}

      <section className="panel">
        <h2>Cartes</h2>
        <label className="field">
          <span>Langue des cartes</span>
          <select value={s.lang} onChange={(e) => setSettings({ lang: e.target.value as Lang })}>
            {LANGS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Devise des prix</span>
          <select value={s.currency} onChange={(e) => setSettings({ currency: e.target.value as Currency })}>
            <option value="EUR">Euro (Cardmarket)</option>
            <option value="USD">Dollar (TCGplayer)</option>
          </select>
        </label>
        <label className="field switch">
          <span>Scan automatique</span>
          <input type="checkbox" checked={s.autoScan} onChange={(e) => setSettings({ autoScan: e.target.checked })} />
        </label>
        <label className="field switch">
          <span>Images des cartes manquantes dans les classeurs</span>
          <input
            type="checkbox"
            checked={s.ghostMissing}
            onChange={(e) => setSettings({ ghostMissing: e.target.checked })}
          />
        </label>
      </section>

      <section className="panel">
        <h2>Sauvegarde</h2>
        <p className="muted small">
          Ta collection ({t.qty} cartes) est enregistrée uniquement sur cet appareil. Exporte une sauvegarde de temps en
          temps pour la garder en sécurité ou la transférer sur un autre téléphone.
          {isIOS() && !isStandalone()
            ? " Sur iPhone, installe l'app sur l'écran d'accueil : Safari peut effacer les données des sites non installés après quelques semaines sans visite."
            : ''}
        </p>
        <div className="row gap wrap">
          <button className="btn" onClick={doExport}>
            Exporter
          </button>
          <button className="btn ghost" onClick={() => fileRef.current?.click()}>
            Importer
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => doImport(e.target.files?.[0])}
        />
      </section>

      <section className="panel">
        <h2>Stockage</h2>
        <p className="muted small">
          Les fiches et images des cartes consultées sont gardées pour fonctionner hors-ligne. {usage}
        </p>
        <button
          className="btn ghost small"
          onClick={async () => {
            await clearApiCache()
            toast('Cache vidé (ta collection est conservée)')
          }}
        >
          Vider le cache des cartes
        </button>
      </section>

      <section className="panel about">
        <h2>À propos</h2>
        <p className="small">
          Kollec est une application personnelle, gratuite et non officielle. Elle n'est ni produite, ni approuvée, ni
          affiliée à Nintendo, Creatures, GAME FREAK ou The Pokémon Company. Les noms et images des cartes appartiennent à
          leurs propriétaires respectifs.
        </p>
        <p className="small muted">
          Données des cartes et prix : <a href="https://tcgdex.dev" target="_blank" rel="noreferrer">TCGdex</a> (licence
          MIT). Reconnaissance du texte : Tesseract.js, directement sur ton téléphone — aucune photo n'est envoyée.
        </p>
      </section>
    </div>
  )
}
