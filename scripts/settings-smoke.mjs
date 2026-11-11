import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1200, height: 850 }, reducedMotion: 'reduce' })
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

try {
  // Exercise the normal App → Workspace → SettingsPage entry with test-only IPC.
  await page.addInitScript(() => {
    let nextId = 1
    let ignored = [
      { id: 'delete-me', name: '待删除项目', path: '/Users/test/workspace/a-very-long-directory-name/'.repeat(3) },
      { id: 'restore-me', name: '待恢复项目', path: '/Users/test/workspace/restore-me' },
    ]
    let pendingDelete
    const roots = ['/Users/test/workspace']
    const requests = []
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback() { return nextId++ },
      unregisterCallback() {},
      invoke(command, args) {
        if (command === 'get_bootstrap') return Promise.resolve({ projects: [], scanRoots: [...roots], dataDir: '/Users/test/Library/Application Support/com.dockyard.dev' })
        if (command === 'plugin:dialog|open') return Promise.resolve('/Users/test/new-root')
        if (command === 'add_scan_root') { roots.push(args.path); return Promise.resolve([]) }
        if (command === 'get_clipboard_items') return Promise.resolve([])
        if (command === 'get_clipboard_paused') return Promise.resolve(false)
        if (command === 'get_ignored_projects') return Promise.resolve(structuredClone(ignored))
        if (command === 'get_theme') return Promise.resolve('dark')
        if (command === 'set_theme') return Promise.resolve()
        if (command === 'plugin:event|listen') return Promise.resolve(nextId++)
        if (command.startsWith('plugin:window|') || command === 'plugin:event|unlisten') return Promise.resolve()
        if (command === 'delete_ignored_project') {
          requests.push(args.id)
          return new Promise((resolve, reject) => { pendingDelete = { id: args.id, resolve, reject } })
        }
        if (command === 'restore_project') {
          ignored = ignored.filter((project) => project.id !== args.id)
          return Promise.resolve([])
        }
        return Promise.reject(new Error('Unexpected test IPC ' + command))
      },
    }
    window.testIPC = {
      requests,
      addIgnored(project) { ignored.push(project) },
      finishDelete(error) {
        const pending = pendingDelete
        pendingDelete = undefined
        if (error) pending.reject(error)
        else {
          ignored = ignored.filter((project) => project.id !== pending.id)
          pending.resolve(structuredClone(ignored))
        }
      },
    }
  })
  await page.goto(process.env.PROTOTYPE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /^设置/ }).click()
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor()
  await page.getByRole('button', { name: '删除 待删除项目 的应用记录' }).waitFor()
  assert.equal(await page.locator('.settings-view select').count(), 0)
  assert.ok(await page.getByRole('group', { name: '外观主题' }).evaluate((element) => element.getBoundingClientRect().height) <= 30)
  await page.getByRole('button', { name: '添加扫描目录', exact: true }).click()
  await page.locator('.scan-directory strong[title="/Users/test/new-root"]').waitFor()

  const editor = page.getByRole('button', { name: /默认项目编辑器/ })
  await editor.click()
  assert.equal(await page.getByRole('menuitemradio').count(), 3)
  await page.getByRole('menuitemradio', { name: 'Cursor' }).click()
  assert.match(await editor.getAttribute('aria-label'), /Cursor/)
  await editor.focus()
  await page.keyboard.press('ArrowDown')
  await page.getByRole('menuitemradio', { name: 'Cursor' }).waitFor()
  await page.getByRole('menuitemradio', { name: 'Cursor' }).focus()
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => document.activeElement?.textContent === 'Finder')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.settings-editor-trigger')?.textContent === 'Finder')
  assert.match(await editor.getAttribute('aria-label'), /Finder/)

  for (const theme of ['浅色', '深色']) {
    await page.getByRole('button', { name: theme, exact: true }).click()
    await editor.click()
    assert.equal(await page.getByRole('menu').isVisible(), true)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.settings-scroll').evaluate((element) => element.scrollWidth <= element.clientWidth), true)
  }
  await page.setViewportSize({ width: 900, height: 700 })
  assert.equal(await page.locator('.settings-scroll').evaluate((element) => element.scrollWidth <= element.clientWidth), true)

  const remove = page.getByRole('button', { name: '删除 待删除项目 的应用记录' })
  await remove.click()
  const dialog = page.getByRole('dialog', { name: '删除项目记录？' })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.testIPC.requests), [])

  await remove.click()
  await dialog.getByRole('button', { name: '删除应用记录', exact: true }).click()
  assert.equal(await dialog.getByRole('button', { name: '正在删除…' }).isDisabled(), true)
  assert.equal(await dialog.getByRole('button', { name: '取消', exact: true }).isDisabled(), true)
  await page.keyboard.press('Escape')
  assert.equal(await dialog.isVisible(), true)
  await page.evaluate(() => window.testIPC.finishDelete('模拟数据库写入失败'))
  await dialog.getByRole('button', { name: '删除应用记录', exact: true }).waitFor()
  assert.equal(await dialog.isVisible(), true)
  assert.equal(await page.locator('.ignored-project').filter({ hasText: '待删除项目' }).count(), 1)

  await dialog.getByRole('button', { name: '删除应用记录', exact: true }).click()
  await page.evaluate(() => window.testIPC.finishDelete())
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await remove.count(), 0)
  assert.deepEqual(await page.evaluate(() => window.testIPC.requests), ['delete-me', 'delete-me'])
  await page.getByRole('button', { name: '恢复 待恢复项目', exact: true }).click()
  await page.getByText('没有被忽略的项目', { exact: true }).waitFor()
  await page.getByRole('button', { name: '项目管理', exact: true }).click()
  await page.evaluate(() => window.testIPC.addIgnored({ id: 'shortcut', name: '快捷键刷新项目', path: '/Users/test/shortcut' }))
  await page.keyboard.press('Meta+,')
  await page.getByRole('button', { name: '恢复 快捷键刷新项目', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ ok: true, checks: ['设置页正常入口', '紧凑主题按钮组', '扫描目录添加后即时刷新', '自定义编辑器菜单', '键盘选择', '浅深色与窄窗口', '删除取消', '异步禁用与关闭保护', '失败保留对话框', '删除成功刷新', '恢复与空状态', '快捷键进入设置刷新'] }, null, 2))
} finally {
  await browser.close()
}
