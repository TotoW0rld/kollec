import { useEffect, useRef, type ReactNode, type TouchEvent } from 'react'

interface Props {
  open: boolean
  onClose: () => void
  children: ReactNode
  title?: string
  className?: string
}

/** Panneau qui glisse depuis le bas (style iOS / Android). Glisser vers le bas pour fermer. */
export function Sheet({ open, onClose, children, title, className = '' }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; dy: number } | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    document.body.classList.add('no-scroll')
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.classList.remove('no-scroll')
    }
  }, [open, onClose])

  if (!open) return null

  const onTouchStart = (e: TouchEvent) => {
    const el = panel.current
    if (!el || el.scrollTop > 0) return
    drag.current = { y: e.touches[0].clientY, dy: 0 }
  }
  const onTouchMove = (e: TouchEvent) => {
    const d = drag.current
    const el = panel.current
    if (!d || !el) return
    d.dy = Math.max(0, e.touches[0].clientY - d.y)
    if (d.dy > 0 && el.scrollTop <= 0) el.style.transform = `translateY(${d.dy}px)`
  }
  const onTouchEnd = () => {
    const d = drag.current
    const el = panel.current
    drag.current = null
    if (!d || !el) return
    el.style.transform = ''
    if (d.dy > 110) onClose()
  }

  return (
    <div className="sheet-root" role="dialog" aria-modal="true" aria-label={title}>
      <div className="sheet-backdrop" onClick={onClose} />
      <div
        className={`sheet ${className}`}
        ref={panel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        <div className="sheet-grip" />
        <button className="sheet-close" onClick={onClose} aria-label="Fermer">
          ✕
        </button>
        {title ? <h2 className="sheet-title">{title}</h2> : null}
        {children}
      </div>
    </div>
  )
}
