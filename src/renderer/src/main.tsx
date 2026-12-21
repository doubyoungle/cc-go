import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { T } from './i18n'
import './styles.css'

const container = document.getElementById('root')
if (!container) throw new Error(T('找不到 #root 容器'))

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
