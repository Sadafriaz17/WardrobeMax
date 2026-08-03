/**
 * LandingPage.jsx — WardrobeMax marketing landing page
 *
 * Route: "/"
 * No app-shell (no TopBar, no BottomNav from App.jsx).
 * Uses the same design tokens as the app screens (same palette / type / shape).
 *
 * Fully dynamic: hero grid + "Today's Pick" + preview strip are fetched live
 * from the backend database via api.js (getWardrobe / checkDb). If the
 * backend is unreachable the page still renders with a graceful offline note.
 */

import { useState, useEffect, useMemo } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import {
  Upload, MessageCircle, Sparkles, Tag, ArrowRight,
  Smartphone, Database, WifiOff,
} from 'lucide-react'
import ItemImage from '../components/ItemImage.jsx'
import UserMenu from '../components/UserMenu.jsx'
import HeroBackground3D from '../components/HeroBackground3D.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { getWardrobe, checkDb } from '../services/api.js'

// Marquee ribbon text — repeats across the green band at the hero's base
const RIBBON_TEXT = 'Future AR Style Fashion Digital'

const STEPS = [
  {
    num: '1',
    Icon: Upload,
    title: 'Upload',
    desc: 'Photograph any garment. We auto-tag type, color, formality and season instantly.',
  },
  {
    num: '2',
    Icon: MessageCircle,
    title: 'Ask',
    desc: 'Tell your AI stylist the occasion — dinner date, board meeting, weekend hike.',
  },
  {
    num: '3',
    Icon: Sparkles,
    title: 'Visualize',
    desc: 'Composite the full outfit on your own photo before you step out the door.',
  },
]

const FEATURES = [
  {
    Icon: Tag,
    title: 'Smart Auto-Tagging',
    desc: 'Upload any photo and get instant labels for type, color, formality and season.',
  },
  {
    Icon: MessageCircle,
    title: 'Occasion-Aware Chat',
    desc: 'Ask your AI stylist anything — it reasons over your actual wardrobe.',
  },
  {
    Icon: Sparkles,
    title: 'Virtual Try-On',
    desc: 'Composite your chosen outfit onto your own photo with one tap.',
  },
  {
    Icon: Smartphone,
    title: 'Mobile-First Closet',
    desc: 'Your wardrobe in your pocket, organised and always at hand.',
  },
]

// ── Sub-components ────────────────────────────────────────────────────────────

function LandingNav() {
  const navigate = useNavigate() // eslint-disable-line no-unused-vars
  const { user } = useAuth()

  return (
    <nav className="lp-nav" aria-label="Site navigation">
      <div className="lp-nav-inner">
        {/* Wordmark */}
        <Link to="/" className="wordmark" style={{ textDecoration: 'none' }}>
          Wardrobe<em>Max</em>
        </Link>

        {/* Center links — hidden on mobile */}
        <ul className="lp-nav-links" role="list">
          <li><a href="#features">Features</a></li>
          <li><a href="#how-it-works">How it works</a></li>
          <li><a href="#try-it">Preview</a></li>
        </ul>

        {/* Right side CTA or Avatar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          {user ? (
            <>
              <Link to="/closet" style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink-2)', textDecoration: 'none' }}>Go to closet</Link>
              <UserMenu />
            </>
          ) : (
            <Link to="/signup" className="lp-nav-cta" id="nav-get-started">
              Get started →
            </Link>
          )}
        </div>
      </div>
    </nav>
  )
}

function HeroSection({ items, dbInfo, loading, offline }) {
  // First 4 items for the 2×2 mini-grid
  const heroItems = items.slice(0, 4)

  // "Today's Pick": first item per distinct type, max 4
  const picks = useMemo(() => {
    const seen = new Set()
    const result = []
    for (const item of items) {
      if (!seen.has(item.type)) {
        seen.add(item.type)
        result.push(item)
        if (result.length === 4) break
      }
    }
    return result
  }, [items])

  const itemCount = dbInfo?.items_count ?? items.length

  return (
    <section className="lp-hero" aria-label="Hero">
      <HeroBackground3D />
      <div className="lp-hero-inner">
        {/* Text column */}
        <div className="lp-hero-text">
          <p className="eyebrow">Your AI-powered wardrobe</p>

          <h1 className="lp-hero-h1">
            Future<br />
            <em>AR</em> Style<br />
            Virtuality<br />
            <em>Fashion</em> Digital
          </h1>

          <p className="lp-hero-sub">
            WardrobeMax turns your clothes into a smart, searchable wardrobe.
            Try on outfits digitally before you step out the door — all in one place.
          </p>

          {/* Live DB status pill */}
          {offline ? (
            <span className="lp-live-pill offline" role="status">
              <WifiOff size={13} strokeWidth={2.25} aria-hidden="true" />
              Offline — demo data unavailable
            </span>
          ) : (
            <span className="lp-live-pill" role="status" aria-live="polite">
              <Database size={13} strokeWidth={2.25} aria-hidden="true" />
              {loading
                ? 'Connecting to database…'
                : `Live database · ${itemCount} items`}
            </span>
          )}

          <div className="lp-hero-actions">
            <Link to="/signup" className="lp-btn-primary" id="hero-cta-primary">
              <span className="icon-dot" aria-hidden="true">
                <ArrowRight size={14} strokeWidth={2.5} />
              </span>
              Build your wardrobe
            </Link>
            <a href="#how-it-works" className="lp-btn-secondary" id="hero-cta-secondary">
              See how it works
            </a>
          </div>
        </div>

        {/* Visual column — live wardrobe card */}
        <div className="lp-hero-visual" aria-hidden="true">
          <div className="lp-hero-card">
            <div className="lp-hero-card-header">
              <span className="lp-hero-card-title"><span className="green-dot" />My Wardrobe</span>
              <span className="eyebrow">
                {loading ? '…' : `${itemCount} items`}
              </span>
            </div>

            {/* 2×2 item grid — live data (monogram fallback when image 404s) */}
            <div className="lp-hero-grid">
              {loading
                ? Array.from({ length: 4 }).map((_, i) => (
                    <div key={i}>
                      <div className="lp-hero-tile skeleton" />
                      <p className="lp-hero-tile-label">&nbsp;</p>
                    </div>
                  ))
                : heroItems.length
                  ? heroItems.map((item) => (
                      <div key={item.id}>
                        <div className="lp-hero-tile">
                          <ItemImage
                            src={item.image_url}
                            alt={`${item.color} ${item.type}`}
                            monogram={item.type.slice(0, 2).toUpperCase()}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        </div>
                        <p className="lp-hero-tile-label">{item.type}</p>
                      </div>
                    ))
                  : Array.from({ length: 4 }).map((_, i) => (
                      <div key={i}>
                        <div className="lp-hero-tile skeleton" />
                        <p className="lp-hero-tile-label">&nbsp;</p>
                      </div>
                    ))}
            </div>

            {/* Today's pick mini-strip — live data */}
            <div style={{ marginTop: 16 }}>
              <p className="eyebrow" style={{ marginBottom: 8 }}>Today's pick</p>
              <div className="lp-picks-row">
                {(loading ? [] : picks).map((item) => (
                  <div key={item.id} className="lp-pick-thumb">
                    <ItemImage
                      src={item.image_url}
                      alt={item.type}
                      monogram={item.type.slice(0, 2).toUpperCase()}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Marquee ribbon — Dressx-style green band */}
      <div className="lp-ribbon-wrap" aria-hidden="true">
        <div className="lp-ribbon">
          {Array.from({ length: 2 }).map((_, half) => (
            <div key={half} style={{ display: 'flex' }}>
              {Array.from({ length: 4 }).map((_, i) => (
                <span key={i}>{RIBBON_TEXT}</span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      className="lp-how lp-section"
      aria-label="How it works"
    >
      <div className="lp-container">
        <p className="eyebrow lp-section-label">Simple by design</p>
        <h2 className="lp-section-title">
          Three steps to your<br /><em>perfect outfit</em>
        </h2>

        <div className="lp-steps" role="list">
          {STEPS.map(({ num, Icon, title, desc }) => (
            <article key={num} className="lp-step-card" role="listitem">
              <span className="lp-step-num" aria-hidden="true">{num}</span>
              <div className="lp-step-icon" aria-hidden="true">
                <Icon size={22} strokeWidth={1.75} />
              </div>
              <h3 className="lp-step-title">{title}</h3>
              <p className="lp-step-desc">{desc}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

function FeaturesSection() {
  return (
    <section
      id="features"
      className="lp-features lp-section"
      aria-label="Features"
    >
      <div className="lp-container">
        <p className="eyebrow lp-section-label">What's inside</p>
        <h2 className="lp-section-title">
          Everything your<br /><em>wardrobe needs</em>
        </h2>

        <div className="lp-feature-grid" role="list">
          {FEATURES.map(({ Icon, title, desc }) => (
            <article key={title} className="lp-feature-card" role="listitem">
              <div className="lp-feature-icon" aria-hidden="true">
                <Icon size={20} strokeWidth={1.75} />
              </div>
              <h3 className="lp-feature-title">{title}</h3>
              <p className="lp-feature-desc">{desc}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

function PreviewSection({ items, loading, offline }) {
  // "Today's Pick": first item per distinct type, max 4
  const picks = useMemo(() => {
    const seen = new Set()
    const result = []
    for (const item of items) {
      if (!seen.has(item.type)) {
        seen.add(item.type)
        result.push(item)
        if (result.length === 4) break
      }
    }
    return result
  }, [items])

  return (
    <section
      id="try-it"
      className="lp-preview lp-section"
      aria-label="Product preview"
    >
      <div className="lp-container">
        <p className="eyebrow lp-section-label">See it in action</p>
        <h2 className="lp-section-title">
          Today's Pick —<br /><em>live preview</em>
        </h2>

        <div className="lp-preview-frame" aria-label="Wardrobe preview">
          <div className="lp-preview-header">
            <span className="lp-preview-title">Today's Pick</span>
            <span className="eyebrow">Curated for you</span>
          </div>

          <div className="lp-preview-strip" role="list">
            {loading
              ? Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="lp-preview-item" role="listitem">
                    <div className="lp-preview-tile skeleton" />
                    <span className="lp-preview-label">&nbsp;</span>
                  </div>
                ))
              : picks.map((item) => (
                  <div key={item.id} className="lp-preview-item" role="listitem">
                    <div className="lp-preview-tile">
                      <ItemImage
                        src={item.image_url}
                        alt={`${item.color} ${item.type}`}
                        monogram={item.type.slice(0, 2).toUpperCase()}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    </div>
                    <span className="lp-preview-label">{item.type}</span>
                  </div>
                ))}
          </div>

          <p className="lp-preview-caption">
            {offline
              ? 'Could not reach the database — start the backend to see live items.'
              : items.length
                ? `Live from your wardrobe · ${items.length} items in the closet.`
                : 'Updated from your database the moment you add items.'}
          </p>
        </div>
      </div>
    </section>
  )
}

function CtaBand() {
  return (
    <section className="lp-cta-band" aria-label="Get started">
      <div className="lp-container">
        <h2>
          Your wardrobe,<br /><em>reimagined.</em>
        </h2>
        <p>Start building your AI wardrobe in under 2 minutes.</p>
        <Link to="/signup" className="lp-btn-primary" id="cta-band-btn">
          Get started — it's free <ArrowRight size={16} />
        </Link>
      </div>
    </section>
  )
}

function Footer() {
  return (
    <footer className="lp-footer" aria-label="Site footer">
      <div className="lp-footer-inner">
        {/* Left — brand */}
        <div>
          <p className="lp-footer-wordmark">
            Wardrobe<em>Max</em>
          </p>
          <p className="lp-footer-tagline">
            Your AI-powered virtual wardrobe,<br />
            personal stylist, and try-on room.
          </p>
        </div>

        {/* Right — links */}
        <div>
          <ul className="lp-footer-links" role="list">
            <li><a href="#features">Features</a></li>
            <li><a href="#how-it-works">How it works</a></li>
            <li><a href="#try-it">Preview</a></li>
            <li><Link to="/closet" style={{ color: 'inherit', textDecoration: 'none' }}>Closet</Link></li>
            <li><Link to="/stylist" style={{ color: 'inherit', textDecoration: 'none' }}>Stylist</Link></li>
            <li><Link to="/try-on" style={{ color: 'inherit', textDecoration: 'none' }}>Try-On</Link></li>
          </ul>
          <p className="lp-footer-copy">© 2025 WardrobeMax. Demo project.</p>
        </div>
      </div>
    </footer>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function LandingPage() {
  const { user } = useAuth()

  const [items, setItems] = useState([])
  const [dbInfo, setDbInfo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    let cancelled = false

    setLoading(true)
    setOffline(false)

    // getWardrobe/checkDb derive the caller from the Supabase session --
    // logged-out visitors simply get a 401 here, which Promise.allSettled
    // turns into the "offline"/demo-preview fallback below rather than a
    // crash. Re-runs when `user` changes so logging in while already on
    // this page swaps the demo preview for real data.
    Promise.allSettled([
      getWardrobe(),
      checkDb(),
    ]).then(([wardrobeRes, dbRes]) => {
      if (cancelled) return
      if (wardrobeRes.status === 'fulfilled') {
        setItems(wardrobeRes.value)
      } else {
        setOffline(true)
      }
      if (dbRes.status === 'fulfilled') {
        setDbInfo(dbRes.value)
      }
      setLoading(false)
    })

    return () => { cancelled = true }
  }, [user])

  return (
    <>
      <LandingNav />
      <HeroSection items={items} dbInfo={dbInfo} loading={loading} offline={offline} />
      <HowItWorksSection />
      <FeaturesSection />
      <PreviewSection items={items} loading={loading} offline={offline} />
      <CtaBand />
      <Footer />
    </>
  )
}
