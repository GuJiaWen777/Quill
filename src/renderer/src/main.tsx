import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { showError } from './lib/errors'
import './index.css'

const isQuickWindow = new URLSearchParams(window.location.search).get('quick') === '1'
if (isQuickWindow) {
  document.documentElement.classList.add('quick')
  document.body.classList.add('quick-body')
}

window.addEventListener('unhandledrejection', (event) => {
  event.preventDefault()
  showError(event.reason)
})

// The tray picker does not need the skill manager, editors or diff viewer.
const view = isQuickWindow ? import('./views/QuickSearch') : import('./App')
void view.then(({ default: View }) => {
  createRoot(document.getElementById('root')!).render(<StrictMode><View /></StrictMode>)
})
