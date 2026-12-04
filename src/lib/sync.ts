import { getCard, mapLimit } from './tcgdex'
import { metaFromDetail } from './price'
import { getState, parseItemKey, recordValue, upsertMeta } from './store'
import type { CardMeta, Lang } from './types'

const STALE = 20 * 3600_000
let running: Promise<number> | null = null

/** Met à jour les prix de toutes les cartes de la collection et de la wishlist. */
export function refreshPrices(force = false, onProgress?: (done: number, total: number) => void) {
  if (running) return running
  running = (async () => {
    const s = getState()
    const keys = new Set<string>()
    for (const k of Object.keys(s.items)) {
      const { lang, cardId } = parseItemKey(k)
      keys.add(`${lang}|${cardId}`)
    }
    for (const k of Object.keys(s.wish)) keys.add(k)
    const todo = [...keys].filter((k) => force || !s.meta[k]?.pricedAt || Date.now() - (s.meta[k].pricedAt ?? 0) > STALE)
    const metas: CardMeta[] = []
    let done = 0
    await mapLimit(todo, 5, async (k) => {
      const [lang, id] = k.split('|') as [Lang, string]
      try {
        const d = await getCard(lang, id, force)
        const prev = s.meta[k]
        metas.push({ ...metaFromDetail(lang, d), image: d.image ?? prev?.image })
      } catch {
        /* hors-ligne : on garde l'ancien prix */
      }
      onProgress?.(++done, todo.length)
      // Sauvegarde par lots pour voir les valeurs se mettre à jour.
      if (metas.length >= 25) upsertMeta(metas.splice(0))
    })
    upsertMeta(metas)
    recordValue()
    return todo.length
  })().finally(() => {
    running = null
  })
  return running
}
