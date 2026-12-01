/**
 * 分页规划：把「切页位置」从固定 1123px 网格改成**内容安全断点**，并保证每页上下边距一致。
 *
 * 两个必须同时解决的问题：
 *
 * 1) **不能横切文字**。位图 PDF 的做法是「整张纸截成一张画布 → 按 A4 等高切片」。
 *    内容高度几乎不可能是 1123 的整数倍，固定网格必然会在某页边界横切一行字，
 *    导出后那行只剩上半截（看上去就是「内容被截断」）。
 *
 * 2) **页边距要逐页一致**。简历内容是一条连续流，模板的 padding 只存在于整份文档的
 *    开头与结尾——中间切出来的第 2、3 页天然没有上边距，正文会紧贴纸张顶端。
 *
 * 因此这里不再"切画布"，而是模拟真实分页排版：
 *   - 每页有一块**可打印带**：页高减去上下边距；
 *   - 内容按块流进每页的可打印带，装满就换页，每页都从同样的上边距开始；
 *   - 换页时整块移动（标题不落单、条目不被劈开），找不到块边界才退到行边界。
 *
 * 输出的 `pages[i]` 描述第 i 页：
 *   - `from / to`：内容流坐标（CSS px，文档顶部为 0）要取哪一段；
 *   - `top`：这段内容在本页纸上的落点 y（首页为 0，因为内容已带模板上内边距）。
 *
 * 预览的分页线与 PDF 切割共用同一份 plan，二者严格对齐。
 */

/** A4 @96dpi 页高（预览与导出共用同一定义） */
export const A4_HEIGHT_PX = 1123

/** A4 @96dpi 页宽 */
export const A4_WIDTH_PX = 794

/**
 * 每页上/下打印边距的**下限**（CSS px）。
 * 实际取值会读取模板自身的 padding，保证第 2 页起的留白与第 1 页视觉一致；
 * 读不到时退回这个下限。
 */
const MIN_PAGE_MARGIN = 36

/** 一页至少填满这个比例才允许在更早的断点切页（避免为躲一行而把页挖空） */
const MIN_PAGE_FILL = 0.35

/**
 * 块边界优先窗口：理想切点往上这么多像素内若有块边界，就整块换页。
 *
 * ⚠️ 别调太大。这个窗口直接决定「第一页装多满」：
 * 取 120 时，实测首页在 869px 就断页（可用 1063px），底部白掉 194px，
 * 用户观感就是「第一页没占满就翻页」。
 * 68 约等于 2~3 行正文，既能避免把块切成两半，又不会空白太多。
 */
const BLOCK_BREAK_PREFER = 68

/**
 * 页首"行盒顶 → 字形墨迹顶"的预留量（CSS px）。
 *
 * 续页落点对齐的是**墨迹**位置（行盒顶端离字形还有半个行距，h1 与正文差十几像素）。
 * 这段偏移会把整页内容往下推，若容量不留余量，页尾就会顶出下边距。
 * 24px 覆盖到 30px 级标题的偏移量；多留这一点只让页尾稍微提前换页，肉眼不可见。
 */
const INK_HEAD_SAFETY = 24

/**
 * 墨迹外扩量。Range/DOMRect 给出的是行盒，不含 CJK 字形在基线与降部方向的视觉外扩，
 * 贴边切会在上一页留下一像素粗的「余墨」横线。外扩 1.5px 可稳定吃掉这段溢出。
 */
const INK_PAD = 1.5

/** 页尾可容忍的舍入残差（低于此高度的内容视为空白丢弃，不出空白页） */
export function pageTailEpsilon(pageHeight = A4_HEIGHT_PX): number {
  return Math.max(4, Math.floor(pageHeight * 0.004))
}

/** 一页的切片方案 */
export interface PageSlice {
  /** 内容流起点（CSS px） */
  from: number
  /** 内容流终点（CSS px） */
  to: number
  /** 这段内容在本页纸上的落点 y（CSS px）；首页为 0（内容已带模板上内边距） */
  top: number
  /** 是否第一页 */
  first: boolean
}

/**
 * 末页纵向舒展：末页内容偏少时，把**这一页**的行高/节距拉开来填满纸面。
 *
 * 为什么不是"缩到能并进上一页"：实测因分页吸附块边界，末页占比总在 32%~97%，
 * 要并进去需缩 25%~55%（远超字号可读的安全上限），所以那条路大多走不通。
 * 纵向舒展不损可读性——字号不动，只是让末页的留白分布在行间，而不是全堆在底部。
 *
 * 返回要施加的节奏乘数（1 = 不舒展）。调用方负责把它写成 CSS 变量。
 */
export function computeSpread(
  contentHeight: number,
  usable: number,
  maxSpread = 2.6
): { spread: number; should: boolean } {
  if (!(usable > 0) || !(contentHeight > 0)) return { spread: 1, should: false }
  const fill = contentHeight / usable
  /* 已经比较满（≥ 70%）就不动：再拉会显得空得刻意 */
  if (fill >= 0.7) return { spread: 1, should: false }
  /* 需要把 contentHeight 放大到 usable；间距类占比按 70% 估算
     （其余是字号本身占的高度，不受行距影响），故乘数要放大得多一些 */
  const need = 1 + (1 / Math.max(fill, 0.15) - 1) * 0.7
  const spread = Math.min(maxSpread, Math.max(1.08, need))
  return { spread: +spread.toFixed(2), should: spread > 1.08 }
}

export interface PagePlan {
  /** 逐页切片方案 */
  pages: PageSlice[]
  /** 切点列表（内容流坐标），供预览画分页线等只需「哪里换页」的场景 */
  breaks: number[]
  /** 纸张可视高度（CSS px） */
  height: number
  /** 页数 */
  pageCount: number
  /** 每页上打印边距（CSS px），用于预览绘制页间留白 */
  marginTop: number
  /** 每页下打印边距（CSS px） */
  marginBottom: number
  /**
   * 末页纵向舒展：
   * - `fromIndex`：末页起始块的 data-index（-1 表示无）
   * - `spread`：要施加的节奏乘数（1 = 不舒展）
   * 调用方据此给「末页那几个块」加行距乘数，让留白分布在行间而非堆在底部。
   */
  tailSpread: { fromIndex: number; spread: number }
}

/** 纸内需要完整保留的元素：切穿它们同样属于「内容被截断」 */
const INK_SELECTOR = 'img, hr, pre, table, tr, th, td, svg, canvas, video, iframe'

/** 块边界锚点：切在这些元素的底边 = 整块换页 */
const BLOCK_SELECTOR = '[data-index], li, tr, hr'

/** 标题类块：切在它之后会留下「孤立标题」（标题在上一页、正文全在下一页） */
const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6'

/**
 * 预览专用元素：导出时被隐藏（visibility:hidden），不算正文墨迹。
 * 若不排除，证件照虚线框里的「证件照」三个字会成为一个墨迹带、
 * 甚至被当作「第 1 页首行」参与边距基准计算，把顶部留白算错。
 */
const PREVIEW_ONLY_SELECTOR =
  '.photo-empty, .photo-chrome, .photo-resize-handle, .page-break-line, .page-head-margin, .paper-chrome'

/** 该节点是否落在预览专用元素内（导出时不可见，不参与分页） */
function isPreviewOnly(node: Node): boolean {
  const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement)
  return !!el?.closest?.(PREVIEW_ONLY_SELECTOR)
}

/**
 * 读取模板自身的纵向内边距，作为每页打印边距的参考。
 * 模板以 `padding: calc(var(--rs-pad-y) * var(--rs-pyk,1)) 56px` 声明，
 * 直接读 computed style 的 paddingTop/paddingBottom 即可拿到当前密度档下的真实值。
 */
function readPageMargins(el: HTMLElement): { top: number; bottom: number } {
  const cs = getComputedStyle(el)
  const pt = parseFloat(cs.paddingTop) || 0
  const pb = parseFloat(cs.paddingBottom) || 0
  return {
    top: Math.max(MIN_PAGE_MARGIN, pt),
    bottom: Math.max(MIN_PAGE_MARGIN, pb),
  }
}

/**
 * 规划分页。
 *
 * @param paperEl 纸张元素（.resume-paper）。祖先可带 transform 缩放，
 *                内部按「纸张自身布局宽」自动换算回纸内坐标。
 * @param opts.height 纸张可视高度（CSS px）；缺省取当前渲染高度。
 *
 * ⚠️ 本函数会**临时改写内容层的 transform**（为了拿到未缩放的布局坐标），
 * 因此必须保证任何路径下都能还原——否则渲染层会永久丢失缩放，
 * 表现为「预览突然塌成一页原始尺寸」。
 * 用 try/finally 包住真正的实现，而不是在每个 return 前各自还原
 * （那样中途抛异常就会漏还原）。
 */
export function planPageBreaks(
  paperEl: HTMLElement,
  opts: { pageHeight?: number; height?: number } = {}
): PagePlan {
  const scaleLayer = paperEl.querySelector<HTMLElement>('.rs-scale-layer')
  const savedTransform = scaleLayer ? scaleLayer.style.transform : ''
  const savedWidth = scaleLayer ? scaleLayer.style.width : ''
  if (scaleLayer) {
    scaleLayer.style.transform = 'none'
    scaleLayer.style.width = ''
    /* 强制同步重排，确保下面所有 getBoundingClientRect 读到的是未缩放布局 */
    void scaleLayer.offsetHeight
  }
  try {
    return planPageBreaksImpl(paperEl, opts)
  } finally {
    if (scaleLayer) {
      scaleLayer.style.transform = savedTransform
      scaleLayer.style.width = savedWidth
    }
  }
}

/** planPageBreaks 的实际实现（不含 DOM 还原职责，由外层 finally 保证） */
function planPageBreaksImpl(
  paperEl: HTMLElement,
  opts: { pageHeight?: number; height?: number } = {}
): PagePlan {
  const pageHeight = opts.pageHeight ?? A4_HEIGHT_PX
  const origin = paperEl.getBoundingClientRect()
  /* 缩放系数：纸张布局宽 = 视觉宽 / k。用宽度推算，是因为高度随内容变化、
     且智能一页的短内容态会被内联 height 固定 */
  const layoutWidth = paperEl.offsetWidth || A4_WIDTH_PX
  const k = origin.width > 0 && layoutWidth > 0 ? origin.width / layoutWidth : 1
  const height = opts.height ?? origin.height / (k || 1)

  /* ⚠️ 智能一页的压缩层带有 `transform: scale(s)`。
     getBoundingClientRect 返回的是**变换后**坐标，直接用它算墨迹位置，
     会把内容整体按 s 压缩——分页算法以为内容只有一页（实测 40 条经历算出 1029px、
     只导出 1 页），导出后大量内容丢失。

     处理：临时把内容层的 transform 清掉再测量，测完立即还原。
     这比"换算坐标系"更可靠——横幅缩放、嵌套 transform、transform-origin
     都会让纯数学换算出错，而直接看真实布局则没有歧义。
     测量是同步的（同一个 task 内完成），不会引发可见闪烁。
     注：transform 的临时改写与还原统一由外层 planPageBreaks 的 try/finally 负责，
     这里（planPageBreaksImpl）不要碰它，避免两处还原互相覆盖。 */

  const toLocal = (clientY: number) => (clientY - origin.top) / (k || 1)

  /* 模板根（带 padding 的那一层）决定页边距 */
  const tplRoot = paperEl.querySelector<HTMLElement>('.rs-body, [class*="tpl-"]') ?? paperEl
  const rawMargins = readPageMargins(tplRoot)

  /* ---- 收集墨迹区间 ---- */
  const intervals: Interval[] = []
  const addRect = (r: { top: number; bottom: number; width: number; height: number }) => {
    /* ⚠️ 阈值不能是 0.5：<hr> 在多数模板里高度只有 0.4~0.5px（边框实现），
       会被这里过滤掉，导致分割线不参与分页——它附近的行盒因此不连续，
       切点可能落在分割线之后，把上一段最后一行切掉。
       实测量到 hr 的 rect.height = 0.45，正是被这个阈值吃掉的。
       放宽到 0.1：只要在视觉上占了一丁点位置，就当墨迹处理。 */
    if (r.height < 0.1 || r.width < 0.5) return
    const top = toLocal(r.top)
    const bottom = toLocal(r.bottom)
    if (bottom <= 0 || top >= height) return
    /* 极薄元素（分割线）的 bottom-top 可能不足 1px：
       给一个最小高度，让它在合并墨迹带时至少占住自身位置 */
    const minH = 0.1
    intervals.push({ top: Math.max(0, top), bottom: Math.max(bottom, top + minH) })
  }

  /* 文字行盒：Range 逐文本节点取行矩形，多行文本会给每行一个矩形。
     预览专用元素（证件照占位框的「证件照」字样等）导出时不可见，须跳过。 */
  const walker = document.createTreeWalker(paperEl, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let node: Node | null
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue
    if (isPreviewOnly(node)) continue
    range.selectNodeContents(node)
    for (const rect of Array.from(range.getClientRects())) addRect(rect)
  }
  range.detach?.()

  /* 结构性墨迹：图片、分隔线、表格、代码块等 */
  paperEl.querySelectorAll<HTMLElement>(INK_SELECTOR).forEach((el) => {
    if (el.closest(PREVIEW_ONLY_SELECTOR)) return
    addRect(el.getBoundingClientRect())
  })

  /* ---- 块边界：切在这些元素底边 = 整块换页 ---- */
  const blockBottoms: number[] = []
  paperEl.querySelectorAll<HTMLElement>(BLOCK_SELECTOR).forEach((el) => {
    if (el.closest(PREVIEW_ONLY_SELECTOR)) return
    const r = el.getBoundingClientRect()
    /* 分割线（hr）高度只有 0.4~0.5px，不能按 0.5 过滤掉——
       它恰恰是最理想的换页点（视觉上就是一条分界），
       在 hr 处断页完全不影响观感，远好过把一行正文切成两半。 */
    const isHr = el.tagName === 'HR'
    if (r.height < 0.1 && !isHr) return
    const bottom = toLocal(r.bottom)
    if (bottom > 0 && bottom < height) blockBottoms.push(bottom)
  })

  /* ---- 标题块区间 ---- */
  const headings: Interval[] = []
  paperEl.querySelectorAll<HTMLElement>(HEADING_SELECTOR).forEach((el) => {
    if (el.closest(PREVIEW_ONLY_SELECTOR)) return
    const r = el.getBoundingClientRect()
    if (r.height < 0.5 || !el.textContent?.trim()) return
    headings.push({ top: toLocal(r.top), bottom: toLocal(r.bottom) })
  })

  /* ---- 合并墨迹带（重叠或相接的合成一段 = 不可切的连续带），并外扩 INK_PAD ---- */
  intervals.sort((a, b) => a.top - b.top)
  const merged: Interval[] = []
  for (const iv of intervals) {
    const last = merged[merged.length - 1]
    /* 合并阈值取 2*INK_PAD：比这更近的两段墨迹视觉上本就连成一整块（行距极紧时） */
    if (last && iv.top <= last.bottom + INK_PAD * 2) {
      last.bottom = Math.max(last.bottom, iv.bottom)
    } else {
      merged.push({ ...iv })
    }
  }
  const bands = merged.map((m) => ({
    top: m.top - INK_PAD,
    bottom: m.bottom + INK_PAD,
    height: m.bottom - m.top,
  }))

  /* 正文行高参考：取墨迹带高度的低分位（行盒总比标题、图片矮） */
  const lineHeight = estimateLineHeight(bands.map((b) => b.height))

  /* ---- 真实内容高度 ----
     ⚠️ 不能用纸张元素高度：`.resume-paper` 有 `min-height:1123px`，
     内容不足一页时它被撑到 1123，拿它当内容高度会让"内容有多长"永远等于一页，
     末页收束、页数判断全部失效（实测就这么静默失败了）。

     真实末尾取最后一个墨迹带的底边。但**不能再用 min(..., height) 截断**：
     height 传的是纸张可视高度（1123），而内容可能已经溢出到 1160px。
     一旦在这里截断，溢出部分就被认为"不存在"，于是
       内容 1160px > 一页 1123px  →  却被判成一页 → 导出时 37px 内容被裁掉
     —— 这正是「末行被切」的根因。
     现在改为：取「墨迹底边」与「纸张实际 scrollHeight」的较大者，
     确保溢出多少都算进内容高度。 */
  const inkBottom = bands.length ? Math.max(bands[bands.length - 1].bottom, 0) : 0
  /* 纸张真实内容高度（溢出时 > height；不足一页时被 min-height 撑到 1123） */
  const paperScroll = paperEl.scrollHeight || height
  /* 内容是否真的溢出：用 scrollHeight 判断，它不受 min-height 影响（min-height 就是 1123，
     内容超出时 scrollHeight 会大于它） */
  const realHeight = Math.max(inkBottom, Math.min(paperScroll, height * 8))
  const contentHeight = realHeight > 0 ? realHeight : height

  /* ---- 统一的所有页落点基准 = 第 1 页「首个正文墨迹的顶端」 ----
     模板 padding 只是容器内边距，真正的首行墨迹还会再往下偏一点（行高的上半部分、
     标题的 margin-top 等）。续页若只按 paddingTop 落位，会比第 1 页高出十几到二十几像素，
     视觉上第 1 页顶部留白明显更大。故直接取首个正文墨迹带（已排除证件照占位框）的顶边。

     注意不能取 bands[0] 的原值：那是外扩过 INK_PAD 的，会比真实墨迹高 1.5px，
     且首带可能来自 margin-top 较大的标题。用「首行文字行盒的顶端」更贴近肉眼观感。 */
  const firstInkTop = firstLineTop(paperEl, toLocal) ?? rawMargins.top
  const marginTop = Math.min(Math.max(firstInkTop, MIN_PAGE_MARGIN), pageHeight * 0.25)
  const marginBottom = rawMargins.bottom

  /* 单页：整份内容就是第一页，不做任何切片。
     判据用**真实内容高度**而非纸张高度（后者被 minHeight 撑到一页） */
  if (contentHeight <= pageHeight + pageTailEpsilon(pageHeight) || !intervals.length) {
    return {
      pages: [{ from: 0, to: contentHeight, top: 0, first: true }],
      breaks: [],
      height,
      pageCount: 1,
      marginTop,
      marginBottom,
      tailSpread: { fromIndex: -1, spread: 1 },
    }
  }

  /* ---- 候选切点：每个墨迹带的顶边（= 上一带与它之间的行盒边界） ---- */
  const candidates: Candidate[] = bands.map((b) => ({ y: b.top, block: false }))
  /* 块底边：落在某个带顶附近的，升级为块边界候选 */
  for (const bottom of blockBottoms) {
    const idx = candidates.findIndex((c) => Math.abs(c.y - (bottom + INK_PAD)) < 1.5)
    if (idx >= 0) candidates[idx].block = true
  }
  candidates.sort((a, b) => a.y - b.y)
  const uniq: Candidate[] = []
  for (const c of candidates) {
    const prev = uniq[uniq.length - 1]
    if (prev && Math.abs(prev.y - c.y) < 1) prev.block = prev.block || c.block
    else uniq.push(c)
  }

  /* ---- 逐页填充：内容按「可打印带」流进每页 ----
     第 1 页的内容已带着模板上内边距，故容量只扣下边距 + 页首墨迹预留；
     续页则扣掉上下两个边距 + 页首墨迹预留（因为落点按墨迹对齐，会把内容整体下推）。

     ⚠️ 关于「开启智能一页后导出第一页没占满就翻页」：
     根因是首页与续页的容量口径不一致——首页 capacity 不含 marginTop，
     而续页 usable 含了它，两者相差 marginTop（实测 40~70px）。
     当内容刚好越过一页时，首页按大方容量填，切点却落在下一候选带，
     于是首页末尾留下一大段空白。

     这里统一为：首页也扣掉「页首墨迹预留」，只保留模板自带的上内边距
     （那部分已经体现在 toLocal 坐标里，内容从 0 开始画）。
     保证「能装满就装满」，剩下的余量交给末页舒展。 */
  const pages: PageSlice[] = []
  const usable = pageHeight - marginTop - marginBottom - INK_HEAD_SAFETY
  let cursor = 0
  let guard = 0

  while (cursor < contentHeight - pageTailEpsilon(pageHeight) && guard++ < 300) {
    const first = pages.length === 0
    /* 首页：内容从 0 起（自带模板上内边距），容量 = 页高 - 下边距 - 墨迹预留。
       不再额外加 marginTop，避免把首行顶到页外；INK_HEAD_SAFETY 与续页同口径，
       使「一页能装多少」在首页与续页之间连续，不会出现首页提前断页。 */
    const capacity = first ? pageHeight - marginBottom - INK_HEAD_SAFETY : usable
    const hi = cursor + capacity

    /* 剩余内容一屏装得下 → 收尾 */
    if (contentHeight <= hi + pageTailEpsilon(pageHeight)) {
      pages.push({ from: cursor, to: contentHeight, top: first ? 0 : marginTop, first })
      break
    }

    const lo = cursor + capacity * MIN_PAGE_FILL
    /* 本页最低的安全切点（尽量填满） */
    const inWindow = uniq.filter((c) => c.y > lo && c.y <= hi)
    let chosen: Candidate | null = inWindow.length ? inWindow[inWindow.length - 1] : null

    /* 块边界优先：切点距页底不远时，宁可整块换页 */
    if (chosen) {
      const blockOnes = inWindow.filter((c) => c.block)
      const prefer = blockOnes.length ? blockOnes[blockOnes.length - 1] : null
      if (prefer && prefer.y >= chosen.y - BLOCK_BREAK_PREFER) chosen = prefer
    }

    /* 没有候选（超大图片 / 超长表格撑满整页）：退化为硬切 */
    if (!chosen) {
      pages.push({ from: cursor, to: hi, top: first ? 0 : marginTop, first })
      cursor = hi
      continue
    }

    /* 孤行 / 孤立标题：页尾那一带只剩一行、或正好是标题 → 上移到前一候选 */
    chosen = avoidOrphanTail(chosen, uniq, bands, headings, cursor + 1, lineHeight)
    if (chosen.y <= cursor + 1) {
      pages.push({ from: cursor, to: hi, top: first ? 0 : marginTop, first })
      cursor = hi
      continue
    }
    pages.push({ from: cursor, to: chosen.y, top: first ? 0 : marginTop, first })
    cursor = chosen.y
  }

  /* 兜底：循环未产出时至少给一页 */
  if (!pages.length) pages.push({ from: 0, to: contentHeight, top: 0, first: true })

  /* 孤立标题终检：主循环里 avoidOrphanTail 受本页填充下限（lo）约束，
     当标题恰好是"退一步就低于下限"的位置时退不动，仍会留下
     「上页末尾一个 h3、正文全在下页」。这里放宽下限再收一遍：
     宁可上页少装两行，也不要一张标题与正文分家的纸。 */
  repairOrphanHeadingsInPlace(pages, uniq, bands, headings, pageHeight, marginTop)

  /* ---- 末页纵向舒展：算末页起始块索引与需要的节奏乘数 ----
     只在多页时考虑；末页已较满（≥70%）时 computeSpread 会返回 1。 */
  const usableHeight = pageHeight - marginTop - marginBottom
  const lastPage = pages[pages.length - 1]
  const tailContent = lastPage.to - lastPage.from
  const spreadPlan = computeSpread(tailContent, usableHeight)
  /* 末页起点对应的块下标：取第一个「顶部 >= lastPage.from」的 data-index 块 */
  let fromIndex = -1
  if (spreadPlan.should) {
    paperEl.querySelectorAll<HTMLElement>('[data-index]').forEach((blk) => {
      if (fromIndex >= 0) return
      const top = toLocal(blk.getBoundingClientRect().top)
      if (top >= lastPage.from - 1) fromIndex = Number(blk.getAttribute('data-index'))
    })
  }

  /* 注：内容层 transform 的还原由外层 planPageBreaks 的 finally 负责 */

  /* 诊断出口：便于定位「第一页没占满」这类分页问题（成本可忽略） */
  ;(globalThis as unknown as { __moliPag?: unknown }).__moliPag = {
    pageHeight,
    marginTop: Math.round(marginTop),
    marginBottom: Math.round(marginBottom),
    contentHeight: Math.round(contentHeight),
    usable: Math.round(usable),
    /* 首屏窗口内的候选切点分布：看清「为什么切在 869 而不是 1063」 */
    candidatesNearFirstPage: uniq
      .filter((c) => c.y > 0 && c.y < pageHeight * 1.2)
      .map((c) => ({ y: Math.round(c.y), block: c.block })),
    pageCuts: pages.map((p) => ({ from: Math.round(p.from), to: Math.round(p.to) })),
    lineHeight: Math.round(lineHeight),
    minPageFill: MIN_PAGE_FILL,
    blockPrefer: BLOCK_BREAK_PREFER,
  }

  return {
    pages,
    breaks: pages.slice(0, -1).map((p) => p.to),
    height,
    pageCount: pages.length,
    marginTop,
    marginBottom,
    tailSpread: { fromIndex, spread: spreadPlan.should ? spreadPlan.spread : 1 },
  }
}

/**
 * 孤立标题终检（就地修改 pages 的切点）。
 *
 * 判据与 avoidOrphanTail 一致：某页末尾那一带的收尾处是标题，就把该页切点前移到该带之前。
 * 与主循环的区别只有下限更宽松（16% 页高），从而能修掉"退一步就低于填充下限"的漏网情形。
 * 只前移、不后移，因此不会让后续页超出容量。
 */
function repairOrphanHeadingsInPlace(
  pages: PageSlice[],
  uniq: Candidate[],
  bands: { top: number; bottom: number; height: number }[],
  headings: Interval[],
  pageHeight: number,
  marginTop: number
): void {
  for (let i = 0; i < pages.length - 1; i++) {
    const page = pages[i]
    const floor = page.from + pageHeight * 0.16
    for (let pass = 0; pass < 3; pass++) {
      const tail = bands.filter((b) => b.bottom <= page.to + 0.5).pop()
      if (!tail) break
      const isHeading = headings.some(
        (h) => h.bottom <= tail.bottom + 2 && h.bottom >= tail.bottom - 4
      )
      if (!isHeading) break
      const prev = uniq.filter((c) => c.y <= tail.top + 0.5 && c.y >= floor).pop()
      if (!prev || prev.y >= page.to) break
      /* 本页缩短后，下一页起点同步前移（下一页内容变多，绝不超过容量） */
      page.to = prev.y
      pages[i + 1].from = prev.y
      if (pages[i + 1].top === 0 && !pages[i + 1].first) pages[i + 1].top = marginTop
    }
  }
}

/**
 * 孤行 / 孤立标题保护。
 *
 * ⚠️ 判据必须是**切点之前结束的最后一个墨迹带**（= 上一页末尾那一行），
 * 而不是切点开始的候选自己。Candidate.y 是「某墨迹带的顶边」，它标记的是
 * 下一页的第一行；若拿它判断，永远看不到「上页末尾是标题」这件事。
 */
function avoidOrphanTail(
  chosen: Candidate,
  uniq: Candidate[],
  bands: { top: number; bottom: number; height: number }[],
  headings: Interval[],
  lo: number,
  lineHeight: number
): Candidate {
  let cur = chosen
  /* 总回退上限：整个孤行保护对某一页的累计让步不得超过这个量。
     逐次限制不够——循环最多 3 次，每次看似都很小，累加却可能把整页挖空
     （实测 3 次 × 约 50px = 152px，首页从 1021 退到 869）。 */
  const totalBudget = Math.min(lineHeight * 2.5, 96)
  for (let i = 0; i < 3; i++) {
    const tail = bands.filter((b) => b.bottom <= cur.y + 0.5).pop()
    if (!tail) break
    /* 「末尾是标题」的判据：这一带**收尾处**是某个标题的底边。
       不能要求某个标题完整覆盖整带——h2 与紧随的 h3 常被合并成一整带，
       此时没有任何单个标题"覆盖"它，但末尾确实是标题（实测 pill 模板就是这样漏掉的）。 */
    const isHeading = headings.some(
      (h) => h.bottom <= tail.bottom + 2 && h.bottom >= tail.bottom - 4
    )
    const isSingleLine = tail.height < lineHeight * 1.6
    if (!isHeading && !isSingleLine) break
    const prev = uniq.filter((c) => c.y <= tail.top + 0.5).pop()
    if (!prev || prev.y < lo) break
    // 累计回退超过预算就停手：宁可留一个孤行，也不要把整页挖空
    if (chosen.y - prev.y > totalBudget) break
    cur = prev
  }
  return cur
}

/**
 * 第 1 页首个正文文字行盒的顶端（纸内坐标）。
 * 跳过预览专用元素；空文档返回 null。
 */
function firstLineTop(
  paperEl: HTMLElement,
  toLocal: (clientY: number) => number
): number | null {
  const walker = document.createTreeWalker(paperEl, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let node: Node | null
  let best: number | null = null
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue
    if (isPreviewOnly(node)) continue
    range.selectNodeContents(node)
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.height < 0.5 || rect.width < 0.5) continue
      const top = toLocal(rect.top)
      if (top < 0) continue
      if (best === null || top < best) best = top
    }
  }
  range.detach?.()
  return best
}

/** 正文行高估计：墨迹带高度的低分位（排除标题、图片这类高带子） */
function estimateLineHeight(heights: number[]): number {
  const hs = heights.filter((h) => h > 4).sort((a, b) => a - b)
  if (!hs.length) return 20
  return hs[Math.min(hs.length - 1, Math.floor(hs.length * 0.25))]
}

interface Interval {
  top: number
  bottom: number
}

interface Candidate {
  /** 内容流坐标（CSS px，文档顶部为 0）；语义是「这个墨迹带的顶边」= 两行之间的边界 */
  y: number
  /** 是否落在块边界上（列表项 / 表格行 / 顶层块） */
  block: boolean
}