import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './components/App'
import 'katex/dist/katex.min.css'
import './views.css'
import './styles.css'
import './future.css'

const root = document.getElementById('root')
if (root === null) throw new Error('Missing #root')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
)
