/**
 * ClosetHub.jsx — "Virtual Closet Hub", the interactive room
 *
 * Route: "/hub" (protected). The new post-login home.
 *
 * Rebuilt from the "Virtual Closet Hub" design (Claude Design export) as
 * real React state/JSX, not a port of the prototype's template DSL. A
 * full-bleed room photo with pulsing hotspots; clicking one zooms+blurs the
 * room toward that hotspot and slides in a glass panel (right-docked on
 * desktop, bottom sheet on mobile <860px) with a preview + a CTA into the
 * corresponding full page.
 *
 * 4 hotspots: Stylist, Wardrobe, Outfits, Today's Pick.
 *
 * Real data: Wardrobe, Outfits, and Today's Pick panels call the exact
 * same endpoints (getWardrobe / getTryOnHistory / getTodaysPick) the full
 * Closet, Your Outfits, and Hub-only daily-pick logic already use.
 * Today's Pick is generated once per calendar day server-side (see
 * GET /api/wardrobe/todays-pick) -- revisiting the Hub the same day never
 * re-triggers the LLM. The Stylist panel's chat exchange is a static
 * illustrative teaser (matches the source design's intent as a preview,
 * not the live chat) — the one panel that isn't live data, by design.
 */

import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { X } from 'lucide-react'
import ItemImage from '../components/ItemImage.jsx'
import { getWardrobe, getTryOnHistory, getTodaysPick } from '../services/api.js'

const HOTSPOT_ORIGIN = {
  stylist:    '25% 45%',
  wardrobe:   '74% 35%',
  outfits:    '91% 75%',
  todaysPick: '51% 50%',
}
const ZOOM_SCALE = 1.4
const MOBILE_BREAKPOINT = 860
const IMG_ASPECT = 2400 / 1800

function formatDate(value) {
  if (!value) return ''
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// ── Nav (shared shape, rendered as a desktop rail or a mobile pill bar) ─────
const NAV_ITEMS = [
  { key: null,         label: 'Room',         icon: <span className="hub-nav-icon" /> },
  { key: 'wardrobe',   label: 'Closet',       icon: <span className="hub-nav-icon" /> },
  { key: 'stylist',    label: 'Stylist',      icon: <span className="hub-nav-icon stylist" /> },
  { key: 'outfits',    label: 'Outfits',      icon: <span className="hub-nav-icon circle" /> },
  { key: 'todaysPick', label: "Today's Pick", icon: <span className="hub-nav-icon triangle" /> },
]

function HubNav({ activePanel, onSelect, mobile }) {
  return (
    <nav
      className={mobile ? 'hub-bottom-nav' : 'hub-sidebar'}
      aria-label="Direct travel"
    >
      {NAV_ITEMS.map(({ key, label, icon }) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          onClick={() => onSelect(key)}
          className={`hub-nav-btn${activePanel === key ? ' active' : ''}`}
        >
          {icon}
          <span>{label}</span>
        </button>
      ))}
    </nav>
  )
}

// ── Panel content per hotspot ────────────────────────────────────────────────

function StylistPanelContent({ goTo }) {
  return (
    <>
      <p className="hub-panel-eyebrow">Personal Stylist</p>
      <h2 className="hub-panel-title">Chat to an expert</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 18 }}>
        <div className="bubble-wrapper">
          <div className="bot-avatar" aria-hidden="true">W</div>
          <div className="bubble bubble-bot">
            Hi! Tell me the occasion and I'll pull looks straight from your closet.
          </div>
        </div>
        <div className="bubble-wrapper user">
          <div className="bubble bubble-user">Need something for a dinner date tonight</div>
        </div>
      </div>
      <button
        type="button"
        className="btn-primary"
        onClick={() => goTo('/stylist')}
      >
        Open full Stylist →
      </button>
    </>
  )
}

function WardrobePanelContent({ items, loading, goTo }) {
  return (
    <>
      <p className="hub-panel-eyebrow">Your closet</p>
      <h2 className="hub-panel-title">Your Wardrobe</h2>
      {loading ? (
        <div className="hub-wardrobe-grid">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="hub-wardrobe-tile skeleton" />
          ))}
        </div>
      ) : items.length ? (
        <div className="hub-wardrobe-grid">
          {items.slice(0, 4).map((item) => (
            <div key={item.id} className="hub-wardrobe-tile">
              <ItemImage
                src={item.image_url}
                alt={`${item.color} ${item.type}`}
                monogram={item.type.slice(0, 2).toUpperCase()}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="hub-panel-empty">Your closet is empty — upload a few pieces to see them here.</p>
      )}
      <button
        type="button"
        className="btn-primary"
        onClick={() => goTo('/closet')}
      >
        Open full Closet →
      </button>
    </>
  )
}

function OutfitsPanelContent({ items, loading, goTo }) {
  return (
    <>
      <p className="hub-panel-eyebrow">Past results</p>
      <h2 className="hub-panel-title">Your Outfits</h2>
      {loading ? (
        <div className="hub-panel-list">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="hub-outfit-row">
              <div className="hub-outfit-thumb skeleton" />
              <div style={{ flex: 1 }}>
                <div className="skeleton" style={{ width: '60%', height: 13, borderRadius: 6 }} />
              </div>
            </div>
          ))}
        </div>
      ) : items.length ? (
        <div className="hub-panel-list">
          {items.slice(0, 2).map((item) => (
            <div key={item.id} className="hub-outfit-row">
              <div className="hub-outfit-thumb">
                <ItemImage
                  src={item.result_image_url}
                  alt="Try-on result"
                  monogram="OF"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
              <div>
                <p className="hub-outfit-title">{item.garments?.length || 0} piece{item.garments?.length === 1 ? '' : 's'}</p>
                <p className="hub-outfit-meta">{formatDate(item.created_at)}</p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="hub-panel-empty">No try-ons yet — visualize an outfit and it'll show up here.</p>
      )}
      <button
        type="button"
        className="btn-primary"
        onClick={() => goTo('/try-on/history')}
      >
        Open full Outfits →
      </button>
    </>
  )
}

const PICK_SLOTS = [
  { key: 'top', label: 'Top' },
  { key: 'bottom', label: 'Bottom' },
  { key: 'shoes', label: 'Shoes' },
  { key: 'accessory', label: 'Accessory' },
]

function TodaysPickPanelContent({ pick, loading, wardrobeItems, goTo }) {
  const itemsById = Object.fromEntries(wardrobeItems.map((item) => [item.id, item]))
  const slots = pick
    ? PICK_SLOTS.map(({ key, label }) => ({ label, item: itemsById[pick.outfit?.[key]] })).filter((s) => s.item)
    : []

  return (
    <>
      <p className="hub-panel-eyebrow">Today's Pick</p>
      <h2 className="hub-panel-title">Ready to wear</h2>
      {loading ? (
        <div className="hub-wardrobe-grid">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="hub-wardrobe-tile skeleton" />
          ))}
        </div>
      ) : pick?.empty_wardrobe ? (
        <p className="hub-panel-empty">{pick.reasoning}</p>
      ) : slots.length ? (
        <>
          <div className="hub-wardrobe-grid">
            {slots.map(({ label, item }) => (
              <div key={label} className="hub-wardrobe-tile">
                <ItemImage
                  src={item.image_url}
                  alt={`${item.color} ${item.type}`}
                  monogram={item.type.slice(0, 2).toUpperCase()}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
            ))}
          </div>
          <p className="hub-panel-empty">{pick?.reasoning}</p>
        </>
      ) : (
        <p className="hub-panel-empty">Couldn't put together a pick today — try the full Stylist instead.</p>
      )}
      <button
        type="button"
        className="btn-primary"
        onClick={() => goTo('/stylist')}
      >
        Open full Stylist →
      </button>
    </>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function ClosetHub() {
  const navigate = useNavigate()
  const [activePanel, setActivePanel] = useState(null)
  const [isMobile, setIsMobile] = useState(window.innerWidth < MOBILE_BREAKPOINT)

  const [wardrobeItems, setWardrobeItems] = useState([])
  const [wardrobeLoading, setWardrobeLoading] = useState(true)
  const [outfits, setOutfits] = useState([])
  const [outfitsLoading, setOutfitsLoading] = useState(true)
  const [todaysPick, setTodaysPick] = useState(null)
  const [todaysPickLoading, setTodaysPickLoading] = useState(true)
  const [exiting, setExiting] = useState(false)

  useEffect(() => {
    function onResize() { setIsMobile(window.innerWidth < MOBILE_BREAKPOINT) }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    getWardrobe()
      .then(setWardrobeItems)
      .catch((err) => console.error('getWardrobe failed:', err))
      .finally(() => setWardrobeLoading(false))
    getTryOnHistory({ limit: 2, offset: 0 })
      .then((res) => setOutfits(res.items))
      .catch((err) => console.error('getTryOnHistory failed:', err))
      .finally(() => setOutfitsLoading(false))
    getTodaysPick()
      .then(setTodaysPick)
      .catch((err) => console.error('getTodaysPick failed:', err))
      .finally(() => setTodaysPickLoading(false))
  }, [])

  function closePanel() { setActivePanel(null) }

  // "Open full X" CTAs use this instead of navigate() directly -- a bare
  // navigate() unmounts the Hub instantly (React Router doesn't hold an
  // outgoing route for an exit animation), so the room would just vanish
  // while only the destination page fades in. Fading the room out first,
  // then navigating once that's done, makes the whole hop feel like one
  // continuous transition instead of a hard cut followed by a soft one.
  const EXIT_MS = 280
  function goTo(path) {
    setExiting(true)
    setTimeout(() => navigate(path), EXIT_MS)
  }

  const zoomed = !!activePanel
  const origin = HOTSPOT_ORIGIN[activePanel] || '50% 50%'

  const frameOuterClass = `hub-frame-outer${isMobile ? ' mobile' : ''}`
  const frameSizeStyle = isMobile
    ? { width: `calc(100vh * ${IMG_ASPECT})` }
    : undefined
  const frameInnerStyle = {
    transform: zoomed ? `scale(${ZOOM_SCALE})` : 'scale(1)',
    transformOrigin: origin,
    filter: zoomed ? 'blur(2.5px) brightness(0.82)' : 'none',
  }

  return (
    <div className={`hub-root page-transition${exiting ? ' hub-exiting' : ''}`}>
      <Link to="/" className={`wordmark hub-wordmark${isMobile ? ' mobile' : ''}`} style={{ textDecoration: 'none' }}>
        Wardrobe<span style={{ color: 'var(--green)' }}>Max</span>
      </Link>

      {!isMobile && <HubNav activePanel={activePanel} onSelect={setActivePanel} mobile={false} />}
      {isMobile && <HubNav activePanel={activePanel} onSelect={setActivePanel} mobile />}

      <div className={frameOuterClass}>
        <div className={`hub-frame-size${isMobile ? ' mobile' : ''}`} style={frameSizeStyle}>
          <div className="hub-frame-inner" style={frameInnerStyle}>
            <img src="/closet-bg.jpg" alt="Your walk-in closet" className="hub-photo" />

            {!activePanel && (
              <div className="hub-caption">
                {isMobile ? 'Swipe to explore the room, tap a glowing point to enter' : 'Click a glowing point to enter that section'}
              </div>
            )}

            <button
              type="button"
              aria-label="Enter the mirror to chat with your stylist"
              onClick={() => setActivePanel('stylist')}
              className="hub-hotspot"
              style={{ top: '45%', left: '25%' }}
            />
            <div className="hub-hotspot-label" style={{ top: '38%', left: '25%' }}>Stylist</div>

            <button
              type="button"
              aria-label="Open your wardrobe"
              onClick={() => setActivePanel('wardrobe')}
              className="hub-hotspot"
              style={{ top: '35%', left: '74%' }}
            />
            <div className="hub-hotspot-label" style={{ top: '28%', left: '74%' }}>Wardrobe</div>

            <button
              type="button"
              aria-label="Open your try-on outfits"
              onClick={() => setActivePanel('outfits')}
              className="hub-hotspot"
              style={{ top: '75%', left: '91%' }}
            />
            <div className="hub-hotspot-label" style={{ top: '68%', left: '91%' }}>Outfits</div>

            <button
              type="button"
              aria-label="See today's outfit pick"
              onClick={() => setActivePanel('todaysPick')}
              className="hub-hotspot"
              style={{ top: '50%', left: '51%' }}
            />
            <div className="hub-hotspot-label" style={{ top: '43%', left: '51%' }}>Today's Pick</div>
          </div>
        </div>
      </div>

      {activePanel && <div className="hub-scrim" onClick={closePanel} />}

      {activePanel && (
        <aside role="dialog" aria-modal="true" className={`hub-panel${isMobile ? ' mobile' : ' desktop'}`}>
          <div className="hub-panel-header">
            <button type="button" className="hub-panel-back" onClick={closePanel}>
              <span style={{ fontSize: 15 }}>←</span> Back to room
            </button>
            <button type="button" aria-label="Close panel" className="hub-panel-close" onClick={closePanel}>
              <X size={15} strokeWidth={2} />
            </button>
          </div>

          {activePanel === 'stylist' && <StylistPanelContent goTo={goTo} />}
          {activePanel === 'wardrobe' && (
            <WardrobePanelContent items={wardrobeItems} loading={wardrobeLoading} goTo={goTo} />
          )}
          {activePanel === 'outfits' && (
            <OutfitsPanelContent items={outfits} loading={outfitsLoading} goTo={goTo} />
          )}
          {activePanel === 'todaysPick' && (
            <TodaysPickPanelContent pick={todaysPick} loading={todaysPickLoading} wardrobeItems={wardrobeItems} goTo={goTo} />
          )}
        </aside>
      )}
    </div>
  )
}
