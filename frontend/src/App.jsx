import { useState } from 'react'
import WardrobeGrid from './components/WardrobeGrid.jsx'
import UploadButton from './components/UploadButton.jsx'
import ChatScreen from './components/ChatScreen.jsx'
import TryOnScreen from './components/TryOnScreen.jsx'

const SCREENS = {
  WARDROBE: 'wardrobe',
  CHAT: 'chat',
  TRYON: 'tryon',
}

export default function App() {
  const [screen, setScreen] = useState(SCREENS.WARDROBE)

  return (
    <div className="app-shell">
      <div className="app-content">
        {screen === SCREENS.WARDROBE && (
          <>
            <WardrobeGrid />
            <UploadButton />
          </>
        )}
        {screen === SCREENS.CHAT && <ChatScreen />}
        {screen === SCREENS.TRYON && <TryOnScreen />}
      </div>
      <nav className="bottom-nav">
        <button onClick={() => setScreen(SCREENS.WARDROBE)}>Wardrobe</button>
        <button onClick={() => setScreen(SCREENS.CHAT)}>Chat</button>
        <button onClick={() => setScreen(SCREENS.TRYON)}>Try-On</button>
      </nav>
    </div>
  )
}
