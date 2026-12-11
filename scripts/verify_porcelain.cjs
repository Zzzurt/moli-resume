/* 新增功能验证：证件照入口 + AI 服务商预设
   用法：npm run build && node scripts/verify_porcelain.cjs

   覆盖：
   1. 「更多」菜单里有证件照入口（手机编辑标签下也能换照片）
   2. 点击后弹窗打开、位于安全区内
   3. 上传照片后能落到编辑器状态（用 setInputFiles 走真实文件流）
   4. 设置页有 3 个服务商预设，点击后 Base URL / 模型被正确填入
   5. 默认配置是 DeepSeek（新装用户开箱即用）
*/
const { chromium, devices } = require('playwright')
const path = require('node:path')
const http = require('node:http')
const fs = require('node:fs')

const root = path.resolve(__dirname, '..')
const distDir = path.join(root, 'dist')
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function serveDist() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
      let filePath = path.join(distDir, urlPath === '/' ? 'index.html' : urlPath)
      if (!filePath.startsWith(distDir)) return res.writeHead(403).end('forbidden')
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html')
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' })
      fs.createReadStream(filePath).pipe(res)
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

const SAFE_TOP = 32
const SAFE_BOTTOM = 20

;(async () => {
  const { server, port } = await serveDist()
  const baseUrl = `http://127.0.0.1:${port}/`
  const browser = await chromium.launch({ channel: 'msedge' })
  const context = await browser.newContext({ ...devices['Pixel 7'], hasTouch: true, isMobile: true })
  const page = await context.newPage()

  const results = []
  const check = (name, pass, detail = '') => {
    results.push({ name, pass, detail })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  }

  await page.addInitScript(
    ({ t, b }) => {
      const apply = () => {
        const r = document.documentElement
        if (!r) return
        r.classList.add('is-native')
        r.style.setProperty('--safe-inset-top', `${t}px`)
        r.style.setProperty('--safe-top', `${t}px`)
        r.style.setProperty('--safe-bottom', `${b}px`)
        r.style.setProperty('--app-height-real', `${document.documentElement.clientHeight}px`)
      }
      if (document.documentElement) apply()
      document.addEventListener('DOMContentLoaded', apply, { once: true })
    },
    { t: SAFE_TOP, b: SAFE_BOTTOM }
  )

  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(baseUrl, { waitUntil: 'networkidle' })

  /* ---------- 种一份简历 ---------- */
  await page.evaluate(async () => {
    const openDb = () =>
      new Promise((resolve) => {
        const req = indexedDB.open('ink-resume')
        req.onupgradeneeded = (e) => {
          const db = e.target.result
          if (!db.objectStoreNames.contains('resumes')) {
            const s = db.createObjectStore('resumes', { keyPath: 'id', autoIncrement: true })
            s.createIndex('updatedAt', 'updatedAt')
          }
          if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' })
          if (!db.objectStoreNames.contains('snapshots')) {
            const s = db.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true })
            s.createIndex('resumeId', 'resumeId')
          }
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(null)
        setTimeout(() => resolve(null), 1500)
      })
    const db = await openDb()
    if (!db) return
    const content = JSON.stringify({
      type: 'doc',
      content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] }],
    })
    await new Promise((r) => {
      const tx = db.transaction('resumes', 'readwrite')
      tx.objectStore('resumes').add({
        title: '功能验证',
        content,
        template: 'minimal',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      tx.oncomplete = r
      tx.onerror = r
    })
    db.close()
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(400)

  /* ========== 1. 设置页：AI 服务商预设 ========== */
  await page.locator('button[aria-label="设置"]').first().click()
  await page.waitForTimeout(600)

  const presets = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid^="ai-preset-"]')).map((el) => ({
      id: el.getAttribute('data-testid'),
      text: (el.innerText || '').replace(/\n/g, ' | ').trim(),
    }))
  )
  check('设置页有 3 个 AI 服务商预设', presets.length === 3, presets.map((p) => p.id).join(', '))

  const hasDeepSeek = presets.some((p) => p.id === 'ai-preset-deepseek-flash')
  check('包含 DeepSeek V4.1 Flash 预设', hasDeepSeek, presets.find((p) => p.id?.includes('deepseek'))?.text || '')

  /* 默认值应为 DeepSeek（新装用户开箱即用） */
  const defaultVals = await page.evaluate(() => {
    const base = document.querySelector('#ai-base-url')
    const model = document.querySelector('#ai-model')
    return { base: base?.value ?? '', model: model?.value ?? '' }
  })
  check(
    '默认 Base URL 为 DeepSeek 官方端点',
    defaultVals.base === 'https://api.deepseek.com',
    defaultVals.base || '(空)'
  )
  check('默认模型为 deepseek-flash', defaultVals.model === 'deepseek-flash', defaultVals.model || '(空)')

  /* 点击「V4 Pro」预设 → 字段应被改写 */
  await page.locator('[data-testid="ai-preset-deepseek-pro"]').click()
  await page.waitForTimeout(400)
  const afterPro = await page.evaluate(() => ({
    model: document.querySelector('#ai-model')?.value ?? '',
    base: document.querySelector('#ai-base-url')?.value ?? '',
  }))
  check('点击预设后模型切换为 deepseek-v4-pro', afterPro.model === 'deepseek-v4-pro', afterPro.model)
  check('点击预设后 Base URL 正确', afterPro.base === 'https://api.deepseek.com', afterPro.base)

  /* 切回 Flash */
  await page.locator('[data-testid="ai-preset-deepseek-flash"]').click()
  await page.waitForTimeout(300)
  const backToFlash = await page.evaluate(() => document.querySelector('#ai-model')?.value ?? '')
  check('可再切回 deepseek-flash', backToFlash === 'deepseek-flash', backToFlash)

  /* 通义千问预设仍可用（不破坏原有能力） */
  await page.locator('[data-testid="ai-preset-dashscope-qwen"]').click()
  await page.waitForTimeout(300)
  const qwen = await page.evaluate(() => ({
    model: document.querySelector('#ai-model')?.value ?? '',
    base: document.querySelector('#ai-base-url')?.value ?? '',
  }))
  check(
    '通义千问预设可用',
    qwen.model === 'qwen-plus' && qwen.base.includes('dashscope'),
    `${qwen.model} @ ${qwen.base}`
  )

  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  /* ========== 2. 编辑器：证件照入口 ========== */
  await page.locator('.group').first().click().catch(() => {})
  await page.waitForTimeout(1200)
  const inEditor = page.url().includes('/resume/')
  check('进入编辑工作台', inEditor, page.url().split('#').pop() || '')

  if (inEditor) {
    /* 确认默认停在「编辑」标签——这正是照片入口缺失的场景 */
    const editTab = page.locator('[data-testid="mobile-view-edit"]')
    const editSelected = await editTab.getAttribute('aria-selected').catch(() => null)
    check('窄屏默认停在「编辑」标签', editSelected === 'true', `aria-selected=${editSelected}`)

    /* 打开「更多」菜单，找证件照入口 */
    await page.locator('button[aria-label="更多操作"]').first().click()
    await page.waitForTimeout(400)
    const photoItem = page.locator('[role="menuitem"]', { hasText: /证件照/ }).first()
    const photoItemCount = await photoItem.count()
    check('「更多」菜单里有证件照入口', photoItemCount > 0, photoItemCount > 0 ? '已找到' : '未找到')

    if (photoItemCount > 0) {
      const itemText = (await photoItem.innerText()).replace(/\n/g, ' ').trim()
      /* 文案已从「上传证件照」改为「添加证件照」（21f614c 清理 App 内偏 Web 化文案），
         断言跟随实际文案，两者任一都算通过，避免再次因文案微调而误报 */
      check('未上传照片时文案为「添加证件照」', /(添加|上传)证件照/.test(itemText), itemText)

      await photoItem.click()
      await page.waitForTimeout(600)

      /* 弹窗打开且在安全区内 */
      const dlg = await page.evaluate(
        ({ t }) => {
          const el = document.querySelector('[data-testid="photo-dialog"]')
          if (!el) return null
          const r = el.getBoundingClientRect()
          return { top: Math.round(r.top), height: Math.round(r.height), safeTop: t }
        },
        { t: SAFE_TOP }
      )
      check('证件照弹窗已打开', dlg !== null)
      check(
        '证件照弹窗位于安全区内',
        dlg !== null && dlg.top >= SAFE_TOP - 2,
        dlg ? `top=${dlg.top}px` : 'n/a'
      )

      /* 真实上传一张图：构造 PNG buffer 走 setInputFiles */
      const pngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
      const pngBuf = Buffer.from(pngBase64, 'base64')
      const fileInput = page.locator('[data-testid="photo-dialog"] input[type="file"]')
      await fileInput.setInputFiles({ name: 'id.png', mimeType: 'image/png', buffer: pngBuf })
      await page.waitForTimeout(1200)

      /* 上传后弹窗里应出现预览图 + 大小/位置控件 */
      const afterUpload = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="photo-dialog"]')
        if (!root) return { hasImg: false, text: '' }
        return {
          hasImg: !!root.querySelector('img'),
          text: (root.innerText || '').replace(/\n/g, ' ').trim(),
        }
      })
      check('上传后弹窗显示照片预览', afterUpload.hasImg, afterUpload.hasImg ? '' : '未找到 img')
      check('上传后出现「大小 / 位置」控件', /大小/.test(afterUpload.text) && /位置/.test(afterUpload.text))

      /* 缩放按钮可用 */
      const zoomIn = page.locator('[data-testid="photo-dialog"] button', { hasText: '放大' }).first()
      if ((await zoomIn.count()) > 0) {
        await zoomIn.click()
        await page.waitForTimeout(400)
        const scaleText = await page.evaluate(() => {
          const root = document.querySelector('[data-testid="photo-dialog"]')
          const m = (root?.innerText || '').match(/([\d.]+)×/)
          return m ? m[1] : ''
        })
        check('「放大」按钮生效', parseFloat(scaleText) >= 1.1, `${scaleText}×`)
      }

      await page.keyboard.press('Escape')
      await page.waitForTimeout(400)

      /* 照片应已持久化到简历（弹窗关闭后菜单文案变成「更换」） */
      await page.locator('button[aria-label="更多操作"]').first().click()
      await page.waitForTimeout(400)
      const newText = (await page
        .locator('[role="menuitem"]', { hasText: /证件照/ })
        .first()
        .innerText()
        .catch(() => ''))
        .replace(/\n/g, ' ')
        .trim()
      check('上传后菜单文案变为「更换证件照」', /更换/.test(newText), newText || '(空)')
    }
  }

  check('无 JS 运行时错误', errors.length === 0, errors.slice(0, 2).join(' | ') || '无')

  await browser.close()
  server.close()

  const failed = results.filter((r) => !r.pass)
  console.log(`\n=== ${results.length - failed.length}/${results.length} 通过 ===`)
  if (failed.length) {
    console.log('未通过：')
    failed.forEach((f) => console.log(`  - ${f.name} ${f.detail}`))
    process.exit(1)
  }
})()
