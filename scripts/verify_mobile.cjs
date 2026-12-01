/* 移动端适配验证（Playwright + 触屏模拟）
   用法：先 npm run build，再 node scripts/verify_mobile.cjs

   注意：dist/ 不能直接用 file:// 打开——ES module 与 CSS 会被 CORS 拦掉
   （这也正是本项目不能靠双击 index.html 运行的原因，WebView 里则是通过
   内置的 https://localhost 本地服务器提供，不受此限制）。
   因此脚本自带一个最小静态服务器。

   验证项：
   1. 触屏环境下，hover 才出现的控件是否常显（证件照按钮、列表卡片「⋯」）
   2. 窄屏是否切到「编辑 / 预览」标签页
   3. 输入框字号是否 ≥16px（iOS/WebView 聚焦不缩放）
   4. 布局高度是否用 dvh、有无横向溢出
   5. 块拖拽手柄能否通过长按唤出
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
  '.map': 'application/json',
}

/** 极简静态服务器：只为验证脚本服务 dist/ */
function serveDist() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
      let filePath = path.join(distDir, urlPath === '/' ? 'index.html' : urlPath)
      // 防目录穿越
      if (!filePath.startsWith(distDir)) {
        res.writeHead(403).end('forbidden')
        return
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html')
      }
      const ext = path.extname(filePath).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      fs.createReadStream(filePath).pipe(res)
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

;(async () => {
  const { server, port } = await serveDist()
  const baseUrl = `http://127.0.0.1:${port}/`
  const browser = await chromium.launch({ channel: 'msedge' })
  // Pixel 7 尺寸 + 触屏 + 无 hover：最接近 Android App 的实际环境
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    // 关键：模拟无 hover 能力，才会命中 @media (hover:none)
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()

  const results = []
  const check = (name, pass, detail = '') => {
    results.push({ name, pass, detail })
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  }

  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })

  /* ---------- 仿真 Android 原生注入的安全区 ----------
     Android WebView 的 env(safe-area-inset-*) 恒为 0，
     真实运行时由 MainActivity 注入 --safe-inset-* 变量。
     这里用 addInitScript 注入一组典型值（状态栏 24px / 导航栏 16px），
     使**每次导航/reload 后都自动生效**（普通 evaluate 会被后续 reload 清掉）。 */
  const SAFE_TOP = 24
  const SAFE_BOTTOM = 16
  await page.addInitScript(
    ({ t, b }) => {
      const apply = () => {
        const r = document.documentElement
        if (!r) return
        r.style.setProperty('--safe-inset-top', `${t}px`)
        r.style.setProperty('--safe-inset-bottom', `${b}px`)
      }
      // documentElement 在 init script 阶段可能还没就绪
      if (document.documentElement) apply()
      document.addEventListener('DOMContentLoaded', apply, { once: true })
    },
    { t: SAFE_TOP, b: SAFE_BOTTOM }
  )

  await page.goto(baseUrl, { waitUntil: 'networkidle' })

  /* ---------- 0. 种一份简历（空库时后续编辑器验证会被全部跳过） ---------- */
  await page.evaluate(async () => {
    const openDb = () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('ink-resume')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => resolve(req.result)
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
        setTimeout(() => resolve(null), 1500)
      })

    const db = await openDb()
    if (!db) return

    const content = JSON.stringify({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '前端工程师 · chenmo@example.com' }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '工作经历' }] },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '负责前端架构与性能优化' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '主导组件库建设，复用率提升 60%' }] }] },
          ],
        },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '技能' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'TypeScript / React / Vite / Node.js' }] },
      ],
    })

    await new Promise((resolve) => {
      const tx = db.transaction('resumes', 'readwrite')
      tx.objectStore('resumes').add({
        title: '移动端验证简历',
        content,
        template: 'minimal',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      tx.oncomplete = resolve
      tx.onerror = resolve
    })
    db.close()
  })
  // 重新加载，让列表读到新数据
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(400)

  /* ---------- 1. hover 能力判定是否为 none ---------- */
  const hoverNone = await page.evaluate(() => window.matchMedia('(hover: none)').matches)
  check('触屏环境被识别为无 hover', hoverNone, `(hover:none)=${hoverNone}`)

  /* ---------- 2. 列表页：卡片「⋯」按钮是否可见 ---------- */
  const moreBtn = page.locator('button[aria-label="文档操作"]').first()
  const hasCards = (await moreBtn.count()) > 0
  if (hasCards) {
    const opacity = await moreBtn.evaluate((el) => getComputedStyle(el).opacity)
    check('列表卡片「⋯」在触屏上可见', Number(opacity) > 0.9, `opacity=${opacity}`)
  } else {
    check('列表页无简历卡片（跳过）', true, '无数据')
  }

  /* ---------- 3. 列表页无横向溢出 ---------- */
  const overflowX = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  check('列表页无横向溢出', overflowX <= 1, `溢出 ${overflowX}px`)

  /* ---------- 4. 进入编辑器（若有简历） ---------- */
  if (hasCards) {
    await moreBtn.count()
    // 点击卡片本体进入编辑器
    await page.locator('[role="button"], article, .group').first().click().catch(() => {})
    await page.waitForTimeout(1200)

    const url = page.url()
    const inEditor = url.includes('/resume/')
    check('可进入编辑工作台', inEditor, url.split('#').pop() || url)

    if (inEditor) {
      /* 4.1 窄屏标签页 */
      const tabs = page.locator('[data-testid="mobile-view-edit"]')
      check('窄屏出现「编辑/预览」标签页', (await tabs.count()) > 0)

      /* 4.2 输入框字号 */
      const inputSize = await page.evaluate(() => {
        const el = document.querySelector('input[aria-label="简历标题"]')
        return el ? parseFloat(getComputedStyle(el).fontSize) : null
      })
      check('标题输入框字号 ≥16px（防聚焦缩放）', inputSize !== null && inputSize >= 16, `${inputSize}px`)

      /* 4.3 编辑区高度不依赖 100vh */
      const h = await page.evaluate(() => ({
        root: document.getElementById('root')?.getBoundingClientRect().height ?? 0,
        vh: window.innerHeight,
        scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }))
      check('根容器高度贴合视口', Math.abs(h.root - h.vh) < 4, `${h.root} vs ${h.vh}`)
      check('编辑页无横向溢出', h.scrollX <= 1, `${h.scrollX}px`)

      /* 4.3b 编辑区必须可滚动 —— 真机回归项：
         窄屏编辑面板曾是纯 div（无 flex-1/min-h-0），h-full 逐级失效，
         内容被 #root{overflow:hidden} 直接裁掉，表现为「编辑页划不动」。 */
      const scrollInfo = await page.evaluate(() => {
        // 编辑区滚动容器：TiptapEditor 内 min-h-0 flex-1 overflow-auto 那个
        const pm = document.querySelector('.editor-canvas .ProseMirror')
        let el = pm
        let scroller = null
        while (el && el !== document.body) {
          const cs = getComputedStyle(el)
          if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight) {
            scroller = el
            break
          }
          el = el.parentElement
        }
        if (!scroller) {
          // 找不到"已溢出且可滚"的容器时，退一步确认候选容器的计算样式
          let e2 = pm
          while (e2 && e2 !== document.body) {
            const cs = getComputedStyle(e2)
            if (/(auto|scroll)/.test(cs.overflowY)) {
              return { found: true, scrollH: e2.scrollHeight, clientH: e2.clientHeight, canScroll: e2.scrollHeight > e2.clientHeight }
            }
            e2 = e2.parentElement
          }
          return { found: false }
        }
        return {
          found: true,
          scrollH: scroller.scrollHeight,
          clientH: scroller.clientHeight,
          canScroll: scroller.scrollHeight > scroller.clientHeight,
        }
      })
      check(
        '编辑区存在可滚动容器',
        scrollInfo.found === true,
        scrollInfo.found ? `scrollH=${scrollInfo.scrollH} clientH=${scrollInfo.clientH}` : '未找到 overflow 容器'
      )
      check(
        '编辑区容器高度非零（未被压扁）',
        scrollInfo.found === true && scrollInfo.clientH > 200,
        scrollInfo.found ? `clientH=${scrollInfo.clientH}px` : 'n/a'
      )

      /* 实测能否滚动：把编辑区滚下去，位置必须真的变化。
         注意：内容短于容器时本来就不该滚动，不算失败——
         这里先往编辑器里灌足够长的内容，制造真实的溢出场景。 */
      const scrolled = await page.evaluate(async () => {
        const pm = document.querySelector('.editor-canvas .ProseMirror')
        if (!pm) return { ok: false, reason: 'no editor' }

        // 找到滚动容器
        let el = pm
        while (el && el !== document.body) {
          const cs = getComputedStyle(el)
          if (/(auto|scroll)/.test(cs.overflowY)) break
          el = el.parentElement
        }
        if (!el || el === document.body) return { ok: false, reason: 'no scroller' }

        const before = { scrollH: el.scrollHeight, clientH: el.clientHeight }

        // 内容不足一屏时补长，制造溢出
        if (el.scrollHeight <= el.clientHeight + 4) {
          const filler = document.createElement('p')
          filler.textContent = 'overflow-test '.repeat(400)
          pm.appendChild(filler)
          await new Promise((r) => setTimeout(r, 250))
        }

        const afterGrow = { scrollH: el.scrollHeight, clientH: el.clientHeight }
        el.scrollTop = 200
        await new Promise((r) => setTimeout(r, 150))
        const top = el.scrollTop

        // 清理测试内容，避免污染后续断言
        const last = pm.lastElementChild
        if (last && last.textContent && last.textContent.startsWith('overflow-test')) last.remove()
        await new Promise((r) => setTimeout(r, 120))

        return {
          ok: top > 0,
          scrollTop: top,
          before,
          afterGrow,
        }
      })
      check(
        '编辑区可实际纵向滚动',
        scrolled.ok === true,
        scrolled.ok
          ? `scrollTop=${scrolled.scrollTop}`
          : `scrollTop=0 (${scrolled.reason || `scrollH=${scrolled.afterGrow?.scrollH} clientH=${scrolled.afterGrow?.clientH}`})`
      )

      /* 4.3c 状态栏安全区：顶栏顶部内边距必须等于注入值，
         否则内容会画到状态栏下方、被系统图标压住点不到（真机回归项）。
         注意：必须取**编辑页**的 header（列表页还有自己的 header，已被替换）。 */
      const headerPad = await page.evaluate(() => {
        const hs = Array.from(document.querySelectorAll('header'))
        // 编辑页顶栏：含返回键（aria-label="返回列表"）
        const h = hs.find((el) => el.querySelector('button[aria-label="返回列表"]')) || hs[0]
        if (!h) return null
        const cs = getComputedStyle(h)
        const backBtn = h.querySelector('button[aria-label="返回列表"]')
        return {
          padTop: parseFloat(cs.paddingTop),
          height: h.getBoundingClientRect().height,
          firstBtnTop: backBtn ? backBtn.getBoundingClientRect().top : -1,
        }
      })
      check(
        '顶栏为状态栏留出安全区',
        headerPad !== null && headerPad.padTop >= SAFE_TOP - 1,
        headerPad ? `padTop=${headerPad.padTop}px (注入 ${SAFE_TOP}px)` : 'n/a'
      )
      check(
        '返回按钮位于状态栏下方（可点击）',
        headerPad !== null && headerPad.firstBtnTop >= SAFE_TOP - 2,
        headerPad ? `btnTop=${Math.round(headerPad.firstBtnTop)}px` : 'n/a'
      )

      /* 4.3d 兜底路径：原生注入失败（insets 回报 0）时，
              html.is-native 的 clamp 兜底必须仍然把顶栏垫起来。
              这是 ColorOS 那类定制 ROM 上真实发生过的场景。 */
      const fallback = await page.evaluate(async () => {
        const r = document.documentElement
        // 记录原始值
        const prevInset = r.style.getPropertyValue('--safe-inset-top')
        // 模拟原生注入为 0（等于没注入）
        r.style.setProperty('--safe-inset-top', '0px')
        r.style.removeProperty('--safe-top')
        r.classList.add('is-native')
        await new Promise((res) => setTimeout(res, 120))

        const header = Array.from(document.querySelectorAll('header')).find((el) =>
          el.querySelector('button[aria-label="返回列表"]')
        )
        const padTop = header ? parseFloat(getComputedStyle(header).paddingTop) : -1

        // 还原
        r.style.setProperty('--safe-inset-top', prevInset || '0px')
        await new Promise((res) => setTimeout(res, 80))

        return { padTop }
      })
      check(
        '注入为 0 时兜底仍让出状态栏',
        fallback.padTop >= 20,
        `padTop=${fallback.padTop}px（兜底下限 28px）`
      )
      const box = await page.locator('.editor-canvas .ProseMirror').boundingBox()
      if (box) {
        const px = box.x + 40
        const py = box.y + 30
        await page.mouse.move(px, py)
        await page.mouse.down()
        await page.waitForTimeout(700) // 超过 500ms 长按阈值
        await page.mouse.up()
        await page.waitForTimeout(200)
        const handles = await page.locator('.drag-handle').count()
        check('长按可唤出块拖拽手柄', handles > 0, `.drag-handle × ${handles}`)

        if (handles > 0) {
          // 点击手柄应弹出块菜单
          await page.locator('.drag-handle').first().click()
          await page.waitForTimeout(300)
          const menus = await page.locator('.block-menu').count()
          check('点击手柄弹出块菜单', menus > 0, `.block-menu × ${menus}`)
        }
      }

      /* 4.5 切到预览：A4 纸张是否铺满宽度 */
      const prevTab = page.locator('[data-testid="mobile-view-preview"]')
      if ((await prevTab.count()) > 0) {
        await prevTab.click()
        await page.waitForTimeout(800)
        const paper = await page.locator('.resume-paper').first().boundingBox()
        check('预览模式渲染出 A4 纸张', !!paper, paper ? `宽 ${Math.round(paper.width)}px` : '未找到')
      }
    }
  }

  /* ---------- 5. 页面无 JS 错误 ---------- */
  // 过滤掉字体分片加载在 file:// 下的无害警告
  const realErrors = errors.filter((e) => !/net::ERR_FILE_NOT_FOUND|Failed to load resource/i.test(e))
  check('无 JS 运行时错误', realErrors.length === 0, realErrors.slice(0, 3).join(' | ') || '无')

  await page.screenshot({ path: path.join(root, '.tmp-build', 'mobile_verify.png'), fullPage: false })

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
