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
 */

import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageCircle, Send, Sparkles } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import { getWardrobe, getRecommendation } from '../services/api.js'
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

  // Pre-load wardrobe for ID resolution in bot replies
  useEffect(() => {
    if (!user) return
    getWardrobe(user.user_id).then(setWardrobeItems).catch(console.error)
  }, [user])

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

  async function sendMessage(text) {
    const trimmed = text.trim()
    if (!trimmed || loading || !user) return

    // Push user message
    const userMsg = { id: Date.now(), role: 'user', text: trimmed }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    try {
      const reply = await getRecommendation(trimmed, user.user_id)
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