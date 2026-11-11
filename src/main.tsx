import React from 'react'
import ReactDOM from 'react-dom/client'
import { TooltipProvider } from '@radix-ui/react-tooltip'
import App from './app/App'
import QuickPanelApp from './features/panel/QuickPanelApp'
import { installSelectionRules } from './lib/desktopInteractions'
import { applyStartupTheme } from './lib/theme'
import './styles/index.css'

applyStartupTheme()
installSelectionRules()

const isQuickPanel = new URLSearchParams(window.location.search).get('panel') === '1'
if (isQuickPanel) document.documentElement.dataset.panel = 'true'

// 启动后主窗口保持隐藏，仅驻留菜单栏；由小窗入口、托盘右键菜单或 Dock 图标唤醒。
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TooltipProvider delayDuration={500}>
      {isQuickPanel ? <QuickPanelApp /> : <App />}
    </TooltipProvider>
  </React.StrictMode>,
)
