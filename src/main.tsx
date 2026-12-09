import React from 'react'
import ReactDOM from 'react-dom/client'
/* 思源黑体/宋体（unicode-range 分片，浏览器按需加载；本地打包离线可用）
   简历排版主字体，与 Magic Resume 同源。兜底系统字体见各模板 --rs-font */
import '@fontsource/noto-sans-sc/400.css'
import '@fontsource/noto-sans-sc/500.css'
import '@fontsource/noto-sans-sc/700.css'
import '@fontsource/noto-serif-sc/400.css'
import '@fontsource/noto-serif-sc/700.css'
import '@fontsource/noto-serif-sc/900.css'
import './index.css'
import App from './App'
import { initNativeShell } from './lib/nativeShell'

/* 原生壳标记必须**最先**打上：CSS 里的安全区兜底规则依赖 html.is-native，
   晚一步就会出现「首帧顶栏被状态栏压住、随后跳下来」的闪动。 */
const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
const isNative = typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform() === true
if (isNative) document.documentElement.classList.add('is-native')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

/** 等 WebView 一帧稳定后再注入系统栏相关能力：
    此时 UI 已在计算样式，避免与首屏渲染抢带宽。 */
requestAnimationFrame(() => {
  void initNativeShell()
})

/* PWA：仅生产注册 Service Worker（dev 下注册会干扰 HMR 缓存）；
   相对路径注册，适配子路径部署。
   注意：Android 原生壳里资源来自本地 https://localhost，
   不需要（也不该）再注册 SW，否则缓存层会与 WebView 的资源拦截互相干扰。 */
if (import.meta.env.PROD && 'serviceWorker' in navigator && !isNative) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  })
}
