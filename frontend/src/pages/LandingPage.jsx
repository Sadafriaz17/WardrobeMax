/**
 * LandingPage.jsx — WardrobeMax marketing landing page
 *
 * Route: "/"
 * No app-shell (no TopBar, no BottomNav from App.jsx).
 * Uses same design tokens as the app screens (same palette / type / shape).
 *
 * Hero visual and product preview strip use mock_wardrobe.json directly —
 * this is a static illustrative asset (like using a PNG mockup), not an
 * app data flow. getWardrobe() is only used in app screens via api.js.
 */

import { useNavigate, Link } from 'react-router-dom'
import {
  Upload, MessageCircle, Sparkles, Shirt, Tag, ArrowRight,
  Star, Zap, Smartphone,
} from 'lucide-react'
import ItemImage from '../components/ItemImage.jsx'
import UserMenu from '../components/UserMenu.jsx'
import HeroBackground3D from '../components/HeroBackground3D.jsx'
import { useAuth } from '../context/AuthContext.jsx'

// Direct import — illustrative/decorative only (not app data flow)
import mockWardrobe from '../../../shared/mock-data/mock_wardrobe.json'

// ── Static data ───────────────────────────────────────────────────────────────
// Hero: first 4 items for the 2×2 mini-grid
const HERO_ITEMS = mockWardrobe.slice(0, 4)

// "Today's Pick" preview strip: first item per distinct type, max 4
const PICKS = (() => {
  const seen = new Set()
  const result = []
  for (const item of mockWardrobe) {
    if (!seen.has(item.type)) {
      seen.add(item.type)
      result.push(item)
      if (result.length === 4) break
    }
  }
  return result
})()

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
  const navigate = useNavigate()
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

function HeroSection() {
  return (
    <section className="lp-hero" aria-label="Hero">
      <HeroBackground3D />
      <div className="lp-hero-inner">
        {/* Text column */}
        <div className="lp-hero-text">
          <p className="eyebrow">Your AI-powered wardrobe</p>

          <h1 className="lp-hero-h1">
            Dress with<br />
            <em>intention,</em><br />
            not indecision.
          </h1>

          <p className="lp-hero-sub">
            WardrobeMax turns your clothes into a smart, searchable wardrobe.
            Ask an AI stylist for outfit ideas, then visualize the look on your
            own photo — all in one place.
          </p>

          <div className="lp-hero-actions">
            <Link to="/signup" className="lp-btn-primary" id="hero-cta-primary">
              Build your wardrobe <ArrowRight size={16} />
            </Link>
            <a href="#how-it-works" className="lp-btn-secondary" id="hero-cta-secondary">
              See how it works
            </a>
          </div>
        </div>

        {/* Visual column — illustrative mini wardrobe card */}
        <div className="lp-hero-visual" aria-hidden="true">
          <div className="lp-hero-card">
            <div className="lp-hero-card-header">
              <span className="lp-hero-card-title">My Wardrobe</span>
              <span className="eyebrow">8 items</span>
            </div>

            {/* 2×2 item grid */}
            <div className="lp-hero-grid">
              {HERO_ITEMS.map((item) => (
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
              ))}
            </div>

            {/* Today's pick mini-strip */}
            <div style={{ marginTop: 16 }}>
              <p className="eyebrow" style={{ marginBottom: 8 }}>Today's pick</p>
              <div className="lp-picks-row">
                {PICKS.map((item) => (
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

function PreviewSection() {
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
            {PICKS.map((item) => (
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
            Based on your real wardrobe. Updated daily.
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
  return (
    <>
      <LandingNav />
      <HeroSection />
      <HowItWorksSection />
      <FeaturesSection />
      <PreviewSection />
      <CtaBand />
      <Footer />
    </>
  )
}