/**
 * ChatScreen.jsx — Stylist screen
 *
 * Chat interface for occasion-based outfit recommendations, backed by the
 * real POST /api/chat/recommend endpoint.
 * Flow:
 *   1. Mount → load wardrobe items (getWardrobe) for ID resolution
 *   2. Empty state: intro card + example occasion pills
 *   3. User types / taps example → push user message → getRecommendation(occasion, sessionId)
 *   4. Bot reply: reasoning text + outfit thumbnail row (resolved from wardrobe)
 *   5. "✨ Visualize on me" → navigate('/try-on', { state: { garmentItemIds, garmentUrls } })
 *
 * Chat history: the first message of a fresh conversation lazily creates a
 * chat session (POST /api/chat/session); every message after that is logged
 * (POST /api/chat/message) so it can be reloaded later. The History panel
 * (slide-in, same visual pattern as TryOnHistory's side panel) lists past
 * sessions via GET /api/chat/sessions, loads one's full transcript via
 * GET /api/chat/session/{id} on click, and deletes via DELETE .../session/{id}.
 */

import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageCircle, Send, Sparkles, History, X, Plus, Trash2 } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import {
  getWardrobe, getRecommendation,
  createChatSession, postChatMessage, getChatSessions, getChatSession, deleteChatSession,
} from '../services/api.js'
import { useAuth } from '../context/AuthContext.jsx'

// ── Example occasion pills shown in intro state ───────────────────────────────
const EXAMPLE_OCCASIONS = [
  'Job interview',
  'Date night',
  'Weekend hike',
  'Board meeting',
  'Casual brunch',
]

// ── Typing indicator bubble ───────────────────────────────────────────────────
function TypingIndicator() {
  return (
    <div className="bubble-wrapper" aria-live="polite" aria-label="Stylist is thinking">
      <div className="bot-avatar" aria-hidden="true">W</div>
      <div className="bubble bubble-bot" style={{ padding: '12px 16px' }}>
        <div style={{ display: 'flex', gap: 5, alignItems: 'center', height: 16 }}>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--camel)',
                display: 'inline-block',
                animation: `typing-dot 1.2s ${i * 0.2}s ease-in-out infinite`,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Bot message — reasoning + outfit strip ────────────────────────────────────
function BotMessage({ reply, wardrobeItems, onVisualize }) {
  // Resolve outfit item IDs to actual wardrobe objects
  const { outfit, reasoning } = reply
  const outfitItems = Object.values(outfit)
    .filter(Boolean)
    .map((id) => wardrobeItems.find((w) => w.id === id))
    .filter(Boolean)

  return (
    <div className="bubble-wrapper">
      <div className="bot-avatar" aria-hidden="true">W</div>
      <div className="bubble bubble-bot">
        <p className="bot-reasoning">{reasoning}</p>

        {outfitItems.length > 0 && (
          <div className="outfit-row" role="list" aria-label="Recommended outfit">
            {outfitItems.map((item) => (
              <div key={item.id} className="outfit-thumb" role="listitem">
                <ItemImage
                  src={item.image_url}
                  alt={`${item.color} ${item.type}`}
                  monogram={item.type.slice(0, 2).toUpperCase()}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </div>
            ))}
          </div>
        )}

        {outfitItems.length > 0 && (
          <button
            className="visualize-btn"
            onClick={() => onVisualize(outfitItems)}
            id="visualize-btn"
            aria-label="Visualize this outfit on your own photo"
          >
            <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
            Visualize on me
          </button>
        )}
      </div>
    </div>
  )
}

// ── Format helper ─────────────────────────────────────────────────────────────
function formatDate(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

// ── History panel — past chat sessions ────────────────────────────────────────
function ChatHistoryPanel({ open, onClose, items, loading, error, onSelect, onDelete, onNewChat }) {
  const panelRef = useRef(null)

  useEffect(() => {
    if (!open) return
    function handleKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  function handleScrimClick(e) {
    if (panelRef.current && !panelRef.current.contains(e.target)) onClose()
  }

  return (
    <div
      className={`chat-history-panel-wrap${open ? ' open' : ''}`}
      onMouseDown={handleScrimClick}
      aria-hidden={!open}
    >
      <aside
        ref={panelRef}
        className="chat-history-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Chat history"
        aria-hidden={!open}
      >
        <header className="tryon-history-panel-header">
          <div>
            <p className="eyebrow">Past conversations</p>
            <h3 className="section-title">Chat History</h3>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close chat history panel"
            tabIndex={open ? 0 : -1}
          >
            <X size={16} strokeWidth={2} />
          </button>
        </header>

        <button
          type="button"
          className="chip"
          id="chat-history-new-chat"
          onClick={onNewChat}
          style={{ marginBottom: 'var(--sp-md)', display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Plus size={14} strokeWidth={2.25} aria-hidden="true" />
          New chat
        </button>

        {error && (
          <p style={{ fontSize: 13, color: 'var(--ink)', background: 'var(--blush)', padding: '8px 12px', borderRadius: 8, marginBottom: 'var(--sp-sm)' }}>
            {error}
          </p>
        )}

        {loading ? (
          <div className="chat-history-list">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 58, borderRadius: 'var(--r-card)' }} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="tryon-history-garments-empty">No past conversations yet — ask your stylist something!</p>
        ) : (
          <div className="chat-history-list" role="list" aria-label="Past chat sessions">
            {items.map((s) => (
              <div key={s.id} className="chat-history-item" role="listitem">
                <button
                  type="button"
                  className="chat-history-item-btn"
                  onClick={() => onSelect(s.id)}
                  aria-label={`Open chat from ${formatDate(s.started_at)}`}
                >
                  <span className="chat-history-item-preview">{s.preview || 'New conversation'}</span>
                  <span className="text-xs">{formatDate(s.started_at)} · {s.message_count} {s.message_count === 1 ? 'message' : 'messages'}</span>
                </button>
                <button
                  type="button"
                  className="chat-history-item-delete"
                  onClick={() => onDelete(s.id)}
                  aria-label={`Delete chat from ${formatDate(s.started_at)}`}
                >
                  <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  )
}

// ── Intro (empty) state ───────────────────────────────────────────────────────
function IntroState({ onOccasion }) {
  return (
    <div className="chat-intro">
      <div className="chat-intro-icon" aria-hidden="true">
        <MessageCircle size={28} strokeWidth={1.5} />
      </div>
      <h2>Your AI Stylist</h2>
      <p>
        Tell me the occasion and I'll pick the perfect outfit<br />
        from your actual wardrobe.
      </p>

      {/* Example occasion pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
        {EXAMPLE_OCCASIONS.map((occasion) => (
          <button
            key={occasion}
            id={`occasion-pill-${occasion.replace(/\s+/g, '-').toLowerCase()}`}
            className="chip"
            onClick={() => onOccasion(occasion)}
            aria-label={`Try occasion: ${occasion}`}
          >
            {occasion}
          </button>
        ))}
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
export default function ChatScreen() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const messagesEndRef = useRef(null)
  const inputRef = useRef(null)

  const [wardrobeItems, setWardrobeItems] = useState([])
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [sessionId, setSessionId] = useState(null)

  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyItems, setHistoryItems] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(null)

  // Pre-load wardrobe for ID resolution in bot replies
  useEffect(() => {
    if (!user) return
    getWardrobe().then(setWardrobeItems).catch(console.error)
  }, [user])

  // Scroll to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  async function openHistory() {
    setHistoryOpen(true)
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const res = await getChatSessions({ limit: 30 })
      setHistoryItems(res.items)
    } catch (err) {
      console.error('getChatSessions failed:', err)
      setHistoryError(err.message || 'Could not load chat history.')
    } finally {
      setHistoryLoading(false)
    }
  }

  function closeHistory() {
    setHistoryOpen(false)
  }

  function startNewChat() {
    setSessionId(null)
    setMessages([])
    setHistoryOpen(false)
  }

  /** Rebuild an assistant message's `reply` shape from its logged JSON text
   *  (falls back to a plain-text reasoning bubble if it isn't parseable JSON). */
  function parseAssistantMessage(raw) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && parsed.outfit) return parsed
    } catch {
      /* not JSON -- fall through to plain-text fallback */
    }
    return { occasion: '', outfit: {}, reasoning: raw }
  }

  async function selectSession(id) {
    try {
      const full = await getChatSession(id)
      const rebuilt = full.messages.map((m) => (
        m.sender === 'user'
          ? { id: m.id, role: 'user', text: m.message }
          : { id: m.id, role: 'bot', reply: parseAssistantMessage(m.message) }
      ))
      setMessages(rebuilt)
      setSessionId(full.id)
      setHistoryOpen(false)
    } catch (err) {
      console.error('getChatSession failed:', err)
    }
  }

  async function removeSession(id) {
    try {
      await deleteChatSession(id)
      setHistoryItems((prev) => prev.filter((s) => s.id !== id))
      if (id === sessionId) startNewChat()
    } catch (err) {
      console.error('deleteChatSession failed:', err)
    }
  }

  function handleVisualize(outfitItems) {
    navigate('/try-on', {
      state: {
        garmentItemIds: outfitItems.map((i) => i.id),
        garmentUrls: outfitItems.map((i) => i.image_url),
      },
    })
  }

  async function sendMessage(text) {
    const trimmed = text.trim()
    if (!trimmed || loading || !user) return

    // Push user message
    const userMsg = { id: Date.now(), role: 'user', text: trimmed }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    // Lazily start a session on the first message of a fresh conversation --
    // best-effort: a failure here shouldn't block getting a recommendation.
    let sid = sessionId
    if (!sid) {
      try {
        const session = await createChatSession()
        sid = session.id
        setSessionId(sid)
      } catch (err) {
        console.error('createChatSession failed:', err)
      }
    }
    if (sid) {
      postChatMessage(sid, 'user', trimmed).catch((err) => console.error('postChatMessage (user) failed:', err))
    }

    try {
      const reply = await getRecommendation(trimmed, sid ?? undefined)
      const botMsg = { id: Date.now() + 1, role: 'bot', reply }
      setMessages((prev) => [...prev, botMsg])
      if (sid) {
        postChatMessage(sid, 'assistant', JSON.stringify(reply)).catch((err) => console.error('postChatMessage (assistant) failed:', err))
      }
    } catch (err) {
      console.error('getRecommendation failed:', err)
      const errMsg = {
        id: Date.now() + 1,
        role: 'bot',
        reply: {
          occasion: trimmed,
          outfit: { top: null, bottom: null, shoes: null, accessory: null },
          reasoning: "Sorry, I couldn't generate a recommendation right now. Please try again.",
        },
      }
      setMessages((prev) => [...prev, errMsg])
    } finally {
      setLoading(false)
    }
  }

  function handleSubmit(e) {
    e.preventDefault()
    sendMessage(input)
  }

  const hasMessages = messages.length > 0

  return (
    <div className="chat-screen" id="stylist-screen">
      {/* ── Header — history + new chat ──────────────────────────────── */}
      <div className="chat-screen-header">
        {hasMessages && (
          <button
            type="button"
            className="chip"
            id="chat-new-btn"
            onClick={startNewChat}
            aria-label="Start a new chat"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Plus size={14} strokeWidth={2.25} aria-hidden="true" />
            New chat
          </button>
        )}
        <button
          type="button"
          className="chip"
          id="chat-history-btn"
          onClick={openHistory}
          aria-label="View chat history"
          aria-haspopup="dialog"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}
        >
          <History size={14} strokeWidth={2.25} aria-hidden="true" />
          History
        </button>
      </div>

      {/* ── Message area ──────────────────────────────────────────────── */}
      <div
        className="messages-list"
        role="log"
        aria-live="polite"
        aria-label="Conversation"
      >
        {!hasMessages && (
          <IntroState onOccasion={(occ) => sendMessage(occ)} />
        )}

        {messages.map((msg) =>
          msg.role === 'user' ? (
            <div key={msg.id} className="bubble-wrapper user">
              <div className="bubble bubble-user">{msg.text}</div>
            </div>
          ) : (
            <BotMessage
              key={msg.id}
              reply={msg.reply}
              wardrobeItems={wardrobeItems}
              onVisualize={handleVisualize}
            />
          )
        )}

        {loading && <TypingIndicator />}
        <div ref={messagesEndRef} />
      </div>

      {/* ── Input bar ─────────────────────────────────────────────────── */}
      <form
        className="chat-input-bar"
        onSubmit={handleSubmit}
        role="search"
        aria-label="Ask your stylist"
      >
        <label htmlFor="chat-input" className="sr-only">
          Describe an occasion
        </label>
        <input
          id="chat-input"
          ref={inputRef}
          className="chat-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="e.g. job interview, date night, gym…"
          disabled={loading}
          autoComplete="off"
          maxLength={200}
        />
        <button
          type="submit"
          className="chat-send-btn"
          disabled={!input.trim() || loading}
          aria-label="Send message"
          id="chat-send-btn"
        >
          {loading
            ? <span className="spinner" aria-hidden="true" style={{ width: 16, height: 16, borderWidth: 2 }} />
            : <Send size={16} strokeWidth={2} aria-hidden="true" />
          }
        </button>
      </form>

      {/* History side panel */}
      <ChatHistoryPanel
        open={historyOpen}
        onClose={closeHistory}
        items={historyItems}
        loading={historyLoading}
        error={historyError}
        onSelect={selectSession}
        onDelete={removeSession}
        onNewChat={startNewChat}
      />

      {/* Typing dot animation keyframes (injected once) */}
      <style>{`
        @keyframes typing-dot {
          0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
          30%            { transform: translateY(-5px); opacity: 1; }
        }
      `}</style>
    </div>
  )
}