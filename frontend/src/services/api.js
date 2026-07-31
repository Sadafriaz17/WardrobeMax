/**
 * api.js — WardrobeMax data layer
 *
 * Each function returns mock data now.
 * To switch to the live backend: delete the MOCK block → uncomment REAL block
 * → set VITE_API_BASE_URL in your .env file.
 *
 * All return types match /shared/contracts schemas exactly.
 */

// ── Mock data imports (read-only; never modify /shared) ──────────────────────
import mockWardrobe        from '../../../shared/mock-data/mock_wardrobe.json'
import mockChatbotResponse from '../../../shared/mock-data/mock_chatbot_response.json'
import mockTryOnResponse   from '../../../shared/mock-data/mock_tryon_response.json'

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Simulate network latency in mock mode. */
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// ── getWardrobe ───────────────────────────────────────────────────────────────

/**
 * Returns the user's wardrobe items.
 * @returns {Promise<Array<{
 *   id: string,
 *   image_url: string,
 *   type: string,
 *   color: string,
 *   formality: 'casual'|'semi-formal'|'formal',
 *   season: 'summer'|'winter'|'all-season'
 * }>>}
 */
export async function getWardrobe() {
  // MOCK ─────────────────────────────────────────────────────────────────────
  await delay(300)
  return mockWardrobe

  // REAL (delete mock block above, uncomment below, set VITE_API_BASE_URL) ──
  // const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/wardrobe`)
  // if (!res.ok) throw new Error(`getWardrobe failed: ${res.status}`)
  // return res.json()
}

// ── uploadItem ────────────────────────────────────────────────────────────────

/**
 * Uploads a clothing photo and returns a tagged WardrobeItem.
 * @param {File} file
 * @returns {Promise<{
 *   id: string,
 *   image_url: string,
 *   type: string,
 *   color: string,
 *   formality: 'casual'|'semi-formal'|'formal',
 *   season: 'summer'|'winter'|'all-season'
 * }>}
 */
export async function uploadItem(file) {
  // MOCK ─────────────────────────────────────────────────────────────────────
  await delay(1200)
  // Deterministic mock result — always same schema shape
  const mockResult = {
    id:        `item_${Date.now()}`,
    image_url: URL.createObjectURL(file),
    type:      'shirt',
    color:     'ivory',
    formality: 'semi-formal',
    season:    'all-season',
  }
  return mockResult

  // REAL (delete mock block above, uncomment below, set VITE_API_BASE_URL) ──
  // const body = new FormData()
  // body.append('image', file)
  // const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/wardrobe`, {
  //   method: 'POST',
  //   body,
  // })
  // if (!res.ok) throw new Error(`uploadItem failed: ${res.status}`)
  // return res.json()
}

// ── getRecommendation ─────────────────────────────────────────────────────────

/**
 * Requests an outfit recommendation for a given occasion.
 * @param {string} occasion  e.g. "job interview", "date night"
 * @returns {Promise<{
 *   occasion: string,
 *   outfit: { top: string|null, bottom: string|null, shoes: string|null, accessory: string|null },
 *   reasoning: string
 * }>}
 */
export async function getRecommendation(occasion) {
  // MOCK ─────────────────────────────────────────────────────────────────────
  await delay(900)
  // Return mock with the requested occasion reflected back
  return { ...mockChatbotResponse, occasion }

  // REAL (delete mock block above, uncomment below, set VITE_API_BASE_URL) ──
  // const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/chatbot/recommend`, {
  //   method: 'POST',
  //   headers: { 'Content-Type': 'application/json' },
  //   body: JSON.stringify({ occasion }),
  // })
  // if (!res.ok) throw new Error(`getRecommendation failed: ${res.status}`)
  // return res.json()
}

// ── getTryOn ──────────────────────────────────────────────────────────────────

/**
 * Sends a person photo + garment URLs to the virtual try-on endpoint.
 * @param {string}   personUrl    URL of the user's photo
 * @param {string[]} garmentUrls  URLs of garment images to composite
 * @returns {Promise<{ result_image_url: string }>}
 */
export async function getTryOn(personUrl, garmentUrls) {
  // MOCK ─────────────────────────────────────────────────────────────────────
  await delay(2000)
  return mockTryOnResponse

  // REAL (delete mock block above, uncomment below, set VITE_API_BASE_URL) ──
  // const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/tryon`, {
  //   method: 'POST',
  //   headers: { 'Content-Type': 'application/json' },
  //   body: JSON.stringify({
  //     person_image_url:   personUrl,
  //     garment_image_urls: garmentUrls,
  //   }),
  // })
  // if (!res.ok) throw new Error(`getTryOn failed: ${res.status}`)
  // return res.json()
}

// ── Authentication (Mock) ─────────────────────────────────────────────────────

/**
 * Simulates a login request.
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{ token: string, user: { name: string, email: string } }>}
 */
export async function login(email, password) {
  await delay(800)
  if (!email || !password) throw new Error('Email and password required')
  return {
    token: 'mock-jwt-token-123',
    user: { name: 'Demo User', email },
  }
}

/**
 * Simulates a signup request.
 * @param {string} name
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{ token: string, user: { name: string, email: string } }>}
 */
export async function signup(name, email, password) {
  await delay(800)
  if (!name || !email || !password) throw new Error('All fields required')
  return {
    token: 'mock-jwt-token-123',
    user: { name, email },
  }
}
