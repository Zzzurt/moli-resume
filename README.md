# 墨历 · Markdown 简历工作台

一款**本地优先**的 Markdown 简历工具：块级所见即所得编辑、A4 实时预览、八套模板、AI 助手（润色 / 优化 / 精简 / JD 匹配）、智能一页、一键导出 PDF / Word / 长图。

**无后端、无账号**——简历内容、证件照、AI 配置全部存在本机 IndexedDB，不上传任何服务器。同时提供 Web 版与 Android App。

![技术栈](https://img.shields.io/badge/Vite%205-React%2018%20%7C%20TypeScript-46a07a) ![本地优先](https://img.shields.io/badge/隐私-数据仅存本机-blue)

---

## 快速开始

```bash
npm install
npm run dev        # 开发服务 http://localhost:5173
npm run build      # 生产构建（输出 dist/）
npm run typecheck  # 类型检查
```

Node.js ≥ 18。

### Android App

从 [Releases](https://github.com/Zzzurt/moli-resume/releases) 下载 APK（Android 7.0+），或本地构建：

```bash
npm run android:apk       # 调试包
npm run android:release   # 正式签名包
npm run android:icons     # 重新生成应用图标
```

产物在 `android/app/build/outputs/apk/`。原生工程、工具链配置、触屏适配与已知限制详见 **[ANDROID.md](ANDROID.md)**。

---

## 功能

**编辑**
块级所见即所得 + Markdown 源码双模式，18+ 种块元素；Markdown 快捷输入（`#`、`-`、`>`、` ``` ` 即时转换）；斜杠命令菜单；悬浮工具栏；块拖拽排序；表格编辑。

**排版**
八套模板（简约 / 经典 / 现代 / 标准 / 雅致 / 清爽 / 商务 / 胶囊），切换不动内容；主题色自定义；思源黑体/宋体；三档排版密度；证件照上传、拖拽与缩放。

**智能一页**
内容超页时自动收紧排版并等比压缩至一页；内容不足时反向舒展撑满纸面。压到缩放下限仍装不下时**如实保留多页**，不硬压字号。

**导出**
PDF（分页与预览逐像素一致）、文字版 PDF（矢量可搜索，ATS 友好）、Word `.docx`、长图 PNG、Markdown。

**AI 助手**
润色 / 优化 / 精简 / 排版 / 自由提问五种模式；选区自动对齐顶层块，返回按块替换，格式不丢失；行级 diff 对照；流式输出与随时停止；JD 匹配分析并可一键改写对应段落；全文语法检查。

支持任意 OpenAI 兼容网关，内置 DeepSeek / 通义千问预设。API Key 以 **AES-GCM 加密**存本机，备份文件不含密钥。思考模式可开关（默认关闭，改写类任务无需思维链）。

---

## 实现要点

- **单一数据源**：编辑器与预览共享同一份 Tiptap JSON，顶层块以 `data-index` 对齐
- **模板即样式**：切换模板只换 CSS 类，内容模型不动
- **内容安全分页**：`lib/pagination.ts` 用 `Range.getClientRects()` 取真实行盒，合并成不可切墨迹带，切点吸附到行间空白 —— 不会横切一行文字
- **智能一页**：隐藏测量分身取自然高度，与显示层解耦，避免「缩放↔重排」反馈循环
- **AI 结构保真**：选区 → 顶层块对齐 → Markdown 序列化 → 模型 → 块对齐替换

---

## 测试

```bash
npm run verify:all     # 全部 110 项（约 5 分钟）
npm run verify:mobile  # 只跑触屏交互
```

`scripts/verify_*.cjs` 共 10 套、110 项断言，覆盖触屏交互、弹窗安全区、PDF 分页、智能一页稳定性、AI 重试与密钥加密。涉及导出质量的用例会**抓取真实 PDF 并逐页扫描像素**——只看预览截图会漏掉切片阶段的错误。

每个脚本自带静态服务，无需先启动 dev server。

---

## 部署

`npm run build` 产物为 `dist/`，已配置相对路径（`base: './'`），可直接部署到任意静态目录或 GitHub Pages 子路径。

内置 PWA（manifest + Service Worker），首次访问后可离线打开并安装到桌面。AI 功能需联网，且网关需允许跨域。

---

## 隐私

纯前端项目，无后端、无远程上传通道：

- 简历 / 证件照 / 设置均存于浏览器 IndexedDB（库名 `ink-resume`）
- AI 调用由浏览器直连你配置的网关，API Key 加密后仅存本机
- 源码与示例中的姓名、邮箱、电话均为虚构占位符
- 构建产物、依赖、本地工具链与密钥通过 `.gitignore` 排除
