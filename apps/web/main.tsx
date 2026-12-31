import { createRoot } from 'react-dom/client'
import './theme.css'
import { App } from './App.tsx'
import './study.css'
import './base.css'

document.addEventListener('DOMContentLoaded', () => {
  createRoot(document.getElementById('app')!).render(<App />)
})
