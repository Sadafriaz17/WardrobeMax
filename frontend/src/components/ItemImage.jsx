/**
 * ItemImage.jsx — Shared image wrapper with gray/green gradient + monogram fallback.
 *
 * Because all mock image_urls point to example.com (which 404s), the onError
 * handler fires immediately and renders a deterministic gray-toned gradient
 * tile with a 2-letter monogram instead.
 *
 * Props:
 *   src      {string}  Image URL (expected to fail in mock mode)
 *   alt      {string}  Alt text / accessible label
 *   monogram {string}  1–2 character monogram shown in fallback tile (default: first char of alt)
 *   className{string=} Extra CSS class names
 *   style    {object=} Extra inline styles (e.g. width/height overrides)
 */

import { useState } from 'react'

// ── 6 muted grayscale presets (white → gray → black, green accent) ───────────
const GRADIENTS = [
  'linear-gradient(135deg, #e0e0e0 0%, #bdbdbd 100%)',
  'linear-gradient(135deg, #d4d4d4 0%, #9e9e9e 100%)',
  'linear-gradient(135deg, #eeeeee 0%, #cfcfcf 100%)',
  'linear-gradient(135deg, #c9c9c9 0%, #7a7a7a 100%)',
  'linear-gradient(135deg, #f0f0f0 0%, #d6d6d6 100%)',
  'linear-gradient(135deg, #00d066 0%, #00a955 100%)',
]

/**
 * Picks a gradient deterministically from a string (e.g. image URL or id).
 * Always returns the same gradient for the same input.
 */
function pickGradient(str = '') {
  const value = str ?? ''
  let hash = 0
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  }
  return GRADIENTS[hash % GRADIENTS.length]
}

/** Extract up to 2 uppercase chars from a string for the monogram. */
function toMonogram(str = '') {
  const value = str ?? ''
  const words = value.trim().split(/\s+/)
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase()
  }
  return value.slice(0, 2).toUpperCase() || '?'
}

export default function ItemImage({ src, alt = '', monogram, className = '', style = {} }) {
  const [errored, setErrored] = useState(false)

  const mono    = monogram ?? toMonogram(alt)
  const gradient = pickGradient(src)

  if (errored || !src) {
    // Gradient fallback tile
    return (
      <div
        className={className}
        style={{ background: gradient, ...style }}
        role="img"
        aria-label={alt}
      >
        <div className="monogram-tile">{mono}</div>
      </div>
    )
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      style={style}
      onError={() => setErrored(true)}
      loading="lazy"
    />
  )
}
