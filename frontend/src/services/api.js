/**
 * api.js — WardrobeMax data layer, wired to the real FastAPI backend.
 *
 * Base URL comes from VITE_API_BASE_URL (see .env.example). Signup/login
 * happen directly against Supabase Auth (see context/AuthContext.jsx) --
 * every authenticated request here attaches the current Supabase session's
 * access token instead of a token we mint ourselves.
 */
import { supabase } from './supabaseClient.js'

const BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

async function getAccessToken() {
  const { data: { session } } = await supabase.auth.getSession()
  return session?.access_token ?? null
}

// ── Core request helper ──────────────────────────────────────────────────────
async function request(path, { method = 'GET', body, isForm = false, auth = false } = {}) {
  const headers = {}
  if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth) {
    const token = await getAccessToken()
    if (token) headers['Authorization'] = `Bearer ${token}`
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  })

  if (!res.ok) {
    let detail = `${method} ${path} failed: ${res.status}`
    try {
      const errBody = await res.json()
      if (errBody?.detail) detail = typeof errBody.detail === 'string' ? errBody.detail : detail
    } catch {
      /* ignore non-JSON error bodies */
    }
    throw new Error(detail)
  }

  if (res.status === 204) return null
  return res.json()
}

/** Resolve a possibly-relative image URL (e.g. "/static/uploads/x.jpg") against the API base. */
export function resolveImageUrl(url) {
  if (!url) return url
  if (/^(https?:|blob:|data:)/.test(url)) return url
  return `${BASE_URL}${url}`
}

// ── System / health ───────────────────────────────────────────────────────────

/**
 * Check backend ↔ database connectivity.
 * @returns {Promise<{status, message, user_id, items_count, outfits_count}>}
 */
export async function checkDb() {
  return request('/api/db-check', { auth: true })
}

// ── Auth ─────────────────────────────────────────────────────────────────────

/** Fetch the current user's profile using the active Supabase session. */
export async function getCurrentUser() {
  const profile = await request('/api/users/me', { auth: true })
  return { ...profile, model_image_url: resolveImageUrl(profile.model_image_url) }
}

/**
 * Edit the current user's own profile (e.g. style_preference, or
 * model_image_url to save the try-on person photo for next time).
 * @param {{ username?: string, style_preference?: 'feminine'|'masculine'|'no_preference', model_image_url?: string }} updates
 */
export async function updateProfile(updates) {
  const profile = await request('/api/users/me', { method: 'PATCH', body: updates, auth: true })
  return { ...profile, model_image_url: resolveImageUrl(profile.model_image_url) }
}

// ── Wardrobe ─────────────────────────────────────────────────────────────────

/** @returns {Promise<Array<{id,image_url,type,color,formality,season}>>} */
export async function getWardrobe() {
  const items = await request('/api/wardrobe', { auth: true })
  return items.map((item) => ({ ...item, image_url: resolveImageUrl(item.image_url) }))
}

/**
 * Today's cached AI outfit pick (Hub's 4th doorway). Generated once per
 * calendar day server-side -- calling this repeatedly the same day returns
 * the same cached pick, no new LLM call.
 * @returns {Promise<{occasion, outfit: {top,bottom,shoes,accessory}, reasoning, generated_date, empty_wardrobe}>}
 */
export async function getTodaysPick() {
  return request('/api/wardrobe/todays-pick', { auth: true })
}

/**
 * Visual similarity search: other wardrobe items that look like this one.
 * @param {string} itemId
 */
export async function getSimilarItems(itemId) {
  const items = await request(`/api/wardrobe/${itemId}/similar`, { auth: true })
  return items.map((item) => ({ ...item, image_url: resolveImageUrl(item.image_url) }))
}

/**
 * Uploads a clothing photo. The backend auto-tags and persists it in one step.
 * @param {File} file
 */
export async function uploadItem(file) {
  const body = new FormData()
  body.append('image', file)
  const item = await request('/api/wardrobe/upload', { method: 'POST', body, isForm: true, auth: true })
  return { ...item, image_url: resolveImageUrl(item.image_url) }
}

/** Edit any subset of a wardrobe item's fields. */
export async function updateItem(itemId, updates) {
  const item = await request(`/api/wardrobe/${itemId}`, { method: 'PATCH', body: updates, auth: true })
  return { ...item, image_url: resolveImageUrl(item.image_url) }
}

export async function deleteItem(itemId) {
  return request(`/api/wardrobe/${itemId}`, { method: 'DELETE', auth: true })
}

// ── AI Stylist ───────────────────────────────────────────────────────────────

/**
 * @param {string} occasion
 * @param {{ sessionId?: string, conversationHistory?: Array, previouslyRecommendedOutfits?: Array, isRegenerate?: boolean, colorPreference?: string }} [opts]
 * @returns {Promise<{occasion, outfit: {top,bottom,shoes,accessory}, reasoning, recommendation_id}>}
 */
export async function getRecommendation(occasion, { sessionId, conversationHistory, previouslyRecommendedOutfits, isRegenerate = false, colorPreference } = {}) {
  return request('/api/chat/recommend', {
    method: 'POST',
    body: {
      occasion,
      session_id: sessionId ?? null,
      conversation_history: conversationHistory ?? null,
      previously_recommended_outfits: previouslyRecommendedOutfits ?? null,
      is_regenerate: isRegenerate,
      color_preference: colorPreference ?? null,
    },
    auth: true,
  })
}

/**
 * Streaming recommendation — uses the SSE endpoint so the frontend can
 * display the bot's reply word-by-word, ChatGPT-style.
 *
 * @param {string} occasion
 * @param {{ sessionId?: string, conversationHistory?: Array, previouslyRecommendedOutfits?: Array, isRegenerate?: boolean, colorPreference?: string }} [opts]
 * @param {(chunk: {type: string, content?: string, outfit?: object, result?: object, error?: string}) => void} onChunk
 *   Called for each SSE chunk as it arrives.
 * @returns {Promise<void>} Resolves when the stream completes.
 */
export async function getRecommendationStream(occasion, opts = {}, onChunk) {
  const { sessionId, conversationHistory, previouslyRecommendedOutfits, isRegenerate = false, colorPreference } = opts
  const token = await getAccessToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${BASE_URL}/api/chat/recommend/stream`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      occasion,
      session_id: sessionId ?? null,
      conversation_history: conversationHistory ?? null,
      previously_recommended_outfits: previouslyRecommendedOutfits ?? null,
      is_regenerate: isRegenerate,
      color_preference: colorPreference ?? null,
    }),
  })

  if (!res.ok) {
    let detail = `Stream request failed: ${res.status}`
    try {
      const errBody = await res.json()
      if (errBody?.detail) detail = typeof errBody.detail === 'string' ? errBody.detail : detail
    } catch { /* ignore non-JSON error bodies */ }
    throw new Error(detail)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      const text = decoder.decode(value, { stream: true })
      // SSE messages are separated by double newlines. Split and process each.
      const lines = text.split('\n')
      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.startsWith('data:')) {
          const jsonStr = trimmed.slice(5).trim()
          if (jsonStr) {
            try {
              const chunk = JSON.parse(jsonStr)
              onChunk(chunk)
            } catch {
              // Ignore malformed JSON chunks
            }
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}

/**
 * Fetch the color palettes that are actually achievable from the user's
 * wardrobe (each palette only includes colors present in the catalog).
 * @param {{ sessionId?: string }} [opts]
 * @returns {Promise<{palettes: Array<{id, name, colors: string[], color_names: string[], item_count: number}>}>}
 */
export async function getColorPalettes({ sessionId } = {}) {
  return request('/api/chat/palettes', {
    method: 'POST',
    body: { session_id: sessionId ?? null },
    auth: true,
  })
}

/**
 * Persist the user's chosen palette on the conversation state. The palette
 * is re-validated against the user's actual wardrobe server-side.
 * @param {string} paletteId
 * @param {{ sessionId?: string }} [opts]
 * @returns {Promise<{session_id: string, palette: {id, colors, swatches} | null}>}
 */
export async function selectColorPalette(paletteId, { sessionId } = {}) {
  return request('/api/chat/palettes/select', {
    method: 'POST',
    body: { session_id: sessionId ?? null, palette_id: paletteId },
    auth: true,
  })
}

/**
 * Drop the selected palette constraint (user asked to broaden colors).
 * @param {{ sessionId?: string }} [opts]
 * @returns {Promise<{session_id: string, palette: null}>}
 */
export async function clearColorPalette({ sessionId } = {}) {
  return request('/api/chat/palettes/clear', {
    method: 'POST',
    body: { session_id: sessionId ?? null },
    auth: true,
  })
}

/**
 * Start a new AI Stylist chat session.
 * @returns {Promise<{id, user_id, started_at, ended_at, messages}>}
 */
export async function startChatSession() {
  return request('/api/chat/session', { method: 'POST', auth: true })
}

/**
 * Mark a chat session as ended (sets ended_at).
 * @param {string} sessionId
 */
export async function endChatSession(sessionId) {
  return request(`/api/chat/session/${sessionId}/end`, { method: 'POST', auth: true })
}

/**
 * Fetch the authenticated user's chat sessions (most recent first), each with
 * a message count and a short preview of the conversation.
 * @param {{ limit?: number, offset?: number }} [opts]
 * @returns {Promise<{items: Array, total: number, limit: number, offset: number}>}
 */
export async function getChatSessions({ limit = 20, offset = 0 } = {}) {
  return request(`/api/chat/sessions?limit=${limit}&offset=${offset}`, { auth: true })
}

/**
 * Fetch all messages in a single chat session, ordered by created_at.
 * Assistant messages may include an `outfit` array (garment image thumbnails)
 * if a stylist_recommendation was generated for that message.
 * @param {string} sessionId
 * @returns {Promise<Array<{id, sender, message, created_at, outfit?: Array}>>}
 */
export async function getChatSessionMessages(sessionId) {
  const msgs = await request(`/api/chat/sessions/${sessionId}/messages`, { auth: true })
  // Resolve any relative image URLs in the outfit items.
  return msgs.map((msg) => ({
    ...msg,
    outfit: (msg.outfit || []).map((g) => ({
      ...g,
      image_url: resolveImageUrl(g.image_url),
    })),
  }))
}

/**
 * Delete a chat session and all its messages/recommendations (CASCADE).
 * @param {string} sessionId
 * @returns {Promise<null>} Resolves with null on success (HTTP 204).
 */
export async function deleteChatSession(sessionId) {
  return request(`/api/chat/session/${sessionId}`, { method: 'DELETE', auth: true })
}

// ── Virtual Try-On ───────────────────────────────────────────────────────────

/** Upload an arbitrary photo (e.g. the user's person photo) and get back its URL. */
export async function uploadPhoto(file) {
  const body = new FormData()
  body.append('image', file)
  const res = await request('/api/upload', { method: 'POST', body, isForm: true, auth: true })
  return resolveImageUrl(res.url)
}

/**
 * Submit a try-on request. Event-driven: this only kicks the job off --
 * the actual compositing happens in backend/worker.py, not inline in this
 * request. Poll getTryOnJob(job_id) for the result.
 * @param {string} personImageUrl   Server-hosted URL (from uploadPhoto)
 * @param {string[]} garmentItemIds Wardrobe item ids to composite
 * @returns {Promise<{job_id: string, status: string}>}
 */
export async function getTryOn(personImageUrl, garmentItemIds) {
  // The backend stores absolute-resolved URLs as image_url on wardrobe items,
  // but expects the raw stored path back; strip the API base if present.
  const stripBase = (url) => url.replace(BASE_URL, '')
  return request('/api/tryon', {
    method: 'POST',
    body: {
      person_image_url: stripBase(personImageUrl),
      wardrobe_item_ids: garmentItemIds,
    },
    auth: true,
  })
}

/**
 * Poll one job's status/result/error (GET /api/jobs/{job_id}).
 * @param {string} jobId
 * @returns {Promise<{job_id, status: 'queued'|'processing'|'ready'|'failed', result: object|null, error: string|null}>}
 */
export async function getTryOnJob(jobId) {
  const job = await request(`/api/jobs/${jobId}`, { auth: true })
  if (job.result?.result_image_url) {
    job.result = { ...job.result, result_image_url: resolveImageUrl(job.result.result_image_url) }
  }
  return job
}

/**
 * Fetch try-on history (most recent first), with each request's garments
 * broken out individually (image + label per piece).
 * @param {{ limit?: number, offset?: number }} [opts]
 * @returns {Promise<{items: Array, total: number, limit: number, offset: number}>}
 */
export async function getTryOnHistory({ limit = 20, offset = 0 } = {}) {
  const res = await request(`/api/tryon/history?limit=${limit}&offset=${offset}`, { auth: true })
  return {
    ...res,
    items: res.items.map((item) => ({
      ...item,
      result_image_url: resolveImageUrl(item.result_image_url),
      garments: (item.garments || []).map((g) => ({
        ...g,
        image_url: resolveImageUrl(g.image_url),
      })),
    })),
  }
}

/**
 * Delete a single try-on request from history.
 * @param {string} requestId
 * @returns {Promise<null>} Resolves with null on success (HTTP 204).
 */
export async function deleteTryonRequest(requestId) {
  return request(`/api/tryon/request/${requestId}`, { method: 'DELETE', auth: true })
}
