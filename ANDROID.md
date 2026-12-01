# 墨历 · Android App

Web 端（`src/`）通过 Capacitor 6 套壳为原生 Android App。**纯本地运行，打开即用，不需要电脑、不需要服务器。**

| 项 | 值 |
|---|---|
| 应用名 | 墨历 |
| applicationId | `com.moli.resume` |
| 版本 | versionCode 2 / versionName 1.0.0 |
| minSdk / targetSdk | 24 (Android 7.0+) / 35 |

---

## 快速开始

```bash
npm run android:apk       # 调试包（可装到手机上试）
npm run android:release   # 正式签名包
```

产物路径：

```
android/app/build/outputs/apk/debug/app-debug.apk       # 调试包（applicationId 带 .debug 后缀）
android/app/build/outputs/apk/release/app-release.apk   # 正式包
```

装到手机：`adb install -r android/app/build/outputs/apk/release/app-release.apk`，
或把 APK 传到手机点击安装（需允许「安装未知来源应用」）。

---

## 环境依赖

工具链**随项目携带**在 `.toolchain/`（已 gitignore），换机器需自备：

| 依赖 | 版本 | 位置 |
|---|---|---|
| JDK | 17 | `.toolchain/jdk` 或 `JAVA_HOME` |
| Android SDK | platform 35 + build-tools 35 | `.toolchain/android-sdk` |
| Gradle | 8.9 | `.toolchain/gradle-8.9` |
| AGP | 8.7.3 | 依赖缓存内 |

`minSdk 24`（Android 7.0+）、`targetSdk 35`、`compileSdk 35`。

**Gradle user home 放在 `%LOCALAPPDATA%\moli-gradle`，不在工作区内。**
这不是随意选择：工作区路径上挂着 `Everyone: Deny DeleteSubdirectoriesAndFiles` 的拒绝 ACE，
Gradle 的 groovy-dsl 缓存在收尾时要把临时工作区 rename 成不可变目录，会直接
「访问被拒绝」并报 `Could not move temporary workspace ... to immutable location`。
首次构建若该目录不存在，脚本会自动创建。

`scripts/build-android.mjs` 会自动定位并导出 JDK / SDK / Gradle 环境变量，不需要手工配置。

---

## 与 Web 版的差异

### 1. 导出改为「写盘 + 系统分享」

Web 端用 `a.download` 触发下载，**在 Android WebView 里不生效**（没有下载管理器接管）。
原生壳内 `src/lib/fileIO.ts` 的 `saveFile()` 会自动分流：

- **原生**：`@capacitor/filesystem` 写入应用文档目录 → `@capacitor/share` 弹系统分享面板
  （存到文件 / 发微信 / 发邮件都由系统接管）
- **Web**：仍是浏览器下载，行为不变

PDF / 长图 PNG / Word / Markdown / 数据备份全部走这条统一路径。

> 「导出文字版 PDF」依赖 `window.print()`，**在 WebView 里没有打印对话框，该功能在 App 内不可用**。
> 需要矢量文字 PDF 时请用 Web 版。App 内的截图式 PDF 输出不受影响。

### 2. 触屏交互重写

Web 端大量依赖鼠标，触屏上「看不见 = 用不了」。已修复：

| 控件 | 原行为 | 现在 |
|---|---|---|
| 块拖拽手柄 | `mousemove` 悬停才出现 | 触屏**长按 500ms** 唤出；拖拽改 pointer 事件 |
| 证件照更换/移除 | `:hover` 才显示 | `@media (hover:none)` 下常显，贴右上角不遮脸 |
| 证件照缩放手柄 | `:hover` 才显示 | 常显 + 热区放大到 18px |
| 列表卡片「⋯」 | `group-hover` 才显示 | 触屏常显 |
| 各种按钮 | 22px 高 | 触屏下加高到 34~44px |

### 3. 视口与安全区（Android 关键差异）

**Android WebView 不支持 `env(safe-area-inset-*)`，该值恒为 0**（那是 iOS Safari 的 CSS 特性）。
在 `targetSdk 35` 强制 edge-to-edge 下，仅靠 CSS 无法让开状态栏，Web 内容会被绘制到
系统图标下方——顶栏点不到。

解决方案是**原生注入**：

- `MainActivity.java` 监听 `WindowInsets`（含 displayCutout），把状态栏/导航栏/刘海高度
  换算成 dp 后写成 CSS 变量 `--safe-inset-top/-bottom/-left/-right`
- `index.css` 里 `--safe-top: var(--safe-inset-top, env(safe-area-inset-top, 0px))`
  —— 优先用原生注入值，没有才回落 `env()`（iOS/浏览器场景）
- 顶栏高度写成 `h-[calc(3rem_+_var(--safe-top))]` + `pt-[var(--safe-top)]`：
  只加 padding 不改 height 会把内容区压扁（border-box）
- 编辑器底部留 `var(--safe-bottom)`，导航栏/手势条不压住最后一行

其余视口处理：

- 高度用 `100dvh`（回落 `100vh`），地址栏收缩不再跳动
- 窄屏输入框强制 `16px`（WebView 对 <16px 输入框会强制缩放页面），编辑器正文与 A4 纸张排除在外

> **踩坑记录**：`html,body,#root { overflow: hidden }` 本身没问题，但窄屏编辑面板若只是
> 一个普通 `div`（没有 `flex-1 min-h-0`），`h-full` 会逐级失效，内容被这个 `overflow:hidden`
> 直接裁掉——表现就是「编辑页划不动」。修复见 `EditorPage.tsx` 里窄屏分支的
> `flex min-h-0 flex-1 flex-col`。

### 4. 返回键

安卓物理返回键优先走应用内历史，已在列表页才退出 App（`src/lib/nativeShell.ts`）。

### 5. 画布尺寸上限

移动端单个 canvas 面积上限约 1670 万像素，**超出部分是空白且不报错**。
`src/lib/pdf.ts` 会按内容高度反算允许的 `scale`（1~2 之间自适应），长简历不再丢页。

---

## 图标

```bash
npm run android:icons   # 由 public/icon.svg 渲染各密度 PNG
```

生成 mdpi~xxxhdpi 的 `ic_launcher` / `ic_launcher_round` / `ic_launcher_foreground`。
自适应图标前景层是**透明底 + 居中字形**（不能直接复用带底色的 icon.svg），背景色在
`res/values/ic_launcher_background.xml`。

**图标设计**：与应用内 logo 完全一致——青绿底（`#0f766e`）+ 白色羽毛线稿
（lucide `Feather` 的几何，stroke 1.7）。改图标只需编辑 `public/icon.svg`
然后跑上面两条命令（Web 端 PWA 图标用 `node scripts/generate-pwa-icons.mjs`）。

---

## 屏蔽系统文本选择菜单

**问题**：编辑器长按选词时，Web 悬浮工具栏与 Android 系统「剪切/复制/全选」浮条同时弹出、互相遮挡。

**为什么只能在原生层解决**：

| 手段 | 是否有效 | 原因 |
|---|---|---|
| `-webkit-touch-callout: none` | ❌ | iOS Safari 专有属性，Android 完全不认 |
| 拦 JS `contextmenu` | ⚠️ 仅部分 | 只挡「长按」路径 |
| 重写 `startActionMode` | ✅ | 从根上不创建 ActionMode |

Chromium 的 `SelectionPopupControllerImpl` 还会在**拖动选择手柄 / 窗口重新聚焦 /
TextClassifier 异步回调**时重弹菜单，这三条都**不经过** `contextmenu`。

**实现**：

- `MoliWebView.java` 继承 `CapacitorWebView`，重写**两个** `startActionMode` 返回 `null`
  （必须两个都写——Android 5.0+ WebView 走带 `type` 的重载，只写旧签名完全无效）
- `res/layout/bridge_layout_main.xml` 用**同名布局覆盖**注入（AGP 资源合并 app > library），
  不改 node_modules，重装依赖不丢
- `TiptapEditor.tsx` 追加 `contextmenu` 拦截作为双保险（放行 `textarea`/`input`）

> ⚠️ 升级 Capacitor 时要核对 `bridge_layout_main.xml` 是否有新增属性需要同步。
> 当前对齐 `@capacitor/android` 6.2.4。

**代价**：编辑器内长按不再有系统复制菜单。需要复制的场景走源码模式（textarea 保留原生菜单）。

---

## 悬浮工具栏定位

选区上方优先；上方空间不足（<40px）自动翻到选区下方；横向用真实 `offsetWidth` 钳制在视口内。
避免选区贴近屏幕顶部时工具栏飞出屏幕。

---

## 验证

```bash
npm run verify:mobile
```

Playwright + Pixel 7 触屏模拟（`hasTouch: true` 才会命中 `@media (hover:none)`）。
每个脚本自带静态服务，**无需先启动 dev server**。

十套测试合计 **110 项**：

| 脚本 | 覆盖 | 项数 |
|---|---|---|
| `verify_mobile` | 触屏交互、视口、滚动、安全区 | 18 |
| `verify_overlays` | 五种弹窗的安全区定位 | 16 |
| `verify_thinking` | 思考模式开关与请求体 | 14 |
| `verify_porcelain` | 证件照入口、AI 预设 | 19 |
| `verify_export` | 截图完整性、底部墨迹检测 | 13 |
| `verify_v13` | AI 重试、Key 加密、编辑区宽度 | 11 |
| `verify_pdf_real` | 真实 PDF 逐页像素验证 | 7 |
| `verify_smart` | 智能一页不生效与抽搐 | 7 |
| `verify_templates` | 模板×填充率边界扫描 | 3 |
| `verify_hr` | 分割线场景的末行截断 | 2 |

其中 `verify_pdf_real` / `verify_templates` / `verify_hr` 会**抓取真实 PDF 并逐页扫描像素**，
是「末行截断」类问题的唯一可靠验证方式（只看预览截图会漏掉切片阶段的错误）。

---

## 已知限制

| 项 | 说明 |
|---|---|
| AI 功能需联网 | 浏览器直连用户配置的 OpenAI 兼容网关；断网时润色/JD 匹配/语法检查不可用，编辑不受影响 |
| 「导出文字版 PDF」不可用 | WebView 无打印对话框，见上文 |
| 数据仅在本机 | IndexedDB（WebView 私有域）。卸载 App / 清数据会丢，**请定期用「设置 → 数据备份」导出 JSON** |
| 首次启动体积 | APK 约 30MB，其中 10.8MB 是思源黑体/宋体分片（按需加载，不全部进内存） |
| 未做 iOS | 仅 Android。iOS 需 Mac + Xcode + 开发者账号 |

---

## 目录

```
android/                    原生工程（Capacitor 生成后按本项目调整）
├── app/build.gradle        签名、SDK 版本、构建配置
├── app/src/main/res/       图标、启动画面、主题、FileProvider 路径
├── variables.gradle        依赖版本集中管理
├── keystore.properties     release 签名口令（不入库）
└── moli-release.keystore   release 密钥（不入库）

capacitor.config.ts         套壳配置（appId / webDir / WebView 行为）
scripts/build-android.mjs   构建包装（自动定位工具链）
scripts/generate-android-icons.mjs  图标生成
scripts/verify_mobile.cjs   移动端自动化验证
src/lib/fileIO.ts           saveFile()：原生写盘/Web 下载分流
src/lib/nativeShell.ts      状态栏、返回键、键盘
```
