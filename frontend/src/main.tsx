import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { AuthProvider } from './components/AuthProvider'
import './index.css'
import App from './App.tsx'
import { wakeBackend } from './lib/api'
import { startPrefetching } from './lib/prefetch'

// Start getting a page ready as soon as a finger or the mouse is over its link.
startPrefetching()
if (import.meta.env.PROD) wakeBackend() // the free backend sleeps: wake it while the visitor reads the first page

// BrowserRouter makes the address bar and the page agree with each other.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
