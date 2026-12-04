// Empreintes perceptuelles d'une carte (TypeScript pur : utilisé par l'app ET par le script Node
// qui précalcule les empreintes du catalogue, pour garantir des calculs identiques).
//
// 4 empreintes de 64 bits :
//  - pHash de la carte entière (DCT 32×32 → 8×8)
//  - pHash de l'illustration
//  - dHash (gradients) de l'intérieur de la carte, sans les bords
//  - empreinte couleur (chrominance Cb/Cr sur une grille 4×8), peu sensible à l'exposition
// La distance entre deux cartes = nombre de bits différents (0 = identiques, ~128 = sans rapport).

export interface Zone {
  x: number
  y: number
  w: number
  h: number
}

/** Illustration d'une carte moderne (coordonnées relatives). */
export const ART_ZONE: Zone = { x: 0.08, y: 0.1, w: 0.84, h: 0.43 }
const INNER_ZONE: Zone = { x: 0.07, y: 0.07, w: 0.86, h: 0.86 }
const COLOR_ZONE: Zone = { x: 0.06, y: 0.06, w: 0.88, h: 0.88 }

/** 4 empreintes × 64 bits = 8 mots de 32 bits : [full, art, dhash, couleur]. */
export type Fingerprint = Uint32Array

export const FP_WORDS = 8

const N = 32
const K = 8
const COS = new Float64Array(K * N)
for (let k = 0; k < K; k++) {
  const a = k === 0 ? Math.sqrt(1 / N) : Math.sqrt(2 / N)
  for (let n = 0; n < N; n++) COS[k * N + n] = a * Math.cos((Math.PI * (2 * n + 1) * k) / (2 * N))
}

function toGray(rgba: ArrayLike<number>, w: number, h: number) {
  const g = new Float32Array(w * h)
  for (let i = 0, p = 0; i < w * h; i++, p += 4) g[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]
  return g
}

/** Réduction par moyenne exacte de zones (indépendante de la résolution d'origine). */
function resize(src: Float32Array, w: number, h: number, zone: Zone, tw: number, th: number) {
  const out = new Float32Array(tw * th)
  const zx = zone.x * w
  const zy = zone.y * h
  const zw = zone.w * w
  const zh = zone.h * h
  for (let ty = 0; ty < th; ty++) {
    const y0 = zy + (ty * zh) / th
    const y1 = zy + ((ty + 1) * zh) / th
    for (let tx = 0; tx < tw; tx++) {
      const x0 = zx + (tx * zw) / tw
      const x1 = zx + ((tx + 1) * zw) / tw
      let s = 0
      let ws = 0
      for (let sy = Math.floor(y0); sy < Math.min(h, Math.ceil(y1)); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy)
        if (wy <= 0) continue
        for (let sx = Math.floor(x0); sx < Math.min(w, Math.ceil(x1)); sx++) {
          const wx = Math.min(x1, sx + 1) - Math.max(x0, sx)
          if (wx <= 0) continue
          s += src[sy * w + sx] * wx * wy
          ws += wx * wy
        }
      }
      out[ty * tw + tx] = ws ? s / ws : 0
    }
  }
  return out
}

function setBits(out: Uint32Array, word: number, bits: ArrayLike<number>) {
  let hi = 0
  let lo = 0
  for (let i = 0; i < 32; i++) hi = (hi << 1) | (bits[i] ? 1 : 0)
  for (let i = 32; i < 64; i++) lo = (lo << 1) | (bits[i] ? 1 : 0)
  out[word] = hi >>> 0
  out[word + 1] = lo >>> 0
}

function phash(gray: Float32Array, w: number, h: number, zone: Zone): number[] {
  const r = resize(gray, w, h, zone, N, N)
  const tmp = new Float64Array(N * K)
  for (let y = 0; y < N; y++)
    for (let u = 0; u < K; u++) {
      let s = 0
      for (let x = 0; x < N; x++) s += r[y * N + x] * COS[u * N + x]
      tmp[y * K + u] = s
    }
  const c = new Float64Array(K * K)
  for (let v = 0; v < K; v++)
    for (let u = 0; u < K; u++) {
      let s = 0
      for (let y = 0; y < N; y++) s += tmp[y * K + u] * COS[v * N + y]
      c[v * K + u] = s
    }
  const ac = Array.from(c.slice(1)).sort((a, b) => a - b)
  if (ac[62] - ac[0] < 1e-6) return new Array(64).fill(0)
  const med = ac[31]
  return Array.from(c, (x) => (x > med ? 1 : 0))
}

function dhash(gray: Float32Array, w: number, h: number): number[] {
  const gh = resize(gray, w, h, INNER_ZONE, 5, 8)
  const gv = resize(gray, w, h, INNER_ZONE, 4, 9)
  const bits: number[] = []
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) bits.push(gh[y * 5 + x] > gh[y * 5 + x + 1] ? 1 : 0)
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) bits.push(gv[y * 4 + x] > gv[(y + 1) * 4 + x] ? 1 : 0)
  return bits
}

function colorHash(rgba: ArrayLike<number>, w: number, h: number): number[] {
  const cb = new Float32Array(w * h)
  const cr = new Float32Array(w * h)
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const y = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]
    cb[i] = rgba[p + 2] - y
    cr[i] = rgba[p] - y
  }
  const gb = resize(cb, w, h, COLOR_ZONE, 4, 8)
  const gr = resize(cr, w, h, COLOR_ZONE, 4, 8)
  const med = (a: Float32Array) => {
    const s = Array.from(a).sort((x, y) => x - y)
    return { m: (s[15] + s[16]) / 2, flat: s[31] - s[0] < 1e-4 }
  }
  const mb = med(gb)
  const mr = med(gr)
  const bits: number[] = []
  for (let i = 0; i < 32; i++) bits.push(!mb.flat && gb[i] > mb.m ? 1 : 0)
  for (let i = 0; i < 32; i++) bits.push(!mr.flat && gr[i] > mr.m ? 1 : 0)
  return bits
}

/** Calcule les 4 empreintes d'une image de carte (pixels RVBA, carte cadrée bord à bord). */
export function fingerprint(rgba: ArrayLike<number>, w: number, h: number): Fingerprint {
  const gray = toGray(rgba, w, h)
  const out = new Uint32Array(FP_WORDS)
  setBits(out, 0, phash(gray, w, h, { x: 0, y: 0, w: 1, h: 1 }))
  setBits(out, 2, phash(gray, w, h, ART_ZONE))
  setBits(out, 4, dhash(gray, w, h))
  setBits(out, 6, colorHash(rgba, w, h))
  return out
}

function popcount(x: number) {
  x -= (x >>> 1) & 0x55555555
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

/**
 * Distance combinée (0..224) : full + art + dhash + ½ couleur.
 * `b` peut être une vue dans un grand tableau (offset en mots).
 */
export function fpDistance(a: Uint32Array, b: Uint32Array, offset = 0): number {
  let d = 0
  for (let i = 0; i < 6; i++) d += popcount((a[i] ^ b[offset + i]) >>> 0)
  return d + 0.5 * (popcount((a[6] ^ b[offset + 6]) >>> 0) + popcount((a[7] ^ b[offset + 7]) >>> 0))
}
