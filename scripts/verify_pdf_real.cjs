/* 真实 PDF 导出验证（抓取下载文件，逐页解析像素）
   用法：npm run build && node scripts/verify_pdf_real.cjs

   为什么需要它：
   上一轮的测试只截了「整张纸 canvas」并检查底部墨迹，**没有验证 PDF 里每页的实际像素**。
   而末行截断发生在 exportPaperToPdf 的逐页切片环节，只看截图等于没测到。

   本脚本：
   1. 点击界面上的「导出 PDF」，用 Playwright 捕获真实下载文件
   2. 从 PDF 中提取内嵌的 JPEG（jsPDF addImage 用 DCTDecode 原样嵌入）
   3. 把每页 JPEG 解码回 canvas，统计「最底部有墨的行」与「底边留白」
   4. 底边留白过小 / 最底几行仍有墨 → 判定为截断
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

/** 从 PDF 字节里提取所有 DCTDecode（JPEG）图像 */
function extractJpegs(buf) {
  const out = []
  let i = 0
  while (i < buf.length - 3) {
    // JPEG SOI
    if (buf[i] === 0xff && buf[i + 1] === 0xd8 && buf[i + 2] === 0xff) {
      // 向后找 EOI
      let j = i + 3
      while (j < buf.length - 1) {
        if (buf[j] === 0xff && buf[j + 1] === 0xd9) {
          out.push(buf.subarray(i, j + 2))
          i = j + 2
          break
        }
        j++
      }
      if (j >= buf.length - 1) break
    } else {
      i++
    }
  }
  return out
}

/** 构造简历内容：items 条经历 */
function buildContent(items) {
  const list = []
  for (let i = 1; i <= items; i++) {
    list.push({
      type: 'listItem',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: `第 ${i} 条工作成果：主导某系统重构，接口响应从 800ms 降至 120ms，覆盖 6 条业务线 200+ 组件。`,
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
      { type: 'bulletList', content: list },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '教育背景' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '某大学 · 计算机科学与技术 · 本科 · 2015.09 - 2019.06（这是全文最后一行，若被切说明有问题）' },
        ],
      },
    ],
  })
}

;(async () => {
  const { server, port } = await serveDist()
  const baseUrl = `http://127.0.0.1:${port}/`
  const browser = await chromium.launch({ channel: 'msedge' })
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true,
  })
  const page = await context.newPage()

  const results = []
  const check = (name, pass, detail = '') => {
    results.push({ name, pass, detail })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  }

  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(baseUrl, { waitUntil: 'networkidle' })

  /** 写入内容 + 设置并进入编辑器预览 */
  const prepare = async (itemCount, smart) => {
    await page.evaluate(
      async ({ count, smartOn, content }) => {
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
        await new Promise((r) => {
          const tx = db.transaction('resumes', 'readwrite')
          const st = tx.objectStore('resumes')
          st.clear()
          st.add({
            title: 'PDF验证',
            content,
            template: 'minimal',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          })
          tx.oncomplete = r
          tx.onerror = r
        })
        await new Promise((r) => {
          const tx = db.transaction('settings', 'readwrite')
          tx.objectStore('settings').put({ key: 'smartOnePage', value: smartOn })
          tx.oncomplete = r
          tx.onerror = r
        })
        db.close()
      },
      { count: itemCount, smartOn: smart, content: buildContent(itemCount) }
    )

    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    await page.locator('.group').first().click().catch(() => {})
    await page.waitForTimeout(1500)
    // 切到预览（窄屏默认在编辑）
    const tab = page.locator('[data-testid="mobile-view-preview"]')
    if ((await tab.count()) > 0) {
      await tab.click()
      await page.waitForTimeout(1200)
    }
  }

  /** 点击导出 PDF 并拿回文件字节 */
  const exportPdf = async () => {
    /* toast 会浮在顶栏按钮上方拦截点击（sonner 的 li 覆盖层），
       导出前先清掉所有可见提示，否则 click 会一直重试到超时。 */
    await page.evaluate(() => {
      document.querySelectorAll('[data-sonner-toast] [data-close-button], [data-sonner-toast] button').forEach((b) => b.click())
    })
    await page.waitForTimeout(200)

    /* 关闭智能一页且内容超过一页时，应用会先弹「导出多页确认」对话框，
       必须点掉它才会真正开始导出——否则永远等不到 download 事件。 */
    const tryClick = async (locator) => {
      if ((await locator.count()) > 0) {
        await locator.first().click({ force: true }).catch(() => {})
        await page.waitForTimeout(400)
        return true
      }
      return false
    }

    const downloadPromise = page.waitForEvent('download', { timeout: 90000 }).catch(() => null)
    await page
      .locator('header button', { hasText: /导出\s*PDF/ })
      .first()
      .click({ force: true })

    /* 等确认框出现（最多 3 秒），点「继续导出 / 确定」 */
    for (let i = 0; i < 12; i++) {
      const dlg = page.locator('[role="dialog"]')
      if ((await dlg.count()) > 0) {
        const okBtn = page
          .locator('[role="dialog"] button')
          .filter({ hasText: /继续|确定|仍要|导出/ })
          .last()
        if (await tryClick(okBtn)) break
      }
      await page.waitForTimeout(250)
    }

    const download = await downloadPromise
    if (!download) return null
    const p = await download.path()
    if (!p) return null
    return fs.readFileSync(p)
  }

  /** 把每页 JPEG 解码，量底部墨迹 */
  const analyzePdf = async (pdfBytes) => {
    const jpegs = extractJpegs(pdfBytes)
    if (!jpegs.length) return { error: 'PDF 中未找到图像流', count: 0 }

    const b64s = jpegs.map((b) => b.toString('base64'))
    return await page.evaluate(async (list) => {
      const pages = []
      for (const b64 of list) {
        const img = new Image()
        await new Promise((res, rej) => {
          img.onload = res
          img.onerror = () => rej(new Error('decode fail'))
          img.src = 'data:image/jpeg;base64,' + b64
        })
        const cv = document.createElement('canvas')
        cv.width = img.width
        cv.height = img.height
        const ctx = cv.getContext('2d')
        ctx.drawImage(img, 0, 0)
        const { data } = ctx.getImageData(0, 0, cv.width, cv.height)
        const W = cv.width
        const H = cv.height
        const inkIn = (y) => {
          let n = 0
          const base = y * W * 4
          for (let x = 0; x < W; x++) {
            const p = base + x * 4
            const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
            if (lum < 200) n++
          }
          return n
        }
        let lastInk = -1
        for (let y = H - 1; y >= 0; y--) {
          if (inkIn(y) > 2) {
            lastInk = y
            break
          }
        }
        // 底部 4 行的墨量：正常应为 0（页面下边距是空白）
        const bottom4 = [0, 1, 2, 3].map((d) => inkIn(H - 1 - d))
        pages.push({
          w: W,
          h: H,
          lastInk,
          gap: H - 1 - lastInk,
          bottom4,
          bottom4Sum: bottom4.reduce((a, b) => a + b, 0),
        })
      }
      return { pages }
    }, b64s)
  }

  /* ========== 用例 1：单页内容 + 智能一页 ========== */
  await prepare(3, true)
  let pdf = await exportPdf()
  check('单页：成功导出 PDF', !!pdf, pdf ? `${(pdf.length / 1024).toFixed(0)} KB` : '未捕获下载')
  if (pdf) {
    const a = await analyzePdf(pdf)
    check('单页：PDF 含 1 页图像', a.pages && a.pages.length === 1, `${a.pages?.length ?? 0} 页`)
    if (a.pages && a.pages[0]) {
      const pg = a.pages[0]
      check(
        '单页：PDF 底边留有空白（末行未被切）',
        pg.gap >= 10 && pg.bottom4Sum === 0,
        `画布 ${pg.w}×${pg.h}，底部留白 ${pg.gap}px，底4行墨量 ${pg.bottom4Sum}`
      )
    }
  }

  /* ========== 用例 2：多页内容 + 关闭智能一页 ========== */
  console.log('\n--- 用例2：45 条 + 智能一页关闭 ---')
  await prepare(45, false)
  pdf = await exportPdf()
  if (!pdf) {
    check('多页：成功导出 PDF', false, '未捕获下载事件')
  }
  let multiPageInfo = null
  if (pdf) {
    const a = await analyzePdf(pdf)
    multiPageInfo = a
    check('多页：PDF 含多页', (a.pages?.length ?? 0) >= 2, `${a.pages?.length ?? 0} 页`)
    if (a.pages) {
      const bad = a.pages.filter((p) => p.bottom4Sum > 0 || p.gap < 8)
      check(
        '多页：每页底部均无截断',
        bad.length === 0,
        bad.length
          ? bad.map((p, i) => `第${i + 1}页gap=${p.gap}/墨=${p.bottom4Sum}`).join('; ')
          : a.pages.map((p) => `gap=${p.gap}`).join(', ')
      )
      // 第一页填充率：底边留白不应远超下边距
      const first = a.pages[0]
      check(
        '多页：第一页被填满（未提前翻页）',
        first.gap <= Math.round(first.h * 0.14),
        `第一页底部留白 ${first.gap}px / 页高 ${first.h}px（${((first.gap / first.h) * 100).toFixed(1)}%）`
      )
    }
  }

  /* ========== 用例 3：多页内容 + 开启智能一页 ==========
     45 条内容远超一页缩放上限，智能一页应如实保留多页；
     关键断言：第一页必须装满（不能因为分页算错而提前翻页）。 */
  await prepare(45, true)
  pdf = await exportPdf()
  if (pdf) {
    const a = await analyzePdf(pdf)
    check('智能一页：成功导出', (a.pages?.length ?? 0) >= 1, `${a.pages?.length ?? 0} 页`)
    if (a.pages) {
      const bad = a.pages.filter((p) => p.bottom4Sum > 0)
      check(
        '智能一页：无截断',
        bad.length === 0,
        bad.length ? bad.map((p) => `gap=${p.gap}/墨=${p.bottom4Sum}`).join('; ') : a.pages.map((p) => `gap=${p.gap}`).join(', ')
      )
      if (a.pages.length > 1) {
        const first = a.pages[0]
        check(
          '智能一页：第一页被填满（未提前翻页）',
          first.gap <= Math.round(first.h * 0.14),
          `第一页底部留白 ${first.gap}px / 页高 ${first.h}px（${((first.gap / first.h) * 100).toFixed(1)}%）`
        )
      }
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
