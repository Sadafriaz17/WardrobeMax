import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'

export default function AuthScreen({ mode = 'login' }) {
  const navigate = useNavigate()
  const auth = useAuth()

  const isLogin = mode === 'login'

  const [name, setName]         = useState('')
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [stylePreference, setStylePreference] = useState('no_preference')
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)

  const STYLE_OPTIONS = [
    { value: 'feminine', label: 'Feminine' },
    { value: 'masculine', label: 'Masculine' },
    { value: 'no_preference', label: 'No preference' },
  ]

  async function handleSubmit(e) {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      if (isLogin) {
        await auth.login(email, password)
      } else {
        await auth.signup(name, email, password, stylePreference)
      }
      // On success, go to the Hub (the post-login home)
      navigate('/hub', { replace: true })
    } catch (err) {
      setError(err.message || 'Authentication failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-container page-transition">
      <img src="/closet-bg.jpg" alt="" className="auth-bg" />
      <div className="auth-bg-overlay" />

      {/* Top Navigation */}
      <nav className="auth-nav">
        <Link to="/" className="wordmark">
          Wardrobe<em>Max</em>
        </Link>
      </nav>

      <main className="auth-card">
        <div className="auth-header">
          <h1 className="auth-title">
            {isLogin ? (
              <>Welcome <em>back</em></>
            ) : (
              <>Join Wardrobe<em>Max</em></>
            )}
          </h1>
          <p className="auth-subtitle">
            {isLogin ? 'Log in to access your virtual closet.' : 'Create your AI-powered wardrobe.'}
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          {!isLogin && (
            <div className="form-group">
              <label htmlFor="auth-name" className="form-label">FULL NAME</label>
              <input
                id="auth-name"
                className="form-input"
                type="text"
                placeholder="e.g. Jane Doe"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required={!isLogin}
                disabled={loading}
              />
            </div>
          )}

          <div className="form-group">
            <label htmlFor="auth-email" className="form-label">EMAIL ADDRESS</label>
            <input
              id="auth-email"
              className="form-input"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              disabled={loading}
            />
          </div>

          <div className="form-group">
            <label htmlFor="auth-password" className="form-label">PASSWORD</label>
            <input
              id="auth-password"
              className="form-input"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={isLogin ? undefined : 8}
              disabled={loading}
            />
            {!isLogin && (
              <p style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>
                At least 8 characters.
              </p>
            )}
          </div>

          {!isLogin && (
            <div className="form-group">
              <label className="form-label">STYLE PREFERENCE</label>
              <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '0 0 8px' }}>
                Helps the AI Stylist lean toward dresses vs. separates — you
                can always steer it differently in chat.
              </p>
              <div role="radiogroup" aria-label="Style preference" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={stylePreference === opt.value}
                    onClick={() => setStylePreference(opt.value)}
                    disabled={loading}
                    className={stylePreference === opt.value ? 'btn-primary' : 'btn-secondary'}
                    style={{ padding: '6px 14px', fontSize: 13 }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div style={{ color: 'var(--ink)', fontSize: 13, background: 'var(--blush)', padding: '8px 12px', borderRadius: 8 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn-primary"
            disabled={loading || !email || !password || (!isLogin && !name)}
            style={{ marginTop: 8 }}
          >
            {loading ? (
              <span className="spinner" aria-hidden="true" style={{ width: 16, height: 16, borderWidth: 2 }} />
            ) : (
              <>
                {isLogin ? 'Sign In' : 'Create Account'}
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        <div className="auth-footer">
          {isLogin ? (
            <p>Don't have an account? <Link to="/signup">Sign up</Link></p>
          ) : (
            <p>Already have an account? <Link to="/login">Log in</Link></p>
          )}
        </div>
      </main>
    </div>
  )
}