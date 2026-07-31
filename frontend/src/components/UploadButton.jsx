/**
 * UploadButton.jsx — Floating Action Button + upload modal
 *
 * FAB opens a bottom-sheet modal with two upload methods:
 *   • Camera capture (mobile)
 *   • File picker
 *
 * Flow: pick file → loading state (ItemImage preview + spinner) →
 *       mock tagged result chips via uploadItem(file) →
 *       "Add to Wardrobe" (logs to console, closes modal)
 */

import { useState, useRef } from 'react'
import { Plus, X, Camera, ImagePlus } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import { uploadItem } from '../services/api.js'

// ── Tag chip colors by field ──────────────────────────────────────────────────
const TAG_CLASSES = {
  type:      'tag-chip type',
  color:     'tag-chip color',
  formality: 'tag-chip formality',
  season:    'tag-chip season',
}

export default function UploadButton() {
  const [open,       setOpen]       = useState(false)
  const [loading,    setLoading]    = useState(false)
  const [result,     setResult]     = useState(null)  // WardrobeItem | null
  const [previewUrl, setPreviewUrl] = useState(null)  // blob URL for preview

  const cameraInputRef = useRef(null)
  const fileInputRef   = useRef(null)

  function resetModal() {
    setLoading(false)
    setResult(null)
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

    try {
      const item = await uploadItem(file)
      setResult(item)
    } catch (err) {
      console.error('uploadItem failed:', err)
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
    console.log('Added to wardrobe:', result)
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

      {/* ── Hidden file inputs ───────────────────────────────────────────── */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={onInputChange}
        aria-hidden="true"
        tabIndex={-1}
      />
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
                  onClick={() => cameraInputRef.current?.click()}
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
                    alt={`${result.color} ${result.type}`}
                    monogram={result.type.slice(0, 2).toUpperCase()}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>

                {/* Tag chips */}
                <div className="tag-chips">
                  <span className={TAG_CLASSES.type}>{result.type}</span>
                  <span className={TAG_CLASSES.color}>{result.color}</span>
                  <span className={TAG_CLASSES.formality}>{result.formality}</span>
                  <span className={TAG_CLASSES.season}>{result.season}</span>
                </div>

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
    </>
  )
}
