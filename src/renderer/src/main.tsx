import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import '@fontsource-variable/inter/opsz.css'
import './styles/app.css'
import { App } from './App'
import { useApp } from './lib/store'

function Root() {
  const reduce = useApp((s) => s.settings.reduceMotion)
  return (
    <MotionConfig reducedMotion={reduce ? 'always' : 'user'}>
      <App />
    </MotionConfig>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
)
