/**
 * CameraCapture.jsx — in-browser live camera capture modal
 *
 * Desktop browsers ignore a file input's `capture` attribute (it just opens
 * the OS file picker), so "take a photo" only works for real via
 * getUserMedia. Shows a live video feed, a shutter button to freeze a
 * frame, then Retake/Use Photo — calling back with a real File (image/jpeg)
 * once confirmed.
 *
 * Props:
 *   onCapture  {function}  called with the captured File on confirm
 *   onClose    {function}  called when the modal is dismissed without capturing
 *   facingMode {string}    'user' (front/selfie) or 'environment' (rear) — default 'user'
 */

import { useState, useRef, useEffect } from 'react'
import { X, Camera, RefreshCw, Check } from 'lucide-react'

export default function CameraCapture({ onCapture, onClose, facingMode = 'user' }) {
  const [error, setError] = useState(null)
  const [capturedUrl, setCapturedUrl] = useState(null) // data URL preview, once shot

  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    setError(null)

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera not supported in this browser — choose a file instead.')
      return
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
      })
      .catch((err) => {
        console.error('getUserMedia failed:', err)
        setError(
          err.name === 'NotAllowedError'
            ? 'Camera access was denied — allow it in your browser settings, or choose a file instead.'
            : 'Could not access your camera — choose a file instead.'
        )
      })

    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [facingMode])

  function handleShutter() {
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    const canvas = canvasRef.current
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d').drawImage(video, 0, 0)
    setCapturedUrl(canvas.toDataURL('image/jpeg', 0.92))
  }

  function handleRetake() {
    setCapturedUrl(null)
  }

  function handleUsePhoto() {
    canvasRef.current.toBlob(
      (blob) => {
        if (!blob) return
        onCapture(new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' }))
      },
      'image/jpeg',
      0.92
    )
  }

  function handleClose() {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    onClose?.()
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Take a photo"
      onClick={(e) => { if (e.target === e.currentTarget) handleClose() }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 className="modal-title">Take a Photo</h2>
          <button className="modal-close" onClick={handleClose} aria-label="Close camera" id="camera-close-btn">
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        <div
          style={{
            width: '100%',
            aspectRatio: '3 / 4',
            borderRadius: 16,
            overflow: 'hidden',
            marginBottom: 16,
            background: 'var(--ink)',
          }}
        >
          {error ? (
            <div
              style={{
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                textAlign: 'center',
                color: 'var(--surface)',
                fontSize: 13,
              }}
            >
              {error}
            </div>
          ) : capturedUrl ? (
            <img
              src={capturedUrl}
              alt="Captured preview"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          )}
          <canvas ref={canvasRef} style={{ display: 'none' }} />
        </div>

        {!error && (
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
            {capturedUrl ? (
              <>
                <button className="btn-secondary" onClick={handleRetake} id="camera-retake-btn">
                  <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
                  Retake
                </button>
                <button
                  className="btn-primary"
                  style={{ width: 'auto' }}
                  onClick={handleUsePhoto}
                  id="camera-use-btn"
                >
                  <Check size={16} strokeWidth={2} aria-hidden="true" />
                  Use Photo
                </button>
              </>
            ) : (
              <button
                className="btn-primary"
                style={{ width: 'auto' }}
                onClick={handleShutter}
                id="camera-shutter-btn"
              >
                <Camera size={16} strokeWidth={2} aria-hidden="true" />
                Capture
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
