// Test-only native IPC fixtures exercise the real ServicesView; no fixture ships in the app.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const baseURL = process.env.PROTOTYPE_URL || 'http://127.0.0.1:5173/'
const artifacts = new URL('../artifacts/', import.meta.url).pathname
await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', headless: true, args: ['--disable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 850 } })
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

const listener = {
  id: 'tcp:1200:100.123456', pid: 1200, ppid: 1102, uid: 501, startTime: '100.123456',
  name: 'test-only-backpack-project', directory: '/test-only/project', command: 'node server.js', runtime: 'node',
  executable: '/opt/homebrew/bin/node', source: 'external', status: 'running',
  endpoints: [{ address: '127.0.0.1', port: 43123, family: 'IPv4', url: 'http://127.0.0.1:43123' }],
  ancestors: [{ pid: 1102, startTime: '98.123456', command: 'node backpack-core/bin/dev' }, { pid: 1100, startTime: '97.123456', command: 'npm run dev' }],
  treeRoot: { pid: 1100, startTime: '97.123456', command: 'npm run dev' }, canStop: true, warning: null,
}
const launcher = {
  ...listener, pid: 1100, ppid: 1000, startTime: '97.123456', command: 'npm run dev',
  status: 'launcher-only', endpoints: [], ancestors: [], warning: '监听已停止，启动器仍在运行',
}
const python = {
  ...listener, id: 'tcp:1300:101.1', pid: 1300, ppid: 900, startTime: '101.1', name: 'python3.12',
  directory: '/test-only/python-api', command: 'python3.12 -m http.server', runtime: 'python',
  executable: '/opt/homebrew/bin/python3.12', endpoints: [{ address: '127.0.0.1', port: 8000, family: 'IPv4', url: 'http://127.0.0.1:8000' }],
  ancestors: [], treeRoot: { pid: 1300, startTime: '101.1', command: 'python3.12 -m http.server' },
}
const redis = {
  ...listener, id: 'tcp:1400:102.1', pid: 1400, ppid: 800, startTime: '102.1', name: 'redis-server',
  directory: '/opt/homebrew/etc', command: 'redis-server *:6379', runtime: 'redis',
  executable: '/opt/homebrew/bin/redis-server', source: 'unknown',
  endpoints: [{ address: '127.0.0.1', port: 6379, family: 'IPv4', url: null }],
  ancestors: [], treeRoot: { pid: 1400, startTime: '102.1', command: 'redis-server *:6379' },
}
const other = {
  ...listener, id: 'tcp:1500:103.1', pid: 1500, ppid: 700, startTime: '103.1', name: 'my-rust-service',
  directory: '/test-only/rust-api', command: './my-rust-service --port 7001', runtime: 'other',
  executable: '/test-only/rust-api/my-rust-service', source: 'external',
  endpoints: [{ address: '127.0.0.1', port: 7001, family: 'IPv4', url: null }],
  ancestors: [], treeRoot: { pid: 1500, startTime: '103.1', command: './my-rust-service --port 7001' },
}
const all = [listener, python, redis, other, launcher]

try {
  // Use the exact optimized URL imported by the real UI so Radix shares its context.
  const uiModule = await (await page.request.get(new URL('/src/components/ui/IconButton.tsx', baseURL).href)).text()
  const tooltipURL = uiModule.match(/from ["']([^"']*react-tooltip[^"']*)["']/)?.[1]
  assert.ok(tooltipURL, 'Vite must expose the UI tooltip dependency URL')
  await page.route('**/__services_stop_test__', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><div id="root"></div><script type="module">
import RefreshRuntime from '/@react-refresh';
RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
window.__vite_plugin_react_preamble_installed__ = true;
</script><script type="module">
import React from '/node_modules/.vite/deps/react.js';
import ReactDOMClient from '/node_modules/.vite/deps/react-dom_client.js';
import ServicesView from '/src/features/services/ServicesPage.tsx';
import { TooltipProvider } from ${JSON.stringify(tooltipURL)};
import '/src/styles/index.css';
const root = ReactDOMClient.createRoot(document.getElementById('root'));
root.render(React.createElement(TooltipProvider, null, React.createElement(ServicesView, { notify: (title, description) => window.testIPC.notifications.push({ title, description }) })));
</script>` }))
  await page.addInitScript(({ initial }) => {
    const callbacks = new Map(), listeners = new Map()
    let nextId = 1, rows = initial, plans = [], requests = [], scans = 0
    const clone = (value) => JSON.parse(JSON.stringify(value))
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_event, id) => listeners.delete(id) }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback(callback) { const id = nextId++; callbacks.set(id, callback); return id },
      invoke(command, args) {
        if (command === 'scan_services') { scans++; return Promise.resolve({ services: clone(rows), warnings: [] }) }
        if (command === 'stop_service') {
          requests.push(clone(args.request))
          const plan = plans.shift()
          if (!plan) return Promise.reject('Missing test-only stop plan')
          rows = clone(plan.rows)
          return Promise.resolve({ message: plan.message, requiresForce: Boolean(plan.requiresForce), serviceId: args.request.id })
        }
        if (command === 'plugin:window|is_focused' || command === 'plugin:window|is_visible') return Promise.resolve(true)
        if (command === 'plugin:event|listen') { const id = nextId++; listeners.set(id, args); return Promise.resolve(id) }
        if (command === 'plugin:event|unlisten') { listeners.delete(args.eventId); return Promise.resolve() }
        return Promise.reject(new Error('Unexpected test IPC: ' + command))
      },
    }
    const emit = (event) => { for (const [id, entry] of listeners) if (entry.event === event) callbacks.get(entry.handler)({ event, id, payload: null }) }
    window.testIPC = {
      notifications: [],
      stats: () => ({ requests: clone(requests), scans }),
      setRows: (next) => { rows = clone(next); emit('services-changed') },
      plan: (next) => plans.push(next),
    }
  }, { initial: all })
  await page.goto(new URL('/__services_stop_test__', baseURL).href)
  await page.locator('.services-row').first().waitFor()

  const requests = () => page.evaluate(() => window.testIPC.stats().requests)
  const plan = (rows, message = '测试服务已停止。', requiresForce = false) => page.evaluate((next) => window.testIPC.plan(next), { rows, message, requiresForce })
  const setRows = async (rows) => {
    const scans = await page.evaluate(() => window.testIPC.stats().scans)
    await page.evaluate((next) => window.testIPC.setRows(next), rows)
    await page.waitForFunction((before) => window.testIPC.stats().scans > before, scans)
    await page.waitForFunction((expected) => document.querySelectorAll('.services-row').length === expected, rows.length)
  }
  const confirm = async (name) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  const card = (name, pid) => page.locator('.services-row').filter({ hasText: name }).filter({ hasText: `PID ${pid}` }).first()

  // Layout follows 项目管理 without any pinning affordance.
  assert.equal(await page.locator('.services-row').count(), all.length)
  assert.equal(await page.locator('.project-workspace').count(), 1)
  assert.equal(await page.getByRole('button', { name: /置顶/ }).count(), 0, 'service page must not offer pinning')
  assert.equal(await page.locator('.project-detail').count(), 0, 'details stay closed until a service is selected')
  const columns = await page.locator('.services-grid').first().evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length)
  assert.ok(columns >= 2, `service grid should use the project card columns, got ${columns}`)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await page.waitForTimeout(220)
  await page.screenshot({ path: `${artifacts}dockyard-services-layout-light.png` })
  // The native window can be as narrow as 900px; the project-style layout must still fit.
  await page.setViewportSize({ width: 900, height: 720 })
  await page.waitForTimeout(120)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'layout overflows at the 900px minimum window width')
  assert.equal(await page.locator('.services-row').count(), all.length)
  await page.screenshot({ path: `${artifacts}dockyard-services-layout-narrow.png` })
  await page.setViewportSize({ width: 1200, height: 850 })
  await page.evaluate(() => { delete document.documentElement.dataset.theme })

  // Status tabs and runtime-type filter use real row classification.
  await page.getByRole('tab', { name: '启动器' }).click()
  assert.equal(await page.locator('.services-row').count(), 1)
  assert.match(await page.locator('.services-launcher-status').innerText(), /启动器仍运行/)
  await page.getByRole('tab', { name: /^监听中/ }).click()
  assert.equal(await page.locator('.services-row').count(), 4)
  const typeFilter = page.getByLabel('筛选服务类型')
  await typeFilter.selectOption('database')
  assert.equal(await page.locator('.services-row').count(), 1)
  assert.match(await page.locator('.services-row').innerText(), /redis-server/)
  await typeFilter.selectOption('python')
  assert.match(await page.locator('.services-row').innerText(), /python3\.12/)
  await typeFilter.selectOption('other')
  assert.match(await page.locator('.services-row .kind-chip').innerText(), /其他 · my-rust-service/)
  await typeFilter.selectOption('all')
  await page.getByRole('tab', { name: '全部' }).click()
  assert.equal(await page.locator('.services-row').count(), all.length)
  assert.match((await page.locator('.services-counts').innerText()).replace(/\s+/g, ' '), /4 个监听进程.*4 个监听端口.*1 组启动器/)

  // Selecting a card opens the project-style detail panel with the real type and executable.
  await card('test-only-backpack-project', listener.pid).locator('.services-select').click()
  await page.locator('.project-detail').waitFor()
  assert.match(await page.locator('.project-detail').innerText(), /Node\.js/)
  assert.match(await page.locator('.project-detail').innerText(), /\/opt\/homebrew\/bin\/node/)
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await page.waitForTimeout(220)
  await page.screenshot({ path: `${artifacts}dockyard-services-detail-light.png` })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await page.waitForTimeout(220)
  await page.screenshot({ path: `${artifacts}dockyard-services-detail-dark.png` })
  await page.evaluate(() => { delete document.documentElement.dataset.theme })

  // The primary action includes the verified startup chain and requires confirmation.
  await plan([])
  await card('test-only-backpack-project', listener.pid).getByRole('button', { name: '停止服务', exact: true }).click()
  await page.getByRole('heading', { name: '确认停止服务', exact: true }).waitFor()
  assert.match(await page.getByRole('dialog').innerText(), /仅在已识别启动链时同时停止启动器/)
  assert.match(await page.getByRole('dialog').innerText(), /不会关闭终端或编辑器窗口/)
  assert.equal((await requests()).length, 0)
  await confirm('停止服务')
  await page.waitForFunction(() => document.querySelectorAll('.services-row').length === 0)
  assert.deepEqual((await requests())[0], { id: listener.id, scope: 'tree', force: false })

  // Listener-only is explicitly advanced; real launcher metadata is retained after that stop.
  await setRows([listener])
  await page.locator('.services-select').click()
  await page.locator('.services-listener-action').getByRole('button', { name: '仅停止监听进程', exact: true }).click()
  await page.getByRole('heading', { name: '确认仅停止监听进程', exact: true }).waitFor()
  assert.match(await page.getByRole('dialog').innerText(), /构建监控等父进程会保留/)
  await plan([launcher], launcher.warning)
  await confirm('仅停止监听进程')
  await page.waitForFunction(() => document.querySelectorAll('.services-row').length === 1)
  await page.getByRole('button', { name: '停止启动器', exact: true }).first().waitFor()
  assert.deepEqual((await requests())[1], { id: listener.id, scope: 'listener', force: false })
  assert.match(await page.locator('.services-launcher-status').innerText(), /监听已停止 · 启动器仍运行/)
  assert.match(await page.locator('.services-row .services-pid').innerText(), /启动器 PID 1100/)
  assert.match((await page.locator('.services-counts').innerText()).replace(/\s+/g, ' '), /0 个监听进程.*0 个监听端口.*1 组启动器/)
  assert.equal(await page.locator('.services-endpoint').count(), 0)
  assert.equal(await page.locator('.services-row .status-dot.is-running').count(), 0)
  assert.equal(await page.getByRole('button', { name: '仅停止监听进程', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: /在浏览器中打开/ }).count(), 0)
  assert.equal(await page.evaluate(() => window.testIPC.notifications.at(-1).title), '监听停止结果')
  assert.equal(await page.evaluate(() => window.testIPC.notifications.at(-1).description), launcher.warning)
  await plan([])
  await page.getByRole('button', { name: '停止启动器', exact: true }).first().click()
  await page.getByRole('heading', { name: '确认停止启动器', exact: true }).waitFor()
  await confirm('停止启动器')
  await page.waitForFunction(() => document.querySelectorAll('.services-row').length === 0)
  assert.deepEqual((await requests())[2], { id: listener.id, scope: 'tree', force: false })

  // TERM and KILL are separate confirmations, and a stable service ID survives a PID transition.
  await setRows([listener])
  const childLauncher = { ...launcher, pid: 1102, startTime: '98.123456', command: 'node backpack-core/bin/dev', treeRoot: listener.ancestors[0] }
  await plan([childLauncher], '启动器仍在运行，需要另行确认强制终止。', true)
  await card('test-only-backpack-project', listener.pid).getByRole('button', { name: '停止服务', exact: true }).click()
  await confirm('停止服务')
  await page.getByRole('heading', { name: '进程未退出 · 确认强制终止', exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector('.services-row .services-pid')?.textContent.includes('1102'))
  assert.equal((await requests()).length, 4, 'SIGKILL must not be sent automatically')
  assert.equal((await requests())[3].force, false)
  await plan([])
  await confirm('强制终止')
  await page.waitForFunction(() => document.querySelectorAll('.services-row').length === 0)
  assert.deepEqual((await requests())[4], { id: listener.id, scope: 'tree', force: true })

  // An unverified tree falls back to listener-only, with an explicit limited-scope confirmation.
  await setRows([{ ...listener, treeRoot: null }])
  await plan([])
  await card('test-only-backpack-project', listener.pid).getByRole('button', { name: '停止服务', exact: true }).click()
  await page.getByRole('heading', { name: '确认仅停止监听进程', exact: true }).waitFor()
  await confirm('仅停止监听进程')
  await page.waitForFunction(() => document.querySelectorAll('.services-row').length === 0)
  assert.deepEqual((await requests())[5], { id: listener.id, scope: 'listener', force: false })

  // A normal confirmation cannot silently switch to a newly reported tree root.
  await setRows([listener])
  await card('test-only-backpack-project', listener.pid).getByRole('button', { name: '停止服务', exact: true }).click()
  await setRows([{ ...listener, treeRoot: { pid: 1099, startTime: '96.123456', command: 'npm run different' } }])
  await confirm('停止服务')
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
  assert.equal((await requests()).length, 6)
  assert.equal(await page.evaluate(() => window.testIPC.notifications.at(-1).title), '服务已变化')

  // A listener-only confirmation cannot be reused after its row becomes a live launcher.
  await setRows([listener])
  await page.locator('.services-select').click()
  await page.locator('.services-listener-action').getByRole('button', { name: '仅停止监听进程', exact: true }).click()
  await setRows([launcher])
  await page.waitForFunction(() => document.querySelector('.services-row .services-pid')?.textContent.includes('启动器 PID 1100'))
  await confirm('仅停止监听进程')
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
  assert.equal((await requests()).length, 6)
  assert.equal(await page.evaluate(() => window.testIPC.notifications.at(-1).title), '服务已变化')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ ok: true, checks: [
    'project-style grid and right detail panel, no pinning affordance',
    'status tabs (all/listening/launcher) filter real rows',
    'runtime type filter covers database, python and other executables',
    'counts reflect unique listening PIDs, ports and launcher groups',
    'detail panel shows real runtime, executable and confirmed targets',
    'primary service stop uses confirmed tree scope',
    'listener-only is explicit advanced action',
    'launcher-only remains visible and actionable with actual launcher PID',
    'launcher-only excludes listening counts, endpoints and browser link',
    'residual launcher stop uses tree scope',
    'force requires separate confirmation',
    'force accepts captured launcher PID transition under stable service ID',
    'no-tree fallback confirms listener-only scope',
    'changed normal tree root refuses stale confirmation',
    'listener-to-launcher transition refuses stale listener confirmation',
    'no horizontal overflow at 1200px and at the 900px native minimum width',
    'zero pageerrors',
  ], testOnlyFixtures: true }, null, 2))
} catch (error) {
  console.error('Browser errors:', errors)
  console.error('Test state:', await page.evaluate(() => ({ text: document.body.innerText.slice(0, 4000), state: window.testIPC?.stats(), notifications: window.testIPC?.notifications })).catch(() => 'unavailable'))
  throw error
} finally { await browser.close() }
