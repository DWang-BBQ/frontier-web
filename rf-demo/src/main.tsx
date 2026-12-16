import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './analysis.css'
import './shell.css'
import './entry.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
