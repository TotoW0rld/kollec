// Construit le catalogue local des cartes (une fiche compacte par langue) depuis TCGdex (licence MIT).
// Sert à la reconnaissance : recherche instantanée et hors-ligne par numéro, nom, PV et attaques.
//
// Usage : node scripts/build-catalogue.mjs [--lang fr,en,de,it,es,pt] [--refresh]
// Sortie : public/catalogue/<lang>.json + public/catalogue/index.json
// Cache  : .cache/catalogue/<lang>/*.json (réponses brutes ; --refresh pour tout redemander)
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'public', 'catalogue')
const CACHE = join(ROOT, '.cache', 'catalogue')
const API = 'https://api.tcgdex.net/v2/graphql'

const args = process.argv.slice(2)
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`)
  return i >= 0 ? args[i + 1] : d
}
const LANGS = opt('lang', 'fr,en,de,it,es,pt').split(',')
const REFRESH = args.includes('--refresh')
// Séries numériques (TCG Pocket) : aucune carte physique.
const EXCLUDED_SERIES = new Set(['tcgp'])
const PAGE = 500

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function gql(lang, key, query) {
  const file = join(CACHE, lang, `${key}.json`)
  if (!REFRESH && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = await res.json()
      if (!json.data) throw new Error(JSON.stringify(json.errors ?? json).slice(0, 200))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(json))
      return json
    } catch (e) {
      if (attempt >= 5) throw e
      await sleep(800 * attempt)
    }
  }
}

const L = (lang) => `@locale(lang:${JSON.stringify(lang)})`
const FIELDS =
  'id localId name category hp image variants{normal reverse holo firstEdition wPromo} attacks{name}'

async function setCards(lang, setId) {
  const out = []
  for (let page = 1; ; page++) {
    const filter = `filters:{id:${JSON.stringify(setId + '-')}},pagination:{page:${page},itemsPerPage:${PAGE}}`
    const j = await gql(lang, `cards-${setId}-p${page}`, `{ cards(${filter}) ${L(lang)} { ${FIELDS} } }`)
    const cards = (j.data.cards ?? []).filter(Boolean)
    // Le filtre par préfixe d'id attrape aussi les sous-séries (« 30th-c-001 » pour « 30th ») : on les écarte.
    out.push(...cards.filter((c) => c.id === `${setId}-${c.localId}` || c.id.slice(0, setId.length + 1) === setId + '-' && !c.id.slice(setId.length + 1).includes('-')))
    if ((j.data.cards ?? []).length < PAGE) break
  }
  return out
}

const VBITS = { normal: 1, reverse: 2, holo: 4, firstEdition: 8, wPromo: 16 }
const CAT = { Pokémon: 'P', Pokemon: 'P' }

async function build(lang) {
  const t0 = Date.now()
  const setsRes = await gql(
    lang,
    'sets',
    `{ sets(filters:{},pagination:{page:1,itemsPerPage:1000}) ${L(lang)} { id name logo symbol releaseDate serie{id name} cardCount{official total} } }`,
  )
  const sets = setsRes.data.sets.filter((s) => s && !EXCLUDED_SERIES.has(s.serie?.id))
  const outSets = []
  const outCards = []
  let i = 0
  // 3 requêtes en parallèle maximum, pour rester poli avec l'API.
  const queue = [...sets]
  const results = new Map()
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (queue.length) {
        const s = queue.shift()
        results.set(s.id, await setCards(lang, s.id))
        if (++i % 25 === 0) process.stdout.write(`  ${lang} : ${i}/${sets.length} extensions\n`)
      }
    }),
  )
  for (const s of sets) {
    const cards = results.get(s.id) ?? []
    if (!cards.length) continue
    const si = outSets.length
    outSets.push({
      id: s.id,
      n: s.name,
      o: s.cardCount?.official ?? 0,
      t: s.cardCount?.total ?? cards.length,
      s: s.serie?.id ?? '',
      sn: s.serie?.name ?? '',
      d: s.releaseDate ?? '',
      l: s.logo ?? undefined,
      y: s.symbol ?? undefined,
    })
    for (const c of cards) {
      let v = 0
      for (const [k, b] of Object.entries(VBITS)) if (c.variants?.[k]) v |= b
      const atk = (c.attacks ?? []).map((a) => a?.name).filter(Boolean).join('|')
      // [index extension, numéro, nom, PV, attaques, variantes, image?, catégorie]
      outCards.push([si, c.localId, c.name, c.hp ?? 0, atk, v || 1, c.image ? 1 : 0, CAT[c.category] ?? (c.category === 'Énergie' || c.category === 'Energy' ? 'E' : 'T')])
    }
  }
  const data = { v: new Date().toISOString().slice(0, 10), lang, sets: outSets, cards: outCards }
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, `${lang}.json`), JSON.stringify(data))
  console.log(`${lang} : ${outSets.length} extensions, ${outCards.length} cartes (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
  return { lang, sets: outSets.length, cards: outCards.length, v: data.v }
}

const index = existsSync(join(OUT, 'index.json')) ? JSON.parse(readFileSync(join(OUT, 'index.json'), 'utf8')) : {}
for (const lang of LANGS) index[lang] = await build(lang)
writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1))
console.log('Catalogue écrit dans', OUT)
