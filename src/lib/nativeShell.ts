/**
 * 原生壳（Android）运行时装配。
 *
 * 只在 Capacitor 环境执行，Web/PWA 完全不受影响（dynamic import + 平台判断）。
 * 负责三件 Web 层做不到的事：
 *  1. 状态栏/导航栏配色跟随应用主题，避免顶部出现一条突兀的系统色带
 *  2. 安卓返回键：优先走应用内返回（列表页再退才退出 App），
 *     否则在编辑器里按返回会直接杀掉整个 App，用户以为崩了
 *  3. 键盘弹出时 App 不整体缩放（否则 A4 预览会跟着变形）
 */
import { isNativeApp } from '@/lib/fileIO'

export async function initNativeShell(): Promise<void> {
  if (!isNativeApp()) return

  /* 必须先于一切样式计算打标：CSS 里 `html.is-native` 有一组安全区兜底规则，
     保证即使原生 insets 注入失败（某些定制 ROM 会回报 0），
     顶栏也不会被状态栏压住。这里同步执行，不等 await。 */
  document.documentElement.classList.add('is-native')

  try {
    // 返回键监听需要 App 插件；状态栏在 applyStatusBar 内按需动态加载
    const { App: CapApp } = await import('@capacitor/app')

    /* ---------- 状态栏 ---------- */
    /* ⚠️ 不要调用 StatusBar.setOverlaysWebView()。
       它内部用的是已废弃的 SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN（见 StatusBar.java L61-72），
       而 MainActivity 用的是新的 WindowCompat.setDecorFitsSystemWindows(false)。
       两套机制在 ColorOS 等定制 ROM 上会互相覆盖，表现为
       「状态栏有时候透明、有时候变成实心黑条，inset 忽有忽无」。
       内容是否延伸到状态栏下方，统一交给 Java 层 + 主题（styles.xml）决定，
       Web 侧只负责按 --safe-top 让出高度。这里仅调整图标明暗。 */
    const applyStatusBar = async (isDark: boolean) => {
      try {
        const { StatusBar, Style } = await import('@capacitor/status-bar')
        /* Style 语义是「背景色系的明暗」：深色背景配浅色图标 → Style.Dark */
        await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light })
      } catch {
        /* 部分 ROM 不支持，忽略；图标颜色不影响内容留白 */
      }
    }

    const dark = document.documentElement.classList.contains('dark')
    await applyStatusBar(dark)

    /* 主题切换时同步状态栏图标颜色（深色底配浅色图标，否则图标看不见） */
    const themeObserver = new MutationObserver(() => {
      const isDark = document.documentElement.classList.contains('dark')
      void applyStatusBar(isDark)
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

    /* ---------- 安卓返回键 ---------- */
    CapApp.addListener('backButton', ({ canGoBack }) => {
      const path = window.location.hash.replace(/^#/, '')
      // 已经在列表页（根路由）：交给系统处理（退出 App）
      const atRoot = path === '' || path === '/' || path === '/index.html'
      if (!atRoot || canGoBack) {
        window.history.back()
      } else {
        void CapApp.exitApp()
      }
    })

    /* ---------- 视口高度校准 ----------
       WebView 里 100dvh 有时仍把状态栏算进去（各 ROM 表现不一），
       导致弹窗的 max-height 偏大、底部被手势条压住。
       这里把 documentElement.clientHeight（真正的可视内容高度）写进
       --app-height-real，CSS 里 html.is-native 优先用它。 */
    const syncViewportHeight = () => {
      const h = document.documentElement.clientHeight
      if (h > 0) {
        document.documentElement.style.setProperty('--app-height-real', `${h}px`)
      }
    }
    syncViewportHeight()
    window.addEventListener('resize', syncViewportHeight)
    window.addEventListener('orientationchange', syncViewportHeight)

    /* ---------- 键盘 ---------- */
    try {
      const { Keyboard, KeyboardResize } = await import('@capacitor/keyboard')
      /* Body 模式：只把 WebView 的可视高度改小，页面自身不重排。
         用 Native/None 会让键盘盖住输入框；用 Ionic 模式会强制改 html 高度，
         导致 ProseMirror 布局与 A4 预览重排抖动。 */
      await Keyboard.setResizeMode({ mode: KeyboardResize.Body })
      await Keyboard.setScroll({ isDisabled: false })
    } catch {
      /* 无键盘插件时退化为系统默认行为 */
    }

    /* ---------- 真机排障：读取实际生效的安全区 ----------
       手机上若仍出现顶栏被压住，可在设置里把端口以外的入口打开这个覆盖层，
       或临时在 URL 后加 ?debugInsets=1（原生层同样会显示）。
       这里额外做一次「Web 侧读数」，用于对比原生注入是否真的到达 CSS。 */
    if (/[?&]debugInsets=1/.test(window.location.search)) {
      const readInsets = () => {
        const cs = getComputedStyle(document.documentElement)
        const val = (n: string) => cs.getPropertyValue(n).trim() || '(空)'
        let box = document.getElementById('__insets_web')
        if (!box) {
          box = document.createElement('div')
          box.id = '__insets_web'
          box.style.cssText =
            'position:fixed;left:6px;bottom:6px;z-index:99999;background:#111;color:#0ff;' +
            'font:11px/1.5 monospace;padding:4px 6px;border-radius:4px;pointer-events:none;opacity:.9'
          document.body.appendChild(box)
        }
        box.textContent =
          `--safe-top=${val('--safe-top')} ` +
          `inset=${val('--safe-inset-top')} ` +
          `dpr=${window.devicePixelRatio}`
      }
      readInsets()
      window.setInterval(readInsets, 800)
    }
  } catch (e) {
    console.warn('[moli] 原生壳初始化失败：', e)
  }
}
