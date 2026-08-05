/**
 * TryOnHistory.jsx — "Your Outfits" screen
 *
 * Route: /try-on/history
 * Two sections, switchable via a tab bar:
 *   1. Try-On History — all past try-on results for the logged-in user via
 *      getTryOnHistory() (GET /api/tryon/history), most recent first.
 *   2. Chat History — all past AI Stylist chat sessions via getChatSessions()
 *      (GET /api/chat/sessions), most recent first. Clicking a session
 *      expands it to show the full message thread (GET /api/chat/sessions/{id}/messages).
 *
 * Features:
 *   • Grid of try-on result thumbnails (result image + created date)
 *   • Loading skeletons + empty states for both sections
 *   • Load-more pagination (limit/offset, "Load more" button) for both
 *   • Click a try-on result → animated slide-in side panel (right-edge dock on
 *     desktop, full-width slide-up drawer on mobile) showing each garment
 *     piece broken out separately (image + label), "shop the look" style
 *   • Click a chat session → expands inline to show the message thread
 *   • Panel open/close via: X button, outside click, Escape key, and an
 *     explicit toggle (side handle on desktop + header toggle button)
 *   • Panel open/closed state lives in component state so it persists
 *     across card clicks
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft, X, ChevronRight, ChevronLeft, History, Sparkles, MessageCircle, Trash2,
} from 'lucide-react'
import ItemImage from '../components/ItemImage.jsx'
import { getTryOnHistory, getChatSessions, getChatSessionMessages, deleteTryonRequest, deleteChatSession } from '../services/api.js'

const PAGE_SIZE = 20

// ── Loader tiles ─────────────────────────────────────────────────────────────
function HistorySkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="tryon-history-card">
          <div className="skeleton skeleton-tile" aria-hidden="true" />
          <div className="skeleton" style={{ width: '40%', height: 12, borderRadius: 6, marginTop: 10 }} />
        </div>
      ))}
    </>
  )
}

// ── Chat history loader ──────────────────────────────────────────────────────
function ChatSkeleton() {
  return (
    <>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="chat-history-card">
          <div className="skeleton" style={{ width: '30%', height: 12, borderRadius: 6 }} />
          <div className="skeleton" style={{ width: '80%', height: 12, borderRadius: 6, marginTop: 8 }} />
        </div>
      ))}
    </>
  )
}

// ── Empty state (try-on) ─────────────────────────────────────────────────────
function HistoryEmpty() {
  const navigate = useNavigate()
  return (
    <div className="tryon-history-empty" role="status">
      <History size={32} strokeWidth={1.2} color="var(--ink-3)" aria-hidden="true" />
      <h3>No try-ons yet</h3>
      <p>
        When you visualize an outfit on your photo, your try-on results will
        show up here.
      </p>
      <button className="btn-secondary" onClick={() => navigate('/try-on')} style={{ display: 'inline-flex' }}>
        Go to Try-On →
      </button>
    </div>
  )
}

// ── Empty state (chat) ───────────────────────────────────────────────────────
function ChatEmpty() {
  const navigate = useNavigate()
  return (
    <div className="tryon-history-empty" role="status">
      <MessageCircle size={32} strokeWidth={1.2} color="var(--ink-3)" aria-hidden="true" />
      <h3>No chat history yet</h3>
      <p>
        When you ask the AI Stylist for outfit recommendations, your
        conversations will show up here.
      </p>
      <button className="btn-secondary" onClick={() => navigate('/stylist')} style={{ display: 'inline-flex' }}>
        Go to Stylist →
      </button>
    </div>
  )
}

// ── Format helper ─────────────────────────────────────────────────────────────
function formatDate(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

// ── Side panel — garment breakdown ("shop the look") ────────────────────────
function TryOnSidePanel({ item, open, onClose }) {
  const panelRef = useRef(null)
  const garments = item?.garments || []

  // Escape key closes the panel
  useEffect(() => {
    if (!open) return
    function handleKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  // When the panel closes, blur any focused descendant (e.g. the close button)
  // so the wrapper's inert/aria-hidden state doesn't hide an element that
  // still owns focus — the browser warns and breaks a11y tooling otherwise.
  useEffect(() => {
    if (open) return
    if (panelRef.current?.contains(document.activeElement)) {
      document.activeElement.blur?.()
    }
  }, [open])

  // Outside click (on the scrim) closes the panel
  function handleScrimClick(e) {
    if (panelRef.current && !panelRef.current.contains(e.target)) {
      onClose()
    }
  }

  return (
    <div
      className={`tryon-history-panel-wrap${open ? ' open' : ''}`}
      onMouseDown={handleScrimClick}
      // When closed, inert prevents focus from landing on hidden descendants
      // AND removes them from the accessibility tree — the browser-recommended
      // replacement for aria-hidden on containers with focusable children.
      // React 18 doesn't treat `inert` as a boolean attr, so a string value is
      // required; the attribute must be absent (undefined) when open, since
      // even inert="false" would still make the subtree inert.
      inert={!open ? 'true' : undefined}
      aria-hidden={!open}
    >
      {/* Side handle / chevron toggle — explicit open/close control on desktop */}
      <button
        type="button"
        className="tryon-history-panel-toggle"
        onClick={onClose}
        aria-label="Close outfit breakdown panel"
        aria-expanded={open}
        tabIndex={open ? 0 : -1}
      >
        {open ? <ChevronRight size={18} strokeWidth={2.25} /> : <ChevronLeft size={18} strokeWidth={2.25} />}
      </button>

      <aside
        ref={panelRef}
        className="tryon-history-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Outfit breakdown"
        aria-hidden={!open}
      >
        <header className="tryon-history-panel-header">
          <div>
            <p className="eyebrow">Outfit breakdown</p>
            <h3 className="section-title">Shop the look</h3>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close outfit breakdown panel"
            tabIndex={open ? 0 : -1}
          >
            <X size={16} strokeWidth={2} />
          </button>
        </header>

        {/* Result preview */}
        {item?.result_image_url && (
          <div className="tryon-history-panel-result">
            <ItemImage
              src={item.result_image_url}
              alt="Try-on result"
              monogram="WM"
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          </div>
        )}

        {garments.length > 0 ? (
          <div className="tryon-history-garments" role="list" aria-label="Garments used">
            {garments.map((g, idx) => (
              <article key={`${g.wardrobe_item_id}-${idx}`} className="tryon-history-garment" role="listitem">
                <div className="tryon-history-garment-img">
                  <ItemImage
                    src={g.image_url}
                    alt={g.label || `Garment ${idx + 1}`}
                    monogram={(g.label || String(idx + 1)).slice(0, 2).toUpperCase()}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                </div>
                <div className="tryon-history-garment-info">
                  <span className="tryon-history-garment-label">{g.label || 'Garment'}</span>
                  <span className="text-xs">{formatDate(item?.created_at)}</span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="tryon-history-garments-empty">
            No garment details available for this try-on.
          </p>
        )}
      </aside>
    </div>
  )
}

// ── Chat session card — expands to show the message thread ──────────────────
function ChatSessionCard({ session, onToggle, expanded, loadingMessages, messages, error, onDelete }) {
  return (
    <div className={`chat-history-card${expanded ? ' expanded' : ''}`}>
      <div className="chat-history-card-row">
        <button
          type="button"
          className="chat-history-card-main"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={`chat-thread-${session.id}`}
        >
          <div className="chat-history-card-info">
            <span className="chat-history-card-date">{formatDate(session.started_at) || 'No date'}</span>
            <span className="chat-history-card-preview">
              {session.preview || 'No messages yet'}
            </span>
          </div>
          <span className="chat-history-card-meta">
            <span className="chat-history-card-count">
              <MessageCircle size={12} strokeWidth={2} aria-hidden="true" />
              {session.message_count} {session.message_count === 1 ? 'message' : 'messages'}
            </span>
            <ChevronRight
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className="chat-history-chevron"
            />
          </span>
        </button>
        <button
          type="button"
          className="chat-history-card-delete"
          onClick={() => onDelete(session.id)}
          aria-label={`Delete chat from ${formatDate(session.started_at) || session.id}`}
          title="Delete this chat"
        >
          <Trash2 size={14} strokeWidth={2} />
        </button>
      </div>

      {expanded && (
        <div className="chat-history-thread" id={`chat-thread-${session.id}`}>
          {loadingMessages ? (
            <div style={{ padding: 'var(--sp-md)', textAlign: 'center' }}>
              <span className="spinner spinner-camel" aria-label="Loading messages" />
            </div>
          ) : error ? (
            <p className="chat-history-thread-error">{error}</p>
          ) : messages.length === 0 ? (
            <p className="chat-history-thread-empty">No messages in this session.</p>
          ) : (
            <div className="chat-history-messages" role="list" aria-label="Conversation">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`chat-history-message${msg.sender === 'user' ? ' user' : ' assistant'}`}
                  role="listitem"
                >
                  <span className="chat-history-message-sender">
                    {msg.sender === 'user' ? 'You' : 'Stylist'}
                  </span>
                  <span className="chat-history-message-text">{msg.message}</span>
                  {/* Show outfit thumbnails for assistant messages that have them */}
                  {msg.outfit && msg.outfit.length > 0 && (
                    <div className="chat-history-message-outfit" role="list" aria-label="Recommended outfit">
                      {msg.outfit.map((g, idx) => (
                        <div key={`${g.wardrobe_item_id}-${idx}`} className="chat-history-outfit-thumb" role="listitem">
                          <ItemImage
                            src={g.image_url}
                            alt={g.label || `Garment ${idx + 1}`}
                            monogram={(g.label || String(idx + 1)).slice(0, 2).toUpperCase()}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function TryOnHistory() {
  const navigate = useNavigate()

  const [activeTab, setActiveTab] = useState('tryon')

  // Try-on history state
  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(null)

  // Chat history state
  const [sessions, setSessions] = useState([])
  const [chatTotal, setChatTotal] = useState(0)
  const [chatLoading, setChatLoading] = useState(false)
  const [chatLoadingMore, setChatLoadingMore] = useState(false)
  const [chatError, setChatError] = useState(null)
  const [expandedSessionId, setExpandedSessionId] = useState(null)
  const [threadMessages, setThreadMessages] = useState({})
  const [threadLoading, setThreadLoading] = useState({})
  const [threadError, setThreadError] = useState({})

  const [selectedItem, setSelectedItem] = useState(null)
  const [panelOpen, setPanelOpen] = useState(false)

  // Fetch the first page of try-on history on mount
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    getTryOnHistory({ limit: PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (cancelled) return
        setItems(res.items)
        setTotal(res.total)
      })
      .catch((err) => {
        if (cancelled) return
        console.error('getTryOnHistory failed:', err)
        setError(err.message || 'Could not load try-on history.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  // Load next page of try-on history (append)
  const loadMore = useCallback(async () => {
    if (loadingMore || items.length >= total) return
    setLoadingMore(true)
    setError(null)
    try {
      const res = await getTryOnHistory({ limit: PAGE_SIZE, offset: items.length })
      setItems((prev) => [...prev, ...res.items])
      setTotal(res.total)
    } catch (err) {
      console.error('loadMore failed:', err)
      setError(err.message || 'Could not load more try-ons.')
    } finally {
      setLoadingMore(false)
    }
  }, [loadingMore, items.length, total])

  const hasMore = items.length < total

  // Fetch chat sessions when the chat tab is first opened.
  // NOTE: `chatLoading` is intentionally NOT in the dependency array — calling
  // setChatLoading(true) here would re-trigger this effect, whose cleanup would
  // then set `cancelled = true` and cancel the very fetch it just started,
  // leaving the skeleton stuck forever. A ref guard prevents double-fetching
  // without the self-cancelling dependency.
  const chatFetchedRef = useRef(false)
  useEffect(() => {
    if (activeTab !== 'chat' || chatFetchedRef.current || sessions.length > 0) return
    chatFetchedRef.current = true
    let cancelled = false
    setChatLoading(true)
    setChatError(null)
    getChatSessions({ limit: PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (cancelled) return
        setSessions(res.items)
        setChatTotal(res.total)
      })
      .catch((err) => {
        if (cancelled) return
        console.error('getChatSessions failed:', err)
        setChatError(err.message || 'Could not load chat history.')
      })
      .finally(() => {
        if (!cancelled) setChatLoading(false)
      })
    return () => { cancelled = true }
  }, [activeTab, sessions.length])

  // Load next page of chat sessions (append)
  const loadMoreChat = useCallback(async () => {
    if (chatLoadingMore || sessions.length >= chatTotal) return
    setChatLoadingMore(true)
    setChatError(null)
    try {
      const res = await getChatSessions({ limit: PAGE_SIZE, offset: sessions.length })
      setSessions((prev) => [...prev, ...res.items])
      setChatTotal(res.total)
    } catch (err) {
      console.error('loadMoreChat failed:', err)
      setChatError(err.message || 'Could not load more chat sessions.')
    } finally {
      setChatLoadingMore(false)
    }
  }, [chatLoadingMore, sessions.length, chatTotal])

  const chatHasMore = sessions.length < chatTotal

  // Toggle a chat session's expanded thread, fetching messages on first open
  function handleToggleSession(sessionId) {
    if (expandedSessionId === sessionId) {
      setExpandedSessionId(null)
      return
    }
    setExpandedSessionId(sessionId)
    if (threadMessages[sessionId] === undefined && !threadLoading[sessionId]) {
      setThreadLoading((prev) => ({ ...prev, [sessionId]: true }))
      setThreadError((prev) => ({ ...prev, [sessionId]: null }))
      getChatSessionMessages(sessionId)
        .then((msgs) => setThreadMessages((prev) => ({ ...prev, [sessionId]: msgs })))
        .catch((err) => {
          console.error('getChatSessionMessages failed:', err)
          setThreadError((prev) => ({ ...prev, [sessionId]: err.message || 'Could not load messages.' }))
        })
        .finally(() => setThreadLoading((prev) => ({ ...prev, [sessionId]: false })))
    }
  }

  function handleCardClick(item) {
    // Select this item and open the panel (explicit user action).
    setSelectedItem(item)
    setPanelOpen(true)
  }

  function handleClosePanel() {
    setPanelOpen(false)
  }

  function handleTogglePanel() {
    // Opening via the toggle with no selection yet → show the most recent item.
    if (!panelOpen && !selectedItem && items.length > 0) {
      setSelectedItem(items[0])
    }
    setPanelOpen((open) => !open)
  }

  // Delete a try-on request from history (with confirmation)
  async function handleDeleteItem(itemId) {
    if (!window.confirm('Delete this try-on from your history?')) return
    try {
      await deleteTryonRequest(itemId)
      setItems((prev) => prev.filter((i) => i.id !== itemId))
      setTotal((prev) => Math.max(0, prev - 1))
      // If the deleted item was open in the panel, close it.
      if (selectedItem?.id === itemId) {
        setSelectedItem(null)
        setPanelOpen(false)
      }
    } catch (err) {
      console.error('deleteTryonRequest failed:', err)
      setError(err.message || 'Could not delete this try-on.')
    }
  }

  // Delete a chat session from history (with confirmation)
  async function handleDeleteSession(sessionId) {
    if (!window.confirm('Delete this chat session from your history?')) return
    try {
      await deleteChatSession(sessionId)
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      setChatTotal((prev) => Math.max(0, prev - 1))
      // Collapse the thread if it was expanded.
      if (expandedSessionId === sessionId) {
        setExpandedSessionId(null)
      }
      // Clean up cached thread state for this session.
      setThreadMessages((prev) => {
        const next = { ...prev }
        delete next[sessionId]
        return next
      })
      setThreadLoading((prev) => {
        const next = { ...prev }
        delete next[sessionId]
        return next
      })
      setThreadError((prev) => {
        const next = { ...prev }
        delete next[sessionId]
        return next
      })
    } catch (err) {
      console.error('deleteChatSession failed:', err)
      setChatError(err.message || 'Could not delete this chat session.')
    }
  }

  return (
    <div className="tryon-history-screen" id="tryon-history-screen">
      {/* Header */}
      <div className="section-header">
        <div>
          <p className="eyebrow">Past results</p>
          <h2 className="section-title">Your Outfits</h2>
        </div>
        <button
          type="button"
          className="btn-secondary"
          id="tryon-history-back"
          onClick={() => navigate('/try-on')}
          style={{ padding: '6px 14px', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <ArrowLeft size={14} strokeWidth={2} />
          Back
        </button>
      </div>

      {/* Tab bar — Try-On History / Chat History */}
      <div className="history-tabs" role="tablist" aria-label="History sections">
        <button
          type="button"
          role="tab"
          id="tab-tryon"
          aria-selected={activeTab === 'tryon'}
          className={`history-tab${activeTab === 'tryon' ? ' active' : ''}`}
          onClick={() => setActiveTab('tryon')}
        >
          <History size={14} strokeWidth={2} aria-hidden="true" />
          Try-On History
        </button>
        <button
          type="button"
          role="tab"
          id="tab-chat"
          aria-selected={activeTab === 'chat'}
          className={`history-tab${activeTab === 'chat' ? ' active' : ''}`}
          onClick={() => setActiveTab('chat')}
        >
          <MessageCircle size={14} strokeWidth={2} aria-hidden="true" />
          Chat History
        </button>
      </div>

      {activeTab === 'tryon' ? (
        <>
          {/* Explicit "open breakdown panel" toggle in the header */}
          {items.length > 0 && (
            <div style={{ padding: 'var(--sp-sm) var(--sp-md) 0', display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                id="tryon-history-panel-toggle-btn"
                className="chip"
                onClick={handleTogglePanel}
                aria-expanded={panelOpen}
                aria-controls="tryon-history-panel"
              >
                {panelOpen ? 'Hide outfit breakdown' : 'Show outfit breakdown'}
                {panelOpen ? <ChevronRight size={14} strokeWidth={2} /> : <ChevronLeft size={14} strokeWidth={2} />}
              </button>
            </div>
          )}

          {/* Error banner */}
          {error && (
            <div style={{ margin: 'var(--sp-sm) var(--sp-md) 0', color: 'var(--ink)', fontSize: 13, background: 'var(--blush)', padding: '8px 12px', borderRadius: 8 }}>
              {error}
            </div>
          )}

          {/* Grid */}
          <div className="tryon-history-grid">
            {loading ? (
              <HistorySkeleton />
            ) : items.length === 0 ? (
              <HistoryEmpty />
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className="tryon-history-card"
                  id={`tryon-history-card-${item.id}`}
                >
                  <button
                    type="button"
                    className="tryon-history-card-main"
                    onClick={() => handleCardClick(item)}
                    aria-label={`Open outfit breakdown from ${formatDate(item.created_at) || item.id}`}
                    aria-haspopup="dialog"
                  >
                    <span className="tryon-history-thumb">
                      <ItemImage
                        src={item.result_image_url}
                        alt="Try-on result"
                        monogram="WM"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                      {item.status === 'failed' && (
                        <span className="tile-badge" style={{ background: 'var(--blush)' }}>
                          Failed
                        </span>
                      )}
                    </span>
                    <span className="tryon-history-card-meta">
                      <span className="tryon-history-card-date">{formatDate(item.created_at) || 'No date'}</span>
                      <span className="tryon-history-card-count">
                        <Sparkles size={12} strokeWidth={2} aria-hidden="true" />
                        {item.garments?.length || 0} {item.garments?.length === 1 ? 'piece' : 'pieces'}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tryon-history-card-delete"
                    onClick={() => handleDeleteItem(item.id)}
                    aria-label={`Delete try-on from ${formatDate(item.created_at) || item.id}`}
                    title="Delete this try-on"
                  >
                    <Trash2 size={14} strokeWidth={2} />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Load more */}
          {!loading && hasMore && (
            <div style={{ padding: 'var(--sp-md)', textAlign: 'center' }}>
              <button type="button" className="btn-secondary" onClick={loadMore} disabled={loadingMore} style={{ display: 'inline-flex' }}>
                {loadingMore ? <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} /> : 'Load more'}
              </button>
            </div>
          )}

          {/* Slide-in side panel */}
          <TryOnSidePanel
            item={selectedItem}
            open={panelOpen}
            onClose={handleClosePanel}
          />
        </>
      ) : (
        <>
          {/* Chat history error banner */}
          {chatError && (
            <div style={{ margin: 'var(--sp-sm) var(--sp-md) 0', color: 'var(--ink)', fontSize: 13, background: 'var(--blush)', padding: '8px 12px', borderRadius: 8 }}>
              {chatError}
            </div>
          )}

          {/* Chat sessions list */}
          <div className="chat-history-list">
            {chatLoading ? (
              <ChatSkeleton />
            ) : sessions.length === 0 ? (
              <ChatEmpty />
            ) : (
              sessions.map((session) => (
                <ChatSessionCard
                  key={session.id}
                  session={session}
                  expanded={expandedSessionId === session.id}
                  onToggle={() => handleToggleSession(session.id)}
                  loadingMessages={Boolean(threadLoading[session.id])}
                  messages={threadMessages[session.id] || []}
                  error={threadError[session.id]}
                  onDelete={handleDeleteSession}
                />
              ))
            )}
          </div>

          {/* Load more */}
          {!chatLoading && chatHasMore && (
            <div style={{ padding: 'var(--sp-md)', textAlign: 'center' }}>
              <button type="button" className="btn-secondary" onClick={loadMoreChat} disabled={chatLoadingMore} style={{ display: 'inline-flex' }}>
                {chatLoadingMore ? <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} /> : 'Load more'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}