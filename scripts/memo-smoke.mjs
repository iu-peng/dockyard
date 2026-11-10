// 备忘录页的浏览器回归测试：紧凑列表、置顶排序、筛选搜索、快捷键与片段插入。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const baseURL = process.env.PROTOTYPE_URL || 'http://127.0.0.1:5173/'
const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', headless: true, args: ['--disable-gpu'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const errors = []
page.setDefaultTimeout(8000)
page.on('pageerror', (error) => errors.push(error.message))

try {
  await page.goto(baseURL, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '备忘录', exact: true }).click()
  await page.getByRole('heading', { name: '备忘录', exact: true }).waitFor()

  // 紧凑列表：行高受控，标题与摘要各占一行。
  assert.equal(await page.locator('.memo-row').count(), 3, '应有 3 条备忘录')
  const rowHeight = await page.locator('.memo-row').first().evaluate((row) => row.getBoundingClientRect().height)
  assert.ok(rowHeight < 48, `列表行应更紧凑，实际高度 ${rowHeight}`)

  // 置顶：刚置顶的条目跳到置顶组最前，计数同步更新。
  await page.locator('.memo-row').nth(2).hover()
  await page.locator('.memo-row').nth(2).locator('.memo-row-pin').click()
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.memo-row').first().locator('.memo-item-name').innerText(), 'Atlas 本地调试', '置顶后应排到最前')
  assert.match(await page.locator('.memo-count').innerText(), /置顶 3/)

  // 置顶筛选与搜索过滤。
  await page.locator('.memo-filters button').nth(1).click()
  await page.waitForTimeout(150)
  assert.equal(await page.locator('.memo-row').count(), 3, '置顶筛选应只剩 3 条')
  await page.locator('.memo-filters button').nth(0).click()
  await page.locator('.memo-list-tools input').fill('发布前')
  await page.waitForTimeout(150)
  assert.equal(await page.locator('.memo-row').count(), 1, '搜索应只剩 1 条')
  await page.locator('.memo-list-tools input').fill('')
  await page.waitForTimeout(150)

  // ⌘N 新建并聚焦标题；Tab 从标题跳到正文。
  await page.keyboard.press('Meta+n')
  await page.waitForTimeout(250)
  assert.equal(await page.locator('.memo-row').count(), 4, '⌘N 应新建一条备忘录')
  assert.equal(await page.locator('.memo-title-input').evaluate((input) => document.activeElement === input), true, '新建后应聚焦标题输入框')
  await page.keyboard.press('Tab')
  assert.equal(await page.locator('.memo-editor').evaluate((area) => document.activeElement === area), true, 'Tab 应从标题跳到正文')

  // 编辑标题与正文，统计与自动保存同步。
  await page.locator('.memo-title-input').fill('临时记录')
  await page.locator('.memo-editor').fill('第一行\n第二行')
  await page.waitForTimeout(600)
  assert.equal(await page.locator('.memo-row.active .memo-item-name').innerText(), '临时记录')
  assert.match(await page.locator('.memo-editor-footer').innerText(), /7 字符/)
  assert.match(await page.locator('.memo-editor-footer').innerText(), /2 行/)

  // 更多菜单：插入代码块、待办项与时间戳。
  await page.locator('.memo-toolbar-actions').getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '插入代码块' }).click()
  await page.waitForTimeout(200)
  assert.match(await page.locator('.memo-editor').inputValue(), /```/, '应插入代码块')
  await page.locator('.memo-toolbar-actions').getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '插入待办项' }).click()
  await page.waitForTimeout(200)
  assert.match(await page.locator('.memo-editor').inputValue(), /- \[ \] /, '应插入待办项')
  await page.locator('.memo-toolbar-actions').getByRole('button', { name: '插入时间戳' }).click()
  await page.waitForTimeout(200)
  assert.match(await page.locator('.memo-editor').inputValue(), /\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\]/, '应插入时间戳')

  // 删除需要确认，确认后条目消失。
  await page.locator('.memo-toolbar-actions').getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '删除备忘录' }).click()
  await page.getByRole('button', { name: '删除备忘录', exact: true }).last().click()
  await page.waitForTimeout(250)
  assert.equal(await page.locator('.memo-row').count(), 3, '删除后应剩 3 条')

  // ⌘1–⌘9 直接跳到列表中的第 N 条。
  await page.locator('.memo-row').first().click()
  const secondName = await page.locator('.memo-row').nth(1).locator('.memo-item-name').innerText()
  await page.keyboard.press('Meta+2')
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.memo-row.active .memo-item-name').innerText(), secondName, '⌘2 应切换到第二条备忘录')

  assert.deepEqual(errors, [], `浏览器运行错误：${errors.join('; ')}`)
  console.log(JSON.stringify({ ok: true, checks: ['紧凑列表行高', '置顶跳到最前与计数', '置顶筛选', '搜索过滤', '⌘N 新建并聚焦标题', 'Tab 从标题跳到正文', '字符与行数统计', '插入代码块', '插入待办项', '插入时间戳', '删除确认流程', '⌘2 切换条目'], rowHeight }, null, 2))
} catch (error) {
  console.error('Browser errors:', errors)
  throw error
} finally { await browser.close() }
