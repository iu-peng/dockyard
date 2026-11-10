import React from 'react'
import ReactDOM from 'react-dom/client'
import { TooltipProvider } from '@radix-ui/react-tooltip'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauri } from './backend'
import { installSelectionRules } from './desktopInteractions'
import { applyStartupTheme } from './theme'
import App from './App'
import QuickPanel from './QuickPanel'
import './styles.css'

applyStartupTheme()
installSelectionRules()

const isQuickPanel = new URLSearchParams(window.location.search).get('panel') === '1'
if (isQuickPanel) document.documentElement.dataset.panel = 'true'

function ShowMainWindow() {
  const shown = React.useRef(false)
  React.useEffect(() => {
    if (shown.current) return
    shown.current = true
    const window = getCurrentWindow()
    void window.show().then(() => window.setFocus()).catch((error) => console.error('显示主窗口失败', error))
  }, [])
  return null
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TooltipProvider delayDuration={500}>
      {isQuickPanel ? <QuickPanel /> : <App />}
      {isTauri && !isQuickPanel && <ShowMainWindow />}
    </TooltipProvider>
  </React.StrictMode>,
)
