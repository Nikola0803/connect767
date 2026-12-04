import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { installImageFallback } from './lib/imageFallback.js'
import { monitorWebVitals } from './lib/webVitals.js'

installImageFallback()
monitorWebVitals()

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Installation support is progressive; the website remains fully
      // functional when a browser blocks service workers.
    })
  })
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
