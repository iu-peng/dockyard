// AI 命令建议的浏览器回归测试：项目详情生成 → 采用 → 写入启动命令，以及设置页密钥管理。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1200, height: 850 }, reducedMotion: 'reduce' })
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))

try {
  await page.addInitScript(() => {
    let nextId = 1
    const state = {
      projects: [{
        id: 'manual-1',
        name: '手写项目',
        folderName: 'hand-made',
        customName: null,
        path: '/Users/test/workspace/hand-made',
        kind: 'Web',
        initials: 'HM',
        tone: 'mint',
        command: '',
        packageManager: 'npm',
        status: 'stopped',
        runnable: false,
        manual: true,
        issue: '缺少 package.json，需要手动配置启动命令',
        updated: '今天 14:20',
        pinned: false,
        quickCommands: [],
      }],
      aiRequest: null,
      savedCommand: null,
      savedKey: null,
      cleared: false,
    }
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback() { return nextId++ },
      unregisterCallback() {},
      invoke(command, args) {
        if (command === 'get_bootstrap') return Promise.resolve({ projects: structuredClone(state.projects), scanRoots: ['/Users/test/workspace'], dataDir: '/Users/test/Library/Application Support/com.dockyard.dev' })
        if (command === 'get_clipboard_items') return Promise.resolve([])
        if (command === 'get_clipboard_paused') return Promise.resolve(false)
        if (command === 'get_ignored_projects') return Promise.resolve([])
        if (command === 'get_theme') return Promise.resolve('dark')
        if (command === 'set_theme') return Promise.resolve()
        if (command === 'plugin:event|listen') return Promise.resolve(nextId++)
        if (command.startsWith('plugin:window|') || command === 'plugin:event|unlisten') return Promise.resolve()
        if (command === 'get_project_logs' || command === 'get_project_scripts') return Promise.resolve([])
        if (command === 'get_ai_settings') return Promise.resolve({ configured: true, model: 'deepseek-chat' })
        if (command === 'set_ai_api_key') {
          state.savedKey = args.key
          return Promise.resolve({ configured: true, model: 'deepseek-chat' })
        }
        if (command === 'clear_ai_api_key') {
          state.cleared = true
          return Promise.resolve({ configured: false, model: 'deepseek-chat' })
        }
        if (command === 'ai_suggest_commands') {
          state.aiRequest = args
          return Promise.resolve([
            { label: '开发启动', command: 'pnpm dev --port 4100', reason: '项目使用 pnpm，dev 脚本是 vite。' },
            { label: '打包', command: 'cd apps/web && pnpm build', reason: '真实入口在 apps/web 子目录。' },
          ])
        }
        if (command === 'save_run_command') {
          state.savedCommand = args
          state.projects = state.projects.map((project) => project.id === args.id
            ? { ...project, command: args.command, runnable: true, issue: null }
            : project)
          return Promise.resolve(structuredClone(state.projects))
        }
        return Promise.reject(new Error('Unexpected test IPC ' + command))
      },
    }
    window.testAI = state
  })

  await page.goto(process.env.PROTOTYPE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'networkidle' })
  await page.getByText('手写项目', { exact: true }).first().click()
  await page.locator('.project-detail').waitFor()
  assert.match(await page.locator('.command-block pre').textContent(), /尚未配置启动命令/)

  await page.getByRole('button', { name: 'AI 建议' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await dialog.getByLabel('描述你的需求（可选）').fill('这是 pnpm 的 Vite 项目，开发端口固定 4100。')
  await dialog.getByRole('button', { name: '生成命令' }).click()
  await dialog.getByRole('button', { name: '采用 开发启动 命令' }).waitFor()

  const aiRequest = await page.evaluate(() => window.testAI.aiRequest)
  assert.equal(aiRequest.id, 'manual-1')
  assert.match(aiRequest.description, /pnpm 的 Vite 项目/)
  assert.equal(await dialog.locator('.ai-suggestion').count(), 2)
  assert.match(await dialog.locator('.ai-suggestion-command').first().textContent(), /pnpm dev --port 4100/)
  assert.match(await dialog.locator('.ai-suggestion p').first().textContent(), /dev 脚本/)
  assert.match(await dialog.locator('.ai-suggestion-command').nth(1).textContent(), /cd apps\/web && pnpm build/)

  await dialog.getByRole('button', { name: '采用 打包 命令' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const saved = await page.evaluate(() => window.testAI.savedCommand)
  assert.deepEqual(saved, { id: 'manual-1', command: 'cd apps/web && pnpm build' })
  await page.waitForFunction(() => document.querySelector('.command-block pre')?.textContent === 'cd apps/web && pnpm build')

  // 设置页：密钥状态、保存与清除。
  await page.getByRole('button', { name: /^设置/ }).click()
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor()
  const aiCard = page.locator('.ai-settings')
  await aiCard.waitFor()
  assert.match(await aiCard.textContent(), /已配置/)
  await aiCard.getByLabel('DeepSeek API Key').fill('sk-test-1234567890')
  await aiCard.getByRole('button', { name: '保存' }).click()
  assert.equal(await page.evaluate(() => window.testAI.savedKey), 'sk-test-1234567890')
  await page.waitForFunction(() => document.querySelector('.ai-settings')?.textContent?.includes('已配置'))
  await aiCard.getByRole('button', { name: '清除' }).click()
  await page.waitForFunction(() => document.querySelector('.ai-settings')?.textContent?.includes('未配置'))
  assert.equal(await page.evaluate(() => window.testAI.cleared), true)

  assert.deepEqual(errors, [], `浏览器运行错误：${errors.join('; ')}`)
  console.log(JSON.stringify({ ok: true, checks: ['AI 建议入口', '需求描述传递', '候选命令列表', '采用后写入启动命令', '子目录 cd 命令原样保存', '设置页密钥状态', '保存密钥', '清除密钥'] }, null, 2))
} catch (error) {
  console.error('Browser errors:', errors)
  throw error
} finally {
  await browser.close()
}
