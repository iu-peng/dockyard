import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { TooltipProvider } from '@radix-ui/react-tooltip'
import { installSelectionRules } from './lib/desktopInteractions'
import { applyStartupTheme } from './lib/theme'
import './styles/index.css'

applyStartupTheme()
installSelectionRules()

const isQuickPanel = new URLSearchParams(window.location.search).get('panel') === '1'
if (isQuickPanel) document.documentElement.dataset.panel = 'true'

// 主窗口与菜单栏悬浮窗物理分包：小窗唤起不加载主窗口页面与命令面板，降低首屏解析耗时。
const MainApp = lazy(() => import('./app/App'))
const QuickPanelApp = lazy(() => import('./features/panel/QuickPanelApp'))

// 启动后主窗口保持隐藏，仅驻留菜单栏；由小窗入口、托盘右键菜单或 Dock 图标唤醒。
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TooltipProvider delayDuration={500}>
      <Suspense fallback={null}>
        {isQuickPanel ? <QuickPanelApp /> : <MainApp />}
      </Suspense>
    </TooltipProvider>
  </React.StrictMode>,
)
