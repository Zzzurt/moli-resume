/* 复现「含分割线」的末行截断
   用法：npm run build && node scripts/verify_hr.cjs

   用户简历 = 纯文本 + 列表 + 分割线（hr），简约模板。
   之前所有测试都没包含 hr，而 hr 的 rect.height 只有 0.45px，
   会被墨迹收集的 height 阈值过滤掉，导致分页在它附近算出错误切点。

   本脚本用含 hr 的内容扫多种填充率，逐页检查 PDF 底部墨迹。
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

function extractJpegs(buf) {
  const out = []
  let i = 0
  while (i < buf.length - 3) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd8 && buf[i + 2] === 0xff) {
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
    } else i++
  }
  return out
}

/** 纯文本 + 列表 + 分割线，结构对齐用户简历 */
function buildDoc(workCount) {
  const li = (arr) =>
    arr.map((t) => ({
      type: 'listItem',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
    }))
  const h2 = (t) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: t }] })
  const h3 = (t) => ({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: t }] })
  const hr = { type: 'horizontalRule' }

  const work = [
    '主导营销活动搭建平台重构，首屏加载从 3.2s 降至 1.1s，搭建效率提升 40%',
    '设计组件库 monorepo 方案，覆盖 6 条业务线 200+ 组件，周均被引用 1200 次',
    '建立 Lighthouse CI 质量门禁，线上性能事故同比下降 70%',
    '负责数据可视化看板开发，支撑运营团队日均 8000 次访问',
    '封装图表 SDK，将常规看板交付周期从 5 人日压缩至 1 人日',
    '推动团队 TypeScript 迁移，类型覆盖率从 0 提升至 92%',
  ]
  for (let i = 0; i < workCount; i++) {
    work.push(`补充成果 ${i + 1}：优化构建链路与运行时性能，长任务占比下降 ${10 + i}%，首屏指标持续改善`)
  }

  return JSON.stringify({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '前端工程师 · 5 年经验' }] },
      hr,
      h2('个人简介'),
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '5 年 Web 前端开发经验，主导过 3 款百万级 DAU 产品的架构演进。擅长 React 生态与工程化建设，对渲染性能优化有体系化方法论。',
          },
        ],
      },
      hr,
      h2('工作经历'),
      h3('某互联网公司 · 高级前端工程师'),
      { type: 'bulletList', content: li(work) },
      hr,
      h2('项目经历'),
      h3('跨端简历编辑器'),
      {
        type: 'bulletList',
        content: li([
          '基于 Canvas 分页渲染引擎实现所见即所得的 PDF 导出，还原度 100%',
          '引入 CRDT 协同方案，支持 5 人同时编辑无冲突',
        ]),
      },
      hr,
      h2('技能'),
      {
        type: 'bulletList',
        content: li([
          '语言：TypeScript / JavaScript / Node.js',
          '框架：React / Vue 3 / Next.js',
          '工程：Vite / Webpack / CI/CD / 性能优化',
        ]),
      },
      hr,
      h2('教育背景'),
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '某大学 · 计算机科学与技术 · 本科 · 2015.09 - 2019.06' }],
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

  const prepare = async (workCount, smart) => {
    const content = buildDoc(workCount)
    await page.evaluate(
      async ({ c, sm }) => {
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
          st.add({ title: 'hr验证', content: c, template: 'minimal', createdAt: Date.now(), updatedAt: Date.now() })
          tx.oncomplete = r
          tx.onerror = r
        })
        await new Promise((r) => {
          const tx = db.transaction('settings', 'readwrite')
          tx.objectStore('settings').put({ key: 'smartOnePage', value: sm })
          tx.oncomplete = r
          tx.onerror = r
        })
        db.close()
      },
      { c: content, sm: smart }
    )
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    await page.locator('.group').first().click().catch(() => {})
    await page.waitForTimeout(1600)
    const tab = page.locator('[data-testid="mobile-view-preview"]')
    if (await tab.count()) {
      await tab.click()
      await page.waitForTimeout(1500)
    }
  }

  const exportPdf = async () => {
    const dlPromise = page.waitForEvent('download', { timeout: 45000 }).catch(() => null)
    /* 清掉可能遮挡按钮的 toast，否则 click 会重试到超时 */
    await page.evaluate(() => {
      document.querySelectorAll('[data-sonner-toast] [data-close-button], [data-sonner-toast] button').forEach((b) => b.click())
    })
    await page.waitForTimeout(150)
    await page
      .locator('header button', { hasText: /导出\s*PDF/ })
      .first()
      .click({ force: true })
    for (let i = 0; i < 14; i++) {
      const dlg = page.locator('[role="dialog"]')
      if ((await dlg.count()) > 0) {
        const multi = dlg.locator('button').filter({ hasText: /仍按多页|仍要/ }).first()
        if ((await multi.count()) > 0) await multi.click().catch(() => {})
        else {
          const btns = dlg.locator('button')
          if ((await btns.count()) > 0) await btns.nth(0).click().catch(() => {})
        }
        break
      }
      await page.waitForTimeout(250)
    }
    const dl = await dlPromise
    if (!dl) return { error: '未捕获下载' }
    const p = await dl.path()
    return p ? fs.readFileSync(p) : { error: '路径为空' }
  }

  const analyze = async (pdfBytes) => {
    const jpegs = extractJpegs(pdfBytes)
    if (!jpegs.length) return { error: 'no jpeg' }
    const b64 = jpegs.map((b) => b.toString('base64'))
    return await page.evaluate(async (list) => {
      const pages = []
      for (const s of list) {
        const img = new Image()
        await new Promise((res, rej) => {
          img.onload = res
          img.onerror = rej
          img.src = 'data:image/jpeg;base64,' + s
        })
        const cv = document.createElement('canvas')
        cv.width = img.width
        cv.height = img.height
        const ctx = cv.getContext('2d')
        ctx.drawImage(img, 0, 0)
        const { data } = ctx.getImageData(0, 0, cv.width, cv.height)
        const W = cv.width
        const H = cv.height
        const ink = (y) => {
          let n = 0
          const b = y * W * 4
          for (let x = 0; x < W; x++) {
            const p = b + x * 4
            if (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2] < 200) n++
          }
          return n
        }
        let last = -1
        for (let y = H - 1; y >= 0; y--) {
          if (ink(y) > 2) {
            last = y
            break
          }
        }
        pages.push({ w: W, h: H, gap: H - 1 - last, bottom4: [0, 1, 2, 3].map((d) => ink(H - 1 - d)) })
      }
      return { pages }
    }, b64)
  }

  console.log('===== 含分割线的简历（简约模板）=====')
  let firstBad = null
  for (const smart of [false, true]) {
    for (const n of [0, 2, 4, 6, 8, 10, 12, 16, 20]) {
      await prepare(n, smart)
      const pdf = await exportPdf()
      if (pdf.error || !pdf.length) {
        console.log(`  smart=${smart} extras=${n}: ${pdf.error || '空文件'}`)
        continue
      }
      const a = await analyze(pdf)
      if (a.error) continue
      const bad = a.pages.filter((p) => p.bottom4.reduce((x, y) => x + y, 0) > 0)
      const gaps = a.pages.map((p) => p.gap).join(',')
      if (bad.length) {
        if (firstBad === null) firstBad = `smart=${smart},n=${n}`
        console.log(`  FAIL smart=${smart} n=${n}: ${a.pages.length}页 截断${bad.length}页 gaps=${gaps}`)
      } else {
        console.log(`  ok   smart=${smart} n=${n}: ${a.pages.length}页 gaps=${gaps}`)
      }
    }
  }
  check(
    '含分割线：各填充率下均无末行截断',
    firstBad === null,
    firstBad === null ? '全部通过' : `${firstBad} 出现截断`
  )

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
