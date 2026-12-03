import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { PDFDocument } from 'pdf-lib'
import zlib from 'node:zlib'

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let i = 0; i < 8; i += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0)
  return Buffer.concat([len, typeBytes, data, crcBuf])
}

function makeSolidPng(width, height, rgb) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const stride = 1 + width * 3
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3
      raw[px] = rgb[0]
      raw[px + 1] = rgb[1]
      raw[px + 2] = rgb[2]
    }
  }
  const idat = zlib.deflateSync(raw)
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

function makeStoredZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const crc = crc32(dataBuf)

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(dataBuf.length, 18)
    local.writeUInt32LE(dataBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    nameBuf.copy(local, 30)
    localParts.push(local, dataBuf)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(dataBuf.length, 20)
    central.writeUInt32LE(dataBuf.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centralParts.push(central)

    offset += local.length + dataBuf.length
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, ...centralParts, eocd])
}

function makeSampleOfd() {
  return makeStoredZip([
    ['OFD.xml', `<?xml version="1.0" encoding="UTF-8"?>
<ofd:OFD xmlns:ofd="http://www.ofdspec.org/2016" Version="1.1" DocType="OFD">
  <ofd:DocBody>
    <ofd:DocInfo><ofd:DocID>smoke-ofd-1</ofd:DocID></ofd:DocInfo>
    <ofd:DocRoot>Doc_0/Document.xml</ofd:DocRoot>
  </ofd:DocBody>
</ofd:OFD>`],
    ['Doc_0/Document.xml', `<?xml version="1.0" encoding="UTF-8"?>
<ofd:Document xmlns:ofd="http://www.ofdspec.org/2016">
  <ofd:CommonData>
    <ofd:MaxUnitID>100</ofd:MaxUnitID>
    <ofd:PageArea><ofd:PhysicalBox>0 0 210 140</ofd:PhysicalBox></ofd:PageArea>
    <ofd:PublicRes>PublicRes.xml</ofd:PublicRes>
  </ofd:CommonData>
  <ofd:Pages>
    <ofd:Page ID="1" BaseLoc="Pages/Page_0/Content.xml"/>
  </ofd:Pages>
</ofd:Document>`],
    ['Doc_0/PublicRes.xml', `<?xml version="1.0" encoding="UTF-8"?>
<ofd:Res xmlns:ofd="http://www.ofdspec.org/2016" BaseLoc="Res">
  <ofd:Fonts>
    <ofd:Font ID="10" FontName="PingFang SC" FamilyName="PingFang SC"/>
  </ofd:Fonts>
</ofd:Res>`],
    ['Doc_0/Pages/Page_0/Content.xml', `<?xml version="1.0" encoding="UTF-8"?>
<ofd:Page xmlns:ofd="http://www.ofdspec.org/2016">
  <ofd:Content>
    <ofd:Layer ID="1">
      <ofd:PathObject ID="2" Boundary="10 10 190 120" LineWidth="0.6">
        <ofd:StrokeColor Value="180 40 40"/>
        <ofd:AbbreviatedData>M 0 0 L 190 0 L 190 120 L 0 120 C</ofd:AbbreviatedData>
      </ofd:PathObject>
      <ofd:TextObject ID="3" Boundary="24 24 140 20" Font="10" Size="6">
        <ofd:FillColor Value="0 0 0"/>
        <ofd:TextCode X="0" Y="8">电子发票 价税合计 (小写) ¥16.80</ofd:TextCode>
      </ofd:TextObject>
    </ofd:Layer>
  </ofd:Content>
</ofd:Page>`],
  ])
}

async function makePdf(pages) {
  const doc = await PDFDocument.create()
  for (const [width, height] of pages) {
    doc.addPage([width, height])
  }
  return Buffer.from(await doc.save())
}

const singlePdf = await makePdf([[595.28, 841.89]])
const multiPdf = await makePdf([[595.28, 841.89], [841.89, 595.28]])
const landscapePng = makeSolidPng(320, 160, [48, 209, 140])
const portraitPng = makeSolidPng(160, 320, [77, 163, 255])
const sampleOfd = makeSampleOfd()

const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, acceptDownloads: true })
const errors = []
const imageMergeRequests = []
page.on('request', (request) => {
  if (request.url().includes('/ImageMergeToolView-')) imageMergeRequests.push(request.url())
})
page.on('pageerror', (error) => errors.push(error.message))
page.setDefaultTimeout(12000)

try {
  const serve = async (route) => {
    const path = new URL(route.request().url()).pathname
    const contentType = path.endsWith('.js') || path.endsWith('.mjs')
      ? 'text/javascript'
      : path.endsWith('.css')
        ? 'text/css'
        : path.endsWith('.svg')
          ? 'image/svg+xml'
          : path.endsWith('.png')
            ? 'image/png'
            : 'text/html'
    await route.fulfill({
      contentType,
      body: await readFile(new URL(path === '/' ? '../dist/index.html' : '../dist' + path, import.meta.url)),
    })
  }
  await page.route('https://dockyard.test/**', serve)

  // 1. 浏览器模式：导航位置、PDF + OFD + 图片混排、实时预览与下载
  await page.goto('https://dockyard.test/', { waitUntil: 'networkidle' })
  const navLabels = await page.locator('.sidebar-nav .nav-item-label').allTextContents()
  const remindersIdx = navLabels.indexOf('通知提醒')
  const toolsIdx = navLabels.indexOf('工具集')
  assert.ok(remindersIdx >= 0 && toolsIdx === remindersIdx + 1, `工具集应紧跟在通知提醒下方，实际导航为 ${navLabels.join(', ')}`)

  await page.getByRole('button', { name: /^工具集/ }).click()
  await page.getByRole('heading', { name: '工具集', exact: true }).waitFor()

  // 工具集首页是入口网格，点击 PDF 合并进入独立主内容页
  await page.locator('.tools-hub-card').filter({ hasText: 'PDF 合并' }).click()
  await page.getByRole('button', { name: '返回工具集' }).waitFor()

  // 验证悬浮返回按钮可回到入口页，再重新进入
  await page.getByRole('button', { name: '返回工具集' }).click()
  await page.locator('.tools-hub-card').filter({ hasText: 'PDF 合并' }).click()

  // 无文件时上传区应铺满主显示区
  const emptyMetrics = await page.evaluate(() => {
    const stage = document.querySelector('.merge-tool-stage')?.getBoundingClientRect()
    const zone = document.querySelector('.merge-upload-zone')?.getBoundingClientRect()
    return stage && zone ? { stageH: stage.height, zoneH: zone.height } : null
  })
  assert.ok(emptyMetrics && emptyMetrics.zoneH > emptyMetrics.stageH * 0.72, `空态上传区应铺满主显示区，实际 ${JSON.stringify(emptyMetrics)}`)

  const input = page.getByLabel('选择要合并的 PDF、OFD 或图片')
  await input.setInputFiles([
    { name: '01-single.pdf', mimeType: 'application/pdf', buffer: singlePdf },
    { name: '02-multi.pdf', mimeType: 'application/pdf', buffer: multiPdf },
    { name: '03-wide.png', mimeType: 'image/png', buffer: landscapePng },
    { name: '04-tall.png', mimeType: 'image/png', buffer: portraitPng },
    { name: '05-invoice.ofd', mimeType: 'application/ofd', buffer: sampleOfd },
  ])

  await page.locator('.pdf-grid-card').nth(4).waitFor()
  const itemTexts = await page.locator('.pdf-grid-card').allTextContents()
  assert.ok(itemTexts[0].includes('单页 PDF'))
  assert.ok(itemTexts[1].includes('PDF 2页'))
  assert.ok(itemTexts[2].includes('320×160') && itemTexts[2].includes('横向 A4'))
  assert.ok(itemTexts[3].includes('160×320') && itemTexts[3].includes('纵向 A4'))
  assert.ok(itemTexts[4].includes('OFD 1页') && itemTexts[4].includes('横向 A4'))

  // 同文件重复上传应自动过滤（保持 5 个文件）
  await input.setInputFiles([
    { name: '01-single-copy.pdf', mimeType: 'application/pdf', buffer: singlePdf },
  ])
  await page.waitForTimeout(150)
  assert.equal(await page.locator('.pdf-grid-card').count(), 5, '相同内容文件应自动去重过滤')

  // 不支持的文件格式应显示可关闭的提示框
  await input.setInputFiles([
    { name: 'unsupported.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
  ])
  await page.locator('.merge-error-banner').waitFor()
  await page.getByRole('button', { name: '关闭提示' }).click()
  await page.locator('.merge-error-banner').waitFor({ state: 'detached' })

  // 点击单张卡片仅预览当前文件，无切换按钮
  await page.locator('.pdf-grid-card').nth(2).click()
  await page.locator('.pdf-single-preview-page img').first().waitFor()
  assert.equal(await page.getByRole('button', { name: '下一页' }).count(), 0, '单卡片预览不应有切换按钮')
  await page.locator('.dialog-actions').getByRole('button', { name: '关闭', exact: true }).click()

  // 确认卡片已去掉左右排序按钮与拖动把手
  assert.equal(await page.locator('.pdf-card-step-controls').count(), 0)
  assert.equal(await page.locator('.pdf-card-grip').count(), 0)

  // 真实鼠标指针拖动：把卡片 4 (04-tall.png) 拖到卡片 1 (01-single.pdf) 位置，未松手时卡片 1/2/3 应立即后移
  const box0 = await page.locator('.pdf-grid-card').nth(0).boundingBox()
  const box3 = await page.locator('.pdf-grid-card').nth(3).boundingBox()
  assert.ok(box0 && box3)
  await page.mouse.move(box3.x + box3.width / 2, box3.y + box3.height / 2)
  await page.mouse.down()
  await page.mouse.move(box3.x + box3.width / 2 - 12, box3.y + box3.height / 2, { steps: 3 })
  // 校验拖动浮层紧跟鼠标，不发生侧栏/标题栏坐标系偏移
  const overlayBox = await page.locator('.pdf-drag-overlay').boundingBox()
  assert.ok(overlayBox, '拖动时应出现浮层卡片')
  assert.ok(
    Math.abs(overlayBox.x - (box3.x - 12)) < 20 && Math.abs(overlayBox.y - box3.y) < 20,
    `浮层卡片不应偏离指针：期望约 (${box3.x - 12}, ${box3.y})，实际 (${overlayBox.x}, ${overlayBox.y})`,
  )
  await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 2, { steps: 8 })
  // 未松手即实时重排生效：04-tall.png 在第 1 位，原 1/2/3 依次后移
  const liveOrderBeforeRelease = await page.locator('.pdf-sort-grid .pdf-card-footer strong').allTextContents()
  assert.deepEqual(liveOrderBeforeRelease, ['04-tall.png', '01-single.pdf', '02-multi.pdf', '03-wide.png', '05-invoice.ofd'])
  await page.mouse.up()
  // 等待归位动画结束，浮层自动清理
  await page.locator('.pdf-drag-overlay').waitFor({ state: 'detached' })

  // 打开紧凑头部的实时预览抽屉，确认渲染 6 页，点击放大并测试跑马灯切页
  await page.getByRole('button', { name: /实时预览/ }).click()
  await page.locator('.pdf-preview-page-item').nth(5).waitFor()
  assert.equal(await page.locator('.pdf-preview-page-item').count(), 6)
  const drawerHeadHeight = await page.locator('.tool-drawer-head.is-compact').evaluate((el) => el.getBoundingClientRect().height)
  assert.ok(drawerHeadHeight <= 48, `预览抽屉头部应保持紧凑，实际高度 ${drawerHeadHeight}px`)

  await page.locator('.pdf-preview-page-item').first().click()
  await page.locator('.pdf-modal-image').waitFor()
  await page.getByRole('button', { name: '下一页' }).click()
  await page.locator('.pdf-modal-counter', { hasText: '2 / 6' }).waitFor()
  await page.locator('.pdf-modal-actions').getByRole('button', { name: '关闭', exact: true }).click()

  // 900x600 最小窗口无横向溢出
  await page.setViewportSize({ width: 900, height: 600 })
  const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
  assert.ok(noOverflow, '900×600 最小窗口下工具集页面不应出现横向溢出')

  // 从预览抽屉切换到导出设置抽屉，合并并下载验证 6 页与方向
  await page.getByRole('button', { name: '前往导出设置' }).click()
  await page.locator('#pdf-output-name').fill('验收合并结果')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '合并并下载 PDF' }).click()
  const download = await downloadPromise
  assert.equal(download.suggestedFilename(), '验收合并结果.pdf')
  const downloadPath = await download.path()
  assert.ok(downloadPath)
  const mergedBytes = await readFile(downloadPath)
  const mergedDoc = await PDFDocument.load(mergedBytes)
  assert.equal(mergedDoc.getPageCount(), 6, '1 + 1 + 2 + 1 + 1 共 6 页')

  // 顺序为 04-tall.png (第1页) -> 01-single.pdf (第2页) -> 02-multi.pdf (第3-4页) -> 03-wide.png (第5页) -> 05-invoice.ofd (第6页)
  const tallPageSize = mergedDoc.getPage(0).getSize()
  const widePageSize = mergedDoc.getPage(4).getSize()
  const ofdPageSize = mergedDoc.getPage(5).getSize()
  assert.ok(tallPageSize.height > tallPageSize.width, `竖图页应为纵向 A4，实际 ${tallPageSize.width}x${tallPageSize.height}`)
  assert.ok(widePageSize.width > widePageSize.height, `横图页应为横向 A4，实际 ${widePageSize.width}x${widePageSize.height}`)
  assert.ok(ofdPageSize.width > ofdPageSize.height, `横向 OFD 发票应为横向 A4，实际 ${ofdPageSize.width}x${ofdPageSize.height}`)

  // 2. 图片合并：懒加载、占位预览、顺序调整、导出像素与最小窗口
  assert.equal(imageMergeRequests.length, 0, '首页与 PDF 工具无需加载图片合并模块')
  await page.getByRole('button', { name: '关闭抽屉' }).click()
  await page.setViewportSize({ width: 900, height: 600 })
  await page.getByRole('button', { name: '返回工具集' }).click()
  await page.locator('.tools-hub-card').filter({ hasText: '图片合并' }).click()
  await page.getByRole('heading', { name: '图片合并', exact: true }).waitFor()
  assert.equal(imageMergeRequests.length, 1)
  const exportImage = page.getByRole('button', { name: '导出 PNG' })
  assert.ok(await exportImage.isDisabled())
  assert.ok(await page.locator('.merge-upload-zone:not(.is-compact)').isVisible())
  assert.equal(await page.locator('.image-merge-cell').count(), 0)

  await page.evaluate(() => {
    const decode = window.createImageBitmap
    const encode = HTMLCanvasElement.prototype.toBlob
    let liveBitmaps = 0
    window.thumbnailBitmapCounts = []
    window.createImageBitmap = async (...args) => {
      const bitmap = await decode(...args)
      const close = bitmap.close.bind(bitmap)
      liveBitmaps += 1
      bitmap.close = () => {
        close()
        liveBitmaps -= 1
      }
      return bitmap
    }
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      window.thumbnailBitmapCounts.push(liveBitmaps)
      return encode.apply(this, args)
    }
    window.restoreThumbnailInstrumentation = () => {
      window.createImageBitmap = decode
      HTMLCanvasElement.prototype.toBlob = encode
      return window.thumbnailBitmapCounts
    }
  })
  const browserDrop = [
    ['wide.png', landscapePng.toString('base64')],
    ['tall.png', portraitPng.toString('base64')],
    ['broken.png', Buffer.from('invalid png').toString('base64')],
  ]
  const browserStage = page.locator('.merge-tool-stage')
  await browserStage.evaluate((stage, files) => {
    const drag = new DataTransfer()
    for (const [name, data] of files) {
      drag.items.add(new File([Uint8Array.from(atob(data), (byte) => byte.charCodeAt(0))], name, { type: 'image/png' }))
    }
    window.imageDrop = drag
    stage.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: drag }))
  }, browserDrop)
  assert.ok(await browserStage.evaluate((stage) => stage.classList.contains('is-dragover')))
  await browserStage.evaluate((stage) => {
    stage.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.imageDrop }))
  })
  assert.ok(await browserStage.evaluate((stage) => !stage.classList.contains('is-dragover')))
  await page.getByRole('alert').filter({ hasText: 'broken.png' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.restoreThumbnailInstrumentation()), [0, 0], '缩略图编码前已释放原图位图')
  assert.equal(await page.locator('.image-merge-cell img').count(), 2)
  assert.equal(await page.getByLabel('行数', { exact: true }).inputValue(), '1')
  await page.getByRole('button', { name: '上移 tall.png' }).click()
  assert.equal(await page.locator('.image-merge-cell img').first().getAttribute('alt'), 'tall.png')

  await page.evaluate(() => {
    const decode = window.createImageBitmap
    window.imageMergeDecodes = 0
    window.createImageBitmap = (...args) => {
      window.imageMergeDecodes += 1
      return decode(...args)
    }
  })
  const rowStepper = page.getByRole('button', { name: '增加行数' })
  assert.ok((await rowStepper.boundingBox()).width >= 32 && (await rowStepper.boundingBox()).height >= 32)
  await rowStepper.click()
  assert.equal(await page.getByLabel('行数', { exact: true }).inputValue(), '2')
  await page.getByRole('button', { name: '减少行数' }).click()
  assert.equal(await page.getByLabel('行数', { exact: true }).inputValue(), '1')
  assert.ok(await page.getByRole('button', { name: '减少行数' }).isDisabled())
  await page.getByRole('button', { name: '减少列数' }).click()
  await page.getByRole('alert').filter({ hasText: '还有 1 张图片未排入' }).waitFor()
  assert.ok(await exportImage.isDisabled())
  await page.getByRole('button', { name: '增加列数' }).click()
  await page.getByRole('button', { name: '增加图片最长边（px）' }).click()
  assert.equal(await page.getByLabel('图片最长边（px）', { exact: true }).inputValue(), '576')
  await page.getByLabel('图片最长边（px）', { exact: true }).fill('80')
  await page.getByLabel('间距（px）', { exact: true }).fill('10')
  await page.getByLabel('外边距（px）', { exact: true }).fill('5')
  await page.getByLabel('行数', { exact: true }).fill('2')
  await page.getByText('140 × 180 px', { exact: true }).waitFor()
  const inlinePaper = page.locator('.image-merge-paper')
  const positions = await inlinePaper.locator('.image-merge-cell').evaluateAll((cells) => cells.map((cell) => {
    const paper = cell.parentElement.getBoundingClientRect()
    const box = cell.getBoundingClientRect()
    return [
      (box.x - paper.x) / paper.width * 140,
      (box.y - paper.y) / paper.height * 180,
      box.width / paper.width * 140,
      box.height / paper.height * 180,
    ].map(Math.round)
  }))
  assert.deepEqual(positions, [[5, 5, 40, 80], [55, 25, 80, 40]], '预览按原图比例排版，空白区域与导出一致')

  assert.equal(await page.evaluate(() => window.imageMergeDecodes), 0, '调整布局无需再次解码原图')
  assert.ok(await page.locator('.image-merge-body').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.getByRole('button', { name: '放大预览整图' }).click()
  const fullPreview = page.getByRole('dialog', { name: '整图预览' })
  await fullPreview.getByText('140 × 180 px', { exact: true }).waitFor()
  const previewImage = fullPreview.getByRole('img', { name: '合并图片导出预览' })
  await fullPreview.getByRole('button', { name: '100% 原尺寸' }).click()
  const previewBytes = await previewImage.evaluate(async (img) => {
    await img.decode()
    const bounds = img.getBoundingClientRect()
    const bytes = await (await fetch(img.src)).arrayBuffer()
    return { size: [img.naturalWidth, img.naturalHeight], screen: [bounds.width, bounds.height], bytes: [...new Uint8Array(bytes)] }
  })
  assert.deepEqual(previewBytes.size, [140, 180])
  assert.deepEqual(previewBytes.screen, previewBytes.size)
  await fullPreview.getByRole('button', { name: '关闭' }).click()
  await fullPreview.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.imageMergeDecodes), 2, '放大预览按导出尺寸解码原图')

  const imageDownloadPromise = page.waitForEvent('download')
  await exportImage.click()
  const imageDownload = await imageDownloadPromise
  assert.equal(imageDownload.suggestedFilename(), '合并图片.png')
  const png = await readFile(await imageDownload.path())
  assert.deepEqual(png, Buffer.from(previewBytes.bytes), '放大预览和下载复用同一个 PNG')
  assert.equal(await page.evaluate(() => window.imageMergeDecodes), 2, '预览后直接导出复用已生成内容')
  const pixels = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + base64
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    return {
      size: [image.width, image.height],
      samples: [[25, 45], [95, 45], [50, 45], [25, 135], [1, 1], [56, 8]].map(
        ([x, y]) => [...context.getImageData(x, y, 1, 1).data],
      ),
    }
  }, png.toString('base64'))
  assert.deepEqual(pixels, {
    size: [140, 180],
    samples: [[77, 163, 255, 255], [48, 209, 140, 255], ...Array(4).fill([255, 255, 255, 255])],
  })
  await page.getByRole('button', { name: '从列表移除 tall.png' }).click()
  assert.equal(await page.locator('.image-merge-cell img').count(), 1)
  await page.getByText('180 × 100 px', { exact: true }).waitFor()
  await page.getByLabel('图片最长边（px）', { exact: true }).fill('800')
  await page.getByRole('button', { name: '放大预览整图' }).click()
  await fullPreview.getByText('1620 × 820 px', { exact: true }).waitFor()
  await previewImage.evaluate((img) => img.decode())
  const fitBounds = await previewImage.boundingBox()
  assert.ok(fitBounds.width < 1620 && fitBounds.height < 820)
  await fullPreview.getByRole('button', { name: '100% 原尺寸' }).click()
  const scroller = fullPreview.getByRole('region', { name: '整图预览，可缩放和滚动' })
  assert.ok(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight))
  assert.ok((await scroller.boundingBox()).height > 490, '预览区在最小窗口中占用可用高度')
  const closeBounds = await fullPreview.getByRole('button', { name: '关闭' }).boundingBox()
  const originalBounds = await fullPreview.getByRole('button', { name: '100% 原尺寸' }).boundingBox()
  assert.ok(originalBounds.x + originalBounds.width <= closeBounds.x && Math.abs(originalBounds.y - closeBounds.y) < 6)

  // Ctrl + 滚轮是 Chromium 的触控板捏合事件；WKWebView 使用 gesture 系列事件。
  const zoomPercent = fullPreview.getByLabel('当前缩放比例')
  const synchronousLayoutReads = await scroller.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    element.scrollTo(200, 100)
    const x = rect.left + 260
    const y = rect.top + 170
    const image = element.querySelector('img')
    const before = image.getBoundingClientRect()
    const fraction = [(x - before.left) / before.width, (y - before.top) / before.height]
    const measure = Element.prototype.getBoundingClientRect
    let reads = 0
    try {
      Element.prototype.getBoundingClientRect = function () {
        if (this === image || this === element) reads += 1
        return measure.call(this)
      }
      for (let index = 0; index < 4; index++) {
        element.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -10, clientX: x, clientY: y, cancelable: true }))
      }
    } finally {
      Element.prototype.getBoundingClientRect = measure
    }
    element.dataset.zoomAnchor = JSON.stringify({ x, y, fraction })
    return reads
  })
  assert.equal(synchronousLayoutReads, 0, '同一帧内的四次手势事件不立即测量布局')
  await zoomPercent.filter({ hasText: '149%' }).waitFor()
  assert.ok(await scroller.evaluate((element) => {
    const { x, y, fraction } = JSON.parse(element.dataset.zoomAnchor)
    const after = element.querySelector('img').getBoundingClientRect()
    return Math.abs(after.left + after.width * fraction[0] - x) < 2
      && Math.abs(after.top + after.height * fraction[1] - y) < 2
  }), '放大后手势中心保持在同一图像位置')
  await scroller.evaluate((element) => {
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      const event = new MouseEvent(type, { cancelable: true })
      Object.defineProperty(event, 'scale', { value: 0.5 })
      element.dispatchEvent(event)
    }
  })
  await zoomPercent.filter({ hasText: '75%' }).waitFor()
  await scroller.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const center = { x: rect.left + 260, y: rect.top + 170 }
    for (const [type, offset] of [['touchstart', 40], ['touchmove', 80], ['touchend', 0]]) {
      const touches = offset ? [-offset, offset].map((x, identifier) => new Touch({
        identifier, target: element, clientX: center.x + x, clientY: center.y,
      })) : []
      element.dispatchEvent(new TouchEvent(type, { cancelable: true, touches }))
    }
  })
  await zoomPercent.filter({ hasText: '149%' }).waitFor()
  await fullPreview.getByRole('button', { name: '适合窗口' }).click()
  assert.equal(await fullPreview.getByRole('button', { name: '适合窗口' }).getAttribute('aria-pressed'), 'true')

  await fullPreview.getByRole('button', { name: '关闭' }).click()

  // 3. Tauri 桌面端 Base64 IPC 保存路径测试
  const desktopPage = await browser.newPage({ viewport: { width: 900, height: 600 } })
  desktopPage.on('pageerror', (error) => errors.push(error.message))
  desktopPage.setDefaultTimeout(12000)
  await desktopPage.route('https://dockyard.test/**', serve)
  await desktopPage.addInitScript(({ finderPng, finderOfd }) => {
    let nextId = 1
    const callbacks = new Map()
    const listeners = new Map()
    window.emitFinderDrag = (event, paths) => {
      for (const [id, subscription] of listeners) {
        if (subscription.event === event) callbacks.get(subscription.handler)?.({ event, id, payload: { paths, position: { x: 150, y: 150 } } })
      }
    }
    window.countFinderListeners = (event) => [...listeners.values()].filter((subscription) => subscription.event === event).length
    window.readFinderPaths = []
    window.__DOCKYARD_TOOLS_SAVED__ = []
    window.__DOCKYARD_TOOLS_PRINTED__ = []
    window.__DOCKYARD_PNG_SAVED__ = []
    let pngDialogCount = 0
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback(callback) {
        const id = nextId++
        callbacks.set(id, callback)
        return id
      },
      unregisterCallback(id) { callbacks.delete(id) },
      invoke(command, args) {
        if (command === 'get_bootstrap') return Promise.resolve({ projects: [], scanRoots: [], dataDir: '/tmp/dockyard-test' })
        if (command === 'get_clipboard_items') return Promise.resolve([])
        if (command === 'get_clipboard_paused') return Promise.resolve(false)
        if (command === 'get_ignored_projects') return Promise.resolve([])
        if (command === 'get_theme') return Promise.resolve('light')
        if (command === 'set_theme') return Promise.resolve()
        if (command === 'get_requested_main_view') return Promise.resolve('tools')
        if (command === 'get_overview_telemetry') {
          if (!window.telemetryProbe) return Promise.resolve(null)
          return new Promise((resolve) => window.telemetryProbe.requests.push(resolve))
        }
        if (command === 'plugin:event|listen') {
          const id = nextId++
          listeners.set(id, args)
          return Promise.resolve(id)
        }
        if (command === 'plugin:event|unlisten') {
          listeners.delete(args.eventId)
          return Promise.resolve()
        }
        if (command.startsWith('plugin:window|')) return Promise.resolve()
        if (command === 'read_tool_files') {
          return Promise.resolve([
            { name: '03-wide.png', mime: 'image/png', base64: finderPng },
            { name: '05-invoice.ofd', mime: 'application/ofd', base64: finderOfd },
          ])
        }
        if (command === 'read_tool_image') {
          window.readFinderPaths.push(args.path)
          const bytes = Uint8Array.from(atob(finderPng), (byte) => byte.charCodeAt(0))
          if (args.path === '/tmp/dockyard-finder-wide.png') return Promise.resolve(bytes.buffer)
          if (args.path === '/tmp/dockyard-finder-fallback.png') return Promise.resolve([...bytes])
          return Promise.reject('无法读取图片文件')
        }
        if (command === 'plugin:dialog|save') {
          if (args.options.defaultPath === '合并图片.png') {
            return Promise.resolve(pngDialogCount++ ? '/tmp/merged-desktop-output.png' : null)
          }
          return Promise.resolve('/tmp/merged-desktop-output.pdf')
        }
        if (command === 'save_merged_image') {
          window.__DOCKYARD_PNG_SAVED__.push({ path: args.path, base64: args.base64 })
          return Promise.resolve(args.path)
        }
        if (command === 'save_pdf_file') {
          window.__DOCKYARD_TOOLS_SAVED__.push({ path: args.path, headerOk: String(args.base64).startsWith('JVBERi0') })
          return Promise.resolve(args.path)
        }
        if (command === 'ocr_image_text') {
          return Promise.resolve('电子发票（普通发票）\n价税合计（大写）壹拾肆元伍角捌分 （小写）¥14.58')
        }
        if (command === 'list_printers') {
          return Promise.resolve([
            { name: '_172_16_254_35', displayName: '172.16.254.35', isDefault: true, status: 'disabled' },
            { name: 'HP_Laser_MFP_323sdnw_18_BC_8B_', displayName: 'HP Laser MFP 323sdnw (18:BC:8B)', isDefault: false, status: 'idle' },
          ])
        }
        if (command === 'get_printer_capabilities') {
          if (args.printer === '_172_16_254_35') {
            return Promise.resolve({
              printer: '_172_16_254_35',
              mediaSizes: ['A4', 'Letter', 'A5', 'B5'],
              defaultMedia: 'A4',
              supportsColor: false,
              supportsDuplex: false,
              defaultDuplex: 'one-sided',
            })
          }
          return Promise.resolve({
            printer: args.printer,
            mediaSizes: ['A4', 'A5', 'Letter'],
            defaultMedia: 'A4',
            supportsColor: true,
            supportsDuplex: true,
            defaultDuplex: 'one-sided',
          })
        }
        if (command === 'print_pdf_file') {
          window.__DOCKYARD_TOOLS_PRINTED__.push({
            base64: String(args.base64),
            options: args.options,
          })
          return Promise.resolve(`已提交到打印机「${args.options.printer}」（任务 101）`)
        }
        return Promise.resolve([])
      },
    }
  }, { finderPng: landscapePng.toString('base64'), finderOfd: sampleOfd.toString('base64') })

  await desktopPage.goto('https://dockyard.test/', { waitUntil: 'networkidle' })
  await desktopPage.getByRole('button', { name: /^工具集/ }).click()
  await desktopPage.locator('.tools-hub-card').filter({ hasText: 'PDF 合并' }).click()
  await desktopPage.waitForFunction(() => window.countFinderListeners('tauri://drag-drop') === 1)
  await desktopPage.evaluate(() => window.emitFinderDrag('tauri://drag-drop', ['/tmp/03-wide.png', '/tmp/05-invoice.ofd']))
  await desktopPage.locator('.pdf-grid-card').nth(1).waitFor()
  // 验证顶部发票张数与合计金额统计 + 单卡顶部居中金额标签（图片 OCR ¥14.58 + OFD ¥16.80 = 31.38）
  await desktopPage.locator('.pdf-invoice-summary', { hasText: '发票共 2 张，合计 31.38 元' }).waitFor()
  const cardAmounts = await desktopPage.locator('.pdf-grid-card .pdf-card-amount').allTextContents()
  assert.deepEqual(cardAmounts, ['¥14.58', '¥16.80'])

  // 排序操作区：按金额从高到低 -> 05-invoice.ofd (16.80) 排在 03-wide.png (14.58) 之前，且预览同步更新
  await desktopPage.getByRole('button', { name: '排序' }).click()
  await desktopPage.getByRole('menuitem', { name: '按金额从高到低' }).click()
  const sortedNames = await desktopPage.locator('.pdf-sort-grid .pdf-card-footer strong').allTextContents()
  assert.deepEqual(sortedNames, ['05-invoice.ofd', '03-wide.png'])

  // 删除卡片与清空列表均需二次确认，取消时不删除
  await desktopPage.locator('.pdf-grid-card').first().hover()
  await desktopPage.getByRole('button', { name: '移除 05-invoice.ofd' }).click()
  await desktopPage.getByRole('heading', { name: '移除该文件？' }).waitFor()
  await desktopPage.getByRole('button', { name: '取消' }).click()
  assert.equal(await desktopPage.locator('.pdf-grid-card').count(), 2)

  await desktopPage.getByRole('button', { name: '清空' }).click()
  await desktopPage.getByRole('heading', { name: '清空全部 2 个文件？' }).waitFor()
  await desktopPage.getByRole('button', { name: '取消' }).click()
  assert.equal(await desktopPage.locator('.pdf-grid-card').count(), 2)

  await desktopPage.getByRole('button', { name: '导出设置' }).click()
  await desktopPage.getByRole('button', { name: '合并并保存 PDF' }).click()
  await desktopPage.locator('.pdf-saved-banner').waitFor()
  const savedList = await desktopPage.evaluate(() => window.__DOCKYARD_TOOLS_SAVED__)
  assert.deepEqual(savedList, [{ path: '/tmp/merged-desktop-output.pdf', headerOk: true }])
  await desktopPage.keyboard.press('Escape')

  // 打开打印预览与配置弹窗：验证真实打印机能力约束、真实合成 PDF 尺寸与所见即所得打印
  await desktopPage.getByRole('button', { name: '打印', exact: true }).click()
  await desktopPage.getByRole('heading', { name: '打印预览与配置' }).waitFor()
  await desktopPage.locator('.pdf-printer-trigger-name', { hasText: '172.16.254.35' }).waitFor()
  await desktopPage.locator('.pdf-print-sheet').nth(1).waitFor()
  assert.equal(await desktopPage.locator('.pdf-print-sheet').count(), 2)
  // _172_16_254_35 硬件仅支持黑白单面，彩色和双面按钮应自动禁用
  assert.equal(await desktopPage.getByRole('button', { name: '彩色', exact: true }).isDisabled(), true)
  assert.equal(await desktopPage.getByRole('button', { name: '长边翻页', exact: true }).isDisabled(), true)

  // 确认预览区可滚动（scrollHeight > clientHeight 且 overflow-y: auto）
  const previewScrollable = await desktopPage.locator('.pdf-print-preview-canvas').evaluate((el) => {
    const style = window.getComputedStyle(el)
    return (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight
  })
  assert.ok(previewScrollable, '打印预览区在多页时必须支持纵向滚动')

  // 切换到支持彩色+双面的打印机
  await desktopPage.getByRole('button', { name: '选择打印机' }).click()
  await desktopPage.getByRole('menuitem', { name: /HP Laser MFP 323sdnw/ }).click()
  await desktopPage.locator('.pdf-printer-trigger-name', { hasText: 'HP Laser MFP 323sdnw' }).waitFor()
  assert.equal(await desktopPage.getByRole('button', { name: '彩色', exact: true }).isDisabled(), false)
  assert.equal(await desktopPage.getByRole('button', { name: '长边翻页', exact: true }).isDisabled(), false)

  // 切换为纵向 + A5，确认预览中的真实合成 PDF 页面尺寸确实变为 A5 (420×595 pt)
  await desktopPage.getByRole('button', { name: '纵向', exact: true }).click()
  await desktopPage.getByRole('button', { name: 'A5', exact: true }).click()
  await desktopPage.locator('.pdf-print-sheet[data-width-pt="420"][data-height-pt="595"]').nth(1).waitFor()

  // 切回 A4 + 自动方向 + 自定义页码 1 + 份数 2 + 长边翻页后提交打印
  await desktopPage.getByRole('button', { name: 'A4', exact: true }).click()
  await desktopPage.getByRole('button', { name: '自动', exact: true }).click()
  await desktopPage.getByRole('button', { name: '长边翻页', exact: true }).click()
  await desktopPage.getByRole('button', { name: '自定义页码', exact: true }).click()
  await desktopPage.getByRole('textbox', { name: '自定义页码范围' }).fill('1')
  await desktopPage.locator('.pdf-print-sheet').first().waitFor()
  await desktopPage.waitForFunction(() => document.querySelectorAll('.pdf-print-sheet').length === 1)
  await desktopPage.getByRole('button', { name: '增加份数' }).click()
  await desktopPage.locator('.pdf-print-preview-stat', { hasText: '将打印 1 页 × 2 份 = 2 页' }).waitFor()

  await desktopPage.getByRole('button', { name: '开始打印' }).click()
  await desktopPage.getByRole('heading', { name: '打印预览与配置' }).waitFor({ state: 'detached' })
  const printedList = await desktopPage.evaluate(() => window.__DOCKYARD_TOOLS_PRINTED__)
  assert.equal(printedList.length, 1)
  const sentPdf = await PDFDocument.load(Buffer.from(printedList[0].base64, 'base64'))
  assert.equal(sentPdf.getPageCount(), 1, '提交给打印机的真实 PDF 应已按页码范围裁剪为 1 页')
  const sentPageSize = sentPdf.getPage(0).getSize()
  assert.ok(
    (Math.abs(sentPageSize.width - 841.89) < 2 && Math.abs(sentPageSize.height - 595.28) < 2)
      || (Math.abs(sentPageSize.width - 595.28) < 2 && Math.abs(sentPageSize.height - 841.89) < 2),
    `提交给打印机的真实 PDF 应为 A4 尺寸，实际 ${sentPageSize.width}x${sentPageSize.height}`,
  )
  assert.deepEqual(printedList[0].options, {
    printer: 'HP_Laser_MFP_323sdnw_18_BC_8B_',
    copies: 2,
    pageRange: null,
    sides: 'two-sided-long-edge',
    colorMode: 'grayscale',
    media: 'A4',
    fitToPage: false,
    orientation: 'auto',
  })
  await desktopPage.getByRole('button', { name: '返回工具集' }).click()
  await desktopPage.locator('.tools-hub-card').filter({ hasText: '图片合并' }).click()
  await desktopPage.waitForFunction(() => window.countFinderListeners('tauri://drag-leave') === 1)
  const desktopStage = desktopPage.locator('.merge-tool-stage')
  const finderPaths = ['/tmp/unsupported.pdf', '/tmp/not-found.png', '/tmp/dockyard-finder-wide.png', '/tmp/dockyard-finder-fallback.png']
  await desktopPage.evaluate((paths) => window.emitFinderDrag('tauri://drag-enter', paths), finderPaths)
  await desktopPage.locator('.merge-tool-stage.is-dragover').waitFor()
  await desktopPage.evaluate((paths) => window.emitFinderDrag('tauri://drag-drop', paths), finderPaths)
  await desktopPage.getByRole('alert').filter({ hasText: 'not-found.png' }).waitFor()
  await desktopPage.getByRole('img', { name: 'dockyard-finder-wide.png' }).waitFor()
  await desktopPage.getByRole('img', { name: 'dockyard-finder-fallback.png' }).waitFor()
  assert.ok(await desktopStage.evaluate((stage) => !stage.classList.contains('is-dragover')))
  assert.deepEqual(await desktopPage.evaluate(() => window.readFinderPaths), finderPaths.slice(1))
  const desktopExport = desktopPage.getByRole('button', { name: '导出 PNG' })
  await desktopExport.click()
  await desktopExport.waitFor()
  assert.equal(await desktopPage.evaluate(() => window.__DOCKYARD_PNG_SAVED__.length), 0, '取消保存时不写入文件')
  await desktopExport.click()
  await desktopPage.getByText('图片已导出', { exact: true }).waitFor()
  const savedPng = await desktopPage.evaluate(() => window.__DOCKYARD_PNG_SAVED__[0])
  assert.equal(savedPng.path, '/tmp/merged-desktop-output.png')
  assert.equal(Buffer.from(savedPng.base64, 'base64').subarray(1, 4).toString(), 'PNG')
  await desktopPage.getByLabel('外边距（px）', { exact: true }).fill('0')
  await desktopExport.click()
  await desktopPage.waitForFunction(() => window.__DOCKYARD_PNG_SAVED__.length === 2)
  const replacementPng = await desktopPage.evaluate(() => window.__DOCKYARD_PNG_SAVED__[1])
  assert.equal(replacementPng.path, savedPng.path, '确认替换后应保存到系统弹窗返回的同一路径')
  assert.notEqual(replacementPng.base64, savedPng.base64)

  await desktopPage.getByRole('button', { name: '返回工具集' }).click()
  await desktopPage.waitForFunction(() => window.countFinderListeners('tauri://drag-drop') === 0)
  // 4. 慢采样时复用同一个请求，隐藏窗口停止轮询，重新显示立即采样。
  await desktopPage.clock.install()
  await desktopPage.evaluate(() => {
    window.telemetryProbe = { visible: true, requests: [] }
    Object.defineProperty(document, 'visibilityState', {
      get: () => window.telemetryProbe.visible ? 'visible' : 'hidden',
    })
  })
  await desktopPage.getByRole('button', { name: '概览', exact: true }).click()
  await desktopPage.waitForFunction(() => window.telemetryProbe.requests.length === 1)
  await desktopPage.clock.runFor(10000)
  assert.equal(await desktopPage.evaluate(() => window.telemetryProbe.requests.length), 1)

  await desktopPage.evaluate(() => {
    window.telemetryProbe.visible = false
    document.dispatchEvent(new Event('visibilitychange'))
    window.telemetryProbe.requests[0](null)
  })
  await desktopPage.clock.runFor(10000)
  assert.equal(await desktopPage.evaluate(() => window.telemetryProbe.requests.length), 1)

  await desktopPage.evaluate(() => {
    window.telemetryProbe.visible = true
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await desktopPage.waitForFunction(() => window.telemetryProbe.requests.length === 2)
  await desktopPage.getByRole('button', { name: '工具集', exact: true }).click()
  await desktopPage.evaluate(() => window.telemetryProbe.requests[1](null))
  await desktopPage.clock.runFor(10000)
  assert.equal(await desktopPage.evaluate(() => window.telemetryProbe.requests.length), 2)

  await desktopPage.close()

  assert.equal(errors.length, 0, `页面不应存在未捕获异常：${errors.join('; ')}`)
  console.log('tools smoke passed: PDF/OFD merge, print, binary Finder image import, bounded preview work, PNG render, save IPC and visibility-aware telemetry')
} finally {
  await browser.close()
}
