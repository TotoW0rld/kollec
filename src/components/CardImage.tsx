import { useEffect, useState } from 'react'
import { cardImageUrls } from '../lib/tcgdex'

interface Props {
  image?: string
  alt: string
  quality?: 'low' | 'high'
  className?: string
  /** Texte affiché si aucune image n'existe (ex. numéro de la carte). */
  placeholder?: string
  ghost?: boolean
}

export function CardImage({ image, alt, quality = 'low', className = '', placeholder, ghost }: Props) {
  const urls = cardImageUrls(image, quality)
  const [i, setI] = useState(0)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    setI(0)
    setLoaded(false)
  }, [image, quality])

  const src = urls[i]
  return (
    <div className={`card-img ${ghost ? 'ghost' : ''} ${loaded ? 'loaded' : ''} ${className}`}>
      {src ? (
        <img
          key={src}
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setI((n) => n + 1)}
        />
      ) : null}
      {!src || !loaded ? (
        <div className="card-ph">
          <span>{placeholder ?? alt}</span>
        </div>
      ) : null}
    </div>
  )
}
