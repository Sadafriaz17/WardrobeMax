/**
 * LandingPage.jsx — WardrobeMax marketing landing page
 *
 * Route: "/". No app-shell (no TopBar, no BottomNav from App.jsx).
 *
 * Rebuilt to match the "Walk-in Closet Landing" design (Claude Design
 * export) as real React components/CSS classes, not a ported copy of the
 * prototype's inline-style markup. Marketing-only — no live wardrobe data
 * (the previous version's live hero grid / "Today's Pick" strip / DB status
 * pill are intentionally dropped; the new design doesn't call for them).
 *
 * The single CTA ("Enter your closet →") routes to /hub if already
 * authenticated, /signup otherwise.
 */

import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'

const STEPS = [
  {
    num: '01',
    title: 'Walk in',
    desc: 'Your wardrobe rendered as a real room. Every rail, mirror and shelf is a doorway into a feature.',
  },
  {
    num: '02',
    title: 'Ask the mirror',
    desc: 'Step up to the mirror and chat with your AI stylist about any occasion, reasoning over your own closet.',
  },
  {
    num: '03',
    title: 'Try it, keep it',
    desc: "Preview outfits on yourself, then find them again in Today's Pick and Your Outfits.",
  },
]

// Each doorway has its own one-off icon shape (rect, square, circle,
// triangle) — matches the source design, set inline per-card below since
// this geometry isn't reused anywhere else.
const DOORWAYS = [
  {
    title: 'Personal Stylist',
    desc: 'Chat to an expert at the mirror — occasion-aware outfit picks pulled straight from your closet.',
    iconStyle: { width: 34, height: 26, border: '2px solid var(--green)', borderRadius: '13px 13px 13px 3px' },
  },
  {
    title: 'Your Wardrobe',
    desc: "Every uploaded piece, hanging on the rail exactly where you'd reach for it.",
    iconStyle: { width: 30, height: 30, border: '2px solid var(--green)', borderRadius: 6 },
  },
  {
    title: 'Your Outfits',
    desc: "Every look you've tried on, kept and ready to revisit — right where the shoe boxes sit.",
    iconStyle: { width: 30, height: 30, border: '2px solid var(--green)', borderRadius: '50%' },
  },
  {
    title: "Today's Pick",
    desc: 'A fresh, AI-curated outfit waiting on the shelf every morning, matched to your day.',
    iconStyle: {
      width: 0, height: 0,
      borderLeft: '15px solid transparent',
      borderRight: '15px solid transparent',
      borderBottom: '24px solid var(--green)',
    },
  },
]

// ── Scroll-reveal (plain IntersectionObserver, no library) ──────────────────
function useReveal() {
  const ref = useRef(null)
  const [revealed, setRevealed] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setRevealed(true)
          observer.unobserve(el)
        }
      },
      { threshold: 0.15, rootMargin: '0px 0px -60px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return [ref, revealed]
}

function Reveal({ as: Tag = 'div', className = '', children, ...rest }) {
  const [ref, revealed] = useReveal()
  return (
    <Tag ref={ref} className={`${className}${revealed ? ' revealed' : ''}`} {...rest}>
      {children}
    </Tag>
  )
}

// ── Sub-components ────────────────────────────────────────────────────────────

function LandingNav({ ctaTo, user }) {
  const displayName = user?.username || (user?.email ? user.email.split('@')[0] : null)
  return (
    <nav className="landing-nav" aria-label="Site navigation">
      <Link to="/" className="wordmark" style={{ textDecoration: 'none' }}>
        Wardrobe<em>Max</em>
      </Link>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        {displayName && (
          <span className="landing-nav-greeting" id="nav-greeting">Hi, {displayName}</span>
        )}
        <Link to={ctaTo} className="landing-nav-cta" id="nav-enter-closet">
          Enter your closet →
        </Link>
      </div>
    </nav>
  )
}

function HeroSection({ ctaTo }) {
  const bgRef = useRef(null)

  useEffect(() => {
    function onScroll() {
      if (!bgRef.current) return
      const y = Math.min(window.scrollY * 0.12, 28)
      bgRef.current.style.transform = `translateY(${y}px) scale(1.08)`
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <section className="landing-hero" aria-label="Hero">
      <img ref={bgRef} src="/closet-bg.jpg" alt="" className="landing-hero-bg" />
      <div className="landing-hero-overlay" />
      <div className="landing-hero-inner">
        <div className="landing-hero-text">
          <p className="landing-eyebrow">WardrobeMax · Virtual Closet</p>
          <h1 className="landing-h1">Step into<br />your closet.</h1>
          <p className="landing-hero-sub">
            Ask your stylist at the mirror, reach into your own rail, and revisit
            every look you've tried — all inside one room, not a dashboard.
          </p>
          <div className="landing-hero-actions">
            <Link to={ctaTo} className="btn-primary" id="hero-cta-primary" style={{ width: 'auto', padding: '16px 28px', borderRadius: 16 }}>
              Enter your closet <ArrowRight size={16} />
            </Link>
            <a href="#how-it-works" className="btn-secondary" id="hero-cta-secondary">
              See how it works
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}

function HowItWorksSection() {
  return (
    <section id="how-it-works" className="landing-section" aria-label="How it works">
      <div className="landing-container">
        <p className="landing-section-label">Simple by design</p>
        <Reveal as="h2" className="landing-section-title">A room, not a menu.</Reveal>

        <div className="landing-steps" role="list">
          {STEPS.map(({ num, title, desc }) => (
            <Reveal as="article" key={num} className="landing-step" role="listitem">
              <span className="landing-step-num" aria-hidden="true">{num}</span>
              <h3 className="landing-step-title">{title}</h3>
              <p className="landing-step-desc">{desc}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

function DoorwaysSection() {
  return (
    <section id="features" className="landing-section" aria-label="Features" style={{ paddingTop: 20 }}>
      <div className="landing-container">
        <p className="landing-section-label">Four doorways</p>
        <Reveal as="h2" className="landing-section-title">Everything your closet needs.</Reveal>

        <div className="landing-doorway-grid" role="list">
          {DOORWAYS.map(({ title, desc, iconStyle }) => (
            <Reveal as="div" key={title} className="landing-doorway-card" role="listitem">
              <span className="landing-doorway-icon" style={iconStyle} aria-hidden="true" />
              <h3 className="landing-doorway-title">{title}</h3>
              <p className="landing-doorway-desc">{desc}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

function ClosingCta({ ctaTo }) {
  return (
    <Reveal as="section" className="landing-cta-band" aria-label="Get started">
      <h2>Your closet is ready.</h2>
      <p>No dashboards. Just walk in.</p>
      <Link to={ctaTo} className="btn-primary" id="cta-band-btn">
        Enter your closet <ArrowRight size={16} />
      </Link>
    </Reveal>
  )
}

function Footer() {
  return (
    <footer className="landing-footer" aria-label="Site footer">
      <span className="wordmark">Wardrobe<em>Max</em></span>
      <p className="landing-footer-copy">© 2026 WardrobeMax. Demo project.</p>
    </footer>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function LandingPage() {
  const { user } = useAuth()
  const ctaTo = user ? '/hub' : '/signup'

  return (
    <div className="page-fade">
      <LandingNav ctaTo={ctaTo} user={user} />
      <HeroSection ctaTo={ctaTo} />
      <HowItWorksSection />
      <DoorwaysSection />
      <ClosingCta ctaTo={ctaTo} />
      <Footer />
    </div>
  )
}
