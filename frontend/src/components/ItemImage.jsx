/**
 * ItemImage.jsx — Shared image wrapper with warm gradient + monogram fallback.
 *
 * Because all mock image_urls point to example.com (which 404s), the onError
 * handler fires immediately and renders a deterministic warm-toned gradient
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

// ── 6 warm-toned gradient presets (cream / camel / umber palette) ─────────────
const GRADIENTS = [
  'linear-gradient(135deg, #c4a47a 0%, #9c7a50 100%)',
  'linear-gradient(135deg, #b8956a 0%, #7a5535 100%)',
  'linear-gradient(135deg, #d4bfa0 0%, #9c7a50 100%)',
  'linear-gradient(135deg, #a07848 0%, #6b4b2e 100%)',
  'linear-gradient(135deg, #e0cdb0 0%, #b8956a 100%)',
  'linear-gradient(135deg, #9c7a50 0%, #4a3320 100%)',
]

/**
 * Picks a gradient deterministically from a string (e.g. image URL or id).
 * Always returns the same gradient for the same input.
 */
function pickGradient(str = '') {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0
  }
  return GRADIENTS[hash % GRADIENTS.length]
}

/** Extract up to 2 uppercase chars from a string for the monogram. */
function toMonogram(str = '') {
  const words = str.trim().split(/\s+/)
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase()
  }
  return str.slice(0, 2).toUpperCase() || '?'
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
