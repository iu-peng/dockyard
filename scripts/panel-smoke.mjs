// 菜单栏悬浮面板的浏览器回归测试：紧凑行高、状态圆点、标签页结构。
// 另含主窗口备忘录去外框与顶部压缩的断言。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const baseURL = process.env.PROTOTYPE_URL || 'http://127.0.0.1:5173/'
const hexToRgb = (hex) => {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map((char) => char + char).join('') : value
  return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16)).join(', ')
}
const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', headless: true, args: ['--disable-gpu'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const errors = []
page.setDefaultTimeout(8000)
page.on('pageerror', (error) => errors.push(error.message))

try {
  // 主窗口：备忘录主内容去掉外框并铺满，顶部区域压缩，选中态有明确颜色。
  await page.goto(baseURL, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '备忘录', exact: true }).click()
  await page.getByRole('heading', { name: '备忘录', exact: true }).waitFor()

  const workspaceBox = await page.locator('.memo-workspace').boundingBox()
  const viewBox = await page.locator('.memos-view').boundingBox()
  assert.ok(Math.abs(workspaceBox.width - viewBox.width) < 2, `备忘录主内容应铺满视图，实际 ${workspaceBox.width} vs ${viewBox.width}`)
  const headerHeight = await page.locator('.memos-view .view-header').evaluate((el) => el.getBoundingClientRect().height)
  assert.ok(headerHeight <= 60, `顶部区域应更紧凑，实际高度 ${headerHeight}`)
  const filterColor = await page.locator('.memo-filters button.active').evaluate((el) => getComputedStyle(el).color)
  assert.notEqual(filterColor, 'rgb(135, 145, 136)', '筛选选中态应有明显颜色区分')

  // 悬浮面板：紧凑项目行、状态圆点、标签选中态与内容高度。
  const panel = await context.newPage()
  panel.on('pageerror', (error) => errors.push(error.message))
  await panel.setViewportSize({ width: 340, height: 540 })
  await panel.goto(new URL('?panel=1', baseURL).href, { waitUntil: 'networkidle' })
  await panel.getByRole('button', { name: /项目/ }).click()
  await panel.locator('.panel-project-card').first().waitFor()

  const rowHeight = await panel.locator('.panel-project-row').first().evaluate((el) => el.getBoundingClientRect().height)
  assert.ok(rowHeight < 52, `小窗项目行应更紧凑，实际高度 ${rowHeight}`)
  assert.ok(await panel.locator('.panel-project-card .status-dot').count() > 0, '小窗项目行应有状态圆点')
  assert.equal(await panel.locator('.workspace-tabs button').count(), 5, '小窗应有 5 个标签页')
  assert.ok(await panel.getByRole('button', { name: /服务/ }).count() > 0, '小窗应缺少服务标签页')
  const activeTab = await panel.locator('.panel-tab-slider').evaluate(async (slider) => {
    await Promise.all(slider.getAnimations().map((animation) => animation.finished))
    const button = slider.parentElement.querySelector('[aria-pressed="true"]')
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent-strong').trim()
    return {
      background: getComputedStyle(slider).backgroundColor,
      color,
      offset: Math.abs(slider.getBoundingClientRect().x - button.getBoundingClientRect().x),
      transition: getComputedStyle(slider).transitionProperty,
    }
  })
  assert.equal(activeTab.background, `rgb(${hexToRgb(activeTab.color)})`, '选中标签应使用强调色')
  assert.ok(activeTab.offset < 1, '滑块应移动到选中标签下方')
  assert.equal(activeTab.transition, 'transform', '滑块应通过位移动画切换标签')
  const panelLayout = () => panel.locator('.panel-root').evaluate((root) => {
    const body = root.querySelector('.panel-project-scroll')
    return {
      height: root.getBoundingClientRect().height,
      overflow: body.scrollHeight - body.clientHeight,
      footerGap: root.getBoundingClientRect().bottom - root.querySelector('.panel-footer').getBoundingClientRect().bottom,
    }
  })
  const tall = await panel.locator('.panel-card-list').evaluate((list) => {
    const rows = Array.from({ length: 12 }, () => list.firstElementChild.cloneNode(true))
    list.append(...rows)
    const root = list.closest('.panel-root')
    const scroll = list.closest('.panel-project-scroll')
    const result = { height: root.offsetHeight, overflow: scroll.scrollHeight - scroll.clientHeight }
    rows.forEach((row) => row.remove())
    return result
  })
  assert.equal(tall.height, 540, '内容多时应收在最大高度内')
  assert.ok(tall.overflow > 0, '达到最大高度后内容区应可滚动')

  // 操作按钮带状态色：停止=红、运行=绿、待配置=琥珀。
  const palette = await panel.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    return {
      red: style.getPropertyValue('--red').trim(),
      accent: style.getPropertyValue('--accent').trim(),
      amber: style.getPropertyValue('--amber').trim(),
    }
  })
  const stateColor = async (state) => panel.locator(`.run-command-control[data-state="${state}"]`).first().evaluate((el) => {
    const style = getComputedStyle(el)
    return { color: style.color, background: style.backgroundColor }
  })
  const stopColor = await stateColor('stop')
  assert.equal(stopColor.color, `rgb(${hexToRgb(palette.red)})`, '停止按钮应使用错误红色')
  const runColor = await stateColor('run')
  assert.equal(runColor.background, `rgb(${hexToRgb(palette.accent)})`, '运行按钮应使用强调绿色')
  const configColor = await stateColor('config')
  assert.equal(configColor.color, `rgb(${hexToRgb(palette.amber)})`, '配置按钮应使用琥珀色')

  // 服务标签页：浏览器下没有本机扫描能力，应给出与主窗口一致的提示。
  await panel.getByRole('button', { name: /服务/ }).click()
  await panel.waitForTimeout(300)
  await panel.getByText('请在 Dockyard 桌面端查看服务', { exact: true }).waitFor()
  const short = await panelLayout()
  assert.ok(short.height < 540 && short.overflow <= 1 && short.footerGap <= 1, '内容少时应该缩短面板并让页脚贴底')

  // 退出确认：只有运行中的服务才需要选择；布局必须收在小窗内容区内。
  await panel.getByRole('button', { name: /项目/ }).first().click()
  await panel.getByRole('button', { name: '退出 Dockyard' }).click()
  const quitDialog = panel.getByRole('alertdialog', { name: '退出 Dockyard？' })
  await quitDialog.waitFor()
  assert.match(await quitDialog.textContent(), /托管服务正在运行/)
  const quitButtons = await quitDialog.getByRole('button').evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect()
    return { y: rect.y, height: rect.height, width: rect.width, text: element.textContent }
  }))
  assert.deepEqual(quitButtons.map((button) => button.text), ['保留服务并退出', '停止服务并退出', '取消'])
  for (let index = 1; index < quitButtons.length; index += 1) {
    assert.ok(quitButtons[index].y > quitButtons[index - 1].y + quitButtons[index - 1].height, '退出按钮应纵向排列且互不重叠')
  }
  assert.equal(new Set(quitButtons.map((button) => Math.round(button.width))).size, 1, '退出按钮应等宽铺满')
  assert.ok(quitButtons.every((button) => button.height >= 28 && button.height <= 34), '退出按钮高度应保持紧凑')
  const footerBox = await panel.locator('.panel-footer').boundingBox()
  assert.ok(quitButtons.at(-1).y + quitButtons.at(-1).height <= footerBox.y, '退出按钮不应压到页脚')
  const confirmFits = await panel.locator('.panel-quit-confirm').evaluate((element) => element.scrollHeight <= element.clientHeight + 1)
  assert.ok(confirmFits, '退出确认内容应完整收在小窗内')
  await quitDialog.getByRole('button', { name: '取消' }).click()
  await quitDialog.waitFor({ state: 'hidden' })
  await panel.getByRole('button', { name: /项目/ }).first().click()
  await panel.locator('.panel-project-card').first().waitFor()

  assert.deepEqual(errors, [], `浏览器运行错误：${errors.join('; ')}`)
  console.log(JSON.stringify({ ok: true, checks: ['备忘录主内容去外框并铺满', '备忘录顶部区域压缩', '备忘录筛选选中态加深', '小窗项目行紧凑行高', '小窗项目状态圆点', '小窗五个标签页和选中主题色', '小窗随内容变化并在到达上限后滚动', '服务标签页浏览器提示与主窗口一致', '停止按钮红色', '运行按钮绿色', '配置按钮琥珀色', '退出确认按钮纵向等宽', '退出确认不压页脚且内容完整', '取消退出确认'], rowHeight, headerHeight }, null, 2))
} catch (error) {
  console.error('Browser errors:', errors)
  throw error
} finally { await browser.close() }
