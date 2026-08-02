/**
 * ProfileScreen.jsx — Edit profile screen
 *
 * Route: /profile
 * Currently just style_preference (feeds the AI Stylist's dress vs.
 * separates decision, see ChatScreen/ml/chatbot) -- username/email/password
 * editing can be added here later without changing the route or the
 * updateProfile() plumbing.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'

const STYLE_OPTIONS = [
  { value: 'feminine', label: 'Feminine' },
  { value: 'masculine', label: 'Masculine' },
  { value: 'no_preference', label: 'No preference' },
]

export default function ProfileScreen() {
  const { user, updateProfile } = useAuth()
  const [stylePreference, setStylePreference] = useState(user?.style_preference || 'no_preference')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  const dirty = stylePreference !== (user?.style_preference || 'no_preference')

  async function handleSave() {
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      await updateProfile({ style_preference: stylePreference })
      setSaved(true)
    } catch (err) {
      setError(err.message || 'Could not save changes')
    } finally {
      setSaving(false)
    }
  }

  if (!user) return null

  return (
    <div id="profile-screen" style={{ padding: 'var(--sp-md) 0' }}>
      <div className="section-header">
        <div>
          <p className="eyebrow">Account</p>
          <h2 className="section-title">Edit Profile</h2>
        </div>
        <Link
          to="/closet"
          className="btn-secondary"
          aria-label="Back to closet"
          style={{ padding: '6px 14px', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ArrowLeft size={14} strokeWidth={2} />
          Back
        </Link>
      </div>

      <div style={{ padding: '0 var(--sp-md)', display: 'flex', flexDirection: 'column', gap: 16, marginTop: 8 }}>
        <div className="form-group">
          <label className="form-label">SIGNED IN AS</label>
          <p style={{ fontSize: 14, color: 'var(--ink-2)', margin: 0 }}>
            {user.username || user.email}
          </p>
        </div>

        <div className="form-group">
          <label className="form-label">STYLE PREFERENCE</label>
          <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '0 0 8px' }}>
            Helps the AI Stylist lean toward dresses vs. separates — you can
            always steer it differently in chat.
          </p>
          <div role="radiogroup" aria-label="Style preference" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={stylePreference === opt.value}
                onClick={() => { setStylePreference(opt.value); setSaved(false) }}
                disabled={saving}
                className={stylePreference === opt.value ? 'btn-primary' : 'btn-secondary'}
                style={{ padding: '6px 14px', fontSize: 13 }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div style={{ color: 'var(--ink)', fontSize: 13, background: 'var(--blush)', padding: '8px 12px', borderRadius: 8 }}>
            {error}
          </div>
        )}

        <button
          type="button"
          id="profile-save-btn"
          className="btn-primary"
          onClick={handleSave}
          disabled={saving || !dirty}
        >
          {saving ? (
            <span className="spinner" aria-hidden="true" style={{ width: 16, height: 16, borderWidth: 2 }} />
          ) : saved ? (
            <>
              <Check size={16} strokeWidth={2} aria-hidden="true" />
              Saved
            </>
          ) : (
            'Save changes'
          )}
        </button>
      </div>
    </div>
  )
}
