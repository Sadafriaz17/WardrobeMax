import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { LogOut, Settings } from 'lucide-react'

export default function UserMenu() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [isOpen, setIsOpen] = useState(false)
  const menuRef = useRef(null)

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  if (!user) return null

  // Get first letter of username (fallback to email, then 'U')
  const initial = (user.username || user.email || 'U').charAt(0).toUpperCase()

  function handleLogout() {
    logout()
    navigate('/')
    setIsOpen(false)
  }

  function handleEditProfile() {
    navigate('/profile')
    setIsOpen(false)
  }

  return (
    <div className="user-menu-container" ref={menuRef}>
      <button
        className="user-menu-btn avatar"
        onClick={() => setIsOpen(!isOpen)}
        aria-label="User profile menu"
        aria-expanded={isOpen}
      >
        {initial}
      </button>

      {isOpen && (
        <div className="user-dropdown">
          <div className="user-dropdown-item" style={{ opacity: 0.7, cursor: 'default' }}>
            {user.username || user.email}
          </div>
          <button className="user-dropdown-item" onClick={handleEditProfile} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Settings size={14} strokeWidth={2} />
            Edit profile
          </button>
          <button className="user-dropdown-item" onClick={handleLogout} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LogOut size={14} strokeWidth={2} />
            Log out
          </button>
        </div>
      )}
    </div>
  )
}