/* 边界扫描：找出「末行截断」出现的填充率区间
   用法：npm run build && node scripts/verify_templates.cjs

   用户现象：简约/经典模板导出 PDF 时末行被切，而预览正常。
   说明问题只在特定填充率下出现（切点恰好落在字形上）。
   本脚本从「刚好一页」逐步加长内容，逐个检查 PDF 每页底部 4 行是否有墨。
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

/** 构造贴近用户简历的内容（对齐截图结构） */
function buildResume(extras) {
  const work = [
    '主导营销活动搭建平台重构，首屏加载从 3.2s 降至 1.1s，搭建效率提升 40%',
    '设计组件库 monorepo 方案，覆盖 6 条业务线 200+ 组件，周均被引用 1200 次',
    '建立 Lighthouse CI 质量门禁，线上性能事故同比下降 70%',
    '负责数据可视化看板开发，支撑运营团队日均 8000 次访问',
    '封装图表 SDK，将常规看板交付周期从 5 人日压缩至 1 人日',
    '推动团队 TypeScript 迁移，类型覆盖率从 0 提升至 92%',
  ]
  for (let i = 0; i < extras; i++) {
    work.push(`补充成果 ${i + 1}：优化构建链路与运行时性能，长任务占比下降 ${10 + i}%`)
  }
  const li = (arr) =>
    arr.map((t) => ({
      type: 'listItem',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
    }))

  return JSON.stringify({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '前端工程师 · 5 年经验' }] },
      {
        type: 'bulletList',
        content: li([
          '邮箱：chenmo@example.com',
          '电话：138-0000-0000',
          '城市：杭州',
          '主页：github.com/chenmo',
        ]),
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '个人简介' }] },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '5 年 Web 前端开发经验，主导过 3 款百万级 DAU 产品的架构演进。擅长 React 生态与工程化建设，对渲染性能优化有体系化方法论。',
          },
        ],
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '工作经历' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '某互联网公司 · 高级前端工程师' }] },
      { type: 'bulletList', content: li(work) },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '项目经历' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '跨端简历编辑器' }] },
      {
        type: 'bulletList',
        content: li([
          '基于 Canvas 分页渲染引擎实现所见即所得的 PDF 导出，还原度 100%',
          '引入 CRDT 协同方案，支持 5 人同时编辑无冲突',
        ]),
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '技能' }] },
      {
        type: 'bulletList',
        content: li([
          '语言：TypeScript / JavaScript / Node.js',
          '框架：React / Vue 3 / Next.js',
          '工程：Vite / Webpack / CI/CD / 性能优化',
        ]),
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '教育背景' }] },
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

  const prepare = async (template, extras, smart) => {
    const content = buildResume(extras)
    await page.evaluate(
      async ({ tpl, c, sm }) => {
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
          st.add({ title: '模板验证', content: c, template: tpl, createdAt: Date.now(), updatedAt: Date.now() })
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
      { tpl: template, c: content, sm: smart }
    )
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    await page.locator('.group').first().click().catch(() => {})
    await page.waitForTimeout(1600)
    const tab = page.locator('[data-testid="mobile-view-preview"]')
    if (await tab.count()) {
      await tab.click()
      await page.waitForTimeout(1400)
    }
  }

  const exportPdf = async () => {
    const dlPromise = page.waitForEvent('download', { timeout: 45000 }).catch(() => null)
    await page.locator('header button', { hasText: /导出\s*PDF/ }).first().click()

    /* 内容超过一页且未开智能一页时，会弹出三选一对话框：
       [开启智能一页并导出] [仍按多页导出] [取消]
       必须点「仍按多页导出」才是我们要的路径——
       之前误点最后一个按钮（关闭）导致全部"导出失败"，是一次测试脚本的 bug。 */
    for (let i = 0; i < 14; i++) {
      const dlg = page.locator('[role="dialog"]')
      if ((await dlg.count()) > 0) {
        const multi = dlg
          .locator('button')
          .filter({ hasText: /仍按多页|仍要导出|继续导出/ })
          .first()
        if ((await multi.count()) > 0) {
          await multi.click().catch(() => {})
        } else {
          const btns = dlg.locator('button')
          const n = await btns.count()
          if (n > 0) await btns.nth(0).click().catch(() => {})
        }
        break
      }
      await page.waitForTimeout(250)
    }

    const dl = await dlPromise
    if (!dl) {
      const msg = await page.evaluate(() => {
        const t = [...document.querySelectorAll('[data-sonner-toast]')]
          .map((e) => (e.textContent || '').trim())
          .filter((s) => /失败|错误|异常/.test(s))
        return t.slice(0, 2).join(' | ')
      })
      return { error: msg || '未捕获下载事件' }
    }
    const p = await dl.path()
    return p ? fs.readFileSync(p) : { error: '下载路径为空' }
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
        pages.push({
          w: W,
          h: H,
          lastInk: last,
          gap: H - 1 - last,
          bottom4: [0, 1, 2, 3].map((d) => ink(H - 1 - d)),
        })
      }
      return { pages }
    }, b64)
  }

  /* ===== 边界扫描：逐个填充率检查是否截断 ===== */
  for (const tpl of ['minimal', 'classic']) {
    console.log(`\n===== ${tpl} 模板（智能一页关闭）=====`)
    let firstBad = null
    for (const extras of [0, 2, 4, 6, 8, 10, 12, 14, 16]) {
      await prepare(tpl, extras, false)
      const pdf = await exportPdf()
      if (!pdf) {
        console.log(`  FAIL extras=${extras}: 导出无响应`)
        if (firstBad === null) firstBad = extras
        continue
      }
      if (pdf.error) {
        console.log(`  FAIL extras=${extras}: ${pdf.error}`)
        if (firstBad === null) firstBad = extras
        continue
      }
      const a = await analyze(pdf)
      if (a.error) continue
      const bad = a.pages.filter((p) => p.bottom4.reduce((x, y) => x + y, 0) > 0)
      const gaps = a.pages.map((p) => p.gap).join(',')
      if (bad.length) {
        if (firstBad === null) firstBad = extras
        console.log(`  FAIL extras=${extras}: ${a.pages.length}页 截断${bad.length}页 gaps=${gaps}`)
      } else {
        console.log(`  ok   extras=${extras}: ${a.pages.length}页 gaps=${gaps}`)
      }
    }
    check(
      `${tpl}：各填充率下均无末行截断`,
      firstBad === null,
      firstBad === null ? '全部通过' : `extras=${firstBad} 出现截断`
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
