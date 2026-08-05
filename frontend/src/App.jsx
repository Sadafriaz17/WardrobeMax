import { useState, useEffect, useCallback, useRef } from 'react'
import { Routes, Route, NavLink, Link, useNavigate, useLocation, Navigate } from 'react-router-dom'
import { Home, Shirt, MessageCircle, Sparkles, History } from 'lucide-react'
import LandingPage   from './pages/LandingPage.jsx'
import ClosetHub     from './pages/ClosetHub.jsx'
import AuthScreen    from './pages/AuthScreen.jsx'
import WardrobeGrid  from './components/WardrobeGrid.jsx'
import UploadButton  from './components/UploadButton.jsx'
import ChatScreen    from './components/ChatScreen.jsx'
import TryOnScreen   from './components/TryOnScreen.jsx'
import ProfileScreen from './pages/ProfileScreen.jsx'
import TryOnHistory  from './pages/TryOnHistory.jsx'
import UserMenu      from './components/UserMenu.jsx'
import { useAuth } from './context/AuthContext.jsx'
import { getWardrobe } from './services/api.js'

// ── Top Bar ───────────────────────────────────────────────────────────────────
function TopBar() {
  return (
    <header className="top-bar" role="banner">
      {/* Logo doubles as "back to the Hub" -- these AppShell pages are the
          full views the Hub's panels link out to, so the room is "home". */}
      <Link to="/hub" className="wordmark" style={{ textDecoration: 'none' }}>
        Wardrobe<em>Max</em>
      </Link>
      <UserMenu />
    </header>
  )
}


// ── Bottom Nav ────────────────────────────────────────────────────────────────
const NAV_ITEMS = [
  { to: '/hub',            label: 'Room',         Icon: Home          },
  { to: '/closet',         label: 'Closet',       Icon: Shirt         },
  { to: '/stylist',        label: 'Stylist',      Icon: MessageCircle },
  { to: '/try-on',         label: 'Try-On',       Icon: Sparkles      },
  { to: '/try-on/history', label: 'Your Outfits', Icon: History       },
]

function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="Main navigation">
      {NAV_ITEMS.map(({ to, label, Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === '/try-on'}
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
  const location = useLocation()
  return (
    <div className="app-shell">
      <TopBar />
      {/* Keyed by pathname so the page-in transition (see index.css)
          reliably replays on every navigation, rather than depending on
          whether React happens to remount the child component. */}
      <main className="app-content" key={location.pathname}>
        {children}
      </main>
      <BottomNav />
    </div>
  )
}

// ── Full-page loader (shown while session restore is in flight) ─────────────
function FullPageLoader() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
      <span className="spinner spinner-camel" aria-label="Loading" />
    </div>
  )
}

// ── Route guard — redirect to /login if not authenticated ───────────────────
function ProtectedRoute({ children }) {
  const { user, initializing } = useAuth()
  if (initializing) return <FullPageLoader />
  if (!user) return <Navigate to="/login" replace />
  return children
}

// ── Closet Screen — owns wardrobe state so uploads/edits/deletes stay in sync ─
function ClosetScreen() {
  const { user } = useAuth()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const itemsRef = useRef(items)
  useEffect(() => { itemsRef.current = items }, [items])

  const refresh = useCallback(() => {
    if (!user) return
    setLoading(true)
    getWardrobe()
      .then(setItems)
      .catch((err) => console.error('getWardrobe failed:', err))
      .finally(() => setLoading(false))
  }, [user])

  useEffect(() => { refresh() }, [refresh])

  // Event-driven upload: a freshly-uploaded item starts life with
  // status='processing' (backend/worker.py tags it in the background).
  // Silently refetch every 3s while any item is still processing, so the
  // grid flips it to 'ready' without the user having to reload -- one
  // interval for the whole session, each tick is a free local check unless
  // something's actually still processing.
  useEffect(() => {
    if (!user) return
    const interval = setInterval(() => {
      const hasProcessing = itemsRef.current.some((i) => i.status === 'processing')
      if (!hasProcessing) return
      getWardrobe()
        .then(setItems)
        .catch((err) => console.error('getWardrobe refetch failed:', err))
    }, 3000)
    return () => clearInterval(interval)
  }, [user])

  function handleUploaded(newItem) {
    setItems((prev) => [newItem, ...prev])
  }

  function handleUpdated(updatedItem) {
    setItems((prev) => prev.map((i) => (i.id === updatedItem.id ? updatedItem : i)))
  }

  function handleDeleted(itemId) {
    setItems((prev) => prev.filter((i) => i.id !== itemId))
  }

  return (
    <>
      <WardrobeGrid
        items={items}
        loading={loading}
        onUpdated={handleUpdated}
        onDeleted={handleDeleted}
      />
      <UploadButton onUploaded={handleUploaded} />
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

      {/* Virtual Closet Hub — the post-login home. No app shell: it has its
          own full-viewport nav (room icon rail / bottom pill). */}
      <Route
        path="/hub"
        element={
          <ProtectedRoute>
            <ClosetHub />
          </ProtectedRoute>
        }
      />

      {/* App screens — all share TopBar + BottomNav, all require auth */}
      <Route
        path="/closet"
        element={
          <ProtectedRoute>
            <AppShell>
              <ClosetScreen />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/stylist"
        element={
          <ProtectedRoute>
            <AppShell>
              <ChatScreen />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/try-on"
        element={
          <ProtectedRoute>
            <AppShell>
              <TryOnScreen />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/try-on/history"
        element={
          <ProtectedRoute>
            <AppShell>
              <TryOnHistory />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/profile"
        element={
          <ProtectedRoute>
            <AppShell>
              <ProfileScreen />
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Fallback — redirect unknown paths to landing */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}