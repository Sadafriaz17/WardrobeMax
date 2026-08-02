/**
 * api.js — WardrobeMax data layer, wired to the real FastAPI backend.
 *
 * Base URL comes from VITE_API_BASE_URL (see .env.example). All requests
 * that need auth attach the JWT from localStorage automatically.
 */

const BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

// ── Auth token helpers ──────────────────────────────────────────────────────
const TOKEN_KEY = 'wardrobe_token'

export function getToken() {
  return localStorage.getItem(TOKEN_KEY)
}
export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

// ── Core request helper ──────────────────────────────────────────────────────
async function request(path, { method = 'GET', body, isForm = false, auth = false } = {}) {
  const headers = {}
  if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth) {
    const token = getToken()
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

// ── Auth ─────────────────────────────────────────────────────────────────────

/**
 * @param {string} username
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{token: string, user: {user_id: string, username: string, email: string}}>}
 */
export async function signup(username, email, password, stylePreference = 'no_preference') {
  const res = await request('/api/auth/signup', {
    method: 'POST',
    body: { username, email, password, style_preference: stylePreference },
  })
  return { token: res.access_token, user: res.user }
}

/**
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{token: string, user: {user_id: string, username: string, email: string}}>}
 */
export async function login(email, password) {
  const res = await request('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  })
  return { token: res.access_token, user: res.user }
}

/** Fetch the current user's profile using the stored token. */
export async function getCurrentUser() {
  return request('/api/users/me', { auth: true })
}

/**
 * Edit the current user's own profile (e.g. style_preference).
 * @param {{ username?: string, style_preference?: 'feminine'|'masculine'|'no_preference' }} updates
 */
export async function updateProfile(updates) {
  return request('/api/users/me', { method: 'PATCH', body: updates, auth: true })
}

// ── Wardrobe ─────────────────────────────────────────────────────────────────

/**
 * @param {string} userId
 * @returns {Promise<Array<{id,image_url,type,color,formality,season}>>}
 */
export async function getWardrobe(userId) {
  const items = await request(`/api/wardrobe/${encodeURIComponent(userId)}`)
  return items.map((item) => ({ ...item, image_url: resolveImageUrl(item.image_url) }))
}

/**
 * Uploads a clothing photo. The backend auto-tags and persists it in one step.
 * @param {File} file
 * @param {string} userId
 */
export async function uploadItem(file, userId) {
  const body = new FormData()
  body.append('image', file)
  body.append('user_id', userId)
  const item = await request('/api/wardrobe/upload', { method: 'POST', body, isForm: true })
  return { ...item, image_url: resolveImageUrl(item.image_url) }
}

/** Edit any subset of a wardrobe item's fields. */
export async function updateItem(itemId, updates) {
  const item = await request(`/api/wardrobe/${itemId}`, { method: 'PATCH', body: updates })
  return { ...item, image_url: resolveImageUrl(item.image_url) }
}

export async function deleteItem(itemId) {
  return request(`/api/wardrobe/${itemId}`, { method: 'DELETE' })
}

// ── AI Stylist ───────────────────────────────────────────────────────────────

/**
 * @param {string} occasion
 * @param {string} userId
 * @returns {Promise<{occasion, outfit: {top,bottom,shoes,accessory}, reasoning, recommendation_id}>}
 */
export async function getRecommendation(occasion, userId) {
  return request('/api/chat/recommend', {
    method: 'POST',
    body: { occasion, user_id: userId },
  })
}

// ── Virtual Try-On ───────────────────────────────────────────────────────────

/** Upload an arbitrary photo (e.g. the user's person photo) and get back its URL. */
export async function uploadPhoto(file) {
  const body = new FormData()
  body.append('image', file)
  const res = await request('/api/upload', { method: 'POST', body, isForm: true })
  return resolveImageUrl(res.url)
}

/**
 * @param {string} personImageUrl   Server-hosted URL (from uploadPhoto)
 * @param {string[]} garmentItemIds Wardrobe item ids to composite
 * @param {string} userId
 * @returns {Promise<{result_image_url: string}>}
 */
export async function getTryOn(personImageUrl, garmentItemIds, userId) {
  // The backend stores absolute-resolved URLs as image_url on wardrobe items,
  // but expects the raw stored path back; strip the API base if present.
  const stripBase = (url) => url.replace(BASE_URL, '')
  const res = await request('/api/tryon', {
    method: 'POST',
    body: {
      user_id: userId,
      person_image_url: stripBase(personImageUrl),
      wardrobe_item_ids: garmentItemIds,
    },
  })
  return { ...res, result_image_url: resolveImageUrl(res.result_image_url) }
}

export async function getTryOnHistory(userId) {
  const items = await request(`/api/tryon/${encodeURIComponent(userId)}`)
  return items.map((i) => ({ ...i, result_image_url: resolveImageUrl(i.result_image_url) }))
}