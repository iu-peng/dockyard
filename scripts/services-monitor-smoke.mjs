// Test-only IPC/timer harness. No shim or fixture is included in production code.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const baseURL = process.env.PROTOTYPE_URL || 'http://127.0.0.1:5173/'
const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', headless: true, args: ['--disable-gpu'] })
const page = await browser.newPage()
const errors = []
page.setDefaultTimeout(5000)
page.on('pageerror', (error) => errors.push(error.message))
try {
  await page.route('**/__services_monitor_test__', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><div id="root"></div><script type="module">
import React from '/node_modules/.vite/deps/react.js';
import ReactDOMClient from '/node_modules/.vite/deps/react-dom_client.js';
import ReactDOM from '/node_modules/.vite/deps/react-dom.js';
const { createRoot } = ReactDOMClient;
const { flushSync } = ReactDOM;
import { useServiceMonitor } from '/src/features/services/hooks/useServiceMonitor.ts';
const root = createRoot(document.getElementById('root'));
function Harness() { const monitor = useServiceMonitor(); window.monitor = monitor; return React.createElement('output', null, monitor.error ? 'unknown' : monitor.lastUpdated ? 'known' : 'pending'); }
window.mount = () => flushSync(() => root.render(React.createElement(Harness)));
window.unmount = () => flushSync(() => root.render(null));
window.mount();
</script>` }))
  await page.addInitScript(() => {
    const callbacks = new Map(), listeners = new Map(), registrations = [], pending = [], timers = new Map()
    let nextId = 1, active = 0, maximum = 0, count = 0, focused = true, visible = true, delayListeners = false
    const originalTimeout = window.setTimeout.bind(window)
    window.setTimeout = (callback, delay, ...args) => {
      if ([0, 3000, 10000].includes(delay)) { const id = nextId++; timers.set(id, { delay, callback: () => callback(...args) }); return id }
      return originalTimeout(callback, delay, ...args)
    }
    const originalClear = window.clearTimeout.bind(window)
    window.clearTimeout = (id) => { timers.delete(id); originalClear(id) }
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_event, id) => listeners.delete(id) }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback(callback) { const id = nextId++; callbacks.set(id, callback); return id },
      invoke(command, args) {
        if (command === 'scan_services') {
          active++; count++; maximum = Math.max(maximum, active)
          return new Promise((resolve, reject) => pending.push({ resolve: (value) => { active--; resolve(value) }, reject: (error) => { active--; reject(error) } }))
        }
        if (command === 'plugin:window|is_focused') return Promise.resolve(focused)
        if (command === 'plugin:window|is_visible') return Promise.resolve(visible)
        if (command === 'plugin:event|listen') {
          const id = nextId++
          listeners.set(id, args)
          return delayListeners ? new Promise((resolve) => registrations.push(() => resolve(id))) : Promise.resolve(id)
        }
        if (command === 'plugin:event|unlisten') { listeners.delete(args.eventId); return Promise.resolve() }
        return Promise.reject(new Error('Unexpected test IPC: ' + command))
      },
    }
    window.testIPC = {
      stats: () => ({ active, maximum, count, timers: [...timers.values()].map((timer) => timer.delay), listeners: listeners.size, registrations: registrations.length }),
      resolve: (warnings = []) => { if (!pending.length) throw Error('No pending scan'); pending.shift().resolve({ services: [], warnings }) },
      reject: () => pending.shift().reject('test-only scan failure'),
      emit: (event) => { for (const [id, entry] of listeners) if (entry.event === event) callbacks.get(entry.handler)({ event, id, payload: null }) },
      fire: (delay) => { const timer = [...timers.entries()].find(([, value]) => value.delay === delay); if (!timer) throw Error('Missing timer ' + delay); timers.delete(timer[0]); timer[1].callback() },
      focus: (value) => { focused = value },
      visible: (value) => { visible = value },
      documentVisible: (value) => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: value ? 'visible' : 'hidden' }); document.dispatchEvent(new Event('visibilitychange')) },
      delayListeners: (value) => { delayListeners = value },
      releaseListeners: () => { for (const resolve of registrations.splice(0)) resolve() },
    }
  })
  await page.goto(new URL('/__services_monitor_test__', baseURL).href)
  const waitCount = (count) => page.waitForFunction((expected) => window.testIPC.stats().count === expected, count)
  const settle = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const stats = () => page.evaluate(() => window.testIPC.stats())
  const resolve = async (warnings = []) => { await page.evaluate((value) => window.testIPC.resolve(value), warnings); await settle() }
  await waitCount(1)
  await page.evaluate(() => { for (let i = 0; i < 8; i++) window.monitor.refresh() })
  assert.equal((await stats()).count, 1, 'manual requests coalesce while scan pending')
  await resolve(['superseded response'])
  assert.equal(await page.evaluate(() => window.monitor.lastUpdated), null, 'superseded response must not apply')
  assert.ok((await stats()).timers.includes(0))
  await page.evaluate(() => window.testIPC.fire(0)); await waitCount(2)
  await resolve(['retained snapshot'])
  assert.ok((await stats()).timers.includes(3000), 'focused visible native window uses 3s')
  assert.equal(await page.locator('output').innerText(), 'known')
  await page.evaluate(() => window.monitor.refresh()); await waitCount(3)
  await page.evaluate(() => window.testIPC.reject()); await settle()
  assert.deepEqual(await page.evaluate(() => window.monitor.warnings), ['retained snapshot'], 'failed scan retains prior snapshot')
  assert.equal(await page.locator('output').innerText(), 'unknown')
  await page.evaluate(() => window.testIPC.emit('process-state')); await waitCount(4); await resolve()
  await page.evaluate(() => window.testIPC.emit('services-changed')); await waitCount(5); await resolve()
  await page.evaluate(() => { window.testIPC.focus(false); window.testIPC.emit('tauri://blur') }); await waitCount(6); await resolve()
  assert.ok((await stats()).timers.includes(10000), 'native blur selects 10s')
  await page.evaluate(() => { window.testIPC.focus(true); window.testIPC.visible(false); window.testIPC.emit('tauri://focus') }); await waitCount(7); await resolve()
  assert.ok((await stats()).timers.includes(10000), 'hidden native window selects 10s even if focused')
  await page.evaluate(() => { window.testIPC.visible(true); window.testIPC.documentVisible(false) }); await waitCount(8); await resolve()
  assert.ok((await stats()).timers.includes(10000), 'hidden document selects 10s')
  await page.evaluate(() => window.testIPC.documentVisible(true)); await waitCount(9); await resolve()
  assert.ok((await stats()).timers.includes(3000))
  await page.evaluate(() => window.testIPC.fire(3000)); await waitCount(10)
  await page.evaluate(() => { window.unmount(); window.mount() }); await settle()
  assert.equal((await stats()).count, 10, 'remount waits for old in-flight IPC')
  await resolve(['old unmounted result']); await waitCount(11)
  assert.equal(await page.evaluate(() => window.monitor.lastUpdated), null, 'unmounted scan cannot update remount')
  await resolve()
  assert.equal((await stats()).maximum, 1, 'scan IPC never overlaps')
  await page.evaluate(() => window.unmount()); await settle()
  assert.equal((await stats()).timers.length, 0, 'unmount clears polling timer')
  assert.equal((await stats()).listeners, 0, 'unmount removes all registered native listeners')
  await page.evaluate(() => { window.testIPC.delayListeners(true); window.mount() }); await waitCount(12)
  await page.evaluate(() => window.unmount())
  await page.evaluate(() => window.testIPC.releaseListeners()); await settle()
  // onFocusChanged registers blur only after the delayed focus registration resolves.
  await page.evaluate(() => window.testIPC.releaseListeners()); await settle()
  await resolve()
  assert.equal((await stats()).listeners, 0, 'late event registrations immediately dispose after unmount')
  assert.equal((await stats()).timers.length, 0)
  await page.evaluate(() => { window.testIPC.emit('process-state'); window.testIPC.emit('services-changed'); window.testIPC.documentVisible(false) }); await settle()
  assert.equal((await stats()).count, 12, 'events after unmount do not scan')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ ok: true, checks: ['immediate scan', 'manual refresh coalescing', 'superseded response suppression', 'scan failure preserves snapshot and unknown status', 'process-state refresh', 'services-changed refresh', 'native focus/visibility and document visibility polling intervals', 'timer triggers scan', 'cross-remount IPC serialization', 'unmounted response ignored', 'timer and listener cleanup', 'late listener registration cleanup', 'no events after unmount', 'maximum concurrent scan IPC = 1'], contract: 'test-only scan responses always services:[]; snapshot identity exercised with warning markers' }, null, 2))
} catch (error) {
  console.error('Browser errors:', errors)
  console.error('Harness:', await page.evaluate(() => ({ body: document.body.innerText, ipc: window.testIPC?.stats(), monitorLoaded: Boolean(window.monitor) })))
  throw error
} finally { await browser.close() }
