import { createContext, useContext, useState, useEffect } from 'react'
import { login as apiLogin, signup as apiSignup, getCurrentUser, updateProfile as apiUpdateProfile, setToken, getToken } from '../services/api.js'

const AuthContext = createContext(null)

const USER_KEY = 'wardrobe_user'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [initializing, setInitializing] = useState(true)

  // On mount: if a token is stored, verify it's still valid against the backend.
  useEffect(() => {
    let cancelled = false

    async function restoreSession() {
      const token = getToken()
      const storedUser = localStorage.getItem(USER_KEY)
      if (!token || !storedUser) {
        setInitializing(false)
        return
      }
      // Optimistically show the cached user, then confirm with the server.
      try {
        setUser(JSON.parse(storedUser))
      } catch {
        /* ignore malformed cache */
      }
      try {
        const freshUser = await getCurrentUser()
        if (!cancelled) {
          setUser(freshUser)
          localStorage.setItem(USER_KEY, JSON.stringify(freshUser))
        }
      } catch {
        // Token expired/invalid — log out silently.
        if (!cancelled) {
          setToken(null)
          localStorage.removeItem(USER_KEY)
          setUser(null)
        }
      } finally {
        if (!cancelled) setInitializing(false)
      }
    }

    restoreSession()
    return () => { cancelled = true }
  }, [])

  function persistSession(token, userData) {
    setToken(token)
    localStorage.setItem(USER_KEY, JSON.stringify(userData))
    setUser(userData)
  }

  async function login(email, password) {
    const { token, user: userData } = await apiLogin(email, password)
    persistSession(token, userData)
    return userData
  }

  async function signup(username, email, password, stylePreference = 'no_preference') {
    const { token, user: userData } = await apiSignup(username, email, password, stylePreference)
    persistSession(token, userData)
    return userData
  }

  function logout() {
    setToken(null)
    localStorage.removeItem(USER_KEY)
    setUser(null)
  }

  async function updateProfile(updates) {
    const updatedUser = await apiUpdateProfile(updates)
    localStorage.setItem(USER_KEY, JSON.stringify(updatedUser))
    setUser(updatedUser)
    return updatedUser
  }

  return (
    <AuthContext.Provider value={{ user, initializing, login, signup, logout, updateProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}