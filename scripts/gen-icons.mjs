// Génère les icônes PNG de la PWA (Android + iOS) sans dépendance externe.
// Usage : node scripts/gen-icons.mjs
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')
mkdirSync(out, { recursive: true })

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r
  const qy = Math.abs(py - cy) - hh + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

/** @param {number} size @param {{ maskable?: boolean }} opts */
function draw(size, { maskable = false } = {}) {
  const buf = Buffer.alloc(size * size * 4)
  const S = size
  // Zone utile : les icônes maskable doivent garder le motif dans 80 % du centre.
  const k = maskable ? 0.78 : 1
  const c = S / 2
  const bgA = hex('#1b1f4a')
  const bgB = hex('#5b2bd6')
  const cardA = hex('#fff7da')
  const cardB = hex('#ffd34d')
  const ink = hex('#1b1f4a')
  const accent = hex('#ffd34d')
  const cw = S * 0.25 * k // demi-largeur de la carte
  const ch = cw * (88 / 63)
  const cr = S * 0.035 * k
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const px = x + 0.5
      const py = y + 0.5
      // Fond dégradé diagonal
      let col = mix(bgA, bgB, clamp((px + py) / (2 * S)))
      // Carte (légèrement inclinée)
      const ang = -0.12
      const rx = Math.cos(ang) * (px - c) - Math.sin(ang) * (py - c) + c
      const ry = Math.sin(ang) * (px - c) + Math.cos(ang) * (py - c) + c
      const shadow = sdRoundRect(rx - S * 0.012, ry - S * 0.02, c, c, cw, ch, cr)
      col = mix(col, [10, 10, 30], clamp(0.35 * (1 - clamp(shadow / (S * 0.03) + 0.5))))
      const dCard = sdRoundRect(rx, ry, c, c, cw, ch, cr)
      const cardCol = mix(cardA, cardB, clamp((ry - (c - ch)) / (2 * ch)))
      col = mix(col, cardCol, clamp(0.5 - dCard))
      // Fenêtre "illustration" dans la carte
      const dArt = sdRoundRect(rx, ry, c, c - ch * 0.22, cw * 0.78, ch * 0.42, cr * 0.6)
      col = mix(col, mix(hex('#2d3a8c'), hex('#7b4dff'), clamp((ry - c + ch) / (ch * 1.2))), clamp(0.5 - dArt))
      // Étoile/éclat dans l'illustration
      const sx = rx - c
      const sy = ry - (c - ch * 0.22)
      const star = Math.pow(Math.abs(sx), 0.5) + Math.pow(Math.abs(sy), 0.5) - Math.pow(cw * 0.42, 0.5)
      col = mix(col, accent, clamp(0.5 - star * Math.sqrt(cw) * 0.9))
      // Lignes de texte
      for (const [ly, lw] of [[0.42, 0.7], [0.6, 0.5]]) {
        const d = sdRoundRect(rx, ry, c - cw * (0.78 - lw), c + ch * ly, cw * lw, S * 0.012 * k, S * 0.012 * k)
        col = mix(col, ink, 0.55 * clamp(0.5 - d))
      }
      // Coins de visée (scan)
      const gw = cw * 1.42
      const gh = ch * 1.22
      const t = S * 0.028 * k
      const L = S * 0.11 * k
      for (const sxn of [-1, 1]) {
        for (const syn of [-1, 1]) {
          const ox = c + sxn * gw
          const oy = c + syn * gh
          const h = sdRoundRect(px, py, ox - (sxn * L) / 2, oy, L / 2, t / 2, t / 2)
          const v = sdRoundRect(px, py, ox, oy - (syn * L) / 2, t / 2, L / 2, t / 2)
          col = mix(col, accent, clamp(0.5 - Math.min(h, v)))
        }
      }
      const i = (y * S + x) * 4
      buf[i] = Math.round(col[0])
      buf[i + 1] = Math.round(col[1])
      buf[i + 2] = Math.round(col[2])
      buf[i + 3] = 255
    }
  }
  return png(S, buf)
}

writeFileSync(join(out, 'icon-192.png'), draw(192))
writeFileSync(join(out, 'icon-512.png'), draw(512))
writeFileSync(join(out, 'icon-maskable-512.png'), draw(512, { maskable: true }))
writeFileSync(join(out, 'apple-touch-icon.png'), draw(180))
console.log('Icônes générées dans', out)
