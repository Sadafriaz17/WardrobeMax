/**
 * WardrobeGrid.jsx — Closet screen
 *
 * Renders wardrobe items passed down from ClosetScreen (App.jsx), which owns
 * the fetch/refresh so uploads, edits, and deletes all stay in sync:
 *   • "Today's Pick" horizontal strip (≤4 items, one per distinct type)
 *   • Category filter chips (unique item.type values + "All")
 *   • 2-column item grid with ItemImage + formality badge + edit/delete
 *   • Skeleton shimmer while loading
 *
 * Props:
 *   items     {Array}     wardrobe items
 *   loading   {boolean}
 *   onUpdated {function}  called with the updated item after a successful edit
 *   onDeleted {function}  called with the item id after a successful delete
 */

import { useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Pencil, Trash2, X, Check, Sparkles, Heart } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import { updateItem, deleteItem, getSimilarItems } from '../services/api.js'

const FORMALITY_OPTIONS = ['casual', 'semi-formal', 'formal']
const SEASON_OPTIONS = ['summer', 'winter', 'all-season']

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

// ── Edit modal ────────────────────────────────────────────────────────────────
function EditItemModal({ item, onClose, onSaved }) {
  const [form, setForm] = useState({
    type: item.type,
    color: item.color,
    formality: item.formality,
    season: item.season,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [similar, setSimilar] = useState(null) // null = not searched yet
  const [loadingSimilar, setLoadingSimilar] = useState(false)

  async function handleFindSimilar() {
    setLoadingSimilar(true)
    try {
      setSimilar(await getSimilarItems(item.id))
    } catch (err) {
      console.error('getSimilarItems failed:', err)
      setSimilar([])
    } finally {
      setLoadingSimilar(false)
    }
  }

  async function handleSave(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const updated = await updateItem(item.id, form)
      onSaved(updated)
      onClose()
    } catch (err) {
      setError(err.message || 'Failed to save changes')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Edit item"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 className="modal-title">Edit Item</h2>
          <button className="modal-close" onClick={onClose} aria-label="Close edit modal">
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        <div
          style={{
            width: '100%',
            aspectRatio: '1 / 1',
            borderRadius: 16,
            overflow: 'hidden',
            marginBottom: 16,
            background: 'var(--blush)',
          }}
        >
          <ItemImage
            src={item.image_url}
            alt={`${item.color} ${item.type}`}
            monogram={item.type.slice(0, 2).toUpperCase()}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </div>

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-group">
            <label className="form-label" htmlFor="edit-type">TYPE</label>
            <input
              id="edit-type"
              className="form-input"
              type="text"
              value={form.type}
              onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}
              disabled={saving}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="edit-color">COLOR</label>
            <input
              id="edit-color"
              className="form-input"
              type="text"
              value={form.color}
              onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
              disabled={saving}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="edit-formality">FORMALITY</label>
            <select
              id="edit-formality"
              className="form-input"
              value={form.formality}
              onChange={(e) => setForm((f) => ({ ...f, formality: e.target.value }))}
              disabled={saving}
            >
              {FORMALITY_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="edit-season">SEASON</label>
            <select
              id="edit-season"
              className="form-input"
              value={form.season}
              onChange={(e) => setForm((f) => ({ ...f, season: e.target.value }))}
              disabled={saving}
            >
              {SEASON_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>

          {error && (
            <div style={{ color: '#fff', fontSize: 13, background: '#c82828', padding: '8px 12px', borderRadius: 8 }}>
              {error}
            </div>
          )}

          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> : 'Save changes'}
          </button>
        </form>

        {/* Visual similarity search -- embeddings computed on-the-fly,
            see backend/app/main.py's get_similar_wardrobe_items */}
        <div style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ width: '100%' }}
            onClick={handleFindSimilar}
            disabled={loadingSimilar}
          >
            {loadingSimilar ? (
              <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
            ) : (
              <>
                <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
                Find Similar Items
              </>
            )}
          </button>

          {similar && similar.length === 0 && !loadingSimilar && (
            <p style={{ marginTop: 12, fontSize: 13, color: 'var(--ink-3)', textAlign: 'center' }}>
              No similar items found yet.
            </p>
          )}

          {similar && similar.length > 0 && (
            <div className="picks-strip" role="list" style={{ marginTop: 12 }}>
              {similar.map((s) => (
                <div key={s.id} className="pick-item" role="listitem">
                  <div className="pick-tile">
                    <ItemImage
                      src={s.image_url}
                      alt={`${s.color} ${s.type}`}
                      monogram={(s.type || '?').slice(0, 2).toUpperCase()}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  </div>
                  <span className="pick-label">{s.type}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Main grid ─────────────────────────────────────────────────────────────────
export default function WardrobeGrid({ items, loading, onUpdated, onDeleted }) {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('All')
  const [editingItem, setEditingItem] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [favorites, setFavorites] = useState(() => new Set())

  // Favorites are per-session local state (no favorites column in the schema).
  function toggleFavorite(itemId) {
    setFavorites((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  // Direct try-on: pick items here and skip the stylist chat entirely.
  const [pickMode, setPickMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState(new Set())

  // Items still being tagged by the worker (status='processing') have no
  // type/color/formality/season yet -- exclude them from anything that
  // groups/labels by those fields (filter chips, Today's Pick), they just
  // show up in the main grid itself with a loading treatment instead.
  const readyItems = useMemo(() => items.filter((i) => (i.status ?? 'ready') === 'ready'), [items])

  // Unique types for filter chips
  const types = useMemo(
    () => ['All', ...Array.from(new Set(readyItems.map((i) => i.type)))],
    [readyItems]
  )

  // "Today's Pick": first item per distinct type, max 4
  const todaysPick = useMemo(() => {
    const seen = new Set()
    const picks = []
    for (const item of readyItems) {
      if (!seen.has(item.type)) {
        seen.add(item.type)
        picks.push(item)
        if (picks.length === 4) break
      }
    }
    return picks
  }, [readyItems])

  // Filtered items
  const visible = useMemo(
    () => (filter === 'All' ? items : items.filter((i) => i.type === filter)),
    [items, filter]
  )

  async function handleDelete(itemId) {
    if (!window.confirm('Remove this item from your wardrobe?')) return
    setDeletingId(itemId)
    try {
      await deleteItem(itemId)
      onDeleted(itemId)
    } catch (err) {
      console.error('deleteItem failed:', err)
    } finally {
      setDeletingId(null)
    }
  }

  function togglePickMode() {
    setPickMode((on) => !on)
    setSelectedIds(new Set())
  }

  function toggleSelected(itemId) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  function handleTryOnSelected() {
    const selectedItems = items.filter((i) => selectedIds.has(i.id))
    if (!selectedItems.length) return
    navigate('/try-on', {
      state: {
        garmentItemIds: selectedItems.map((i) => i.id),
        garmentUrls: selectedItems.map((i) => i.image_url),
      },
    })
  }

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
          <p className="eyebrow">{loading ? ' ' : `${visible.length} items`}</p>
          <h2 className="section-title">
            {filter === 'All' ? 'My Wardrobe' : filter.charAt(0).toUpperCase() + filter.slice(1)}
          </h2>
        </div>
        {!loading && items.length > 0 && (
          <button
            type="button"
            id="wardrobe-pick-toggle"
            className={pickMode ? 'btn-primary' : 'btn-secondary'}
            onClick={togglePickMode}
            style={{ padding: '6px 14px', fontSize: 13 }}
          >
            {pickMode ? 'Cancel' : 'Try on…'}
          </button>
        )}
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
          : visible.map((item) => {
              const selected = selectedIds.has(item.id)
              // 'ready' covers both explicit status and pre-migration rows
              // that predate the column (backfilled to 'ready' by default).
              const itemStatus = item.status ?? 'ready'
              const isProcessing = itemStatus === 'processing'
              const isFailed = itemStatus === 'failed'
              const canInteract = !isProcessing && !isFailed
              return (
                <article
                  key={item.id}
                  className="item-tile"
                  role={pickMode && canInteract ? 'button' : 'listitem'}
                  aria-label={
                    isProcessing
                      ? 'Item still being tagged'
                      : isFailed
                      ? 'Item tagging failed'
                      : pickMode
                      ? `${selected ? 'Deselect' : 'Select'} ${item.color} ${item.type} for try-on`
                      : `${item.color} ${item.type}, ${item.formality}`
                  }
                  aria-pressed={pickMode && canInteract ? selected : undefined}
                  aria-busy={isProcessing}
                  tabIndex={0}
                  onClick={pickMode && canInteract ? () => toggleSelected(item.id) : undefined}
                  style={{
                    position: 'relative',
                    cursor: pickMode && canInteract ? 'pointer' : undefined,
                    outline: selected ? '2px solid var(--camel)' : 'none',
                    outlineOffset: -2,
                    borderRadius: 'inherit',
                  }}
                >
                  <ItemImage
                    src={item.image_url}
                    alt={isProcessing ? 'Item still being tagged' : `${item.color} ${item.type}`}
                    monogram={isProcessing || isFailed ? 'WM' : item.type.slice(0, 2).toUpperCase()}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                  {isProcessing && (
                    <>
                      <div className="stage-shimmer" aria-hidden="true" />
                      <span className="tile-badge" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span className="spinner spinner-camel" style={{ width: 10, height: 10, borderWidth: 1.5 }} aria-hidden="true" />
                        Processing…
                      </span>
                    </>
                  )}
                  {isFailed && (
                    <span className="tile-badge" style={{ color: '#c82828' }}>Tagging failed</span>
                  )}
                  {canInteract && <span className="tile-badge">{item.formality}</span>}

                  {/* Heart overlay — fav toggle (reference-style, top-right).
                      stopPropagation so tapping it in pick-mode doesn't also
                      toggle the tile's try-on selection underneath it. */}
                  <button
                    type="button"
                    className={`tile-heart${favorites.has(item.id) ? ' faved' : ''}`}
                    aria-label={favorites.has(item.id) ? `Unfavorite ${item.color} ${item.type}` : `Favorite ${item.color} ${item.type}`}
                    aria-pressed={favorites.has(item.id)}
                    onClick={(e) => { e.stopPropagation(); toggleFavorite(item.id) }}
                    style={{ visibility: canInteract ? 'visible' : 'hidden' }}
                  >
                    <Heart size={14} strokeWidth={2} fill={favorites.has(item.id) ? '#ff4d6d' : 'none'} />
                  </button>

                  {pickMode && canInteract ? (
                    /* Selection checkmark */
                    <div
                      aria-hidden="true"
                      style={{
                        position: 'absolute', top: 8, left: 8,
                        width: 26, height: 26, borderRadius: '50%',
                        display: 'grid', placeItems: 'center',
                        background: selected ? 'var(--camel)' : 'var(--glass-bg-2)',
                        backdropFilter: 'var(--glass-blur)',
                        boxShadow: 'var(--shadow-sm)',
                        transition: 'background 0.15s ease',
                      }}
                    >
                      {selected && <Check size={14} strokeWidth={3} color="white" />}
                    </div>
                  ) : !pickMode ? (
                    /* Edit / delete overlay controls -- edit only makes sense
                       once tagged; delete stays available regardless (a
                       stuck 'processing' or 'failed' item still needs a way
                       to be removed from the closet). */
                    <div
                      style={{
                        position: 'absolute', top: 8, left: 8, display: 'flex', gap: 6,
                      }}
                    >
                      {canInteract && (
                        <button
                          type="button"
                          aria-label={`Edit ${item.color} ${item.type}`}
                          onClick={() => setEditingItem(item)}
                          style={{
                            width: 28, height: 28, borderRadius: '50%', border: 'none',
                            background: 'var(--glass-bg-2)', backdropFilter: 'var(--glass-blur)',
                            display: 'grid', placeItems: 'center', cursor: 'pointer',
                            boxShadow: 'var(--shadow-sm)',
                          }}
                        >
                          <Pencil size={13} strokeWidth={2} color="white" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={canInteract ? `Delete ${item.color} ${item.type}` : 'Delete this item'}
                        onClick={() => handleDelete(item.id)}
                        disabled={deletingId === item.id}
                        style={{
                          width: 28, height: 28, borderRadius: '50%', border: 'none',
                          background: 'var(--glass-bg-2)', backdropFilter: 'var(--glass-blur)',
                          display: 'grid', placeItems: 'center', cursor: 'pointer',
                          boxShadow: 'var(--shadow-sm)',
                        }}
                      >
                        {deletingId === item.id
                          ? <span className="spinner spinner-camel" style={{ width: 12, height: 12, borderWidth: 2 }} />
                          : <Trash2 size={13} strokeWidth={2} color="white" />}
                      </button>
                    </div>
                  ) : null}
                </article>
              )
            })}
      </div>

      {/* Floating "try on selected" bar */}
      {pickMode && selectedIds.size > 0 && (
        <div
          style={{
            position: 'sticky', bottom: 84, zIndex: 5,
            margin: '12px var(--sp-md) 0', display: 'flex', justifyContent: 'center',
          }}
        >
          <button
            type="button"
            id="wardrobe-tryon-selected-btn"
            className="btn-primary"
            onClick={handleTryOnSelected}
            style={{ boxShadow: 'var(--shadow-md, var(--shadow-sm))' }}
          >
            <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
            Try on {selectedIds.size} item{selectedIds.size > 1 ? 's' : ''} →
          </button>
        </div>
      )}

      {/* Empty state */}
      {!loading && visible.length === 0 && (
        <div style={{ textAlign: 'center', padding: '40px 24px', color: 'var(--ink-3)' }}>
          <p style={{ fontSize: 14 }}>No items in this category yet.</p>
        </div>
      )}

      {editingItem && (
        <EditItemModal
          item={editingItem}
          onClose={() => setEditingItem(null)}
          onSaved={onUpdated}
        />
      )}
    </div>
  )
}
