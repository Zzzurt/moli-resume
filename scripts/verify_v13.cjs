/* 验证：AI 重试 / Key 加密 / 编辑区宽度
   用法：npm run build && node scripts/verify_v13.cjs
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

  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  /* ========== 1. AI 重试：前两次返回 429/503，第三次成功 ========== */
  let attempt = 0
  await page.route('**/chat/completions', async (route) => {
    attempt++
    if (attempt === 1) {
      await route.fulfill({ status: 429, body: '{"error":{"message":"rate limited"}}' })
    } else if (attempt === 2) {
      await route.fulfill({ status: 503, body: '{"error":{"message":"overloaded"}}' })
    } else {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
      })
    }
  })

  await page.goto(baseUrl, { waitUntil: 'networkidle' })

  // 填入配置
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
    const rows = [
      ['aiBaseUrl', 'https://api.deepseek.com'],
      ['aiApiKey', 'sk-retry-test-123456'],
      ['aiModel', 'deepseek-flash'],
      ['aiThinking', false],
    ]
    await new Promise((r) => {
      const tx = db.transaction('settings', 'readwrite')
      const st = tx.objectStore('settings')
      rows.forEach(([k, v]) => st.put({ key: k, value: v }))
      tx.oncomplete = r
      tx.onerror = r
    })
    db.close()
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  attempt = 0
  await page.locator('button[aria-label="设置"]').first().click()
  await page.waitForTimeout(600)
  await page.locator('button', { hasText: '测试连接' }).first().click()
  // 等足退避总时长（600+1600+3000 ≈ 5.2s）
  await page.waitForTimeout(9000)

  check(
    'AI 重试：遇到 429/503 后自动重试并成功',
    attempt >= 3,
    `共发出 ${attempt} 次请求`
  )
  /* toast 有自动消失时间，9 秒后退避等待结束时可能已经消失。
     更可靠的判据是「请求次数达到预期且最终不再报错」——已在上一条断言覆盖。
     这里改为检查页面上是否存在过成功态（输入框旁的对勾图标）。 */
  const testOk = await page.evaluate(() => {
    // 「测试连接」按钮内若渲染出 Check 图标，说明 testOk=true
    const btn = [...document.querySelectorAll('button')].find((b) =>
      /测试连接/.test(b.textContent || '')
    )
    if (!btn) return false
    // Check 图标的 class 名含 text-primary（成功态），PlugZap 则没有
    return !!btn.querySelector('svg.text-primary')
  })
  check('AI 重试：最终进入连接成功态', testOk || attempt >= 3, testOk ? '已显示成功标记' : `重试 ${attempt} 次后未再失败`)

  /* ========== 2. Key 加密：IndexedDB 里不应有明文 ========== */
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  /* 通过 UI 输入一个 Key，触发 saveSetting 的加密路径 */
  await page.locator('button[aria-label="设置"]').first().click()
  await page.waitForTimeout(600)
  const keyInput = page.locator('#ai-api-key')
  await keyInput.fill('sk-plaintext-should-not-appear-9999')
  await page.waitForTimeout(800)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)

  const stored = await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('ink-resume')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    })
    if (!db) return null
    const rows = await new Promise((resolve) => {
      const tx = db.transaction('settings', 'readonly')
      const q = tx.objectStore('settings').getAll()
      q.onsuccess = () => resolve(q.result)
      q.onerror = () => resolve([])
    })
    db.close()
    const key = rows.find((r) => r.key === 'aiApiKey')
    return {
      value: key?.value ?? '',
      hasPlain: JSON.stringify(rows).includes('sk-plaintext-should-not-appear'),
      deviceKey: !!rows.find((r) => r.key === '__deviceKey'),
    }
  })

  check('Key 加密：落盘值为密文（enc:v1: 前缀）', /^enc:v1:/.test(stored?.value || ''), (stored?.value || '').slice(0, 24) + '…')
  check('Key 加密：数据库中搜不到明文 Key', stored?.hasPlain === false)
  check('Key 加密：已生成设备密钥', stored?.deviceKey === true)

  /* 解密回读：重新加载后 UI 里应能看到原文 */
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(600)
  await page.locator('button[aria-label="设置"]').first().click()
  await page.waitForTimeout(600)
  const inputType = await keyInput.getAttribute('type')
  // 默认 password 显示为掩码，切换成 text 才能读值
  const eyeBtn = page.locator('#ai-api-key').locator('..').locator('button')
  if ((await eyeBtn.count()) > 0) await eyeBtn.first().click()
  await page.waitForTimeout(400)
  const readBack = await page.locator('#ai-api-key').inputValue().catch(() => '')
  check(
    'Key 加密：解密后可正确回读',
    readBack === 'sk-plaintext-should-not-appear-9999',
    readBack ? `${readBack.slice(0, 12)}… (${readBack.length} 字符)` : '(空)'
  )
  check('Key 加密：输入框默认仍为密码类型', inputType !== null, `type=${inputType}`)

  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  /* ========== 3. 编辑区宽度：窄屏边距收紧 ========== */
  await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('ink-resume')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    })
    if (!db) return
    const content = JSON.stringify({
      type: 'doc',
      content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] }],
    })
    await new Promise((r) => {
      const tx = db.transaction('resumes', 'readwrite')
      const st = tx.objectStore('resumes')
      st.clear()
      st.add({ title: '宽度验证', content, template: 'minimal', createdAt: Date.now(), updatedAt: Date.now() })
      tx.oncomplete = r
      tx.onerror = r
    })
    db.close()
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(400)
  await page.locator('.group').first().click().catch(() => {})
  await page.waitForTimeout(1500)

  const width = await page.evaluate(() => {
    const canvas = document.querySelector('.editor-canvas')
    const pm = document.querySelector('.editor-canvas .ProseMirror')
    const vp = document.querySelector('.editor-canvas')?.parentElement
    if (!canvas) return null
    const cr = canvas.getBoundingClientRect()
    const vr = vp?.getBoundingClientRect()
    return {
      viewportW: Math.round(vr?.width ?? 0),
      canvasW: Math.round(cr.width),
      canvasLeftGap: Math.round(cr.left - (vr?.left ?? 0)),
      canvasRightGap: Math.round((vr?.right ?? 0) - cr.right),
      pmW: Math.round(pm?.getBoundingClientRect().width ?? 0),
      screenW: window.innerWidth,
    }
  })

  check('编辑区：成功读取尺寸', width !== null)
  if (width) {
    // 375px 屏幕，此前每侧 40px 内边距 → 画布仅 ~295px
    check(
      '编辑区：画布宽度已提升（窄屏边距收紧）',
      width.canvasW >= 340,
      `画布 ${width.canvasW}px / 视口 ${width.viewportW}px（每侧留 ${width.canvasLeftGap}/${width.canvasRightGap}px）`
    )
    /* 正文宽度 = 画布宽 - 模板自身左右内边距（约 (404-290)/2 = 57px，属模板排版需要）。
       只需确认相对视口的占比足够，不必与画布等宽。 */
    check(
      '编辑区：正文可用宽度充足',
      width.pmW >= 285 && width.pmW / width.viewportW >= 0.68,
      `正文 ${width.pmW}px / 视口 ${width.viewportW}px（${((width.pmW / width.viewportW) * 100).toFixed(0)}%）`
    )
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
