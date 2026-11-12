import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 900, height: 600 }, timezoneId: 'Asia/Shanghai' })
const errors = []
const longDescription = '分钟提醒详情：\n' + '核对实验数据并整理测试记录。'.repeat(6) + '完成确认'
page.on('pageerror', (error) => errors.push(error.message))
page.setDefaultTimeout(5000)

try {
  // Run the built frontend with test IPC; Rust tests cover the scheduling calculation.
  const serve = async (route) => {
    const path = new URL(route.request().url()).pathname
    const contentType = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html'
    await route.fulfill({ contentType, body: await readFile(new URL(path === '/' ? '../dist/index.html' : '../dist' + path, import.meta.url)) })
  }
  await page.route('https://dockyard.test/**', serve)
  const mockNative = (initial) => {
    let callbackId = 0
    const callbacks = new Map()
    const subscriptions = new Map()
    let requestedView = sessionStorage.getItem('requested-view')
    const deferNavigation = sessionStorage.getItem('defer-navigation') === 'true'
    let finishNavigation
    let items = initial
    let nextId = items.length
    const openRequests = []
    const project = {
      id: 'test-project', name: '示例项目', path: '/test/project', kind: 'Web', initials: 'PR',
      tone: 'mint', command: 'pnpm dev', packageManager: 'pnpm', status: 'stopped', runnable: true, manual: false, updated: '',
    }
    const service = {
      id: 'test-service', name: '示例服务', pid: 1234, ppid: 1, uid: 501, startTime: '100',
      directory: '/test/project', command: 'node server.js', runtime: 'node', source: 'external', status: 'running',
      endpoints: [{ address: '127.0.0.1', port: 4000, family: 'IPv4', url: null }],
      ancestors: [], treeRoot: null, canStop: true, warning: null,
    }
    let permission = "notDetermined"
    const tests = []
    const nextAt = Date.parse('2026-10-30T09:00:00+08:00') / 1000
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(_event, id) { subscriptions.delete(id) } }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback(callback) { const id = ++callbackId; callbacks.set(id, callback); return id },
      unregisterCallback(id) { callbacks.delete(id) },
      async invoke(command, args) {
        switch (command) {
          case 'get_bootstrap': return { projects: [project], scanRoots: [], dataDir: '/test' }
          case 'get_clipboard_items':
          case 'get_ignored_projects': return []
          case 'get_clipboard_paused': return false
          case 'get_theme': return 'dark'
          case 'set_theme': return args.theme
          case 'plugin:event|listen': {
            const id = ++callbackId
            subscriptions.set(id, args)
            return id
          }
          case 'plugin:event|unlisten': subscriptions.delete(args.eventId); return
          case 'get_requested_main_view':
            return deferNavigation ? new Promise((resolve) => { finishNavigation = resolve }) : requestedView
          case 'get_project_scripts':
          case 'get_project_logs': return []
          case 'scan_services': return { services: [service], warnings: [] }
          case 'plugin:window|is_focused':
          case 'plugin:window|is_visible': return true
          case 'show_main_window': openRequests.push(args.view); return
          case 'hide_quick_window': return
          case 'get_reminders': return structuredClone(items)
          case 'preview_reminder': return nextAt
          case 'save_reminder': {
            const item = { ...args.draft, id: args.id ?? String(++nextId), nextAt: args.draft.enabled ? nextAt : null }
            items = [...items.filter((old) => old.id !== item.id), item]
            return structuredClone(items)
          }
          case 'delete_reminder':
            items = items.filter((item) => item.id !== args.id)
            return structuredClone(items)
          case 'reminder_notification_status':
            if (args.request) permission = 'enabled'
            return permission
          case 'test_reminder': {
            const { id, title, description, delivery } = items.find((item) => item.id === args.id)
            tests.push({ id, title, description, delivery })
            return { notificationError: null }
          }
          default: throw new Error('Unexpected test IPC ' + command)
        }
      },
    }
    window.reminderTest = () => ({ items, tests, openRequests })
    window.testNavigation = {
      listening() { return [...subscriptions.values()].some(({ event }) => event === 'navigate-to') },
      finish(view) { finishNavigation(view) },
      pending() { return Boolean(finishNavigation) },
      emit(view) {
        requestedView = view
        for (const [id, subscription] of subscriptions) {
          if (subscription.event === 'navigate-to') {
            callbacks.get(subscription.handler)?.({ event: 'navigate-to', id, payload: view })
          }
        }
      },
    }
  }
  await page.addInitScript(mockNative, [])

  await page.goto('https://dockyard.test/')
  // A native click while already running switches the active page.
  await page.waitForFunction(() => window.testNavigation.listening())
  await page.evaluate(() => window.testNavigation.emit('reminders'))
  await page.getByRole('heading', { name: '通知提醒', exact: true }).waitFor()
  await page.getByRole('button', { name: '项目管理', exact: true }).click()
  const projectCard = page.locator('.projects-view .project-row').first()
  await projectCard.click({ position: { x: 160, y: 54 } })
  await page.locator('.projects-view .project-detail').waitFor()
  await page.getByRole('button', { name: '本地服务', exact: true }).click()
  const serviceCard = page.locator('.services-view .services-row').first()
  await serviceCard.getByText('PID 1234', { exact: true }).click({ force: true })
  await page.getByRole('complementary', { name: '服务详情' }).waitFor()
  await page.getByRole('button', { name: '通知', exact: true }).click()
  await page.getByText('还没有提醒事项', { exact: true }).waitFor()
  await page.getByRole('button', { name: '启用系统通知' }).click()
  await page.getByText('系统通知已启用', { exact: true }).waitFor()
  await page.getByRole('button', { name: '新建提醒', exact: true }).click()
  await page.getByLabel('标题', { exact: true }).fill('提交月报')
  await page.getByLabel('描述', { exact: false }).fill('检查并发送统计')
  await page.getByLabel('重复').selectOption('hourly')
  await page.getByLabel('间隔（小时）').fill('4')
  await page.getByLabel('起始日期和时间').fill('2026-10-01T09:00')
  await page.getByLabel('重复').selectOption('weekly')
  await page.getByLabel('提醒日').selectOption('5')
  await page.getByLabel('重复').selectOption('monthly')
  await page.getByLabel('提醒日').selectOption('last')
  await page.getByLabel('提醒时间').fill('09:00')
  await page.getByRole('status').filter({ hasText: '10月30日' }).waitFor()
  await page.getByRole('button', { name: '保存提醒' }).click()
  const cards = page.locator('.project-list .project-row')
  const row = cards.filter({ hasText: '提交月报' })
  await row.waitFor()
  assert.match(await row.innerText(), /月末最后一个工作日 09:00/)
  assert.deepEqual(await page.evaluate(() => window.reminderTest().items[0].schedule), { kind: 'monthly', edge: 'last', time: '09:00' })

  const menu = (title) => page.getByRole('button', { name: title + ' 更多操作' }).click()
  await menu('提交月报')
  await page.getByRole('menuitem', { name: '暂停提醒' }).click()
  await row.getByText(/已暂停/).waitFor()
  await page.getByRole('tab', { name: '已暂停' }).click()
  await menu('提交月报')
  await page.getByRole('menuitem', { name: '恢复提醒' }).click()
  await page.getByText('没有匹配的提醒').waitFor()
  await page.getByRole('tab', { name: '全部' }).click()
  await row.getByText('检查并发送统计', { exact: true }).click({ force: true })
  const drawer = page.getByRole('complementary', { name: '编辑提醒' })
  await drawer.waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  await drawer.getByLabel('标题', { exact: true }).fill('核对月报')
  await page.getByRole('button', { name: '保存提醒' }).click()
  await cards.filter({ hasText: '核对月报' }).waitFor()

  await page.getByRole('button', { name: '新建提醒', exact: true }).click()
  await page.getByLabel('标题', { exact: true }).fill('分钟测试')
  await page.getByLabel('描述', { exact: false }).fill(longDescription)
  await page.getByLabel('重复').selectOption('minutely')
  assert.equal(await page.getByLabel('间隔（分钟）').inputValue(), '1')
  await page.getByLabel('间隔（分钟）').fill('2')
  await page.getByLabel('提醒方式').selectOption('system')
  await page.getByRole('button', { name: '保存提醒' }).click()
  await cards.filter({ hasText: '分钟测试' }).getByText(/每 2 分钟/).waitFor()
  const minuteCard = cards.filter({ hasText: '分钟测试' })
  const truncated = minuteCard.locator('.reminder-description [aria-hidden="true"]')
  await truncated.waitFor()
  assert.match(await truncated.innerText(), /^分钟提醒详情：.*….+完成确认$/)
  assert.equal(await minuteCard.locator('.reminder-description').evaluate((line) => getComputedStyle(line).whiteSpace), 'nowrap')
  assert.equal(await minuteCard.locator('.reminder-delivery-icons svg').count(), 1)
  assert.equal(await cards.filter({ hasText: '核对月报' }).locator('.reminder-delivery-icons svg').count(), 2)
  await minuteCard.getByText('下次提醒', { exact: true }).waitFor()
  const beforeTests = await page.evaluate(() => window.reminderTest().items)
  assert.equal(beforeTests.find((item) => item.title === '分钟测试').schedule.minutes, 2)

  await page.getByRole('button', { name: '测试 分钟测试' }).click()
  await page.getByRole('button', { name: '测试 核对月报' }).click()
  assert.equal(await drawer.count(), 0, '测试按钮不得触发卡片编辑')
  assert.equal(await cards.first().getByRole('group', { name: /操作/ }).getByRole('button').count(), 2)
  assert.deepEqual(await page.evaluate(() => window.reminderTest().tests), [
    { id: '2', title: '分钟测试', description: longDescription, delivery: 'system' },
    { id: '1', title: '核对月报', description: '检查并发送统计', delivery: 'both' },
  ])
  assert.deepEqual(await page.evaluate(() => window.reminderTest().items), beforeTests)
  await page.getByLabel('搜索提醒').fill('分钟提醒详情')
  assert.equal(await cards.count(), 1)
  await page.getByRole('button', { name: '清除搜索' }).click()
  await cards.nth(1).waitFor()

  await page.setViewportSize({ width: 1600, height: 850 })
  assert.equal(await page.locator('.reminder-grid').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length), 2)
  await page.setViewportSize({ width: 900, height: 600 })
  const backgrounds = []
  for (const [label, theme] of [['浅色', 'light'], ['深色', 'dark']]) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme)
    await page.evaluate(async () => {
      const transitions = document.getAnimations().filter((animation) => animation instanceof CSSTransition)
      await Promise.allSettled(transitions.map((animation) => animation.finished))
    })
    backgrounds.push(await cards.first().evaluate((node) => getComputedStyle(node).backgroundColor))
    assert.ok(await page.locator('.project-list').evaluate((node) => node.scrollWidth <= node.clientWidth))
    if (process.env.REMINDER_SCREENSHOT) {
      await page.screenshot({ animations: 'disabled', path: process.env.REMINDER_SCREENSHOT.replace(/\.png$/, `-${theme}.png`) })
    }
  }
  assert.notEqual(...backgrounds)

  const panel = await browser.newPage({ viewport: { width: 340, height: 540 }, timezoneId: 'Asia/Shanghai' })
  panel.on('pageerror', (error) => errors.push(error.message))
  await panel.route('https://dockyard.test/**', serve)
  await panel.addInitScript(mockNative, beforeTests)
  await panel.goto('https://dockyard.test/?panel=1')
  await panel.getByRole('button', { name: '通知', exact: true }).click()
  assert.equal(await panel.getByRole('button', { name: '备忘录', exact: true }).count(), 0)
  await panel.getByLabel('搜索提醒').fill('分钟提醒详情')
  await panel.getByTitle(longDescription, { exact: true }).waitFor()
  assert.equal(await panel.locator('.panel-reminder-card').count(), 1)
  await panel.getByRole('button', { name: '测试 分钟测试' }).click()
  assert.equal(await panel.evaluate(() => window.reminderTest().tests[0].id), '2')
  const panelMenu = () => panel.getByRole('button', { name: '分钟测试 更多操作' }).click()
  const panelCard = panel.locator('.panel-reminder-card')
  await panelMenu()
  await panel.getByRole('menuitem', { name: '暂停提醒' }).click()
  await panelCard.getByText(/已暂停/).waitFor()
  await panelMenu()
  await panel.getByRole('menuitem', { name: '恢复提醒' }).click()
  await panelCard.getByText(/10月30日/).waitFor()

  await panelMenu()
  await panel.getByRole('menuitem', { name: '删除提醒' }).click()
  const confirmPanelDelete = panel.getByRole('alertdialog', { name: '删除提醒？' })
  await confirmPanelDelete.getByRole('button', { name: '取消' }).click()
  assert.equal(await panelCard.count(), 1)
  await panelMenu()
  await panel.getByRole('menuitem', { name: '删除提醒' }).click()
  await confirmPanelDelete.getByRole('button', { name: '删除提醒' }).click()
  await panel.getByText('没有匹配的提醒', { exact: true }).waitFor()
  assert.deepEqual(await panel.evaluate(() => window.reminderTest().openRequests), [])
  await panel.close()

  for (const title of ['核对月报', '分钟测试']) {
    await menu(title)
    await page.getByRole('menuitem', { name: '删除提醒' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '删除提醒' }).click()
    await cards.filter({ hasText: title }).waitFor({ state: 'detached' })
  }
  await page.getByText('还没有提醒事项', { exact: true }).waitFor()
  // A request made before listeners exist survives cold webview startup.
  await page.evaluate(() => sessionStorage.setItem('requested-view', 'reminders'))
  await page.reload()
  await page.getByRole('heading', { name: '通知提醒', exact: true }).waitFor()

  // A newer live click wins over an older in-flight startup response.
  await page.evaluate(() => sessionStorage.setItem('defer-navigation', 'true'))
  await page.reload()
  await page.waitForFunction(() => window.testNavigation.pending())
  await page.evaluate(() => {
    window.testNavigation.emit('services')
    window.testNavigation.finish('reminders')
  })
  await page.getByRole('heading', { name: '本地服务', exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: '通知提醒', exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  console.log('提醒页面通过：双列、单行中间省略、图标和分段按钮、右侧编辑、项目与服务整卡点击、独立操作按钮、菜单栏通知、排程与浅深主题。')
} finally {
  await browser.close()
}
