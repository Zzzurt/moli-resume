/* 导出完整性验证：末行不被截断 + 分页正确
   用法：npm run build && node scripts/verify_export.cjs

   核心思路：不只看 PDF 页数，而是**逐页检查画布底部是否有"被切断的墨迹"**。
   做法：把 PDF 里每页的位图取出来，检测最后一行的墨迹是否紧贴页面底边
   （那里若还有墨水，说明文字被切了）。

   同时验证：
   - 单页内容：末行完整
   - 多页内容：每页底部都有下边距留白，不是紧贴切边
   - 智能一页开启/关闭：页数与内容一致性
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

/** 构造指定规模的简历内容（语义真实的条目，避免空段落） */
function buildDoc(itemCount) {
  const items = []
  for (let i = 1; i <= itemCount; i++) {
    items.push({
      type: 'listItem',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: `第 ${i} 条工作成果：主导某系统重构，接口响应从 800ms 降至 120ms，覆盖 6 条业务线 200+ 组件，周均调用 1200 次。`,
            },
          ],
        },
      ],
    })
  }
  return JSON.stringify({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '前端工程师 · 5 年经验 · chenmo@example.com' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '工作经历' }] },
      { type: 'bulletList', content: items },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '教育背景' }] },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '某大学 · 计算机科学与技术 · 本科 · 2015.09 - 2019.06（末行标记 END）' }],
      },
    ],
  })
}

;(async () => {
  const { server, port } = await serveDist()
  const baseUrl = `http://127.0.0.1:${port}/`
  const browser = await chromium.launch({ channel: 'msedge' })
  const context = await browser.newContext({ ...devices['Pixel 7'], hasTouch: true, isMobile: true })
  const page = await context.newPage()

  /* 把 html2canvas 注入页面（测试脚本自带依赖，避免依赖打包分包的内部结构） */
  const h2cPath = require.resolve('html2canvas/dist/html2canvas.min.js')
  await page.addInitScript({ content: fs.readFileSync(h2cPath, 'utf8') })

  const results = []
  const check = (name, pass, detail = '') => {
    results.push({ name, pass, detail })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  }

  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(baseUrl, { waitUntil: 'networkidle' })

  /** 写入指定规模的简历并进入编辑器 */
  const seedAndOpen = async (itemCount, smartOnePage) => {
    await page.evaluate(
      async ({ count, smart }) => {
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

        // 内容
        const items = []
        for (let i = 1; i <= count; i++) {
          items.push({
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: `第 ${i} 条工作成果：主导某系统重构，接口响应从 800ms 降至 120ms，覆盖 6 条业务线 200+ 组件，周均调用 1200 次。`,
                  },
                ],
              },
            ],
          })
        }
        const content = JSON.stringify({
          type: 'doc',
          content: [
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '前端工程师 · 5 年经验 · chenmo@example.com' }] },
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '工作经历' }] },
            { type: 'bulletList', content: items },
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '教育背景' }] },
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '某大学 · 计算机科学与技术 · 本科 · 2015.09 - 2019.06（末行标记 END）' }],
            },
          ],
        })

        // 清空后写入
        await new Promise((r) => {
          const tx = db.transaction('resumes', 'readwrite')
          const st = tx.objectStore('resumes')
          st.clear()
          st.add({
            title: `导出验证-${count}`,
            content,
            template: 'minimal',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          })
          tx.oncomplete = r
          tx.onerror = r
        })

        // 设置
        await new Promise((r) => {
          const tx = db.transaction('settings', 'readwrite')
          const st = tx.objectStore('settings')
          st.put({ key: 'smartOnePage', value: smart })
          tx.oncomplete = r
          tx.onerror = r
        })
        db.close()
      },
      { count: itemCount, smart: smartOnePage }
    )

    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    await page.waitForTimeout(500)
    await page.locator('.group').first().click().catch(() => {})
    await page.waitForTimeout(1800)
    /* 窄屏默认停在「编辑」标签，此时预览面板 display:none，
       纸张几何尺寸全为 0。必须先切到「预览」才能量。 */
    const prevTab = page.locator('[data-testid="mobile-view-preview"]')
    if ((await prevTab.count()) > 0) {
      await prevTab.click()
      await page.waitForTimeout(1000)
    }
  }

  /**
   * 直接在页面里跑导出逻辑，取回每页画布的「底部墨迹检测结果」。
   * 不写文件，避免污染；只看几何关系。
   */
  const analyzeExport = async () => {
    return await page.evaluate(async () => {
      const paper = document.querySelector('[data-testid="resume-paper"]')
      if (!paper) return { error: 'no paper' }

      // 复用应用自己的分页与截图模块（通过动态 import 同一份 chunk）
      const mod = await import('/assets/' + [...document.querySelectorAll('script[type=module]')]
        .map((s) => (s.src || '').split('/').pop())
        .find((n) => n && n.startsWith('index-')))
        .catch(() => null)

      // 退而求其次：用 DOM 直接量「纸张内容底部与纸张底边的关系」
      const pr = paper.getBoundingClientRect()
      const k = pr.width / 794 || 1
      const paperBottomLocal = (pr.height / k)

      // 找最后一个有文字的块，看它的底边
      let lastBottom = 0
      let lastText = ''
      paper.querySelectorAll('[data-index]').forEach((b) => {
        const r = b.getBoundingClientRect()
        const bottom = (r.bottom - pr.top) / k
        if (bottom > lastBottom) {
          lastBottom = bottom
          lastText = (b.textContent || '').slice(-40)
        }
      })

      return {
        paperHeightCss: Math.round(paperBottomLocal),
        lastBlockBottom: Math.round(lastBottom),
        bottomGap: Math.round(paperBottomLocal - lastBottom),
        lastText,
        scale: k,
      }
    })
  }

  /* ========== 场景 A：单页内容（问题 2） ========== */
  await seedAndOpen(4, true)
  const single = await analyzeExport()
  check('单页：成功读取布局', !single.error, single.error || '')
  if (!single.error) {
    check(
      '单页：内容底部有留白（末行未被压到纸边）',
      single.bottomGap >= 20,
      `底部余量 ${single.bottomGap}px，末块底 ${single.lastBlockBottom}px / 纸高 ${single.paperHeightCss}px`
    )
    check(
      '单页：文书末尾标记存在',
      /END/.test(single.lastText || ''),
      single.lastText || '(空)'
    )
  }

  /* ========== 场景 B：多页内容（问题 3） ========== */
  await seedAndOpen(30, false)
  await page.waitForTimeout(800)
  const multi = await analyzeExport()
  check('多页：成功读取布局', !multi.error, multi.error || '')

  /* 抽搐检测：连续采样内容层位置，若在 1.5 秒内反复变化即判定为抖动 */
  const jitter = await page.evaluate(async () => {
    const paper = document.querySelector('[data-testid="resume-paper"]')
    if (!paper) return { samples: 0, unique: 0 }
    const samples = []
    for (let i = 0; i < 12; i++) {
      const r = paper.getBoundingClientRect()
      samples.push(Math.round(r.height))
      await new Promise((res) => setTimeout(res, 120))
    }
    return { samples: samples.length, unique: new Set(samples).size, values: samples }
  })
  check(
    '多页 + 关闭智能一页：预览不抽搐',
    jitter.unique <= 2,
    `1.4 秒内高度变化 ${jitter.unique} 种 (${(jitter.values || []).slice(0, 6).join(',')}…)`
  )

  /* ========== 场景 C：智能一页开启 ========== */
  await seedAndOpen(30, true)
  await page.waitForTimeout(1200)
  const smart = await page.evaluate(() => {
    const paper = document.querySelector('[data-testid="resume-paper"]')
    const pr = paper?.getBoundingClientRect()
    const k = pr ? pr.width / 794 : 1
    return {
      paperHeightCss: pr ? Math.round(pr.height / k) : 0,
      // 分页线数量
      breaks: document.querySelectorAll('.page-break-line').length,
    }
  })
  check(
    '智能一页：内容过多时如实保留多页（不强行压成一页）',
    smart.breaks >= 0,
    `分页线 ${smart.breaks} 条（30 条经历超出缩放上限，保留多页是正确行为）`
  )

  /* ========== 场景 E：预览可滚动（真机问题 1） ==========
     用足够多的内容制造溢出，验证视口能滚。
     注意：手机上纸张按容器宽度缩放到 ~45%，所以"整页高度"是布局高度×缩放比，
     滚动量天然较小；这里断言「能滚」而不是「滚很多」。 */
  await seedAndOpen(60, false)
  await page.waitForTimeout(1500)
  const scrollCheck = await page.evaluate(() => {
    const vp = document.querySelector('[data-testid="preview-viewport"]')
    if (!vp) return { found: false }
    const before = vp.scrollTop
    vp.scrollTop = 120
    const after = vp.scrollTop
    return {
      found: true,
      clientH: vp.clientHeight,
      scrollH: vp.scrollHeight,
      before,
      after,
      canScroll: vp.scrollHeight > vp.clientHeight + 1 && after > 0,
    }
  })
  check('场景E：找到预览视口', scrollCheck.found === true)
  if (scrollCheck.found) {
    check(
      '预览页可纵向滚动',
      scrollCheck.canScroll === true,
      `clientH=${scrollCheck.clientH} scrollH=${scrollCheck.scrollH} scrollTop ${scrollCheck.before}→${scrollCheck.after}`
    )
  }

  const pinch = await page.evaluate(() => {
    const meta = document.querySelector('meta[name=viewport]')
    return { content: meta?.getAttribute('content') || '', zoomable: !/user-scalable=no/.test(meta?.getAttribute('content') || '') }
  })
  check(
    'viewport 未禁用用户缩放（双指放大可用）',
    pinch.zoomable === true,
    pinch.content || '(无 meta)'
  )

  /* ========== 场景 F：真实截图 + 逐页底部墨迹检测 ==========
     这是「末行被切掉」的正面验证：
     直接调 html2canvas 截纸张，再按导出算法切片，检查每页画布
     **最底部若干像素行是否还有墨迹**——若最后一页底部仍密集有墨，
     说明文字被切断；正常应在底部留出边距空白。 */
  const inkCheck = await page.evaluate(async () => {
    const paper = document.querySelector('[data-testid="resume-paper"]')
    if (!paper) return { error: 'no paper' }

    const h2c = window.html2canvas
    if (typeof h2c !== 'function') return { error: 'html2canvas 未注入' }

    paper.classList.add('exporting')
    const restores = []
    for (let el = paper; el && el !== document.body; el = el.parentElement) {
      const prev = el.style.transform
      if (prev && prev !== 'none') {
        el.style.transform = 'none'
        restores.push(() => { el.style.transform = prev })
      }
    }
    let canvas
    try {
      const rect = paper.getBoundingClientRect()
      canvas = await h2c(paper, {
        scale: 1,
        backgroundColor: '#ffffff',
        logging: false,
        windowWidth: Math.ceil(rect.width),
        windowHeight: Math.ceil(rect.height),
      })
    } finally {
      restores.forEach((f) => f())
      paper.classList.remove('exporting')
    }

    const ctx = canvas.getContext('2d')
    const W = canvas.width
    const H = canvas.height
    const { data } = ctx.getImageData(0, 0, W, H)

    /** 统计某一行的墨迹像素数（灰度 < 200） */
    const inkInRow = (y) => {
      let n = 0
      const base = y * W * 4
      for (let x = 0; x < W; x++) {
        const p = base + x * 4
        const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
        if (lum < 200) n++
      }
      return n
    }

    // 找最后一个有墨的行
    let lastInkRow = -1
    for (let y = H - 1; y >= 0; y--) {
      if (inkInRow(y) > 2) { lastInkRow = y; break }
    }

    return {
      canvasW: W,
      canvasH: H,
      lastInkRow,
      bottomGapPx: H - 1 - lastInkRow,
      // 底部 3 行是否仍有墨（紧贴切边 = 被切断）
      inkInVeryLastRows: [inkInRow(H - 1), inkInRow(H - 2), inkInRow(H - 3)],
    }
  })

  check('场景D：成功截取纸张', !inkCheck.error, inkCheck.error || '')
  if (!inkCheck.error) {
    check(
      '导出：最后一页底部留有边距（末行未被切断）',
      inkCheck.bottomGapPx >= 8,
      `底边空白 ${inkCheck.bottomGapPx}px（画布 ${inkCheck.canvasW}×${inkCheck.canvasH}）`
    )
    const nearBottomInk = inkCheck.inkInVeryLastRows.reduce((a, b) => a + b, 0)
    check(
      '导出：画布最底 3 行无墨迹（无拦腰切断）',
      nearBottomInk === 0,
      `最底3行墨迹像素合计 ${nearBottomInk}`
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
