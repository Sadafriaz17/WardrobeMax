/**
 * WardrobeGrid.jsx — Closet screen
 *
 * Fetches wardrobe via getWardrobe() (api.js) and renders:
 *   • "Today's Pick" horizontal strip (≤4 items, one per distinct type)
 *   • Category filter chips (unique item.type values + "All")
 *   • 2-column item grid with ItemImage + formality badge
 *   • Skeleton shimmer while loading
 */

import { useState, useEffect, useMemo } from 'react'
import ItemImage from './ItemImage.jsx'
import { getWardrobe } from '../services/api.js'

// ── Skeleton tile for loading state ──────────────────────────────────────────
function SkeletonTile() {
  return <div className="skeleton skeleton-tile" aria-hidden="true" />
}

// ── Today's Pick strip ────────────────────────────────────────────────────────
function TodaysPick({ items }) {
  if (!items.length) return null
  return (
    <section aria-label="Today's pick">
      <div className="section-header">
        <div>
          <p className="eyebrow">Curated for you</p>
          <h2 className="section-title">Today's Pick</h2>
        </div>
      </div>
      <div className="picks-strip" role="list">
        {items.map((item) => (
          <div key={item.id} className="pick-item" role="listitem">
            <div className="pick-tile">
              <ItemImage
                src={item.image_url}
                alt={`${item.color} ${item.type}`}
                monogram={item.type.slice(0, 2).toUpperCase()}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>
            <span className="pick-label">{item.type}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

// ── Main grid ─────────────────────────────────────────────────────────────────
export default function WardrobeGrid() {
  const [items,   setItems]   = useState([])
  const [loading, setLoading] = useState(true)
  const [filter,  setFilter]  = useState('All')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    getWardrobe()
      .then((data) => { if (!cancelled) { setItems(data); setLoading(false) } })
      .catch(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  // Unique types for filter chips
  const types = useMemo(
    () => ['All', ...Array.from(new Set(items.map((i) => i.type)))],
    [items]
  )

  // "Today's Pick": first item per distinct type, max 4
  const todaysPick = useMemo(() => {
    const seen = new Set()
    const picks = []
    for (const item of items) {
      if (!seen.has(item.type)) {
        seen.add(item.type)
        picks.push(item)
        if (picks.length === 4) break
      }
    }
    return picks
  }, [items])

  // Filtered items
  const visible = useMemo(
    () => (filter === 'All' ? items : items.filter((i) => i.type === filter)),
    [items, filter]
  )

  return (
    <div id="wardrobe-screen">
      {/* Today's Pick — only in All view */}
      {!loading && filter === 'All' && <TodaysPick items={todaysPick} />}

      {/* Category filter chips */}
      <div className="chip-row" role="toolbar" aria-label="Filter by category">
        {loading
          ? ['All', 'shirt', 'jeans', 'shoes'].map((t) => (
              <div key={t} className="chip skeleton" style={{ width: 60, height: 32 }} />
            ))
          : types.map((type) => (
              <button
                key={type}
                id={`chip-${type.replace(/\s+/g, '-')}`}
                className={`chip${filter === type ? ' active' : ''}`}
                onClick={() => setFilter(type)}
                aria-pressed={filter === type}
              >
                {type === 'All' ? '✦ All' : type}
              </button>
            ))}
      </div>

      {/* Section header */}
      <div className="section-header">
        <div>
          <p className="eyebrow">{loading ? '\u00A0' : `${visible.length} items`}</p>
          <h2 className="section-title">
            {filter === 'All' ? 'My Wardrobe' : filter.charAt(0).toUpperCase() + filter.slice(1)}
          </h2>
        </div>
      </div>

      {/* Grid */}
      <div
        className="wardrobe-grid-container"
        role="list"
        aria-label="Wardrobe items"
        aria-busy={loading}
      >
        {loading
          ? Array.from({ length: 8 }).map((_, i) => (
              <SkeletonTile key={i} />
            ))
          : visible.map((item) => (
              <article
                key={item.id}
                className="item-tile"
                role="listitem"
                aria-label={`${item.color} ${item.type}, ${item.formality}`}
                tabIndex={0}
              >
                <ItemImage
                  src={item.image_url}
                  alt={`${item.color} ${item.type}`}
                  monogram={item.type.slice(0, 2).toUpperCase()}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                <span className="tile-badge">{item.formality}</span>
              </article>
            ))}
      </div>

      {/* Empty state */}
      {!loading && visible.length === 0 && (
        <div style={{ textAlign: 'center', padding: '40px 24px', color: 'var(--ink-3)' }}>
          <p style={{ fontSize: 14 }}>No items in this category yet.</p>
        </div>
      )}
    </div>
  )
}
