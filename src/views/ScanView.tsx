import { useCallback, useEffect, useRef, useState } from 'react'
import { cropCard, locateCard, meanLuma, warmupOcr, type Rect } from '../lib/ocr'
import { guessNameQuery, identify, identifyAutoLang, isConfident, type Candidate, type ParsedBottom } from '../lib/identify'
import { photoFingerprint, readAttacks, readHeader, readNumber } from '../lib/scan'
import { recognize, type Reading, type Status } from '../lib/recognize'
import { loadCatalogue, loadFingerprints } from '../lib/catalogue'
import { addQty, itemKey, useAppState } from '../lib/store'
import { getCard, getSet, guessImage } from '../lib/tcgdex'
import { formatMoney, metaFromDetail, priceOf } from '../lib/price'
import { haptic, isIOS, navigate, toast } from '../lib/ui'
import { CardImage } from '../components/CardImage'
import { LANGS, VARIANTS, VARIANT_LABEL, type CardDetail, type Lang, type Variant } from '../lib/types'

type CamState = 'starting' | 'live' | 'denied' | 'unsupported' | 'error'
type ScanLang = Lang | 'auto'

interface Result {
  cands: Candidate[]
  parsed: ParsedBottom
  nameText: string
  status: Status
  langReason: string
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function ScanView() {
  const state = useAppState()
  const videoRef = useRef<HTMLVideoElement>(null)
  const guideRef = useRef<HTMLDivElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const [cam, setCam] = useState<CamState>('starting')
  const [camError, setCamError] = useState('')
  const [ocrLoad, setOcrLoad] = useState<number | null>(0)
  const [hint, setHint] = useState('Place la carte dans le cadre')
  const [readout, setReadout] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [scanLang, setScanLang] = useState<ScanLang>('auto')
  const [auto, setAuto] = useState(state.settings.autoScan)
  const [torch, setTorch] = useState<boolean | null>(null)

  const resultRef = useRef<Result | null>(null)
  resultRef.current = result
  const busyRef = useRef(false)
  const stable = useRef<{ id: string; n: number }>({ id: '', n: 0 })
  const lastAdded = useRef<{ id: string; t: number }>({ id: '', t: 0 })
  const settingsLang = state.settings.lang
  const ocrLang: Lang = scanLang === 'auto' ? settingsLang : scanLang

  // ---------- caméra ----------
  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCam('unsupported')
      return
    }
    setCam('starting')
    try {
      stopCamera()
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      })
      streamRef.current = stream
      const v = videoRef.current
      if (v) {
        v.srcObject = stream
        await v.play().catch(() => {})
      }
      const track = stream.getVideoTracks()[0]
      const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] }
      setTorch(caps.torch ? false : null)
      if (caps.focusMode?.includes('continuous')) {
        track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {})
      }
      setCam('live')
    } catch (e) {
      const err = e as DOMException
      if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') setCam('denied')
      else {
        setCam('error')
        setCamError(err?.message ?? String(e))
      }
    }
  }, [stopCamera])

  useEffect(() => {
    startCamera()
    // iOS coupe la caméra quand l'app passe en arrière-plan : on la relance au retour.
    const onVis = () => {
      if (document.visibilityState === 'visible') startCamera()
      else stopCamera()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      stopCamera()
    }
  }, [startCamera, stopCamera])

  useEffect(() => {
    // Précharge le catalogue local et les empreintes (mis en cache pour le hors-ligne).
    loadCatalogue(settingsLang)
    if (settingsLang !== 'fr') loadCatalogue('fr')
    if (settingsLang !== 'en') loadCatalogue('en')
    loadFingerprints()
  }, [settingsLang])

  useEffect(() => {
    setOcrLoad(0)
    warmupOcr(ocrLang, (p) => setOcrLoad(p))
      .then(() => setOcrLoad(null))
      .catch(() => {
        setOcrLoad(null)
        toast('Moteur de lecture indisponible (connexion requise au 1er lancement)', 'err', 4000)
      })
  }, [ocrLang])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || torch === null) return
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] })
      setTorch(!torch)
    } catch {
      setTorch(null)
    }
  }

  // ---------- analyse ----------
  const guideRect = (): Rect | null => {
    const v = videoRef.current
    const g = guideRef.current
    if (!v || !g || !v.videoWidth) return null
    const vr = v.getBoundingClientRect()
    const gr = g.getBoundingClientRect()
    const scale = Math.max(vr.width / v.videoWidth, vr.height / v.videoHeight)
    const offX = (v.videoWidth * scale - vr.width) / 2
    const offY = (v.videoHeight * scale - vr.height) / 2
    return {
      x: (gr.left - vr.left + offX) / scale,
      y: (gr.top - vr.top + offY) / scale,
      w: gr.width / scale,
      h: gr.height / scale,
    }
  }

  const analyze = useCallback(
    async (card: HTMLCanvasElement, manual: boolean): Promise<Result | null> => {
      // Cadre vide (fond uni) : inutile de lancer l'OCR.
      const { std } = meanLuma(card, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 })
      if (!manual && std < 14) {
        setHint('Place la carte dans le cadre')
        return null
      }
      if (import.meta.env.DEV) (window as unknown as { __lastCard: HTMLCanvasElement }).__lastCard = card
      const fp = photoFingerprint(card)
      const parsed = await readNumber(card, ocrLang)
      const found = parsed.numbers[0]
      setReadout(
        found
          ? `${found.prefix}${found.num}/${found.totalPrefix}${found.total}${parsed.setCode ? ' · ' + parsed.setCode : ''}`
          : parsed.promo
            ? parsed.promo.localId
            : '',
      )
      setHint('Lecture du nom…')
      const head = await readHeader(card, ocrLang)
      const fixed = scanLang === 'auto' ? undefined : scanLang
      const reading: Reading = {
        bottom: parsed,
        name: head.name,
        hp: head.hp,
        attacks: [],
        allText: [parsed.raw, head.text].join(' | '),
        fp,
      }
      setHint('Recherche de la carte…')
      let rec = await recognize(reading, settingsLang, fixed)
      // Pas assez sûr : on lit aussi les attaques (plus lent, mais décisif sans nom lisible).
      if (rec && rec.status !== 'sure') {
        setHint('Lecture des attaques…')
        const atk = await readAttacks(card, ocrLang)
        reading.attacks = atk.lines
        reading.allText += ' | ' + atk.text
        rec = (await recognize(reading, settingsLang, fixed)) ?? rec
      }
      if (rec) return { cands: rec.cands, parsed, nameText: head.name, status: rec.status, langReason: rec.langReason }

      // Repli (catalogue indisponible, ex. japonais) : recherche en ligne.
      if (!manual && !found && !parsed.promo && !guessNameQuery(head.name)) {
        setHint('Approche la carte, nom et numéro bien visibles')
        return null
      }
      const cands =
        scanLang === 'auto'
          ? await identifyAutoLang(parsed, head.name, settingsLang, card)
          : await identify(parsed, head.name, scanLang, card)
      return {
        cands,
        parsed,
        nameText: head.name,
        status: isConfident(cands) ? 'sure' : cands.length ? 'doubt' : 'fail',
        langReason: '',
      }
    },
    [ocrLang, scanLang, settingsLang],
  )

  const accept = useCallback((r: Result) => {
    haptic(30)
    setResult(r)
    setHint('Carte trouvée')
  }, [])

  // Boucle de scan automatique.
  useEffect(() => {
    if (!auto || cam !== 'live' || ocrLoad !== null) return
    let alive = true
    ;(async () => {
      while (alive) {
        if (resultRef.current || busyRef.current || document.visibilityState !== 'visible') {
          await sleep(400)
          continue
        }
        const rect = guideRect()
        const v = videoRef.current
        if (!rect || !v) {
          await sleep(300)
          continue
        }
        busyRef.current = true
        try {
          const r = await analyze(cropCard(v, locateCard(v, v.videoWidth, v.videoHeight, rect)), false)
          if (!alive) break
          if (r && r.cands.length && r.status !== 'fail') {
            const top = r.cands[0]
            const recentlyAdded = lastAdded.current.id === top.card.id && Date.now() - lastAdded.current.t < 6000
            if (recentlyAdded) {
              setHint('Déjà ajoutée — passe à la carte suivante')
            } else {
              stable.current = stable.current.id === top.card.id ? { id: top.card.id, n: stable.current.n + 1 } : { id: top.card.id, n: 1 }
              if (r.status === 'sure' || stable.current.n >= 2) accept(r)
              else setHint('Ne bouge plus…')
            }
          } else if (r) {
            setHint('Carte non reconnue — ajuste le cadrage ou la lumière')
          }
        } catch (e) {
          console.warn(e)
        } finally {
          busyRef.current = false
        }
        await sleep(250)
      }
    })()
    return () => {
      alive = false
    }
  }, [auto, cam, ocrLoad, analyze, accept])

  const runManual = async (card: HTMLCanvasElement) => {
    if (busyRef.current) {
      // attend la fin du passage automatique en cours
      for (let i = 0; i < 40 && busyRef.current; i++) await sleep(100)
    }
    busyRef.current = true
    setBusy(true)
    try {
      const r = await analyze(card, true)
      if (r && r.cands.length) accept(r)
      else {
        setHint('Rien reconnu')
        toast('Carte non reconnue : essaie avec plus de lumière, ou recherche-la par nom.', 'info', 3500)
      }
    } catch (e) {
      console.error(e)
      toast('Erreur pendant la lecture', 'err')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const capture = () => {
    const rect = guideRect()
    const v = videoRef.current
    if (!rect || !v) return
    haptic()
    runManual(cropCard(v, locateCard(v, v.videoWidth, v.videoHeight, rect)))
  }

  const onFile = async (f: File | undefined) => {
    if (!f) return
    try {
      const bmp = await loadImage(f)
      const W = bmp.width
      const H = bmp.height
      const ratio = W / H
      // Photo déjà recadrée sur la carte → image entière ; sinon recadrage central au format carte.
      let rect: Rect
      if (ratio > 0.62 && ratio < 0.8) rect = { x: 0, y: 0, w: W, h: H }
      else {
        const h = Math.min(H, (W * 88) / 63) * 0.92
        const w = (h * 63) / 88
        rect = { x: (W - w) / 2, y: (H - h) / 2, w, h }
      }
      await runManual(cropCard(bmp, locateCard(bmp, W, H, rect)))
    } catch {
      toast("Impossible de lire l'image", 'err')
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const resume = () => {
    setResult(null)
    stable.current = { id: '', n: 0 }
    setHint('Place la carte dans le cadre')
    setReadout('')
  }

  return (
    <div className="scan">
      <div className="scan-stage">
        <video ref={videoRef} className="scan-video" playsInline muted autoPlay />
        <div className="scan-mask">
          <div className={`scan-guide ${busy ? 'busy' : ''} ${result ? 'found' : ''}`} ref={guideRef}>
            <i className="c tl" />
            <i className="c tr" />
            <i className="c bl" />
            <i className="c br" />
            <div className="scan-zone name" />
            <div className="scan-zone num" />
            {auto && cam === 'live' && !result ? <div className="scan-beam" /> : null}
          </div>
        </div>

        <div className="scan-top">
          <div className="lang-chips" role="radiogroup" aria-label="Langue des cartes">
            {(['auto', ...LANGS.map((l) => l.id)] as ScanLang[]).map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={scanLang === l}
                className={scanLang === l ? 'on' : ''}
                onClick={() => setScanLang(l)}
              >
                {l === 'auto' ? 'Auto' : LANGS.find((x) => x.id === l)?.flag}
              </button>
            ))}
          </div>
        </div>

        <div className="scan-status">
          {ocrLoad !== null ? (
            <span>Préparation du lecteur… {Math.round((ocrLoad ?? 0) * 100)} %</span>
          ) : cam === 'live' ? (
            <span>
              {hint}
              {readout ? <b className="readout"> · {readout}</b> : null}
            </span>
          ) : null}
        </div>

        {cam !== 'live' && cam !== 'starting' ? (
          <div className="scan-fallback">
            {cam === 'denied' ? (
              <>
                <h3>Accès à la caméra refusé</h3>
                {isIOS() ? (
                  <p>
                    Sur iPhone : <b>Réglages › Safari › Appareil photo › Autoriser</b>, puis rouvre l'app. Tu peux aussi
                    importer une photo.
                  </p>
                ) : (
                  <p>Autorise l'appareil photo dans les paramètres du navigateur, ou importe une photo de la carte.</p>
                )}
              </>
            ) : cam === 'unsupported' ? (
              <>
                <h3>Caméra indisponible</h3>
                <p>
                  La caméra nécessite une connexion sécurisée (https). Tu peux importer une photo ou chercher la carte
                  par son nom.
                </p>
              </>
            ) : (
              <>
                <h3>La caméra n'a pas démarré</h3>
                <p className="muted small">{camError}</p>
              </>
            )}
            <div className="row gap">
              <button className="btn" onClick={startCamera}>
                Réessayer
              </button>
              <button className="btn ghost" onClick={() => fileRef.current?.click()}>
                Importer une photo
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="scan-controls">
        <button className="round" onClick={() => fileRef.current?.click()} aria-label="Importer une photo">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
            <path
              fill="currentColor"
              d="M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2ZM8.5 13.5l2.5 3 3.5-4.5 4.5 6H5l3.5-4.5Z"
            />
          </svg>
        </button>
        <button
          className={`shutter ${busy ? 'busy' : ''}`}
          onClick={capture}
          disabled={cam !== 'live' || busy || ocrLoad !== null}
          aria-label="Scanner maintenant"
        />
        {torch !== null ? (
          <button className={`round ${torch ? 'on' : ''}`} onClick={toggleTorch} aria-label="Lampe">
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
              <path fill="currentColor" d="M7 2h10v3l-2 4v11a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2V9L7 5V2Zm5 9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z" />
            </svg>
          </button>
        ) : (
          <button
            className={`round ${auto ? 'on' : ''}`}
            onClick={() => setAuto((a) => !a)}
            aria-label="Scan automatique"
            title="Scan automatique"
          >
            <span className="auto-label">{auto ? 'AUTO' : 'MANU'}</span>
          </button>
        )}
      </div>
      {torch !== null ? (
        <div className="scan-sub">
          <button className="link small" onClick={() => setAuto((a) => !a)}>
            Scan automatique : {auto ? 'activé' : 'désactivé'}
          </button>
        </div>
      ) : null}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => onFile(e.target.files?.[0])}
      />

      {result ? (
        <ScanResult
          result={result}
          onClose={resume}
          onAdded={(id) => {
            lastAdded.current = { id, t: Date.now() }
            resume()
          }}
        />
      ) : null}
    </div>
  )
}

async function loadImage(f: File): Promise<CanvasImageSource & { width: number; height: number }> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(f, { imageOrientation: 'from-image' } as ImageBitmapOptions)
    } catch {
      /* repli */
    }
  }
  const url = URL.createObjectURL(f)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight })
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

// ---------- panneau de résultat ----------

function ScanResult({
  result,
  onClose,
  onAdded,
}: {
  result: Result
  onClose: () => void
  onAdded: (cardId: string) => void
}) {
  const state = useAppState()
  const [sel, setSel] = useState(0)
  const [cands, setCands] = useState(result.cands)
  const c = cands[sel]

  // Même carte dans une autre langue (les extensions ont les mêmes identifiants).
  const switchLang = async (l: Lang) => {
    if (l === c.lang) return
    const set = await getSet(l, c.set.id).catch(() => null)
    const card = set?.cards.find((x) => x.id === c.card.id)
    if (!set || !card) {
      toast(`Cette carte n'existe pas en ${LANGS.find((x) => x.id === l)?.label.toLowerCase() ?? l}`, 'info')
      return
    }
    setCands((list) =>
      list.map((x, i) =>
        i === sel
          ? {
              ...x,
              lang: l,
              card,
              set: { ...x.set, name: set.name, logo: set.logo, serieId: set.serie?.id },
            }
          : x,
      ),
    )
  }
  const [detail, setDetail] = useState<CardDetail | null>(null)
  const [variant, setVariant] = useState<Variant | null>(null)
  const [qty, setQty] = useState(1)
  const cur = state.settings.currency

  useEffect(() => {
    let alive = true
    setDetail(null)
    setVariant(null)
    setQty(1)
    getCard(c.lang, c.card.id)
      .then((d) => {
        if (!alive) return
        setDetail(d)
        const avail = VARIANTS.filter((v) => d.variants?.[v])
        setVariant(avail[0] ?? 'normal')
      })
      .catch(() => alive && setVariant('normal'))
    return () => {
      alive = false
    }
  }, [c.lang, c.card.id])

  const image = c.card.image ?? detail?.image ?? guessImage(c.lang, c.set.serieId, c.set.id, c.card.localId)
  const meta = detail
    ? { ...metaFromDetail(c.lang, detail, c.set.serieId), image }
    : {
        id: c.card.id,
        lang: c.lang,
        localId: c.card.localId,
        name: c.card.name,
        image,
        setId: c.set.id,
        setName: c.set.name,
      }
  const avail: Variant[] = detail?.variants ? VARIANTS.filter((v) => detail.variants?.[v]) : ['normal', 'reverse', 'holo']
  if (!avail.length) avail.push('normal')
  const owned = VARIANTS.reduce((n, v) => n + (state.items[itemKey(c.lang, c.card.id, v)]?.qty ?? 0), 0)

  const add = () => {
    if (!variant) return
    addQty(meta, variant, qty)
    toast(`${meta.name} ajoutée (${VARIANT_LABEL[variant]}${qty > 1 ? ' ×' + qty : ''})`)
    onAdded(c.card.id)
  }

  return (
    <div className="scan-result" role="dialog" aria-label="Carte trouvée">
      <div className="sr-main">
        <CardImage image={image} alt={c.card.name} className="sr-img" placeholder={c.card.localId} />
        <div className="sr-info">
          <div className={`sr-status ${result.status}`}>
            {result.status === 'sure' ? '✓ Carte reconnue' : result.status === 'doubt' ? 'À vérifier' : 'Incertain'}
            {result.langReason === 'à confirmer' ? ' · vérifie la langue' : ''}
          </div>
          <div className="sr-name">{c.card.name}</div>
          <div className="muted small">
            {c.set.name} · n° {c.card.localId}
            {c.set.cardCount?.official ? `/${c.set.cardCount.official}` : ''}
          </div>
          {owned > 0 ? <div className="pill ok small">Déjà ×{owned} dans ta collection</div> : null}
          <div className="variant-chips">
            {avail.map((v) => {
              const p = priceOf(meta, v, cur)
              return (
                <button key={v} className={variant === v ? 'on' : ''} onClick={() => setVariant(v)}>
                  {VARIANT_LABEL[v]}
                  {p ? <small>{formatMoney(p, cur, { compact: true })}</small> : null}
                </button>
              )
            })}
          </div>
          <div className="row gap center-v">
            <div className="stepper small">
              <button onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
              <span className="qty">{qty}</span>
              <button onClick={() => setQty((q) => q + 1)}>+</button>
            </div>
            <button className="btn primary grow" onClick={add} disabled={!variant}>
              Ajouter
            </button>
          </div>
        </div>
      </div>
      <div className="sr-langs" role="radiogroup" aria-label="Langue de la carte">
        {LANGS.map((l) => (
          <button key={l.id} role="radio" aria-checked={c.lang === l.id} className={c.lang === l.id ? 'on' : ''} onClick={() => switchLang(l.id)}>
            {l.flag}
          </button>
        ))}
      </div>
      {cands.length > 1 ? (
        <div className="sr-alts">
          <div className="muted tiny">Autres possibilités</div>
          <div className="sr-alt-list">
            {cands.map((x, i) => (
              <button key={x.card.id} className={i === sel ? 'on' : ''} onClick={() => setSel(i)}>
                <CardImage
                  image={x.card.image ?? guessImage(x.lang, x.set.serieId, x.set.id, x.card.localId)}
                  alt={x.card.name}
                  placeholder={x.card.localId}
                />
                <span>{x.set.name}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="row gap sr-foot">
        <button className="btn ghost small" onClick={onClose}>
          Ignorer
        </button>
        <button
          className="btn ghost small"
          onClick={() => navigate({ name: 'search', q: c.card.name.split(' ')[0] })}
        >
          Pas la bonne ? Rechercher
        </button>
      </div>
    </div>
  )
}
