/** Mini-courbe d'évolution de la valeur de la collection. */
export function Sparkline({ points, height = 44 }: { points: number[]; height?: number }) {
  if (points.length < 2) return null
  const w = 240
  const h = height
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1
  const xy = points.map((v, i) => [(i / (points.length - 1)) * w, h - 4 - ((v - min) / span) * (h - 8)] as const)
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const up = points[points.length - 1] >= points[0]
  return (
    <svg className={`sparkline ${up ? 'up' : 'down'}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <path className="area" d={`${d} L${w},${h} L0,${h} Z`} />
      <path className="line" d={d} />
      <circle cx={xy[xy.length - 1][0]} cy={xy[xy.length - 1][1]} r="3" />
    </svg>
  )
}
