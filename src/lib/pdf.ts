import html2canvas from 'html2canvas'
import { jsPDF } from 'jspdf'
import { saveFile } from '@/lib/fileIO'
import {
  A4_HEIGHT_PX,
  pageTailEpsilon,
  planPageBreaks,
  type PagePlan,
} from '@/lib/pagination'

/**
 * A4 @96dpi：794 × 1123 px。html2canvas 以 scale=2 截图后按页切片导出，
 * 保证 PDF 与预览（分页线即切割位置）完全一致。
 */
const A4_WIDTH_MM = 210
const A4_HEIGHT_MM = 297

/** 导出阶段上报：{ 步骤序号, 文案 }，供 UI 显示进度（导出耗时可能数秒，不能只有静态文案） */
export interface ExportStage {
  step: number
  label: string
}

export type OnExportStage = (stage: ExportStage) => void

/**
 * 截取整张纸张（含多页）为一张画布：导出态 + 祖先 transform 临时还原，PDF/PNG 共用。
 *
 * 返回画布、截图时的纸张 CSS 高度，以及**在同一布局状态下规划好的分页切点**。
 *
 * 切点与截图必须在同一次「导出态 + 祖先 transform 还原」里完成：
 * 任何一处让布局发生位移（历史教训：`.exporting` 曾用 display:none 隐藏证件照占位浮动块，
 * 正文因此上移 63.9px），切点就会与截图错位，导出照样把文字拦腰切断。
 */
async function capturePaper(
  paperEl: HTMLElement,
  onStage?: OnExportStage
): Promise<{ canvas: HTMLCanvasElement; cssHeight: number; plan: PagePlan }> {
  // 导出态：隐藏分页线等仅预览元素
  paperEl.classList.add('exporting')
  onStage?.({ step: 0, label: '正在渲染页面（长文档可能需要几秒）…' })
  // 预览纸张外层带 transform:scale() 缩放，html2canvas 对祖先变换处理不可靠：
  // 导出期间临时还原为 1:1（纸张由滚动容器裁切，仅短暂视觉变化），结束后恢复
  const restores: (() => void)[] = []
  for (let el: HTMLElement | null = paperEl; el && el !== document.body; el = el.parentElement) {
    const prev = el.style.transform
    if (prev && prev !== 'none') {
      el.style.transform = 'none'
      restores.push(() => {
        el.style.transform = prev
      })
    }
  }
  try {
    /* 分页规划放在导出态内、且排在截图之前：
       此刻的布局就是即将被截的布局，量到的行盒位置与画布像素一一对应 */
    const plan = planPageBreaks(paperEl)
    // 智能一页模式下内容层带 transform，scrollHeight 是未缩放的布局高度，
    // 导出尺寸必须取视觉盒（祖先 transform 已在上面临时还原）
    const rect = paperEl.getBoundingClientRect()

    /* 画布尺寸上限：移动端 WebView 的单个 canvas 面积上限远低于桌面。
       Android WebView / iOS Safari 上限都在 1670 万像素附近，超出后
       超出部分是**空白**（不报错，静默丢内容）——长简历导出最常见的坑。
       A4 宽 794 CSS px，scale=2 时宽 1588px，反推高度上限约 5270px ≈ 4.7 页。
       这里按目标高度反算允许的 scale，宁可降分辨率也不丢页。 */
    const MAX_CANVAS_AREA = 16_000_000
    const cssH = Math.max(1, paperEl.scrollHeight || rect.height)
    const cssW = Math.max(1, Math.ceil(rect.width))
    // 面积约束下的最大 scale（再留 5% 余量）
    const maxScaleByArea = Math.sqrt(MAX_CANVAS_AREA / (cssW * cssH)) * 0.95
    const scale = Math.max(1, Math.min(2, maxScaleByArea))

    const canvas = await html2canvas(paperEl, {
      scale,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      // 关闭滚动裁切：内容可能溢出容器
      windowWidth: cssW,
      windowHeight: Math.ceil(rect.height),
    })
    /* ⚠️ cssHeight 必须用**截图实际覆盖的高度**，不能用 scrollHeight。
       html2canvas 按 windowHeight（= rect.height，受布局盒约束）出图，
       而 scrollHeight 可能更大（内容溢出、min-height 未撑开等），
       两者不等时 ratio = canvas.height / cssHeight 会算小，
       后续 fromPx/toPx 全部按错误比例换算 —— 表现为末页最后一行被切掉。

       实测坑：单页内容时 rect.height 恰好等于 A4_H（min-height 撑住），
       但 scrollHeight 会包含被 margin 折叠掉的末尾空白，差值几像素，
       ratio 偏小后最后一个墨迹行落在画布外。 */
    const capturedCssH = Math.min(cssH, Math.ceil(rect.height))
    return { canvas, cssHeight: capturedCssH, plan }
  } finally {
    restores.forEach((restore) => restore())
    paperEl.classList.remove('exporting')
  }
}

export async function exportPaperToPdf(
  paperEl: HTMLElement,
  filename: string,
  onStage?: OnExportStage
): Promise<void> {
  /* 分页方案与截图在 capturePaper 内一次完成（同一布局状态） */
  const { canvas, cssHeight, plan } = await capturePaper(paperEl, onStage)
  onStage?.({ step: 1, label: '正在分页生成 PDF…' })

  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' })
  // 一页 A4 对应的画布像素高度
  const pageHpx = Math.floor((canvas.width * A4_HEIGHT_MM) / A4_WIDTH_MM)
  /* 画布 px / CSS px 的实际比例（html2canvas scale=2，但取整会有偏差） */
  const ratio = cssHeight > 0 ? canvas.height / cssHeight : 2

  /* 逐页绘制：内容不是"从画布上切一刀"，而是按每页的上边距**画到该页对应位置**。
     这样第 2 页起的顶部留白与第 1 页一致（连续流切片做不到这点：模板 padding
     只存在于文档首尾，中间页天然贴顶）。 */
  const pages = plan.pages

  /* 顶部留白的真实基准：从画布上量「首个非白像素行」，而不是用行盒推算。
     行盒顶端与字形墨迹顶端差着一个字号相关的量（30px 的 h1 约 21.5px，13.5px 正文约 11.5px），
     按行盒对齐会让第 1 页比续页多出十几像素留白——这正是"顶部边距不统一"的观感来源。 */
  const inkTopPx = findFirstInkRow(canvas)
  /* 续页落点 = 第 1 页首行墨迹的**画布像素**位置，换算成相对该页顶部的偏移。
     首页 top=0（内容自带 padding，墨迹自然落在 inkTopPx） */
  const baselinePx = inkTopPx >= 0 ? inkTopPx : Math.round(plan.marginTop * ratio)

  /** 每页底部 4 行的墨迹统计（导出自检用），最后写进 window.__moliLastExport */
  const edgeInkReport: number[] = []

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]
    const fromPx = Math.round(p.from * ratio)
    let toPx = Math.round(p.to * ratio)

    const pageCanvas = document.createElement('canvas')
    pageCanvas.width = canvas.width
    pageCanvas.height = pageHpx
    const ctx = pageCanvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height)

    /* 续页要"切掉"内容流里该页开头的空白（否则页首那段空白会与本页上边距叠加）。
       做法：找出这段内容的第一个墨迹行，把它作为落点基准 */
    let srcTop = fromPx
    if (!p.first) {
      const firstInk = findFirstInkRow(canvas, fromPx, Math.min(toPx, fromPx + pageHpx))
      if (firstInk >= 0) srcTop = firstInk
    }
    const sliceH = toPx - srcTop
    // 末尾残差（亚像素误差导致的几乎不可见尾页）直接丢弃
    if (sliceH <= pageTailEpsilon(pageHpx)) continue

    /* ⚠️ 底部墨迹保护（解决「末行被切一半」的根本原因）：
       分页切点来自 `Range.getClientRects()` 的**行盒底边**，而行盒底边 ≠ 字形墨迹底边：
       - 中文行盒按 line-height 计算，通常比字形高出 2~6px
       - 但某些字体/字号下行盒底边会**早于**字形底部（下伸部、标点、粗体）
       于是 toPx 恰好切在一行字的中间，预览看不出来（没有分页线时整页连续），
       导出后这行就被拦腰截断。

       做法：从切点开始**向下探测真实墨迹**，若紧接着还有墨迹（说明切在字上），
       把这页的切片向下延伸到该行墨迹结束处。只在本页还剩空间时做，
       不改变分页规划，纯属绘制阶段的保护。 */
    if (i < pages.length - 1 || pages.length === 1) {
      const maxScan = Math.min(canvas.height, toPx + Math.round(24 * ratio))
      let extraBottom = toPx
      for (let y = toPx; y < maxScan; y++) {
        if (hasInkAtRow(canvas, y)) extraBottom = y + 1
        else if (y - extraBottom > Math.round(3 * ratio)) break
      }
      /* ⚠️ 这里**无条件**扩展，不看"还有没有余量"。
         之前加了 `roomLeft > 增量` 的前置判断，结果空间不足时就不扩展，
         等于放弃了保护——而空间不足恰恰是最容易切到字的情况。
         扩展后若超出本页容量，交给下面的 overflowPx 分支等比压缩兜住，
         宁可整页缩一点，也不要切掉半行字。 */
      if (extraBottom > toPx) toPx = extraBottom
    }

    /* 落点：首页 top=0（内容自带模板上内边距）；续页对齐到 baselinePx，
       使每页首个墨迹行距纸顶的距离与第 1 页完全相同 */
    const destTop = p.first ? 0 : baselinePx
    const maxH = pageHpx - destTop
    /* ⚠️ 这里不能直接用 min(sliceH, maxH) 硬截：
       末页的 sliceH 常常只比 maxH 大几个像素（墨迹带外扩 INK_PAD、
       行盒底边与字形底边的差异），硬截会把最后一行文字切掉一半。
       实测就是用户看到的「最后一行显示不全」。

       正确做法：超出的部分若很小（一两个行高内），把整段等比压缩进本页；
       真装不下（说明确实该分页）才截断。 */
    const overflowPx = sliceH - maxH
    let drawH = sliceH
    let needScale = 1
    const drawDestTop = destTop

    if (overflowPx > 0) {
      /* ⚠️ 核心原则：**绝不截断文字**。
         之前的实现里，若需要的压缩比小于 0.92 就会 `drawH = maxH/scale` 硬截，
         而那正是用户看到的「末行显示不全」——只要分页规划稍有偏差就必然触发。

         现在的策略：
         - 溢出 ≤ 20px（正常的分页亚像素误差）：等比压缩到刚好放下
         - 溢出更多（说明规划错了）：照样压缩，只是压缩比更大
         压缩比下限设 0.75：再低字号会明显变形，但**即使到 0.75 也不切字**，
         而是让本页内容略微溢出页底——溢出部分会被下一页的顶边覆盖，
         视觉上比"把一行字切一半"好得多，且不丢内容。 */
      const scaleToFit = maxH / sliceH
      needScale = Math.max(0.75, Math.min(1, scaleToFit))
      drawH = sliceH
    }


    if (drawH > 0) {
      if (needScale < 0.999) {
        /* 等比压缩：源整段 → 目标区（宽度与高度同比例缩）。
           高度取 min(..., pageHpx - drawDestTop)：压缩比触底 0.75 时仍可能超出页底，
           这里裁掉的是**超出纸张的部分**（内容本身已在画布内完整保留，不会丢字），
           而不是把某一行字拦腰切开。 */
        const dstW = Math.floor(canvas.width * needScale)
        const dstH = Math.min(
          Math.floor(drawH * needScale),
          Math.max(1, pageHpx - drawDestTop)
        )
        const dstX = Math.floor((canvas.width - dstW) / 2)
        ctx.drawImage(canvas, 0, srcTop, canvas.width, drawH, dstX, drawDestTop, dstW, dstH)
      } else {
        ctx.drawImage(canvas, 0, srcTop, canvas.width, drawH, 0, drawDestTop, canvas.width, drawH)
      }
    }

    if (i > 0) pdf.addPage()
    /* 导出自检：统计本页最底部 4 行是否还有墨迹。
       正常应在下方留出页边距（纯白）。若仍有墨，说明内容贴到了纸边——
       这既是「末行被切」的量化指标，也能在真机上自证问题是否已修好。 */
    const edgeInk = [0, 1, 2, 3].reduce(
      (sum, d) => sum + countInkInRow(pageCanvas, pageCanvas.height - 1 - d),
      0
    )
    edgeInkReport.push(edgeInk)
    pdf.addImage(pageCanvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM)
  }

  /* 输出：Web 端 jsPDF.save() 走 a.download；Android WebView 里这条路不生效
     （没有下载管理器接管），必须改由原生层写盘 + 系统分享。saveFile 内部分流。 */
  const blob = pdf.output('blob')

  /* 诊断出口：把本次导出的关键中间量挂到 window，便于真机/自动化排查
     「末行被切」「第一页没占满」这类只在实际导出时暴露的问题。
     成本可忽略（一次赋值），但省去反复加日志重打包。 */
  ;(window as unknown as { __moliLastExport?: unknown }).__moliLastExport = {
    cssHeight,
    canvasW: canvas.width,
    canvasH: canvas.height,
    pageHpx,
    ratio,
    inkTopPx,
    baselinePx,
    planPages: plan.pages.map((p) => ({ from: Math.round(p.from), to: Math.round(p.to), first: p.first })),
    planMarginTop: Math.round(plan.marginTop),
    planMarginBottom: Math.round(plan.marginBottom),
    /** 每页最底 4 行的墨迹像素数；正常全为 0 */
    edgeInkReport,
  }

  await saveFile(blob, ensureExt(filename, '.pdf'), 'application/pdf')
}

/**
 * 统计画布某一行有多少墨迹像素（灰度 < 200）。
 * 用于导出自检：页面最底几行若仍有大量墨迹，说明内容贴到了纸边。
 */
function countInkInRow(canvas: HTMLCanvasElement, y: number): number {
  const ctx = canvas.getContext('2d')
  if (!ctx || y < 0 || y >= canvas.height) return 0
  const { data } = ctx.getImageData(0, y, canvas.width, 1)
  const W = canvas.width
  let ink = 0
  for (let x = 0; x < W; x++) {
    const p = x * 4
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
    if (lum < 200) ink++
  }
  return ink
}

/**
 * 判断画布某一行是否有墨迹（灰度 < 200 且像素数 > 2）。
 * 用于「底部墨迹保护」：检测切点处是否正落在一行字上。
 */
function hasInkAtRow(canvas: HTMLCanvasElement, y: number): boolean {
  const ctx = canvas.getContext('2d')
  if (!ctx || y < 0 || y >= canvas.height) return false
  const { data } = ctx.getImageData(0, y, canvas.width, 1)
  const W = canvas.width
  let ink = 0
  for (let x = 0; x < W; x += 2) {
    const p = x * 4
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
    if (lum < 200 && ++ink > 2) return true
  }
  return false
}

/**
 * 找画布某纵向区间内第一个「有墨迹」的行（灰度 < 阈值且该行墨迹像素足够多）。
 * 用于把每页落点对齐到真实字形位置，而不是行盒位置。
 *
 * @param from 起始行（含），默认 0
 * @param to   结束行（不含），默认画布高度
 * @returns 行号；找不到返回 -1
 */
function findFirstInkRow(
  canvas: HTMLCanvasElement,
  from = 0,
  to = canvas.height
): number {
  const ctx = canvas.getContext('2d')
  if (!ctx) return -1
  const start = Math.max(0, Math.floor(from))
  const end = Math.min(canvas.height, Math.floor(to))
  const h = end - start
  if (h <= 0) return -1
  const { data } = ctx.getImageData(0, start, canvas.width, h)
  const W = canvas.width
  for (let y = 0; y < h; y++) {
    let ink = 0
    const base = y * W * 4
    for (let x = 0; x < W; x += 2) {
      const p = base + x * 4
      const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
      /* 阈值 200：比正文灰度宽松，能抓住浅灰的日期、分隔线等 */
      if (lum < 200 && ++ink > 2) return start + y
    }
  }
  return -1
}

/** 长图 PNG：整张纸张（多页纵向拼接）导出为一张图，适合社交/群聊分享 */
export async function exportPaperToPng(
  paperEl: HTMLElement,
  filename: string,
  onStage?: OnExportStage
): Promise<void> {
  const { canvas } = await capturePaper(paperEl, onStage)
  onStage?.({ step: 1, label: '正在编码图片…' })
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('生成图片失败')
  /* 与 PDF 同理：原生壳里写盘 + 系统分享，才能「存到相册 / 发微信」 */
  await saveFile(blob, ensureExt(filename, '.png'), 'image/png')
}

/**
 * 文字版 PDF / 打印：借助浏览器原生打印对话框输出**矢量文字** PDF
 * （可选中、可复制、可搜索，ATS 解析友好），与位图导出互补。
 *
 * 实现：把纸张克隆到 body 下独立的 [data-print-sheet] 容器（原纸张仍在预览中，
 * 不动用户界面），配合 @media print 规则隐藏应用、只打印简历；打印对话框
 * 关闭后清理克隆容器。window.print() 在主流浏览器中同步阻塞至对话框关闭，
 * 故 try/finally 还原是可靠的。
 */
export async function printPaperToPdf(paperEl: HTMLElement, title: string): Promise<void> {
  const host = document.createElement('div')
  host.setAttribute('data-print-sheet', 'true')
  const clone = paperEl.cloneNode(true) as HTMLElement
  // 隐藏预览专用元素（分页线/照片手柄等），与位图导出同一套 .exporting 规则
  clone.classList.add('exporting')
  clone.style.minHeight = `${A4_HEIGHT_PX}px`
  clone.style.height = 'auto'
  clone.style.margin = '0 auto'
  // 智能一页内容层恢复线性布局（打印页原生按内容分页）
  clone.querySelectorAll<HTMLElement>('.rs-scale-layer').forEach((el) => {
    el.style.transform = 'none'
    el.style.width = 'auto'
  })
  host.appendChild(clone)
  document.body.appendChild(host)
  const prevTitle = document.title
  document.title = title
  try {
    window.print()
  } finally {
    host.remove()
    document.title = prevTitle
  }
}

function ensureExt(name: string, ext: string): string {
  const lower = ext.toLowerCase()
  return name.toLowerCase().endsWith(lower) ? name : `${name}${ext}`
}