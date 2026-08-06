/**
 * TryOnScreen.jsx — Virtual fitting room screen
 *
 * Route: /try-on
 * Reads garmentItemIds/garmentUrls from react-router location.state (set by
 * ChatScreen via navigate('/try-on', { state: { garmentItemIds, garmentUrls } })).
 *
 * Flow:
 *   1. User uploads their photo → it's sent to the backend (uploadPhoto) to
 *      get a server-hosted URL, since the try-on endpoint needs a URL the
 *      backend/ML pipeline can fetch, not a local blob URL. That URL is also
 *      saved to users.model_image_url (updateProfile) so it's prefilled on
 *      the next visit instead of re-uploading every time.
 *   2. "Try on outfit" triggers getTryOn(personImageUrl, garmentItemIds, userId)
 *   3. Result image is shown in the photo stage, with a Download button that
 *      fetches it as a blob and triggers a real file download.
 *
 * Pose-control bar icons are aria-disabled with "Coming soon" tooltips.
 * No fabricated fit-feedback text is generated.
 */

import { useState, useRef, useEffect } from 'react'
import { useLocation, Link } from 'react-router-dom'
import { ZoomIn, ZoomOut, RotateCcw, PersonStanding, ImagePlus, Camera, Sparkles, Download, History, ChevronRight } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import CameraCapture from './CameraCapture.jsx'
import { getTryOn, getTryOnJob, uploadPhoto } from '../services/api.js'
import { useAuth } from '../context/AuthContext.jsx'

const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 5 * 60 * 1000 // 5 min -- matches the plan's cutoff so a stuck job doesn't poll forever

// ── Pose control icons ────────────────────────────────────────────────────────
const POSE_CONTROLS = [
  { Icon: ZoomIn,          label: 'Zoom in'  },
  { Icon: ZoomOut,         label: 'Zoom out' },
  { Icon: RotateCcw,       label: 'Rotate'   },
  { Icon: PersonStanding,  label: 'Pose'     },
]

export default function TryOnScreen() {
  const location = useLocation()
  const { user, updateProfile } = useAuth()
  // garmentItemIds/garmentUrls passed from ChatScreen via router state
  const garmentItemIds = location.state?.garmentItemIds ?? null
  const garmentUrls    = location.state?.garmentUrls ?? null

  const [photoFile,        setPhotoFile]        = useState(null)
  const [personPreviewUrl, setPersonPreviewUrl]  = useState(null)   // local blob, for instant preview
  const [personServerUrl,  setPersonServerUrl]   = useState(null)   // server URL, once uploaded
  const [uploadingPhoto,   setUploadingPhoto]    = useState(false)
  // Event-driven: submitting a try-on returns a job_id immediately: this
  // tracks the job's lifecycle (queued -> processing -> ready/failed) as
  // reported by polling GET /api/jobs/{job_id}, not an inline result.
  const [jobStatus,        setJobStatus]         = useState(null)   // null | 'queued' | 'processing' | 'ready' | 'failed'
  const [resultUrl,        setResultUrl]         = useState(null)
  const [error,            setError]             = useState(null)
  const [downloading,      setDownloading]       = useState(false)
  const [cameraOpen,       setCameraOpen]        = useState(false)

  const photoInputRef = useRef(null)
  const pollRef = useRef(null) // interval id, so it can be cleared from anywhere (unmount, new submit, terminal state)

  // Stop any in-flight poll on unmount, so a left-open tab doesn't keep
  // hitting the API forever after the user navigates away.
  useEffect(() => {
    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [])

  // Prefill from the saved model photo (users.model_image_url) so it doesn't
  // have to be re-uploaded every visit -- only if nothing's been picked yet
  // this session, so it never clobbers a photo the user just chose.
  useEffect(() => {
    if (user?.model_image_url && !photoFile && !personServerUrl) {
      setPersonServerUrl(user.model_image_url)
      setPersonPreviewUrl(user.model_image_url)
    }
  }, [user, photoFile, personServerUrl])

  async function handleDownload() {
    if (!resultUrl) return
    setDownloading(true)
    try {
      const res = await fetch(resultUrl)
      const blob = await res.blob()
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = `wardrobemax-tryon-${Date.now()}.jpg`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(blobUrl)
    } catch (err) {
      console.error('Download failed, falling back to opening the image:', err)
      window.open(resultUrl, '_blank', 'noopener,noreferrer')
    } finally {
      setDownloading(false)
    }
  }

  function handlePhotoChange(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    handlePhotoFile(file)
  }

  async function handlePhotoFile(file) {
    if (!file) return

    if (personPreviewUrl) URL.revokeObjectURL(personPreviewUrl)
    setPersonPreviewUrl(URL.createObjectURL(file))
    setPhotoFile(file)
    setResultUrl(null)
    setError(null)
    setPersonServerUrl(null)

    // Upload immediately so the photo is ready by the time "Try on" is tapped.
    setUploadingPhoto(true)
    try {
      const url = await uploadPhoto(file)
      setPersonServerUrl(url)
      // Persist for next visit -- best-effort, doesn't block this try-on.
      updateProfile({ model_image_url: url }).catch((err) => {
        console.error('Could not save photo to profile for reuse next time:', err)
      })
    } catch (err) {
      console.error('uploadPhoto failed:', err)
      setError('Could not upload your photo — please try again.')
    } finally {
      setUploadingPhoto(false)
    }
  }

  function stopPolling() {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
  }

  function pollJob(jobId) {
    const startedAt = Date.now()
    stopPolling() // guard against a stray previous interval (e.g. rapid "try on again" clicks)
    pollRef.current = setInterval(async () => {
      if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
        stopPolling()
        setJobStatus('failed')
        setError('This is taking much longer than expected — please try again.')
        return
      }
      try {
        const job = await getTryOnJob(jobId)
        setJobStatus(job.status)
        if (job.status === 'ready') {
          stopPolling()
          setResultUrl(job.result?.result_image_url ?? null)
        } else if (job.status === 'failed') {
          stopPolling()
          setError(job.error || 'Try-on failed — please try again.')
        }
        // queued/processing: keep polling, UI already reflects jobStatus.
      } catch (err) {
        // A transient network hiccup shouldn't kill the whole poll -- only
        // stop on a real terminal state or the timeout above.
        console.error('getTryOnJob poll failed:', err)
      }
    }, POLL_INTERVAL_MS)
  }

  async function handleTryOn() {
    if (!personServerUrl || !garmentItemIds || !user) return
    setResultUrl(null)
    setError(null)
    setJobStatus('queued')
    try {
      const res = await getTryOn(personServerUrl, garmentItemIds)
      setJobStatus(res.status || 'queued')
      pollJob(res.job_id)
    } catch (err) {
      console.error('getTryOn failed:', err)
      setError(err.message || 'Could not start the try-on — please try again.')
      setJobStatus('failed')
    }
  }

  function handleRetry() {
    setError(null)
    setJobStatus(null)
    handleTryOn()
  }

  const hasPhoto   = Boolean(personPreviewUrl)
  const hasOutfit  = Boolean(garmentItemIds && garmentItemIds.length)
  const isSubmitting = jobStatus === 'queued' || jobStatus === 'processing'
  const canTryOn   = Boolean(personServerUrl) && hasOutfit && !isSubmitting && !uploadingPhoto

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

      {/* Live camera capture */}
      {cameraOpen && (
        <CameraCapture
          facingMode="user"
          onCapture={(file) => { setCameraOpen(false); handlePhotoFile(file) }}
          onClose={() => setCameraOpen(false)}
        />
      )}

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
          {(isSubmitting || uploadingPhoto) && <div className="stage-shimmer" aria-hidden="true" />}
        </div>

        {/* Upload photo row */}
        <div className="photo-upload-row">
          <button
            id="tryon-upload-photo-btn"
            className="photo-upload-btn"
            onClick={() => photoInputRef.current?.click()}
            aria-label="Upload your photo"
            disabled={uploadingPhoto}
          >
            <ImagePlus size={14} strokeWidth={2} aria-hidden="true" />
            {uploadingPhoto ? 'Uploading…' : hasPhoto ? 'Change photo' : 'Upload your photo'}
          </button>

          <button
            id="tryon-camera-btn"
            className="photo-upload-btn"
            onClick={() => setCameraOpen(true)}
            aria-label="Take a photo with your camera"
            disabled={uploadingPhoto}
          >
            <Camera size={14} strokeWidth={2} aria-hidden="true" />
            Take Photo
          </button>

          {resultUrl && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span
                style={{
                  fontSize: 12,
                  color: 'var(--green-dark)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                ✓ Try-on complete
              </span>
              <button
                id="tryon-download-btn"
                className="photo-upload-btn"
                onClick={handleDownload}
                disabled={downloading}
                aria-label="Download try-on result"
              >
                <Download size={14} strokeWidth={2} aria-hidden="true" />
                {downloading ? 'Downloading…' : 'Download'}
              </button>
            </div>
          )}
        </div>

        {error && (
          <div style={{ margin: '0 var(--sp-md) var(--sp-sm)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, color: 'var(--ink)', fontSize: 13, background: 'var(--blush)', padding: '8px 12px', borderRadius: 8 }}>
            <span>{error}</span>
            <button
              type="button"
              id="tryon-retry-btn"
              className="chip"
              onClick={handleRetry}
              disabled={!personServerUrl || !hasOutfit}
              style={{ flexShrink: 0 }}
            >
              Retry
            </button>
          </div>
        )}

        {/* History link */}
        <div style={{ padding: '0 var(--sp-md) var(--sp-md)', display: 'flex', justifyContent: 'center' }}>
          <Link
            to="/try-on/history"
            className="chip"
            id="tryon-history-link"
            aria-label="View try-on history"
          >
            <History size={14} strokeWidth={2} aria-hidden="true" />
            View try-on history
            <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
          </Link>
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
      {hasOutfit && garmentUrls?.length > 0 && (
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
                  : jobStatus === 'queued'
                  ? 'Try-on queued, waiting to start…'
                  : jobStatus === 'processing'
                  ? 'Generating try-on…'
                  : 'Try on the outfit'
              }
            >
              {isSubmitting ? (
                <>
                  <span className="spinner" aria-hidden="true" style={{ width: 16, height: 16, borderWidth: 2 }} />
                  {jobStatus === 'queued' ? 'Queued…' : 'Generating…'}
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