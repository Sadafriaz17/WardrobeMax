/**
 * ChatScreen.jsx — Stylist screen
 *
 * Chat interface for occasion-based outfit recommendations, backed by the
 * real POST /api/chat/recommend endpoint.
 * Flow:
 *   1. Mount → load wardrobe items (getWardrobe) for ID resolution
 *   2. Empty state: intro card + example occasion pills
 *   3. User types / taps example → push user message → getRecommendation(occasion, userId)
 *   4. Bot reply: reasoning text + outfit thumbnail row (resolved from wardrobe)
 *   5. "✨ Visualize on me" → navigate('/try-on', { state: { garmentItemIds, garmentUrls } })
 *
 * Chat history:
 *   • A "History" button opens a panel listing past chat sessions
 *     (getChatSessions). Clicking a session loads its full message thread
 *     (getChatSessionMessages) into the conversation and reuses that session
 *     for any further messages. A "New chat" button starts a fresh session.
 *   • Each conversation is persisted to chat_sessions/chat_messages via the
 *     backend (startChatSession on mount, logging inside /api/chat/recommend,
 *     endChatSession on unmount).
 */

import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageCircle, Send, Sparkles, History, Plus, X } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import {
  getWardrobe, getRecommendation, startChatSession, endChatSession,
  getChatSessions, getChatSessionMessages,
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

// ── Bot message from history — text only (no outfit strip) ───────────────────
function BotTextMessage({ text }) {
  return (
    <div className="bubble-wrapper">
      <div className="bot-avatar" aria-hidden="true">W</div>
      <div className="bubble bubble-bot">
        <p className="bot-reasoning">{text}</p>
      </div>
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

  // Chat history panel state
  const [showHistory, setShowHistory] = useState(false)
  const [historySessions, setHistorySessions] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(null)

  // Pre-load wardrobe for ID resolution in bot replies
  useEffect(() => {
    if (!user) return
    getWardrobe().then(setWardrobeItems).catch(console.error)
  }, [user])

  // Open a chat session on mount so the conversation is persisted to history.
  // The session id is reused for every message in this conversation, and the
  // session is marked ended when the user leaves the screen.
  useEffect(() => {
    if (!user) return
    let cancelled = false
    startChatSession()
      .then((sess) => { if (!cancelled) setSessionId(sess.id) })
      .catch((err) => console.error('startChatSession failed:', err))
    return () => { cancelled = true }
  }, [user])

  // Mark the session ended when the user navigates away.
  useEffect(() => {
    return () => {
      if (sessionId) endChatSession(sessionId).catch(() => {})
    }
  }, [sessionId])

  // Scroll to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  function handleVisualize(outfitItems) {
    navigate('/try-on', {
      state: {
        garmentItemIds: outfitItems.map((i) => i.id),
        garmentUrls: outfitItems.map((i) => i.image_url),
      },
    })
  }

  // Load the list of past chat sessions into the history panel
  async function openHistory() {
    setShowHistory(true)
    if (historySessions.length > 0 || historyLoading) return
    setHistoryLoading(true)
    setHistoryError(null)
    try {
      const res = await getChatSessions({ limit: 50, offset: 0 })
      setHistorySessions(res.items)
    } catch (err) {
      console.error('getChatSessions failed:', err)
      setHistoryError(err.message || 'Could not load chat history.')
    } finally {
      setHistoryLoading(false)
    }
  }

  // Load a past session's messages into the conversation and reuse its session
  async function loadSession(sessId) {
    setShowHistory(false)
    setLoading(true)
    try {
      const msgs = await getChatSessionMessages(sessId)
      // Convert stored messages to the local render format. Bot messages from
      // history are text-only (the reasoning), so they render without the
      // outfit strip.
      const converted = msgs.map((m, idx) =>
        m.sender === 'user'
          ? { id: m.id, role: 'user', text: m.message }
          : { id: m.id, role: 'bot', text: m.message }
      )
      setMessages(converted)
      setSessionId(sessId)
    } catch (err) {
      console.error('getChatSessionMessages failed:', err)
      setMessages([])
      setSessionId(null)
    } finally {
      setLoading(false)
    }
  }

  // Start a brand-new conversation (fresh session, clear the view)
  async function startNewChat() {
    if (sessionId) endChatSession(sessionId).catch(() => {})
    setShowHistory(false)
    setMessages([])
    setSessionId(null)
    try {
      const sess = await startChatSession()
      setSessionId(sess.id)
    } catch (err) {
      console.error('startChatSession failed:', err)
    }
  }

  async function sendMessage(text) {
    const trimmed = text.trim()
    if (!trimmed || loading || !user) return

    // Push user message
    const userMsg = { id: Date.now(), role: 'user', text: trimmed }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    try {
      const reply = await getRecommendation(trimmed, { sessionId })
      const botMsg = { id: Date.now() + 1, role: 'bot', reply }
      setMessages((prev) => [...prev, botMsg])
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
      {/* ── Chat header — history + new chat ───────────────────────────── */}
      <div className="chat-header">
        <button
          type="button"
          className="chat-header-btn"
          id="chat-history-btn"
          onClick={openHistory}
          aria-label="View chat history"
        >
          <History size={16} strokeWidth={2} aria-hidden="true" />
          History
        </button>
        <button
          type="button"
          className="chat-header-btn"
          id="chat-new-btn"
          onClick={startNewChat}
          aria-label="Start a new chat"
        >
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          New chat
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
          ) : msg.reply ? (
            <BotMessage
              key={msg.id}
              reply={msg.reply}
              wardrobeItems={wardrobeItems}
              onVisualize={handleVisualize}
            />
          ) : (
            <BotTextMessage key={msg.id} text={msg.text} />
          )
        )}

        {loading && <TypingIndicator />}
        <div ref={messagesEndRef} />
      </div>

      {/* ── History panel overlay ─────────────────────────────────────── */}
      {showHistory && (
        <div className="chat-history-overlay" role="dialog" aria-modal="true" aria-label="Chat history">
          <div className="chat-history-overlay-header">
            <h3 className="section-title" style={{ fontSize: 18 }}>Chat History</h3>
            <button
              type="button"
              className="modal-close"
              onClick={() => setShowHistory(false)}
              aria-label="Close chat history"
            >
              <X size={16} strokeWidth={2} />
            </button>
          </div>

          {historyError && (
            <div style={{ margin: 'var(--sp-sm) 0', color: 'var(--ink)', fontSize: 13, background: 'var(--blush)', padding: '8px 12px', borderRadius: 8 }}>
              {historyError}
            </div>
          )}

          {historyLoading ? (
            <div style={{ padding: 'var(--sp-lg)', textAlign: 'center' }}>
              <span className="spinner spinner-camel" aria-label="Loading history" />
            </div>
          ) : historySessions.length === 0 ? (
            <div className="chat-history-overlay-empty">
              <MessageCircle size={28} strokeWidth={1.2} color="var(--ink-3)" aria-hidden="true" />
              <p>No chat history yet. Ask the stylist for an outfit recommendation and it'll show up here.</p>
            </div>
          ) : (
            <div className="chat-history-overlay-list">
              {historySessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  className="chat-history-overlay-item"
                  onClick={() => loadSession(session.id)}
                  aria-label={`Open conversation from ${formatDate(session.started_at) || 'unknown date'}`}
                >
                  <span className="chat-history-overlay-item-date">
                    {formatDate(session.started_at) || 'No date'}
                  </span>
                  <span className="chat-history-overlay-item-preview">
                    {session.preview || 'No messages yet'}
                  </span>
                  <span className="chat-history-overlay-item-count">
                    {session.message_count} {session.message_count === 1 ? 'message' : 'messages'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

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