/**
 * TryOnHistory.jsx — Try-On History screen
 *
 * Route: /try-on/history
 * Displays all past try-on results for the logged-in user via
 * getTryOnHistory() (which hits the real GET /api/tryon/history endpoint),
 * most recent first.
 *
 * Features:
 *   • Grid of result thumbnails (result image + created date)
 *   • Loading skeletons + empty state
 *   • Load-more pagination (limit/offset, "Load more" button)
 *   • Click a result → animated slide-in side panel (right-edge dock on
 *     desktop, full-width slide-up drawer on mobile) showing each garment
 *     piece broken out separately (image + label), "shop the look" style
 *   • Panel open/close via: X button, outside click, Escape key, and an
 *     explicit toggle (side handle on desktop + header toggle button)
 *   • Panel open/closed state lives in component state so it persists
 *     across card clicks
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft, X, ChevronRight, ChevronLeft, History, Sparkles,
} from 'lucide-react'
import ItemImage from '../components/ItemImage.jsx'
import { getTryOnHistory } from '../services/api.js'

const PAGE_SIZE = 20

// ── Loader tiles ─────────────────────────────────────────────────────────────
function HistorySkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="tryon-history-card">
          <div className="skeleton skeleton-tile" aria-hidden="true" />
          <div className="skeleton" style={{ width: '40%', height: 12, borderRadius: 6, marginTop: 10 }} />
        </div>
      ))}
    </>
  )
}

// ── Empty state ───────────────────────────────────────────────────────────────
function HistoryEmpty() {
  const navigate = useNavigate()
  return (
    <div className="tryon-history-empty" role="status">
      <History size={32} strokeWidth={1.2} color="var(--ink-3)" aria-hidden="true" />
      <h3>No try-ons yet</h3>
      <p>
        When you visualize an outfit on your photo, your try-on results will
        show up here.
      </p>
      <button className="btn-secondary" onClick={() => navigate('/try-on')} style={{ display: 'inline-flex' }}>
        Go to Try-On →
      </button>
    </div>
  )
}

// ── Format helper ─────────────────────────────────────────────────────────────
function formatDate(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

// ── Side panel — garment breakdown ("shop the look") ────────────────────────
function TryOnSidePanel({ item, open, onClose }) {
  const panelRef = useRef(null)
  const garments = item?.garments || []

  // Escape key closes the panel
  useEffect(() => {
    if (!open) return
    function handleKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  // Outside click (on the scrim) closes the panel
  function handleScrimClick(e) {
    if (panelRef.current && !panelRef.current.contains(e.target)) {
      onClose()
    }
  }

  return (
    <div
      className={`tryon-history-panel-wrap${open ? ' open' : ''}`}
      onMouseDown={handleScrimClick}
      aria-hidden={!open}
    >
      {/* Side handle / chevron toggle — explicit open/close control on desktop */}
      <button
        type="button"
        className="tryon-history-panel-toggle"
        onClick={onClose}
        aria-label="Close outfit breakdown panel"
        aria-expanded={open}
        tabIndex={open ? 0 : -1}
      >
        {open ? <ChevronRight size={18} strokeWidth={2.25} /> : <ChevronLeft size={18} strokeWidth={2.25} />}
      </button>

      <aside
        ref={panelRef}
        className="tryon-history-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Outfit breakdown"
        aria-hidden={!open}
      >
        <header className="tryon-history-panel-header">
          <div>
            <p className="eyebrow">Outfit breakdown</p>
            <h3 className="section-title">Shop the look</h3>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close outfit breakdown panel"
            tabIndex={open ? 0 : -1}
          >
            <X size={16} strokeWidth={2} />
          </button>
        </header>

        {/* Result preview */}
        {item?.result_image_url && (
          <div className="tryon-history-panel-result">
            <ItemImage
              src={item.result_image_url}
              alt="Try-on result"
              monogram="WM"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>
        )}

        {garments.length > 0 ? (
          <div className="tryon-history-garments" role="list" aria-label="Garments used">
            {garments.map((g, idx) => (
              <article key={`${g.wardrobe_item_id}-${idx}`} className="tryon-history-garment" role="listitem">
                <div className="tryon-history-garment-img">
                  <ItemImage
                    src={g.image_url}
                    alt={g.label || `Garment ${idx + 1}`}
                    monogram={(g.label || String(idx + 1)).slice(0, 2).toUpperCase()}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>
                <div className="tryon-history-garment-info">
                  <span className="tryon-history-garment-label">{g.label || 'Garment'}</span>
                  <span className="text-xs">{formatDate(item?.created_at)}</span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="tryon-history-garments-empty">
            No garment details available for this try-on.
          </p>
        )}
      </aside>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function TryOnHistory() {
  const navigate = useNavigate()

  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(null)

  const [selectedItem, setSelectedItem] = useState(null)
  const [panelOpen, setPanelOpen] = useState(false)

  // Fetch the first page on mount
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    getTryOnHistory({ limit: PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (cancelled) return
        setItems(res.items)
        setTotal(res.total)
      })
      .catch((err) => {
        if (cancelled) return
        console.error('getTryOnHistory failed:', err)
        setError(err.message || 'Could not load try-on history.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  // Load next page (append)
  const loadMore = useCallback(async () => {
    if (loadingMore || items.length >= total) return
    setLoadingMore(true)
    setError(null)
    try {
      const res = await getTryOnHistory({ limit: PAGE_SIZE, offset: items.length })
      setItems((prev) => [...prev, ...res.items])
      setTotal(res.total)
    } catch (err) {
      console.error('loadMore failed:', err)
      setError(err.message || 'Could not load more try-ons.')
    } finally {
      setLoadingMore(false)
    }
  }, [loadingMore, items.length, total])

  const hasMore = items.length < total

  function handleCardClick(item) {
    // Select this item and open the panel (explicit user action).
    setSelectedItem(item)
    setPanelOpen(true)
  }

  function handleClosePanel() {
    setPanelOpen(false)
  }

  function handleTogglePanel() {
    // Opening via the toggle with no selection yet → show the most recent item.
    if (!panelOpen && !selectedItem && items.length > 0) {
      setSelectedItem(items[0])
    }
    setPanelOpen((open) => !open)
  }

  return (
    <div className="tryon-history-screen" id="tryon-history-screen">
      {/* Header */}
      <div className="section-header">
        <div>
          <p className="eyebrow">Past results</p>
          <h2 className="section-title">Try-On History</h2>
        </div>
        <button
          type="button"
          className="btn-secondary"
          id="tryon-history-back"
          onClick={() => navigate('/try-on')}
          style={{ padding: '6px 14px', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ArrowLeft size={14} strokeWidth={2} />
          Back
        </button>
      </div>

      {/* Explicit "open breakdown panel" toggle in the header */}
      {items.length > 0 && (
        <div style={{ padding: 'var(--sp-sm) var(--sp-md) 0', display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            id="tryon-history-panel-toggle-btn"
            className="chip"
            onClick={handleTogglePanel}
            aria-expanded={panelOpen}
            aria-controls="tryon-history-panel"
          >
            {panelOpen ? 'Hide outfit breakdown' : 'Show outfit breakdown'}
            {panelOpen ? <ChevronRight size={14} strokeWidth={2} /> : <ChevronLeft size={14} strokeWidth={2} />}
          </button>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div style={{ margin: 'var(--sp-sm) var(--sp-md) 0', color: 'var(--ink)', fontSize: 13, background: 'var(--blush)', padding: '8px 12px', borderRadius: 8 }}>
          {error}
        </div>
      )}

      {/* Grid */}
      <div className="tryon-history-grid">
        {loading ? (
          <HistorySkeleton />
        ) : items.length === 0 ? (
          <HistoryEmpty />
        ) : (
          items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="tryon-history-card"
              id={`tryon-history-card-${item.id}`}
              onClick={() => handleCardClick(item)}
              aria-label={`Open outfit breakdown from ${formatDate(item.created_at) || item.id}`}
              aria-haspopup="dialog"
            >
              <span className="tryon-history-thumb">
                <ItemImage
                  src={item.result_image_url}
                  alt="Try-on result"
                  monogram="WM"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
                {item.status === 'failed' && (
                  <span className="tile-badge" style={{ background: 'var(--blush)' }}>
                    Failed
                  </span>
                )}
              </span>
              <span className="tryon-history-card-meta">
                <span className="tryon-history-card-date">{formatDate(item.created_at) || 'No date'}</span>
                <span className="tryon-history-card-count">
                  <Sparkles size={12} strokeWidth={2} aria-hidden="true" />
                  {item.garments?.length || 0} {item.garments?.length === 1 ? 'piece' : 'pieces'}
                </span>
              </span>
            </button>
          ))
        )}
      </div>

      {/* Load more */}
      {!loading && hasMore && (
        <div style={{ padding: 'var(--sp-md)', textAlign: 'center' }}>
          <button type="button" className="btn-secondary" onClick={loadMore} disabled={loadingMore} style={{ display: 'inline-flex' }}>
            {loadingMore ? <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} /> : 'Load more'}
          </button>
        </div>
      )}

      {/* Slide-in side panel */}
      <TryOnSidePanel
        item={selectedItem}
        open={panelOpen}
        onClose={handleClosePanel}
      />
    </div>
  )
}