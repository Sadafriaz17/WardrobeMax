import { createContext, useContext, useState, useEffect } from 'react'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)

  // Initialize from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem('wardrobe_auth')
      if (stored) {
        setUser(JSON.parse(stored))
      }
    } catch (e) {
      console.error('Failed to parse auth from localStorage', e)
    }
  }, [])

  const login = (userData) => {
    // Add loggedIn flag if it's missing (as requested)
    const normalizedUser = { ...userData, loggedIn: true }
    setUser(normalizedUser)
    localStorage.setItem('wardrobe_auth', JSON.stringify(normalizedUser))
  }

  const logout = () => {
    setUser(null)
    localStorage.removeItem('wardrobe_auth')
  }

  return (
    <AuthContext.Provider value={{ user, login, logout }}>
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
