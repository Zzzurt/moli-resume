/* 思考模式开关验证
   用法：npm run build && node scripts/verify_thinking.cjs

   核心不是看 UI 上有没有勾选框，而是**拦截真实发出的 HTTP 请求**，
   断言请求体里的 thinking / reasoning_effort 字段符合预期。
   DeepSeek 的规范：
   - 关闭：{"thinking":{"type":"disabled"}}
   - 开启：不下传 thinking（用服务端默认），可选 reasoning_effort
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

  /* ---------- 拦截 AI 请求，记录请求体 ---------- */
  const captured = []
  await page.route('**/chat/completions', async (route) => {
    const req = route.request()
    let body = {}
    try {
      body = JSON.parse(req.postData() || '{}')
    } catch {
      body = {}
    }
    captured.push(body)
    // 返回一个最小的 SSE 响应，让前端流式解析能正常结束
    await route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
      body: 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
    })
  })

  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(baseUrl, { waitUntil: 'networkidle' })

  /* ---------- 预置设置：关掉思考模式 + 有效 key，让测试连接能发出请求 ---------- */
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
    const settings = {
      aiBaseUrl: 'https://api.deepseek.com',
      aiApiKey: 'sk-test-key-for-interception',
      aiModel: 'deepseek-flash',
      aiThinking: false,
      aiReasoningEffort: 'high',
    }
    await new Promise((r) => {
      const tx = db.transaction('settings', 'readwrite')
      const store = tx.objectStore('settings')
      Object.entries(settings).forEach(([key, value]) => store.put({ key, value }))
      tx.oncomplete = r
      tx.onerror = r
    })
    db.close()
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  /* ---------- 打开设置，确认开关存在且默认关闭 ---------- */
  await page.locator('button[aria-label="设置"]').first().click()
  await page.waitForTimeout(600)

  const toggle = page.locator('[data-testid="ai-thinking-toggle"]')
  check('设置页有「思考模式」开关', (await toggle.count()) > 0)
  const checked = await toggle.isChecked().catch(() => null)
  check('默认关闭思考模式', checked === false, `checked=${checked}`)
  const effortVisibleWhenOff = await page.locator('[data-testid="ai-effort-low"]').count()
  check('关闭时不显示强度选项', effortVisibleWhenOff === 0, `count=${effortVisibleWhenOff}`)

  /* ---------- 场景 1：关闭状态下点测试连接 ---------- */
  captured.length = 0
  await page.locator('button', { hasText: '测试连接' }).first().click()
  await page.waitForTimeout(1500)

  check('关闭状态发出了请求', captured.length > 0, `捕获 ${captured.length} 个请求`)
  if (captured.length > 0) {
    const b = captured[0]
    check(
      '请求体包含 thinking.type=disabled',
      b.thinking && b.thinking.type === 'disabled',
      JSON.stringify(b.thinking ?? null)
    )
    check('关闭时不传 reasoning_effort', b.reasoning_effort === undefined, String(b.reasoning_effort))
    check('请求带 temperature（非思考模式才生效）', typeof b.temperature === 'number', String(b.temperature))
  }

  /* ---------- 场景 2：打开思考模式 + 选强度 ---------- */
  await toggle.check()
  await page.waitForTimeout(400)
  const effortShown = await page.locator('[data-testid="ai-effort-low"]').count()
  check('开启后显示强度选项', effortShown > 0, `count=${effortShown}`)

  await page.locator('[data-testid="ai-effort-low"]').click()
  await page.waitForTimeout(300)

  captured.length = 0
  await page.locator('button', { hasText: '测试连接' }).first().click()
  await page.waitForTimeout(1500)

  check('开启状态发出了请求', captured.length > 0, `捕获 ${captured.length} 个请求`)
  if (captured.length > 0) {
    const b = captured[0]
    check('开启时不传 thinking 字段（用服务端默认）', b.thinking === undefined, JSON.stringify(b.thinking ?? null))
    check('开启时下传 reasoning_effort=low', b.reasoning_effort === 'low', String(b.reasoning_effort))
  }

  /* ---------- 场景 3：切到 max 强度 ---------- */
  await page.locator('[data-testid="ai-effort-max"]').click()
  await page.waitForTimeout(300)
  captured.length = 0
  await page.locator('button', { hasText: '测试连接' }).first().click()
  await page.waitForTimeout(1500)
  if (captured.length > 0) {
    check('强度可切换到 max', captured[0].reasoning_effort === 'max', String(captured[0].reasoning_effort))
  } else {
    check('强度可切换到 max', false, '未捕获请求')
  }

  /* ---------- 场景 4：设置要能持久化（重载后仍在） ---------- */
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(600)
  await page.locator('button[aria-label="设置"]').first().click()
  await page.waitForTimeout(600)
  const persisted = await page.locator('[data-testid="ai-thinking-toggle"]').isChecked().catch(() => null)
  check('思考模式设置重载后保持', persisted === true, `checked=${persisted}`)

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
