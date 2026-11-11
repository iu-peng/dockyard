import React from 'react'
import ReactDOM from 'react-dom/client'
import { TooltipProvider } from '@radix-ui/react-tooltip'
import { getCurrentWindow } from '@tauri-apps/api/window'
import App from './app/App'
import QuickPanelApp from './features/panel/QuickPanelApp'
import { isTauri } from './lib/backend'
import { installSelectionRules } from './lib/desktopInteractions'
import { applyStartupTheme } from './lib/theme'
import './styles/index.css'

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
      {isQuickPanel ? <QuickPanelApp /> : <App />}
      {isTauri && !isQuickPanel && <ShowMainWindow />}
    </TooltipProvider>
  </React.StrictMode>,
)
