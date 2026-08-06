/**
 * ChatScreen.jsx — Stylist screen
 *
 * Chat interface for occasion-based outfit recommendations, backed by the
 * real POST /api/chat/recommend/stream endpoint (SSE streaming).
 *
 * Flow:
 *   1. Mount → load wardrobe items (getWardrobe) for ID resolution
 *   2. Empty state: intro card + example occasion pills
 *   3. User types / taps example → push user message → getRecommendationStream()
 *   4. Bot reply streams in word-by-word (ChatGPT-style), then the outfit
 *      thumbnails appear once the LLM finishes.
 *   5. "✨ Visualize on me" → navigate('/try-on', { state: { garmentItemIds, garmentUrls } })
 *   6. "🔄 Regenerate" → requests a genuinely different outfit (server-side
 *      duplicate guard ensures it's not a repeat).
 *   7. Color palette picker → the user can choose a palette derived from
 *      their actual wardrobe; the chosen palette becomes a hard constraint
 *      on every subsequent outfit (including regenerations) until changed.
 *
 * Conversation memory:
 *   • In-memory state tracks conversationHistory (user + assistant turns)
 *     and previouslyRecommendedOutfits (structured outfit dicts) so the LLM
 *     can maintain context, avoid duplicates, and generate genuinely different
 *     outfits when the user asks for alternatives.
 *   • The backend also persists per-session state (preferences, outfit
 *     history, palette) on the chat_sessions row, so reloading a session
 *     restores full context.
 *   • Alternative-request detection: phrases like "another option", "I don't
 *     like this", "something different" are recognized so the original
 *     occasion is preserved and the LLM is explicitly told to generate a
 *     different combination.
 *
 * Chat history:
 *   • A "History" button opens a panel listing past chat sessions
 *     (getChatSessions). Clicking a session loads its full message thread
 *     (getChatSessionMessages) into the conversation and reuses that session
 *     for any further messages. A "New chat" button starts a fresh session.
 *   • Each conversation is persisted to chat_sessions/chat_messages via the
 *     backend -- but the session itself is created LAZILY, on the backend,
 *     the moment the user takes a real first action (palette pick/clear, or
 *     sending their first message), not eagerly on mount. Creating it on
 *     mount was tried and reverted: it persisted a blank chat_sessions row
 *     every time this screen was merely visited, flooding chat history with
 *     empty entries. endChatSession still runs on unmount to mark whatever
 *     session (if any) got created as ended.
 */

import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageCircle, Send, Sparkles, History, Plus, X, RefreshCw, Palette, Trash2 } from 'lucide-react'
import ItemImage from './ItemImage.jsx'
import {
  getWardrobe, getRecommendationStream, endChatSession,
  getChatSessions, getChatSessionMessages, deleteChatSession,
  getColorPalettes, selectColorPalette, clearColorPalette,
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

// ── Phrases that signal the user wants an alternative outfit ──────────────────
const ALTERNATIVE_PATTERNS = [
  /another\s+outfit/i,
  /another\s+option/i,
  /another\s+recommendation/i,
  /another\s+combination/i,
  /different\s+outfit/i,
  /different\s+option/i,
  /different\s+combination/i,
  /something\s+different/i,
  /i\s+don'?t\s+like\s+this/i,
  /i\s+don'?t\s+like\s+it/i,
  /not\s+this\s+one/i,
  /try\s+again/i,
  /try\s+something\s+else/i,
  /give\s+me\s+something\s+different/i,
  /show\s+me\s+another/i,
  /one\s+more/i,
  /regenerate/i,
  /redo/i,
]

// ── Color words for detecting an explicit color preference in a message ──────
const COLOR_WORDS = [
  'black', 'white', 'off-white', 'cream', 'beige', 'tan', 'camel', 'sand',
  'charcoal', 'gray', 'grey', 'silver', 'navy', 'blue', 'denim', 'baby blue',
  'teal', 'cyan', 'brown', 'olive', 'green', 'forest', 'sage', 'emerald',
  'mint', 'red', 'maroon', 'burgundy', 'coral', 'orange', 'rust', 'pink',
  'rose', 'purple', 'lavender', 'yellow', 'mustard', 'gold', 'peach',
]

/**
 * Detect whether the user's message is a request for an alternative outfit.
 * Returns true if the message matches any of the alternative patterns.
 */
function isAlternativeRequest(text) {
  return ALTERNATIVE_PATTERNS.some((pattern) => pattern.test(text))
}

/**
 * Extract the original occasion from the conversation history.
 * Looks for the first user message that isn't an alternative request.
 */
function extractOriginalOccasion(conversationHistory) {
  if (!conversationHistory || conversationHistory.length === 0) return null
  for (const msg of conversationHistory) {
    if (msg.role === 'user' && !isAlternativeRequest(msg.content)) {
      return msg.content
    }
  }
  return null
}

/**
 * Detect an explicit color preference in the user's message ("in blue",
 * "something black"). Returns the color word or null.
 */
function extractColorPreference(text) {
  if (!text) return null
  const lower = text.toLowerCase()
  for (const color of COLOR_WORDS) {
    // Match as a standalone word (not substring) so "blueprint" isn't caught.
    const re = new RegExp(`\\b${color.replace(/-/g, '\\-')}\\b`, 'i')
    if (re.test(lower)) return color
  }
  return null
}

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

// ── Bot message — streaming reasoning + outfit strip + regenerate ────────────
function BotMessage({ reply, wardrobeItems, onVisualize, onRegenerate, streaming, canRegenerate }) {
  const { outfit, reasoning } = reply
  const outfitItems = Object.values(outfit)
    .filter(Boolean)
    .map((id) => wardrobeItems.find((w) => w.id === id))
    .filter(Boolean)

  return (
    <div className="bubble-wrapper">
      <div className="bot-avatar" aria-hidden="true">W</div>
      <div className="bubble bubble-bot">
        <p className={`bot-reasoning${streaming ? ' streaming' : ''}`}>{reasoning}</p>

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
          <div className="bot-actions">
            <button
              className="visualize-btn"
              onClick={() => onVisualize(outfitItems)}
              id="visualize-btn"
              aria-label="Visualize this outfit on your own photo"
            >
              <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
              Visualize on me
            </button>
            {canRegenerate && !streaming && (
              <button
                className="regenerate-btn"
                onClick={onRegenerate}
                id="regenerate-btn"
                aria-label="Show me a different outfit"
                title="Show me a different outfit"
              >
                <RefreshCw size={13} strokeWidth={2} aria-hidden="true" />
                Regenerate
              </button>
            )}
          </div>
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

// ── Color palette picker (selectable swatch chips) ───────────────────────────
function PalettePicker({ palettes, onSelect, onSkip, selectedPaletteId, loading }) {
  if (loading) {
    return (
      <div className="palette-picker" aria-live="polite">
        <div className="palette-picker-title">Analyzing your wardrobe colors…</div>
        <div style={{ padding: 'var(--sp-sm) 0', textAlign: 'center' }}>
          <span className="spinner spinner-camel" aria-label="Loading palettes" />
        </div>
      </div>
    )
  }

  if (!palettes || palettes.length === 0) {
    return (
      <div className="palette-picker" aria-live="polite">
        <div className="palette-picker-title">No color palettes found in your wardrobe yet.</div>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: '4px 0 8px' }}>
          Add a few items with colors and I can suggest palettes.
        </p>
        <button className="chip" onClick={onSkip} aria-label="Skip palette selection">
          Skip for now
        </button>
      </div>
    )
  }

  return (
    <div className="palette-picker" aria-live="polite">
      <div className="palette-picker-title">
        <Palette size={14} strokeWidth={2} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 4 }} />
        Pick a color palette from your wardrobe
      </div>
      <div className="palette-chips" role="group" aria-label="Color palettes">
        {palettes.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`palette-chip${selectedPaletteId === p.id ? ' selected' : ''}`}
            onClick={() => onSelect(p)}
            aria-label={`Select ${p.name} palette`}
            aria-pressed={selectedPaletteId === p.id}
          >
            <span className="palette-swatches" aria-hidden="true">
              {p.colors.map((hex, i) => (
                <span
                  key={i}
                  className="palette-swatch"
                  style={{ background: hex }}
                  title={p.color_names?.[i] || hex}
                />
              ))}
            </span>
            <span className="palette-chip-name">{p.name}</span>
          </button>
        ))}
      </div>
      <button className="chip" onClick={onSkip} aria-label="Skip palette selection">
        Skip for now
      </button>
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

  // Conversation memory — passed to the LLM so it can maintain context,
  // avoid duplicates, and generate different outfits on request.
  const [conversationHistory, setConversationHistory] = useState([])
  const [previouslyRecommendedOutfits, setPreviouslyRecommendedOutfits] = useState([])

  // Streaming state — the bot message currently being streamed.
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [streamingOutfit, setStreamingOutfit] = useState(null)

  // Color palette state (§5)
  const [palettes, setPalettes] = useState([])
  const [paletteLoading, setPaletteLoading] = useState(false)
  const [showPalettePicker, setShowPalettePicker] = useState(false)
  const [selectedPalette, setSelectedPalette] = useState(null) // {id, name, colors, color_names}
  // Holds the occasion text while the palette picker is shown, so the actual
  // streaming call happens only after the user picks/skips a palette.
  const [pendingOccasion, setPendingOccasion] = useState(null)
  const [pendingIsRegenerate, setPendingIsRegenerate] = useState(false)
  const [pendingColorPreference, setPendingColorPreference] = useState(null)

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

  // Sessions are created lazily, on the backend, the moment the user takes a
  // real first action (selecting/clearing a palette, or sending their first
  // message) -- NOT eagerly here on mount. An earlier version called
  // startChatSession() on every mount, which persisted an empty chat_sessions
  // row every time the user merely visited the Stylist screen, flooding chat
  // history with blank entries. sessionId is populated from whichever
  // response first returns one (see handlePaletteSelect/handleClearPalette/
  // streamOccasion below), and reused for every subsequent turn.

  // Mark the session ended when the user navigates away.
  useEffect(() => {
    return () => {
      if (sessionId) endChatSession(sessionId).catch(() => {})
    }
  }, [sessionId])

  // Scroll to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading, streamingReasoning])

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
      // Rebuild conversation history from the loaded messages so the LLM
      // has context for any follow-up messages in this session.
      const history = msgs.map((m) => ({
        role: m.sender === 'user' ? 'user' : 'assistant',
        content: m.message,
      }))
      setConversationHistory(history)
      setPreviouslyRecommendedOutfits([])
      setStreamingReasoning('')
      setStreamingOutfit(null)
      setShowPalettePicker(false)
      setSelectedPalette(null)
    } catch (err) {
      console.error('getChatSessionMessages failed:', err)
      setMessages([])
      setSessionId(null)
    } finally {
      setLoading(false)
    }
  }

  // Delete a past session from the history list. If it's the one currently
  // open in the conversation, reset the view -- there's nothing left to show.
  async function removeSession(sessId) {
    try {
      await deleteChatSession(sessId)
      setHistorySessions((prev) => prev.filter((s) => s.id !== sessId))
      if (sessId === sessionId) {
        setMessages([])
        setSessionId(null)
        setConversationHistory([])
        setPreviouslyRecommendedOutfits([])
        setShowPalettePicker(false)
        setSelectedPalette(null)
      }
    } catch (err) {
      console.error('deleteChatSession failed:', err)
      setHistoryError(err.message || 'Could not delete this chat session.')
    }
  }

  // Start a brand-new conversation (clear the view; a fresh session is
  // created lazily on the backend once the user actually does something --
  // see the note above the mark-ended effect).
  function startNewChat() {
    if (sessionId) endChatSession(sessionId).catch(() => {})
    setShowHistory(false)
    setMessages([])
    setSessionId(null)
    setConversationHistory([])
    setPreviouslyRecommendedOutfits([])
    setStreamingReasoning('')
    setStreamingOutfit(null)
    setShowPalettePicker(false)
    setSelectedPalette(null)
    setPalettes([])
  }

  // ── Color palette helpers (§5) ─────────────────────────────────────────────
  async function loadPalettes() {
    setPaletteLoading(true)
    try {
      const res = await getColorPalettes({ sessionId })
      setPalettes(res.palettes || [])
      setShowPalettePicker(true)
    } catch (err) {
      console.error('getColorPalettes failed:', err)
      setPalettes([])
      setShowPalettePicker(false)
    } finally {
      setPaletteLoading(false)
    }
  }

  // After the user picks a palette, persist it and stream the pending outfit.
  async function handlePaletteSelect(palette) {
    setSelectedPalette(palette)
    setShowPalettePicker(false)
    // selectColorPalette lazily creates the session on the backend if one
    // doesn't exist yet -- capture whatever id it returns so this palette
    // choice and the outfit generated right after it land in the SAME
    // session, instead of two separate ones (the sessionId state variable
    // won't reflect this yet within this same synchronous handler).
    let resolvedSessionId = sessionId
    try {
      const res = await selectColorPalette(palette.id, { sessionId })
      if (res?.session_id) {
        resolvedSessionId = res.session_id
        setSessionId(res.session_id)
      }
    } catch (err) {
      console.error('selectColorPalette failed:', err)
    }
    // Now that a palette is chosen, generate the outfit for the pending occasion.
    if (pendingOccasion) {
      const occ = pendingOccasion
      const regen = pendingIsRegenerate
      const colorPref = pendingColorPreference
      setPendingOccasion(null)
      setPendingIsRegenerate(false)
      setPendingColorPreference(null)
      await streamOccasion(occ, { isRegenerate: regen, colorPreference: colorPref, sessionIdOverride: resolvedSessionId })
    }
  }

  // User skipped the palette step — stream the pending outfit without a palette.
  async function handlePaletteSkip() {
    setShowPalettePicker(false)
    if (pendingOccasion) {
      const occ = pendingOccasion
      const regen = pendingIsRegenerate
      const colorPref = pendingColorPreference
      setPendingOccasion(null)
      setPendingIsRegenerate(false)
      setPendingColorPreference(null)
      await streamOccasion(occ, { isRegenerate: regen, colorPreference: colorPref })
    }
  }

  async function handleClearPalette() {
    setSelectedPalette(null)
    try {
      const res = await clearColorPalette({ sessionId })
      if (res?.session_id) setSessionId(res.session_id)
    } catch (err) {
      console.error('clearColorPalette failed:', err)
    }
  }

  /**
   * Actually stream an outfit recommendation for the given occasion.
   * This is the core streaming call — it pushes a placeholder bot message,
   * consumes the SSE stream, and updates the message as chunks arrive.
   *
   * @param {string} occasion
   * @param {{ isRegenerate?: boolean, colorPreference?: string|null, sessionIdOverride?: string|null }} [opts]
   *   sessionIdOverride is used right after a palette pick/clear, where the
   *   backend may have just lazily created the session a moment ago -- the
   *   `sessionId` state variable won't reflect that yet within the same
   *   synchronous handler, so the fresh id is threaded through explicitly.
   */
  async function streamOccasion(occasion, { isRegenerate = false, colorPreference = null, sessionIdOverride = null } = {}) {
    if (!occasion || loading || !user) return

    // Push user message (the occasion text the user actually typed).
    const userMsg = { id: Date.now(), role: 'user', text: occasion }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)
    setStreamingReasoning('')
    setStreamingOutfit(null)

    // Add user message to conversation history for the LLM.
    setConversationHistory((prev) => [...prev, { role: 'user', content: occasion }])

    // Build the payload for the streaming endpoint.
    const streamOpts = {
      sessionId: sessionIdOverride ?? sessionId,
      conversationHistory: [...conversationHistory, { role: 'user', content: occasion }],
      previouslyRecommendedOutfits,
      isRegenerate,
      colorPreference,
    }

    // Add a placeholder bot message that will be updated as chunks arrive.
    const botMsgId = Date.now() + 1
    const botMsg = {
      id: botMsgId,
      role: 'bot',
      reply: {
        occasion,
        outfit: { top: null, bottom: null, shoes: null, accessory: null },
        reasoning: '',
        recommendation_id: null,
      },
      streaming: true,
    }
    setMessages((prev) => [...prev, botMsg])

    try {
      let finalResult = null

      await getRecommendationStream(occasion, streamOpts, (chunk) => {
        if (chunk.type === 'reasoning') {
          setStreamingReasoning(chunk.content)
          // Update the bot message's reasoning in real-time.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId
                ? { ...m, reply: { ...m.reply, reasoning: chunk.content } }
                : m
            )
          )
        } else if (chunk.type === 'outfit') {
          setStreamingOutfit(chunk.outfit)
          // Update the bot message's outfit.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId
                ? { ...m, reply: { ...m.reply, outfit: chunk.outfit } }
                : m
            )
          )
        } else if (chunk.type === 'done') {
          finalResult = chunk.result
          // Update the bot message with the final result.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId
                ? {
                    ...m,
                    reply: {
                      occasion: chunk.result.occasion,
                      outfit: chunk.result.outfit,
                      reasoning: chunk.result.reasoning,
                      recommendation_id: chunk.result.recommendation_id,
                    },
                    streaming: false,
                  }
                : m
            )
          )
        } else if (chunk.type === 'error') {
          // Handle error chunk.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === botMsgId
                ? {
                    ...m,
                    reply: {
                      occasion,
                      outfit: { top: null, bottom: null, shoes: null, accessory: null },
                      reasoning: `Sorry, I couldn't generate a recommendation right now. ${chunk.error}`,
                      recommendation_id: null,
                    },
                    streaming: false,
                  }
                : m
            )
          )
        }
      })

      // After streaming completes, update conversation memory.
      if (finalResult) {
        setConversationHistory((prev) => [
          ...prev,
          { role: 'assistant', content: finalResult.reasoning },
        ])
        setPreviouslyRecommendedOutfits((prev) => [...prev, finalResult.outfit])
        // Learn the session id if this was the turn that lazily created it
        // (a brand-new conversation with no palette step beforehand).
        if (finalResult.session_id && finalResult.session_id !== sessionId) {
          setSessionId(finalResult.session_id)
        }
      }
    } catch (err) {
      console.error('getRecommendationStream failed:', err)
      // Replace the streaming bot message with an error message + retry affordance.
      setMessages((prev) =>
        prev.map((m) =>
          m.id === botMsgId
            ? {
                ...m,
                reply: {
                  occasion,
                  outfit: { top: null, bottom: null, shoes: null, accessory: null },
                  reasoning: "Sorry, I couldn't generate a recommendation right now. Please try again.",
                  recommendation_id: null,
                },
                streaming: false,
              }
            : m
        )
      )
    } finally {
      setLoading(false)
      setStreamingReasoning('')
      setStreamingOutfit(null)
    }
  }

  /**
   * Send a message to the stylist.
   *
   * For a brand-new occasion (no color preference stated, not a regenerate,
   * and no palette already selected), we first show the color palette picker
   * (§5) so the user can constrain the outfit to a palette derived from their
   * actual wardrobe. Once they pick/skip, the actual streaming call happens.
   *
   * If the user already stated a color, is regenerating, or has a palette
   * selected, we stream the outfit immediately.
   *
   * @param {string} text
   * @param {{ isRegenerate?: boolean }} [opts] — isRegenerate is true when
   *   triggered by the "🔄 Regenerate" button (unambiguous intent).
   */
  async function sendMessage(text, { isRegenerate = false } = {}) {
    const trimmed = text.trim()
    if (!trimmed || loading || !user) return

    // Detect if this is an alternative request (e.g. "another option").
    const isAlternative = isRegenerate || isAlternativeRequest(trimmed)

    // Detect an explicit color preference in the message ("in blue").
    const colorPreference = extractColorPreference(trimmed)

    // Determine the occasion to send to the LLM. If the user is asking for
    // an alternative, use the original occasion from the conversation
    // history so the LLM knows what occasion to generate a different outfit
    // for.
    const originalOccasion = extractOriginalOccasion(conversationHistory)
    const effectiveOccasion = isAlternative && originalOccasion
      ? originalOccasion
      : trimmed

    // Clear the input immediately (the user bubble is pushed by streamOccasion).
    setInput('')

    // §5 palette step: for a brand-new occasion with no color preference and
    // no palette already selected, offer the palette picker first.
    const shouldOfferPalette =
      !isAlternative &&
      !colorPreference &&
      !selectedPalette &&
      !showPalettePicker

    if (shouldOfferPalette) {
      // Store the pending occasion so the stream fires after pick/skip.
      setPendingOccasion(effectiveOccasion)
      setPendingIsRegenerate(isRegenerate)
      setPendingColorPreference(colorPreference)
      await loadPalettes()
      return
    }

    // Otherwise stream immediately (streamOccasion pushes the user bubble).
    await streamOccasion(effectiveOccasion, { isRegenerate, colorPreference })
  }

  // ── "🔄 Regenerate" handler — unambiguous alternative request ──────────────
  function handleRegenerate() {
    if (loading) return
    // Use the last user message's occasion (or the accumulated preference)
    // as the effective occasion; the server-side duplicate guard ensures a
    // genuinely different outfit.
    const lastUserMsg = [...conversationHistory].reverse().find((m) => m.role === 'user')
    const occasion = lastUserMsg ? lastUserMsg.content : 'another option'
    sendMessage(occasion, { isRegenerate: true })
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
        {selectedPalette && (
          <button
            type="button"
            className="chat-header-btn"
            id="chat-palette-clear-btn"
            onClick={handleClearPalette}
            aria-label="Clear selected color palette"
            title={`Palette: ${selectedPalette.name} — click to clear`}
          >
            <Palette size={16} strokeWidth={2} aria-hidden="true" />
            {selectedPalette.name}
          </button>
        )}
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

        {messages.map((msg) => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="bubble-wrapper user">
                <div className="bubble bubble-user">{msg.text}</div>
              </div>
            )
          }
          if (msg.reply) {
            // While a streaming reply has no text yet, the separate dot
            // TypingIndicator below is the only loading affordance -- render
            // nothing here so we never show it AND this bubble's cursor at
            // the same time (see the note further down).
            if (msg.streaming && !msg.reply.reasoning) return null
            return (
              <BotMessage
                key={msg.id}
                reply={msg.reply}
                wardrobeItems={wardrobeItems}
                onVisualize={handleVisualize}
                onRegenerate={handleRegenerate}
                streaming={msg.streaming}
                canRegenerate={!loading}
              />
            )
          }
          return <BotTextMessage key={msg.id} text={msg.text} />
        })}

        {/* streamOccasion() pushes a streaming bot bubble the instant it
            starts, before any reasoning text has arrived. The block above
            skips rendering that bubble until it actually has text, so this
            dot indicator is gated on the exact same condition -- exactly one
            of "dots only" or "text bubble" is ever visible, never both. This
            also naturally covers loading states with no streaming placeholder
            at all, e.g. loadSession()'s "loading past conversation" state. */}
        {loading && !messages.some((m) => m.role === 'bot' && m.streaming && m.reply?.reasoning) && <TypingIndicator />}

        {/* Color palette picker — shown after the user states occasion/weather
            but before generating, unless they already specified a color. */}
        {showPalettePicker && !loading && (
          <div className="bubble-wrapper">
            <div className="bot-avatar" aria-hidden="true">W</div>
            <div className="bubble bubble-bot">
              <PalettePicker
                palettes={palettes}
                onSelect={handlePaletteSelect}
                onSkip={handlePaletteSkip}
                selectedPaletteId={selectedPalette?.id}
                loading={paletteLoading}
              />
            </div>
          </div>
        )}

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
                <div key={session.id} className="chat-history-card chat-history-card-row">
                  <button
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
                  <button
                    type="button"
                    className="chat-history-card-delete"
                    onClick={() => removeSession(session.id)}
                    aria-label={`Delete chat from ${formatDate(session.started_at) || 'unknown date'}`}
                    title="Delete this chat"
                  >
                    <Trash2 size={14} strokeWidth={2} />
                  </button>
                </div>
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