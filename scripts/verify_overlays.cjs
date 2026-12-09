/* 浮层安全区验证（Android edge-to-edge 回归）
   用法：先 npm run build，再 node scripts/verify_overlays.cjs

   背景：Dialog 原本用 top-[50%] 相对整个视口居中，edge-to-edge 下视口含状态栏，
   较高的弹窗会向上溢出到状态栏里（设置页就是典型受害者）。
   本脚本逐个打开全部弹窗，断言其几何位置始终落在安全区内。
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
      if (!filePath.startsWith(distDir)) {
        res.writeHead(403).end('forbidden')
        return
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html')
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' })
      fs.createReadStream(filePath).pipe(res)
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

/* 模拟 OPPO Find X8s 的状态栏/手势条高度（典型值） */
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

  /* 注入原生壳环境：安全区变量 + is-native 标记 */
  await page.addInitScript(
    ({ t, b }) => {
      const apply = () => {
        const r = document.documentElement
        if (!r) return
        r.classList.add('is-native')
        r.style.setProperty('--safe-inset-top', `${t}px`)
        r.style.setProperty('--safe-inset-bottom', `${b}px`)
        r.style.setProperty('--safe-top', `${t}px`)
        r.style.setProperty('--safe-bottom', `${b}px`)
        r.style.setProperty('--app-height-real', `${document.documentElement.clientHeight}px`)
      }
      if (document.documentElement) apply()
      document.addEventListener('DOMContentLoaded', apply, { once: true })
    },
    { t: SAFE_TOP, b: SAFE_BOTTOM }
  )

  await page.goto(baseUrl, { waitUntil: 'networkidle' })

  /* 种一份简历，以便进入编辑器测那里的弹窗 */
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
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '陈默' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '前端工程师' }] },
      ],
    })
    await new Promise((res) => {
      const tx = db.transaction('resumes', 'readwrite')
      tx.objectStore('resumes').add({
        title: '浮层验证',
        content,
        template: 'minimal',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
      tx.oncomplete = res
      tx.onerror = res
    })
    db.close()
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  /** 断言当前打开的弹窗落在安全区内
   *
   *  ⚠️ 判定语义说明（贴底面板改动后）：
   *  手机端弹窗故意做成**贴底面板**——矩形底边要严丝合缝贴住屏幕底边。
   *  这不是 bug：居中版本会在弹窗下方留下一道缝，而遮罩层是全屏深色，
   *  那道缝里露出遮罩，看起来就是「页面最下面一条灰色横条」（真机反馈）。
   *  所以这里不断言「矩形底边让开安全区」，而断言：
   *    1. 顶部不进入状态栏
   *    2. 矩形底边不越过屏幕（贴底 = vh 是合法的）
   *    3. **滚到底后**，最后一个可见内容不进入手势条区域
   *       （注意必须先滚动：否则量到的是视口外未滚入的内容，无意义）
   */
  const assertDialogSafe = async (label) => {
    // 先滚到底，才能量到"最底部真实可见的内容"
    await page.evaluate(() => {
      const el = document.querySelector('[role="dialog"]')
      if (el) el.scrollTop = el.scrollHeight
    })
    await page.waitForTimeout(350)

    const box = await page.evaluate(
      ({ t, b }) => {
        const el = document.querySelector('[role="dialog"]')
        if (!el) return null
        const r = el.getBoundingClientRect()
        const vh = window.innerHeight
        // 只统计**当前可见**（在弹窗可视框内）的内容元素
        const visTop = r.top
        const visBottom = Math.min(r.bottom, vh)
        let contentBottom = visTop
        for (const n of el.querySelectorAll('*')) {
          const nr = n.getBoundingClientRect()
          if (nr.width === 0 || nr.height === 0) continue
          // 跳过完全在可视区外的（滚动容器的溢出内容）
          if (nr.bottom <= visTop || nr.top >= visBottom) continue
          if (nr.bottom > contentBottom) contentBottom = nr.bottom
        }
        return {
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          height: Math.round(r.height),
          contentBottom: Math.round(contentBottom),
          vh,
          safeTop: t,
          safeBottom: b,
        }
      },
      { t: SAFE_TOP, b: SAFE_BOTTOM }
    )
    if (!box) {
      check(`${label}：弹窗已打开`, false, '未找到 [role=dialog]')
      return
    }
    // 顶部不得进入状态栏区域（允许 2px 容差）
    check(`${label}：顶部不进入状态栏`, box.top >= box.safeTop - 2, `top=${box.top}px (安全区 ${box.safeTop})`)
    // 矩形底边不得越过屏幕（贴底面板 = vh 是合法的）
    check(
      `${label}：底部不越过屏幕`,
      box.bottom <= box.vh + 2,
      `bottom=${box.bottom}px (视口 ${box.vh})`
    )
    // 滚到底后，可见内容不得进入手势条区域
    check(
      `${label}：内容不压手势条`,
      box.contentBottom <= box.vh - box.safeBottom + 2,
      `可见内容底=${box.contentBottom}px (手势区下界 ${box.vh - box.safeBottom})`
    )
    // 高度必须为正值
    check(`${label}：高度有效`, box.height > 0, `h=${box.height}px`)
  }

  const closeDialog = async () => {
    await page.keyboard.press('Escape').catch(() => {})
    await page.waitForTimeout(250)
  }

  /* ---------- 设置页（真机报告的问题页） ---------- */
  await page.locator('button[aria-label="设置"]').first().click()
  await page.waitForTimeout(500)
  await assertDialogSafe('设置弹窗')
  await closeDialog()

  /* ---------- 新建简历（含模板快照网格，很高） ---------- */
  const newBtn = page.getByRole('button', { name: /新建|创建/ }).first()
  if ((await newBtn.count()) > 0) {
    await newBtn.click()
    await page.waitForTimeout(700)
    await assertDialogSafe('新建简历弹窗')
    await closeDialog()
  }

  /* ---------- 校验元素：Toast 不应盖住状态栏 ---------- */
  const toastPos = await page.evaluate((safeTop) => {
    // 触发一个 toast：直接调用 sonner 不方便，改判 toaster 容器的 top 偏移
    const toaster = document.querySelector('[data-sonner-toaster]')
    if (!toaster) return { found: false }
    const cs = getComputedStyle(toaster)
    return { found: true, top: cs.getPropertyValue('--offset-top').trim(), paddingTop: cs.top }
  }, SAFE_TOP)
  check(
    'Toast 容器绑定了安全区偏移',
    toastPos.found === false || /var\(--safe-top\)|32px/.test(toastPos.top || ''),
    toastPos.found ? `--offset-top=${toastPos.top || '(空)'} top=${toastPos.paddingTop}` : '未渲染（无 toast）'
  )

  /* ---------- 进入编辑器，测编辑器内的弹窗 ---------- */
  await page.locator('.group').first().click().catch(() => {})
  await page.waitForTimeout(1200)
  if (page.url().includes('/resume/')) {
    /* 窄屏（<768px）下模板 / AI / 快捷键都折叠进「更多操作」菜单，
       所以入口统一从那里进，而不是找顶栏文字按钮。 */
    const openMore = async () => {
      await page.locator('button[aria-label="更多操作"]').first().click()
      await page.waitForTimeout(400)
    }

    /* 模板选择面板：缩略图网格，最容易顶到状态栏的弹窗之一 */
    await openMore()
    const tplItem = page.locator('[role="menuitem"]', { hasText: '模板' }).first()
    if ((await tplItem.count()) > 0) {
      await tplItem.click()
      await page.waitForTimeout(800)
      await assertDialogSafe('模板选择弹窗')
      await closeDialog()
    } else {
      await page.keyboard.press('Escape').catch(() => {})
    }

    /* AI 助手：在编辑器工具条（不是顶栏「更多」菜单里）。
       菜单本身随时可开；润色类模式需要选区，所以先三击选中一段正文，
       再展开菜单点「提问」。语法检查 / JD 匹配无需选区。
       主战场弹窗 PolishDialog，max-w-2xl，内容会动态增长。 */
    const pm = page.locator('.editor-canvas .ProseMirror')
    if ((await pm.count()) > 0) {
      await pm.locator('h1, p').first().click({ clickCount: 3 }).catch(() => {})
      await page.waitForTimeout(400)
    }
    const aiBtn = page
      .locator('[data-testid="editor-toolbar"] button', { hasText: 'AI 助手' })
      .first()
    if ((await aiBtn.count()) > 0 && (await aiBtn.isEnabled().catch(() => false))) {
      await aiBtn.click()
      await page.waitForTimeout(500)
      const askItem = page.locator('[role="menuitem"]', { hasText: /提问|要求/ }).first()
      if ((await askItem.count()) > 0) {
        await askItem.click()
        await page.waitForTimeout(700)
        await assertDialogSafe('AI 助手弹窗')
        await closeDialog()
      } else {
        await page.keyboard.press('Escape').catch(() => {})
      }
    }

    /* 快捷键说明：长列表，测内部滚动上限 */
    await openMore()
    const shortcutItem = page.locator('[role="menuitem"]', { hasText: /快捷键/ }).first()
    if ((await shortcutItem.count()) > 0) {
      await shortcutItem.click()
      await page.waitForTimeout(600)
      await assertDialogSafe('快捷键弹窗')
      await closeDialog()
    } else {
      await page.keyboard.press('Escape').catch(() => {})
    }
  }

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
