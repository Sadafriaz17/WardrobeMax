import { createContext, useContext, useState, useEffect } from 'react'
import { supabase } from '../services/supabaseClient.js'
import { getCurrentUser, updateProfile as apiUpdateProfile } from '../services/api.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [initializing, setInitializing] = useState(true)

  // supabase-js persists the session itself (localStorage) and keeps it
  // fresh (token refresh, multi-tab sync) -- we only need to react to it,
  // never manage a token ourselves.
  useEffect(() => {
    let cancelled = false

    async function syncFromSession(session) {
      if (!session) {
        if (!cancelled) setUser(null)
        return
      }
      try {
        const profile = await getCurrentUser()
        if (!cancelled) setUser(profile)
      } catch {
        if (!cancelled) setUser(null)
      }
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      syncFromSession(session).finally(() => {
        if (!cancelled) setInitializing(false)
      })
    })

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      syncFromSession(session)
    })

    return () => {
      cancelled = true
      subscription.subscription.unsubscribe()
    }
  }, [])

  async function login(email, password) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw new Error(error.message)
    const profile = await getCurrentUser()
    setUser(profile)
    return profile
  }

  async function signup(username, email, password, stylePreference = 'no_preference') {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { username, style_preference: stylePreference } },
    })
    if (error) throw new Error(error.message)
    if (!data.session) {
      // Email confirmation is enabled on this Supabase project -- there's
      // no active session yet for getCurrentUser() to use.
      throw new Error('Account created — check your email to confirm it, then log in.')
    }
    const profile = await getCurrentUser()
    setUser(profile)
    return profile
  }

  function logout() {
    supabase.auth.signOut()
    setUser(null)
  }

  async function updateProfile(updates) {
    const updatedUser = await apiUpdateProfile(updates)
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
