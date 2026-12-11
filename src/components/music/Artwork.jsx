import { useState } from 'react'

// Kapak yoksa aynı kayıt her görünümde aynı renkle gösterilir.
function fallbackHue(seed) {
  let hash = 0
  for (const char of String(seed || 'Wavebox')) hash = (Math.imul(hash, 31) + char.codePointAt(0)) | 0
  return Math.abs(Math.imul(hash, 137)) % 360
}

// Kapak görseli — Neo-brutalist Keskin Çerçeveli Kapak & Pop-Art Fallback
export default function Artwork({ src, ...props }) {
  return <ArtworkImage key={src} src={src} {...props} />
}

function ArtworkImage({ src, alt = '', seed, shape = 'square', loading = 'lazy', className, style, ...props }) {
  const [failed, setFailed] = useState(false)
  const showImage = Boolean(src && !failed)
  const background = showImage ? undefined : 'var(--surface-elevated)'
  const artist = shape === 'circle'

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        overflow: 'hidden',
        background,
        borderRadius: shape === 'circle' ? '50%' : '0px',
        display: 'grid',
        placeItems: 'center',
        ...style,
      }}
      className={className}
      {...props}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading={loading}
          decoding="async"
          onError={() => setFailed(true)}
          draggable={false}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }}
        />
      ) : (
        <div
          role="img"
          aria-label={alt || 'Albüm kapağı'}
          className={`artwork-placeholder ${artist ? 'artwork-placeholder--artist' : 'artwork-placeholder--record'}`}
          style={{ '--sleeve-hue': fallbackHue(seed || alt) }}
        >
          {artist && <span aria-hidden="true">{String(seed || alt).trim().split(/\s+/).slice(0, 2)
            .map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('tr-TR')}</span>}
        </div>
      )}
    </div>
  )
}
