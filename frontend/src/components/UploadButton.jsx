/**
 * UploadButton.jsx — Floating Action Button + upload modal
 *
 * FAB opens a bottom-sheet modal with two upload methods:
 *   • Camera capture (mobile)
 *   • File picker
 *
 * Flow: pick file → loading state (ItemImage preview + spinner) →
 *       backend uploads + auto-tags in one request (uploadItem) →
 *       tag chips shown → "Add to Wardrobe" closes the modal (the item is
 *       already persisted server-side by this point — see api.js).
 *
 * Props:
 *   onUploaded {function}  called with the newly created item on success
 */

import { useState, useRef } from 'react'
import { Plus, X, Camera, ImagePlus } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import CameraCapture from './CameraCapture.jsx'
import { uploadItem } from '../services/api.js'

// ── Tag chip colors by field ──────────────────────────────────────────────────
const TAG_CLASSES = {
  type:      'tag-chip type',
  color:     'tag-chip color',
  formality: 'tag-chip formality',
  season:    'tag-chip season',
}

export default function UploadButton({ onUploaded }) {
  const [open,       setOpen]       = useState(false)
  const [loading,    setLoading]    = useState(false)
  const [result,     setResult]     = useState(null)  // WardrobeItem | null
  const [error,      setError]      = useState(null)
  const [previewUrl, setPreviewUrl] = useState(null)  // blob URL for preview
  const [cameraOpen, setCameraOpen] = useState(false)

  const fileInputRef = useRef(null)

  function resetModal() {
    setLoading(false)
    setResult(null)
    setError(null)
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(null)
  }

  function closeModal() {
    resetModal()
    setOpen(false)
  }

  async function handleFile(file) {
    if (!file) return

    // Show preview immediately from blob URL
    const blobUrl = URL.createObjectURL(file)
    setPreviewUrl(blobUrl)
    setLoading(true)
    setResult(null)
    setError(null)

    try {
      const item = await uploadItem(file)
      setResult(item)
    } catch (err) {
      console.error('uploadItem failed:', err)
      setError(err.message || 'Upload failed — please try again.')
    } finally {
      setLoading(false)
    }
  }

  function onInputChange(e) {
    handleFile(e.target.files?.[0])
    // Reset input value so the same file can be re-selected
    e.target.value = ''
  }

  function handleAddToWardrobe() {
    // The item is already persisted server-side (uploadItem creates it in
    // one step), so this just notifies the parent to add it to local state.
    if (result) onUploaded?.(result)
    closeModal()
  }

  return (
    <>
      {/* ── FAB ─────────────────────────────────────────────────────────── */}
      <button
        id="upload-fab"
        className="fab"
        onClick={() => { resetModal(); setOpen(true) }}
        aria-label="Upload clothing item"
        title="Upload a new item"
      >
        <Plus size={26} strokeWidth={2} aria-hidden="true" />
      </button>

      {/* ── Hidden file input (file-picker path) ────────────────────────── */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={onInputChange}
        aria-hidden="true"
        tabIndex={-1}
      />

      {/* ── Modal ───────────────────────────────────────────────────────── */}
      {open && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Upload clothing item"
          onClick={(e) => { if (e.target === e.currentTarget) closeModal() }}
        >
          <div className="modal-card">
            {/* Header */}
            <div className="modal-header">
              <h2 className="modal-title">Add to Wardrobe</h2>
              <button
                className="modal-close"
                onClick={closeModal}
                aria-label="Close upload modal"
                id="upload-modal-close"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            {/* ── State: initial — pick source ───────────────────────────── */}
            {!previewUrl && !loading && !result && (
              <div className="upload-actions">
                <button
                  id="upload-camera-btn"
                  className="upload-action-btn"
                  onClick={() => setCameraOpen(true)}
                >
                  <Camera size={28} strokeWidth={1.5} />
                  Take Photo
                </button>
                <button
                  id="upload-file-btn"
                  className="upload-action-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus size={28} strokeWidth={1.5} />
                  Choose File
                </button>
              </div>
            )}

            {/* ── State: loading ─────────────────────────────────────────── */}
            {(previewUrl || loading) && !result && (
              <div style={{ textAlign: 'center' }}>
                {/* Preview image */}
                <div
                  style={{
                    width: '100%',
                    aspectRatio: '1 / 1',
                    borderRadius: 16,
                    overflow: 'hidden',
                    marginBottom: 16,
                    background: 'var(--blush)',
                  }}
                >
                  <ItemImage
                    src={previewUrl}
                    alt="Uploaded item preview"
                    monogram="?"
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>

                {loading && (
                  <>
                    <span className="spinner spinner-camel" aria-hidden="true" />
                    <p
                      style={{
                        marginTop: 12,
                        fontSize: 14,
                        color: 'var(--ink-2)',
                        fontStyle: 'italic',
                      }}
                    >
                      Analysing your item…
                    </p>
                  </>
                )}

                {error && (
                  <div style={{ marginTop: 12, color: '#fff', fontSize: 13, background: '#c82828', padding: '8px 12px', borderRadius: 8 }}>
                    {error}
                  </div>
                )}
              </div>
            )}

            {/* ── State: result ──────────────────────────────────────────── */}
            {result && (
              <div>
                {/* Preview image */}
                <div
                  style={{
                    width: '100%',
                    aspectRatio: '1 / 1',
                    borderRadius: 16,
                    overflow: 'hidden',
                    marginBottom: 16,
                    background: 'var(--blush)',
                  }}
                >
                  <ItemImage
                    src={result.image_url}
                    alt={result.type ? `${result.color} ${result.type}` : 'New item'}
                    monogram={(result.type || '?').slice(0, 2).toUpperCase()}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>

                {/* Tags aren't known yet if the item is still being tagged
                    in the background (status='processing', worker hasn't
                    finished) -- only render chips once they're real. */}
                {result.status === 'processing' ? (
                  <div style={{ textAlign: 'center' }}>
                    <span className="spinner spinner-camel" aria-hidden="true" />
                    <p style={{ marginTop: 12, fontSize: 14, color: 'var(--ink-2)', fontStyle: 'italic' }}>
                      Tagging in the background — it'll finish in your closet.
                    </p>
                  </div>
                ) : (
                  <div className="tag-chips">
                    <span className={TAG_CLASSES.type}>{result.type}</span>
                    <span className={TAG_CLASSES.color}>{result.color}</span>
                    <span className={TAG_CLASSES.formality}>{result.formality}</span>
                    <span className={TAG_CLASSES.season}>{result.season}</span>
                  </div>
                )}

                {/* Add button */}
                <button
                  id="upload-add-btn"
                  className="btn-primary"
                  style={{ marginTop: 16 }}
                  onClick={handleAddToWardrobe}
                >
                  Add to Wardrobe
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Live camera capture ─────────────────────────────────────────── */}
      {cameraOpen && (
        <CameraCapture
          facingMode="environment"
          onCapture={(file) => { setCameraOpen(false); handleFile(file) }}
          onClose={() => setCameraOpen(false)}
        />
      )}
    </>
  )
}