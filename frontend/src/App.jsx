import { useState } from 'react'
import { Routes, Route, NavLink, useNavigate, useLocation, Navigate } from 'react-router-dom'
import { Shirt, MessageCircle, Sparkles } from 'lucide-react'
import LandingPage   from './pages/LandingPage.jsx'
import AuthScreen    from './pages/AuthScreen.jsx'
import WardrobeGrid  from './components/WardrobeGrid.jsx'
import UploadButton  from './components/UploadButton.jsx'
import ChatScreen    from './components/ChatScreen.jsx'
import TryOnScreen   from './components/TryOnScreen.jsx'
import UserMenu      from './components/UserMenu.jsx'

// ── Top Bar ───────────────────────────────────────────────────────────────────
function TopBar() {
  return (
    <header className="top-bar" role="banner">
      <h1 className="wordmark">
        Wardrobe<em>Max</em>
      </h1>
      <UserMenu />
    </header>
  )
}


// ── Bottom Nav ────────────────────────────────────────────────────────────────
const NAV_ITEMS = [
  { to: '/closet',  label: 'Closet',  Icon: Shirt         },
  { to: '/stylist', label: 'Stylist', Icon: MessageCircle },
  { to: '/try-on',  label: 'Try-On',  Icon: Sparkles      },
]

function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="Main navigation">
      {NAV_ITEMS.map(({ to, label, Icon }) => (
        <NavLink
          key={to}
          to={to}
          id={`nav-${to.replace('/', '')}`}
          className={({ isActive }) => `nav-btn${isActive ? ' active' : ''}`}
          aria-label={label}
        >
          <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

// ── App Shell (wraps all inner routes) ───────────────────────────────────────
function AppShell({ children }) {
  return (
    <div className="app-shell">
      <TopBar />
      <main className="app-content">
        {children}
      </main>
      <BottomNav />
    </div>
  )
}

// ── Closet Screen ─────────────────────────────────────────────────────────────
function ClosetScreen() {
  return (
    <>
      <WardrobeGrid />
      <UploadButton />
    </>
  )
}

// ── App ───────────────────────────────────────────────────────────────────────
export default function App() {
  return (
    <Routes>
      {/* Landing page — no app shell, no bottom nav */}
      <Route path="/" element={<LandingPage />} />
      
      {/* Auth screens — no app shell */}
      <Route path="/login" element={<AuthScreen mode="login" />} />
      <Route path="/signup" element={<AuthScreen mode="signup" />} />

      {/* App screens — all share TopBar + BottomNav */}
      <Route
        path="/closet"
        element={
          <AppShell>
            <ClosetScreen />
          </AppShell>
        }
      />
      <Route
        path="/stylist"
        element={
          <AppShell>
            <ChatScreen />
          </AppShell>
        }
      />
      <Route
        path="/try-on"
        element={
          <AppShell>
            <TryOnScreen />
          </AppShell>
        }
      />

      {/* Fallback — redirect unknown paths to landing */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
