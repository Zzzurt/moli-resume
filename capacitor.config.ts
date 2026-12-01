import type { CapacitorConfig } from '@capacitor/cli'

/**
 * 墨历 · Android 套壳配置
 *
 * 目标形态：纯本地 App，打开即用，不依赖任何服务器。
 * - webDir 指向 `npm run build` 产物 dist/（vite base 已是 './'，WebView 可直接加载）
 * - 使用 hash 路由（App.tsx 的 createHashRouter），无需服务端 rewrite
 * - androidScheme 用 https：IndexedDB / Service Worker / crypto 等在 https 源下行为最稳定
 */
const config: CapacitorConfig = {
  appId: 'com.moli.resume',
  appName: '墨历',
  webDir: 'dist',
  android: {
    // WebView 内置资源按 https://localhost 提供，避免 file:// 下各类 API 受限
    scheme: 'https',
    // 允许明文 HTTP：用户可能把 AI 网关配成局域网 http 地址（默认 false 会直接拒绝）
    allowMixedContent: true,
    /* 允许 WebView 内置缩放（双指 pinch）。
       之前设为 false 是为了「缩放交给应用自己的 A4 预览逻辑」，
       但那样在预览页双指放大完全无反应，用户体感像卡死。
       现在改为 true：pinch 由 WebView 处理，页面内的按钮缩放仍然独立工作，
       两者不冲突（对象不同：前者缩放整个视口，后者缩放纸张内容比例）。 */
    zoomEnabled: true,
    // 深色底，避免 WebView 首帧白闪（与应用主题一致）
    backgroundColor: '#0f172a',
  },
  plugins: {
    // 键盘弹出时不改变 WebView 尺寸，避免 ProseMirror 布局抖动
    Keyboard: {
      resize: 'native',
      resizeOnFullScreen: true,
    },
  },
}

export default config
