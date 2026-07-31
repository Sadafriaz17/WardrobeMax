/**
 * TryOnScreen.jsx — Virtual fitting room screen
 *
 * Route: /try-on
 * Reads garmentUrls from react-router location.state (set by ChatScreen
 * via navigate('/try-on', { state: { garmentUrls } })).
 *
 * Flow:
 *   1. User uploads their photo (blob URL stored locally)
 *   2. "Try on outfit" triggers getTryOn(personUrl, garmentUrls)
 *   3. 2 s mock delay → result image shown in photo stage
 *
 * Pose-control bar icons are aria-disabled with "Coming soon" tooltips.
 * No fabricated fit-feedback text is generated.
 */

import { useState, useRef } from 'react'
import { useLocation, Link } from 'react-router-dom'
import { ZoomIn, ZoomOut, RotateCcw, PersonStanding, ImagePlus } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import { getTryOn } from '../services/api.js'

// ── Pose control icons ────────────────────────────────────────────────────────
const POSE_CONTROLS = [
  { Icon: ZoomIn,          label: 'Zoom in'  },
  { Icon: ZoomOut,         label: 'Zoom out' },
  { Icon: RotateCcw,       label: 'Rotate'   },
  { Icon: PersonStanding,  label: 'Pose'     },
]

export default function TryOnScreen() {
  const location = useLocation()
  // garmentUrls passed from ChatScreen via router state
  const garmentUrls = location.state?.garmentUrls ?? null

  const [photoFile,       setPhotoFile]       = useState(null)
  const [personPreviewUrl, setPersonPreviewUrl] = useState(null)
  const [loading,         setLoading]         = useState(false)
  const [resultUrl,       setResultUrl]       = useState(null)

  const photoInputRef = useRef(null)

  function handlePhotoChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (personPreviewUrl) URL.revokeObjectURL(personPreviewUrl)
    setPersonPreviewUrl(URL.createObjectURL(file))
    setPhotoFile(file)
    setResultUrl(null) // reset previous result
    e.target.value = ''
  }

  async function handleTryOn() {
    if (!photoFile || !garmentUrls) return
    setLoading(true)
    setResultUrl(null)
    try {
      const res = await getTryOn(personPreviewUrl, garmentUrls)
      setResultUrl(res.result_image_url)
    } catch (err) {
      console.error('getTryOn failed:', err)
    } finally {
      setLoading(false)
    }
  }

  const hasPhoto   = Boolean(personPreviewUrl)
  const hasOutfit  = Boolean(garmentUrls)
  const canTryOn   = hasPhoto && hasOutfit && !loading

  // Stage image: result → person preview → nothing
  const stageImageSrc = resultUrl ?? personPreviewUrl ?? null

  return (
    <div className="tryon-screen" id="tryon-screen">

      {/* Hidden photo input */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handlePhotoChange}
        aria-hidden="true"
        tabIndex={-1}
      />

      {/* ── Main fitting-room card ──────────────────────────────────────── */}
      <div className="tryon-card">
        {/* Card header */}
        <div className="tryon-card-header">
          <span className="tryon-wordmark">
            Wardrobe<em>Max</em>
          </span>
          <span className="tryon-badge">Virtual try-on</span>
        </div>

        {/* Photo stage */}
        <div
          className={`photo-stage${stageImageSrc ? ' has-image' : ''}`}
          aria-label={resultUrl ? 'Try-on result' : hasPhoto ? 'Your photo' : 'Photo stage — add your photo to get started'}
        >
          {stageImageSrc ? (
            <ItemImage
              src={stageImageSrc}
              alt={resultUrl ? 'Virtual try-on result' : 'Your photo'}
              monogram="WM"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <div className="photo-stage-placeholder">
              <ImagePlus size={36} strokeWidth={1.2} color="var(--ink-3)" aria-hidden="true" />
              <p>Add your photo<br />to get started</p>
            </div>
          )}

          {/* Loading shimmer overlay */}
          {loading && <div className="stage-shimmer" aria-hidden="true" />}
        </div>

        {/* Upload photo row */}
        <div className="photo-upload-row">
          <button
            id="tryon-upload-photo-btn"
            className="photo-upload-btn"
            onClick={() => photoInputRef.current?.click()}
            aria-label="Upload your photo"
          >
            <ImagePlus size={14} strokeWidth={2} aria-hidden="true" />
            {hasPhoto ? 'Change photo' : 'Upload your photo'}
          </button>

          {resultUrl && (
            <span
              style={{
                fontSize: 12,
                color: 'var(--camel-light)',
                display: 'flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              ✓ Try-on complete
            </span>
          )}
        </div>

        {/* Pose control bar — all aria-disabled ("Coming soon") */}
        <div className="pose-bar" role="toolbar" aria-label="Pose controls (coming soon)">
          {POSE_CONTROLS.map(({ Icon, label }) => (
            <button
              key={label}
              className="pose-btn"
              aria-disabled="true"
              aria-label={`${label} (coming soon)`}
              onClick={(e) => e.preventDefault()}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="tooltip">Coming soon</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── No outfit selected info card ─────────────────────────────────── */}
      {!hasOutfit && (
        <div className="tryon-empty" role="status">
          <Sparkles size={32} strokeWidth={1.2} color="var(--ink-3)" aria-hidden="true" />
          <p>
            Start in the <strong>Stylist</strong> tab to get an outfit
            recommendation, then tap "Visualize on me" to try it on here.
          </p>
          <Link
            to="/stylist"
            className="btn-secondary"
            id="tryon-go-to-stylist"
            style={{ display: 'inline-flex' }}
          >
            Go to Stylist →
          </Link>
        </div>
      )}

      {/* ── Garment preview strip (shows which items are being tried on) ── */}
      {hasOutfit && garmentUrls.length > 0 && (
        <div>
          <p className="eyebrow" style={{ padding: '0 var(--sp-md) var(--sp-sm)' }}>
            Items to try on
          </p>
          <div className="picks-strip" role="list" aria-label="Garments selected for try-on">
            {garmentUrls.map((url, idx) => (
              <div key={idx} className="pick-item" role="listitem">
                <div className="pick-tile">
                  <ItemImage
                    src={url}
                    alt={`Garment ${idx + 1}`}
                    monogram={String(idx + 1)}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Try-on action button ─────────────────────────────────────────── */}
      {hasOutfit && (
        <div className="tryon-action-area">
          <div style={{ position: 'relative' }}>
            <button
              id="tryon-action-btn"
              className="btn-primary"
              onClick={handleTryOn}
              disabled={!canTryOn}
              aria-disabled={!canTryOn}
              aria-label={
                !hasPhoto
                  ? 'Upload your photo first to try on the outfit'
                  : loading
                  ? 'Generating try-on…'
                  : 'Try on the outfit'
              }
            >
              {loading ? (
                <>
                  <span className="spinner" aria-hidden="true" style={{ width: 16, height: 16, borderWidth: 2 }} />
                  Generating…
                </>
              ) : (
                <>
                  <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
                  {resultUrl ? 'Try on again' : 'Try on outfit'}
                </>
              )}
            </button>

            {/* Tooltip shown when disabled due to no photo */}
            {!hasPhoto && (
              <p
                style={{
                  textAlign: 'center',
                  fontSize: 12,
                  color: 'var(--ink-3)',
                  marginTop: 8,
                  fontStyle: 'italic',
                }}
              >
                Upload your photo above first
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// Needed for the PersonStanding icon which was added in a later lucide version
function Sparkles({ size, strokeWidth, ...props }) {
  const { Sparkles: LucideSparkles } = require('lucide-react')
  return <LucideSparkles size={size} strokeWidth={strokeWidth} {...props} />
}
