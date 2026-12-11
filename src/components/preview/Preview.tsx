import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { toast } from 'sonner'
import { parseDoc, splitSidebarNodes, topNodes } from '@/lib/docUtils'
import { cn } from '@/lib/utils'
import { planPageBreaks } from '@/lib/pagination'
import { DocBlocks } from './DocRenderer'
import { PhotoSpot } from './PhotoSpot'
import type { PaperTone, TemplateId } from '@/types'

/** A4 @ 96dpi */
const A4_W = 794
const A4_H = 1123

/** 智能一页排版密度：0 常规 / 1 紧凑 / 2 紧密（只收垂直节奏，字号不动） */
type Density = 0 | 1 | 2
const DENSITY_CLASS: Record<Density, string> = { 0: '', 1: 'rs-compact', 2: 'rs-tight' }
/** 反向舒展档：内容不足一页时放大垂直节奏，把余量摊进 行高 / 节距 / 页边距 */
type Expand = 0 | 1 | 2
const EXPAND_CLASS: Record<Expand, string> = { 0: '', 1: 'rs-airy', 2: 'rs-roomy' }
/**
 * 节奏类统一清单（压缩 2 档 + 舒展 2 档）。
 * ⚠️ 必须只挂在「量尺分身外层」与「可见内容层 rs-scale-layer」上，**不能**挂在模板根：
 * 模板根上挂着 React 已提交的档，量尺扫描时清掉外层类也盖不过它，
 * 于是每一档都量到同一个"已提交档"的高度 → 决策失真（表现为编辑后预览先松后紧跳一下）。
 */
const RHYTHM_CLASSES = ['rs-compact', 'rs-tight', 'rs-airy', 'rs-roomy']
/** 舒展后仍不足一页时，允许的整体放大上限（含字号）。再往上就是"被硬拉大的字"，
    不如留白诚实——此时状态栏会如实说明还差多少 */
const MAX_UPSCALE = 1.25
/** 触发整体放大的最小倍率：低于此值说明内容本来就差不多一页，不值得动 */
const MIN_UPSCALE_NEED = 1.03
/** 密度压满后允许的最小缩放：低于此值放弃缩放，保留多页（可读性优先）。
    取 0.85：叠加在 tight 密度上字号仍 ≥85%，好过第二页只挂几行的孤儿页 */
const MIN_FIT_SCALE = 0.85

/** 单栏模板 → 模板类名（双栏模板在 renderBody 内直接拼 tpl-${template}） */
const SINGLE_COL_CLASS: Partial<Record<TemplateId, string>> = {
  minimal: 'tpl-minimal',
  classic: 'tpl-classic',
  tech: 'tpl-tech',
  elegant: 'tpl-elegant',
  business: 'tpl-business',
  pill: 'tpl-pill',
}

interface PhotoTransform {
  scale?: number
  pos?: { dx: number; dy: number }
}

interface PreviewProps {
  /** Tiptap JSON 字符串（块级文档） */
  content: string
  template: TemplateId
  photo?: string
  photoScale?: number
  photoPos?: { dx: number; dy: number }
  onPhotoChange: (photo: string | undefined) => void
  onPhotoScaleChange: (scale: number) => void
  onPhotoPosChange: (pos: { dx: number; dy: number }) => void
  /** 纸张 DOM 引用（供 PDF 导出截图） */
  paperRef: RefObject<HTMLDivElement>
  /** 点击预览块时回调对应块索引（与编辑器 data-index 对应） */
  onLineClick?: (index: number) => void
  /** 编辑器光标所在块索引：变化时滚动预览到对应块（编辑→预览联动） */
  activeIndex?: number
  /** 手动排版档位类（layout-loose / layout-compact / 空 = 标准） */
  layoutClass?: string
  /** 智能一页：内容超一页时自动收紧/缩放，不足一页时自动舒展/放大至撑满 */
  smartOnePage?: boolean
  /** 页面度量上报（状态栏页数与撑满程度 / 导出超页检测）：paperHeight、节奏档或占比变化时触发。
      fill = 内容占纸面比例（1 = 正好填满）；fitted = 智能一页确实做了调整（档位或缩放），
      用于区分「1 页恰好是内容本来就这么满」与「智能一页撑出来的」 */
  onMetrics?: (m: {
    pageCount: number
    density: number
    expand: number
    fill: number
    fitted: boolean
    smartOnePage: boolean
  }) => void
  /** 主题色覆盖（作用到模板 --rs-accent）；空 = 模板默认色 */
  accentColor?: string
  /** 预览纸张观感（白色纸面刺眼时降亮度/暖色；仅影响预览，导出恒为纯白） */
  paperTone?: PaperTone
}

/**
 * A4 纸张化预览：
 * - 纸张固定 794px 宽，随面板宽度整体缩放；分页线与 PDF 切割位置一致
 * - 与编辑器共享 Tiptap JSON 数据：切换模板仅换 CSS 类，不动数据
 * - 智能一页：内容超过一页时自动缩放内容层至恰好一页（可关）
 * - 点击内容块（data-index）→ 编辑器滚动到对应块
 * - 证件照：现代模板显示在侧栏顶部，其他模板浮动右上；可拖动/缩放
 */
export function Preview({
  content,
  template,
  photo,
  photoScale,
  photoPos,
  onPhotoChange,
  onPhotoScaleChange,
  onPhotoPosChange,
  paperRef,
  onLineClick,
  activeIndex,
  layoutClass = '',
  smartOnePage = true,
  onMetrics,
  accentColor,
  paperTone = 'white',
}: PreviewProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  /** 测量分身：固定纸宽渲染同一份内容，专供智能一页取自然高度 */
  const measureRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [paperHeight, setPaperHeight] = useState(A4_H)
  /** 分页方案：切点由 planPageBreaks 按「不可切墨迹带」算出，与 PDF 导出的切点同源，
      所以预览画的线就是导出的切点（所见即所得）。 */
  const [pager, setPager] = useState<{ breaks: number[]; marginTop: number; pageCount: number }>({
    breaks: [],
    marginTop: 0,
    pageCount: 1,
  })
  /** 智能一页：密度分级 + 轻度缩放；overflow=true 表示放弃缩放、保留分页 */
  const [density, setDensity] = useState<Density>(0)
  /** 智能一页：反向舒展档（内容不足一页时撑满） */
  const [expand, setExpand] = useState<Expand>(0)
  /** 纸张内容占比（撑满程度）：仅用于状态栏如实说明，1 = 正好填满 */
  const [contentFit, setContentFit] = useState<{
    scale: number
    fit: boolean
    overflow: boolean
    fill: number
  }>({ scale: 1, fit: false, overflow: false, fill: 0 })
  /** 量尺分身上一次定格的状态（档类 + 该档高度）：快速路径用它判断"决策是否会变" */
  const lastMeasureRef = useRef<{ h: number; cls: string } | null>(null)
  const wasOverflowRef = useRef(false)

  /**
   * contentFit 的镜像 ref：供决策 effect 内部读取「当前已提交的缩放」，
   * 又不会因为 contentFit 变化而重建 effect（那会触发重扫 → 抽搐）。
   * 必须在每次渲染时同步，保证测宽度时拿到的是真实渲染状态。
   */
  const contentFitRef = useRef(contentFit)
  contentFitRef.current = contentFit

  /** 当前渲染使用的节奏档类（供测量函数在扫档后还原，避免与 React 受控 className 冲突） */
  const rhythmClassRef = useRef('')

  const setFitState = useCallback(
    (next: { scale: number; fit: boolean; overflow: boolean; fill: number }) => {
      setContentFit((prev) =>
        prev.scale === next.scale &&
        prev.fit === next.fit &&
        prev.overflow === next.overflow &&
        prev.fill === next.fill
          ? prev
          : next
      )
    },
    []
  )

  const doc = useMemo(() => parseDoc(content), [content])
  const split = useMemo(
    () => (doc ? splitSidebarNodes(doc) : { sidebar: [], main: [], hrIndex: -1 }),
    [doc]
  )
  /** 双栏模板：第一个 `---` 之前的内容进侧栏 */
  const isSidebarTemplate = template === 'modern' || template === 'sleek'
  const sidebarNodes = isSidebarTemplate ? split.sidebar : []
  const mainNodes = isSidebarTemplate ? split.main : doc ? topNodes(doc) : []
  // 主栏起始索引：有分界 hr 时跳过侧栏块与 hr 本身，无 hr 则从 0 起，保持与编辑器块序列对齐
  const mainStart = isSidebarTemplate && split.hrIndex >= 0 ? split.sidebar.length + 1 : 0

  /** 当前节奏档的类名（量尺分身外层与可见内容层同挂，保证测量与渲染一致）：
      压缩与舒展互斥，同一时刻只可能有一侧生效 */
  const rhythmClass = density > 0 ? DENSITY_CLASS[density] : EXPAND_CLASS[expand]
  rhythmClassRef.current = rhythmClass

  const photoTransform: PhotoTransform = { scale: photoScale, pos: photoPos }
  const onPhotoTransform = {
    scale: onPhotoScaleChange,
    pos: onPhotoPosChange,
  }

  /* 面板宽度 → 缩放比例 */
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const ro = new ResizeObserver(() => {
      const w = vp.clientWidth - 56
      setScale(Math.min(1, Math.max(0.32, w / A4_W)))
    })
    ro.observe(vp)
    return () => ro.disconnect()
  }, [])

  /** 上次内容变化时间戳：编辑静默期判定——打字期间不提交排版决策，停笔后再收敛 */
  const lastContentAtRef = useRef(Date.now())
  useEffect(() => {
    lastContentAtRef.current = Date.now()
  }, [content])

  /* 智能一页 v5：双向适配（内容多→收紧+缩放；内容少→舒展+放大）
   1) scale 离散化（2% 步进，floor）：内容微变不再触发缩放蠕变
   2) fit↔overflow 迟滞带：进入 fit 需 ≥ MIN_FIT_SCALE，退出需再低 3%，
      避免 0.85 边界内容编辑时单页/双页横跳
   3) 编辑静默期（1s）+ 提交防抖：打字期间预览完全静止，停笔后一次收敛
   4) 稳态快速路径：决策不变时零扫档，切断「扫档中间尺寸变化→RO→再扫档」
      的回声循环
   5) 量尺只能是「外层挂档」：节奏类挂在模板根上时，React 已提交的档会盖住
      扫描临时挂的档，每一档都量到同一个高度 → 决策失真（编辑后预览先松后紧跳一下） */
  useEffect(() => {
    const el = measureRef.current
    if (!smartOnePage || !el) {
      lastMeasureRef.current = null
      wasOverflowRef.current = false
      setDensity(0)
      setExpand(0)
      setFitState({ scale: 1, fit: false, overflow: false, fill: 0 })
      return
    }
    const SCALE_STEP = 0.02

    type FitState = { scale: number; fit: boolean; overflow: boolean; fill: number }
    type Decision = { d: Density; e: Expand; fit: FitState }
    let lastDecision: Decision | null = null
    let commitTimer: number | undefined
    /** 编辑静默期：内容停止变化超过该时长后才提交决策（打字中预览静止） */
    const EDIT_QUIET_MS = 1000
    const sameDecision = (a: Decision, b: Decision) =>
      a.d === b.d &&
      a.e === b.e &&
      a.fit.scale === b.fit.scale &&
      a.fit.fit === b.fit.fit &&
      a.fit.overflow === b.fit.overflow

    /** 给量尺分身挂上某个节奏档并取布局高度 */
    const measureWith = (cls: string) => {
      el.classList.remove(...RHYTHM_CLASSES)
      if (cls) el.classList.add(cls)
      return el.scrollHeight
    }

    /**
     * 在指定的（缩放倍数, 节奏档）组合下，测量内容的**视觉高度**。
     *
     * 为什么不改分身宽度、而改用「与真实层严格一致的容器约束」：
     * 真实内容层的宽度由 CSS 的 `width: (100/scale)%` 决定，其百分比基准是
     * **纸张内容盒**（794px）。而分身的父级是预览视口，包含块宽度完全不同，
     * 直接给分身设 px 宽度时，模板内部的百分比 padding / margin 解析基准也不同，
     * 于是「同样 794px」量出来的高度能差 300px 以上。
     *
     * 正确做法：把分身放进一个与纸张内容盒同宽的容器里，让它以和真实层
     * 完全相同的包含块条件排版。这里通过设置 width + box-sizing 模拟：
     * 具体实现见 measureProbe 的挂载点——它现在包在 `width: A4_W` 的容器内，
     * 与纸张同宽，因此百分比布局天然一致。
     */
    const visualHeightAt = (scale: number, rhythmCls: string): number => {
      el.classList.remove(...RHYTHM_CLASSES)
      if (rhythmCls) el.classList.add(rhythmCls)
      /* 与真实层用**完全相同的宽度公式**：width: (100/scale)%。
         真实层的父级是纸张（794px），分身的父级也设成了 794px（见挂载点），
         所以同一百分比解析结果一致，模板内部百分比 padding 也一致。
         不要改成 px —— 那会让包含块基准不同，实测高度差 300px+。 */
      el.style.width = scale === 1 ? '' : `${100 / scale}%`
      void el.offsetHeight
      const layoutH = el.scrollHeight
      el.classList.remove(...RHYTHM_CLASSES)
      if (rhythmClassRef.current) el.classList.add(rhythmClassRef.current)
      el.style.width = ''
      return layoutH * scale
    }

    const decide = () => {
      /* 隐藏时不量：窄屏「编辑」标签下预览面板 display:none，量尺分身没有
         布局盒，scrollHeight 恒为 0，会量出 fill 0 并提交一个假决策。
         直接返回；面板切回可见时 ResizeObserver 会再触发 decide。 */
      if (el.offsetWidth === 0) return
      /* ⚠️ 这里**不能**用「分身高度未变」做快速路径。
         历史 bug：快速路径比较的是 `el.scrollHeight`（当前 DOM 高度）
         与上次记录值，但分身的高度受我们临时改宽度/挂档的影响，
         两者经常"碰巧相等"而提前 return，导致真正的决策从未执行
         —— 实测表现为 naturalAtFullWidth 卡在 969（错误值），
         而正确测量是 1214，于是智能一页判定「不足一页」什么都不做。

         现在只在「同一轮 decide 内部」用局部变量去重，不再跨调用做快速路径。
         成本：每次内容变化多几次 scrollHeight 读取（同步 reflow），
         但一次 decide 只有 5~8 次，远小于渲染开销，换来的是决策可靠。
      */

      /* 目标可用高度：留 2px 亚像素余量，避免刚好 1122.7 被判成放不下 */
      const LIMIT = A4_H - 2
      /** 距一页还很远时的放大上限（字号跟着放大，超过就是"被硬拉大的字"） */
      const A4_TOL = 1.01

      let bestD: Density = 0
      let bestE: Expand = 0
      let winnerCls = ''
      let overflow = false
      /** 是否「不收紧就装得下」（d=0 直接通过）——决定要不要做反向舒展 */
      let fitsWithoutDensity = false
      let bestFit: FitState = { scale: 1, fit: false, overflow: false, fill: 1 }

      /* ---------- ① 不缩放，逐档收紧密度 ---------- */
      const natural = visualHeightAt(1, '')
      let solved = false
      for (let d = 0 as Density; d <= 2; d = (d + 1) as Density) {
        const vh = d === 0 ? natural : visualHeightAt(1, DENSITY_CLASS[d])
        if (vh <= LIMIT) {
          bestD = d
          winnerCls = DENSITY_CLASS[d]
          bestFit = { scale: 1, fit: false, overflow: false, fill: 1 }
          solved = true
          fitsWithoutDensity = d === 0
          break
        }
      }

      if (!solved) {
        /* ---------- ② 仍超页 → 用最紧密度档 + 等比缩小 ----------
           从 1 开始按 2% 步进向下找第一个能装下的缩放值。
           每档都真实测量（宽度随 scale 变化、折行随之变化）。 */
        let scale = 1
        let found = false
        while (scale >= MIN_FIT_SCALE - 0.001) {
          const stepped = Math.floor(scale / SCALE_STEP) * SCALE_STEP
          const vh = visualHeightAt(stepped, DENSITY_CLASS[2])
          if (vh <= LIMIT) {
            bestD = 2
            winnerCls = DENSITY_CLASS[2]
            bestFit = { scale: stepped, fit: true, overflow: false, fill: 1 }
            found = true
            break
          }
          scale -= SCALE_STEP
        }
        if (!found) {
          /* 缩到下限仍装不下：如实保留多页，不硬压（硬压会让字号小到看不清） */
          bestD = 2
          winnerCls = DENSITY_CLASS[2]
          bestFit = { scale: 1, fit: false, overflow: true, fill: 1 }
          overflow = true
        }
      }

      /* ---------- ③ 反向舒展：只在「不收紧就已经装得下」时执行 ----------
         ⚠️ 判据必须是 `solved && bestD === 0`：
         `solved` 为 true 只代表「某一档装得下」，若那一档是 rs-compact/rs-tight，
         说明内容**本来是超页的**，是靠收紧才装进去——此时绝不能再"舒展放大"，
         否则会把刚收紧的空间又顶出去（历史 bug：这里无条件 bestD=0 覆写了密度档，
         导致明明该用 rs-compact 却退回无档 + 然后在下一轮重新收紧，来回震荡）。 */
      if (fitsWithoutDensity) {
        const h0 = visualHeightAt(1, '')
        let h = h0
        for (let e = 1 as Expand; e <= 2; e = (e + 1) as Expand) {
          const vh = visualHeightAt(1, EXPAND_CLASS[e])
          if (vh > LIMIT) break /* 该档会顶出纸外 → 停在上一档 */
          bestE = e
          h = vh
        }
        if (bestE > 0) winnerCls = EXPAND_CLASS[bestE]

        /* 舒展到最大档仍有余量 → 整体等比放大补齐 */
        const need = A4_H / h
        if (need >= MIN_UPSCALE_NEED) {
          let best: { scale: number; vh: number } | null = null
          for (let s = Math.min(MAX_UPSCALE, need); s >= 1.0 - 0.001; s -= SCALE_STEP) {
            const stepped = Math.floor(s / SCALE_STEP) * SCALE_STEP
            if (stepped < 1 + SCALE_STEP / 2) break
            const vh = visualHeightAt(stepped, EXPAND_CLASS[bestE])
            if (vh <= LIMIT * A4_TOL) {
              best = { scale: stepped, vh }
              break
            }
          }
          if (best) {
            bestFit = {
              scale: best.scale,
              fit: true,
              overflow: false,
              fill: Math.min(1, best.vh / A4_H),
            }
          } else {
            bestFit = { scale: 1, fit: false, overflow: false, fill: Math.min(1, h / A4_H) }
          }
        } else {
          bestFit = { scale: 1, fit: false, overflow: false, fill: Math.min(1, h / A4_H) }
        }
      }

      /* ---------- ④ 保守校正：按真实渲染的偏差率放大所需压缩量 ----------
         ⚠️ 测量分身只能近似真实排版：两者包含块/百分比基准不同，
         折行对宽度极敏感，实测「分身算 0.88 倍刚好装下，真实渲染却 1387px」，
         差 264px（19%）。这个偏差随模板与内容变化，无法用固定系数修正。

         这里的做法：用**真实内容层的当前高度**与「分身在同档下的测量值」
         求出实际/测量比，按该比例额外压缩。
         这是一个自校正闭环：提交后下一轮 decide 又会重新比对，
         若还不够就继续压，单调收敛，不会来回震荡。 */
      if (bestFit.fit && bestFit.scale < 1) {
        const real = contentRef.current
        if (real && real.scrollHeight > 0) {
          /* 真实层当前的视觉高度 = 布局高 × 已提交的 scale */
          const curCommitted = contentFitRef.current.fit ? contentFitRef.current.scale : 1
          const realVisual = real.scrollHeight * curCommitted
          /* 若真实视觉高度已超页，按超出比例把目标 scale 再压一档 */
          if (realVisual > LIMIT) {
            const ratio = LIMIT / realVisual
            const target =
              Math.floor(Math.min(bestFit.scale * ratio, bestFit.scale) / SCALE_STEP) * SCALE_STEP
            if (target >= MIN_FIT_SCALE) {
              bestFit = { scale: target, fit: true, overflow: false, fill: 1 }
            } else {
              bestD = 2
              winnerCls = DENSITY_CLASS[2]
              bestFit = { scale: 1, fit: false, overflow: true, fill: 1 }
              overflow = true
            }
          }
        }
      }

      /* 定格：把量尺分身停在胜出档上，并记录该档高度（快速路径的比较基准） */
      lastMeasureRef.current = { h: measureWith(winnerCls), cls: winnerCls }

      const decision: Decision = { d: bestD, e: bestE, fit: bestFit }
      /* 诊断出口：智能一页的决策过程（真机排查「开关不生效/抽搐」用） */
      ;(window as unknown as { __moliSmart?: unknown }).__moliSmart = {
        rawMeasureAtScale1: Math.round(visualHeightAt(1, '')),
        densityHeights: [
          Math.round(visualHeightAt(1, DENSITY_CLASS[0])),
          Math.round(visualHeightAt(1, DENSITY_CLASS[1])),
          Math.round(visualHeightAt(1, DENSITY_CLASS[2])),
        ],
        realLayerH: Math.round(contentRef.current?.scrollHeight ?? 0),
        realLayerW: Math.round(contentRef.current?.offsetWidth ?? 0),
        bestD,
        bestE,
        winnerCls,
        scale: bestFit.scale,
        fit: bestFit.fit,
        overflow: bestFit.overflow,
        fill: +bestFit.fill.toFixed(3),
        a4: A4_H,
      }
      if (lastDecision && sameDecision(lastDecision, decision)) return

      /* 提交条件：防抖 350ms + 编辑静默 1s 双重满足。
         打字期间每次内容变化都会重扫并顺延本定时器——预览完全静止，
         停笔后 1.35s 内一次收敛到位 */
      const scheduleCommit = () => {
        window.clearTimeout(commitTimer)
        commitTimer = window.setTimeout(() => {
          if (Date.now() - lastContentAtRef.current < EDIT_QUIET_MS) {
            scheduleCommit() /* 仍在编辑：顺延复查 */
            return
          }
          if (lastDecision && sameDecision(lastDecision, decision)) return
          lastDecision = decision
          if (overflow && !wasOverflowRef.current) {
            wasOverflowRef.current = true
            toast.info('内容较多，已保留多页排版：可精简内容，或关闭「智能一页」手动调整', {
              id: 'onepage-fallback',
            })
          } else if (!overflow) {
            wasOverflowRef.current = false
          }
          setFitState(decision.fit)
          setDensity(decision.d)
          setExpand(decision.e)
        }, 350)
      }
      scheduleCommit()
    }

    const ro = new ResizeObserver(decide)
    ro.observe(el)
    decide()
    /* 中文字体分片按需加载完成后行盒高度可能微调：重扫一次（走防抖提交） */
    const onFontsDone = () => decide()
    document.fonts?.addEventListener('loadingdone', onFontsDone)
    return () => {
      ro.disconnect()
      window.clearTimeout(commitTimer)
      document.fonts?.removeEventListener('loadingdone', onFontsDone)
    }
  }, [smartOnePage])

  /** 末页纵向舒展的状态：末页内容偏少时把末页那几个块的行高与节距摊开（字号不动）。
      声明必须在「纸张高度」Effect 之前，后者要把它列进依赖（否则占位高度不跟着舒展重算）。 */
  const [tailSpread, setTailSpread] = useState<{ fromIndex: number; spread: number }>({
    fromIndex: -1,
    spread: 1,
  })

  /** 纸张实际高度（决定占位与分页线数量）。
     - 适配成功（fit）：严格一页 A4
     - 其余：内容自然高度，不足一页时纸张保持一页

     ⚠️ 这里**必须用 scrollHeight（布局高度），不能用 getBoundingClientRect**。
     contentRef 上挂着 `transform: scale(s)` 与 `width: 100/s%`：
     - getBoundingClientRect 返回的是**变换后**的视觉高度，把它当布局高度会偏小，
       曾导致「30 条经历只占 504px、预览无法滚动」；
     - scrollHeight 不受 transform 影响，正是我们要的布局高度。
     所以用 scrollHeight，**不再额外乘 contentFit.scale**（那会重复换算）。 */
  useEffect(() => {
    const contentEl = contentRef.current
    const paperEl = paperRef.current
    let visualH: number

    if (smartOnePage && contentFit.fit) {
      visualH = A4_H
    } else if (smartOnePage) {
      // 智能一页未适配：内容层无 transform（scale=1），scrollHeight 即真实高度
      visualH = contentEl?.scrollHeight ?? A4_H
    } else {
      // 未开智能一页：纸张高度取纸张自身内容高度
      visualH = paperEl?.scrollHeight ?? A4_H
    }

    const next = Math.max(A4_H, Math.round(visualH))
    setPaperHeight((prev) => (Math.abs(prev - next) < 1 ? prev : next))
    // 节奏档变化会改变内容层实际高度（同 contentFit 值不变时也要重算占位）
    // 末页舒展同样会拉高内容层：不跟着重算，外层占位就会比纸矮一截（实测差 200~270px）
  }, [paperRef, content, template, photo, photoScale, photoPos, contentFit, smartOnePage, density, expand, tailSpread.fromIndex, tailSpread.spread])

  /* 占位高度兜底：内容层尺寸变化（字体分片加载完成、图片解码、舒展标记挂载）后
     上面那个 effect 的依赖项未必都会触发，会出现「纸张实高 1910px 但占位停在 1123px」，
     表现为预览只能滚动一小段就到底、分页线也不渲染。

     ⚠️ 只观察 contentEl，**不要观察 paperEl**：
     paperEl 的尺寸受外层 transform 影响，观察它会在「改占位高 → 纸张视觉高变化 → RO 再触发」
     之间形成回环，把 paperHeight 写成视觉高度（实测被写成 856，导致滚动高度只有 856）。 */
  useEffect(() => {
    const contentEl = contentRef.current
    if (!contentEl) return

    const sync = () => {
      const paperEl = paperRef.current
      const cEl = contentRef.current
      if (!paperEl || !cEl) return
      /* ⚠️ 高度来源必须与上面那个 effect 完全一致，否则两个 effect 会互相覆盖：
         - fit 成功 → 恒定一页 A4_H
         - 否则 → 内容层 scrollHeight（不是纸张 scrollHeight！
           纸张高度会随 fit 一起变化，用它等于把结果当输入，自我强化成 1387px） */
      const h = smartOnePage && contentFit.fit ? A4_H : cEl.scrollHeight
      const next = Math.max(A4_H, Math.round(h))
      setPaperHeight((prev) => (Math.abs(prev - next) < 1 ? prev : next))
    }

    const ro = new ResizeObserver(sync)
    ro.observe(contentEl)
    // 字体分片是分批加载的：每批完成后文字行高都可能变
    document.fonts?.addEventListener('loadingdone', sync)
    sync()
    return () => {
      ro.disconnect()
      document.fonts?.removeEventListener('loadingdone', sync)
    }
  }, [smartOnePage, contentFit.fit, content, template])

  const pageCount = Math.max(1, pager.pageCount)

  /* ---------- 末页纵向舒展（状态已在「纸张高度」Effect 之前声明） ----------
     末页内容偏少时下半张纸会大片空白，观感像"没排完"。这里只把末页那几个块的行高与节距
     摊开（复用模板的 --rs-*k 乘数，字号完全不动），让留白分布在行间而不是堆在底部。
     倍数由两点实测反解：h(s) = textH + spaceH * s，挂一个已知倍数量一次即得 spaceH。 */

  useLayoutEffect(() => {
    const el = paperRef.current
    if (!el) return
    const blocks = Array.from(el.querySelectorAll<HTMLElement>('[data-index]'))
    const clearMarks = () => {
      el.querySelectorAll<HTMLElement>('[data-tail-spread]').forEach((n) => {
        n.removeAttribute('data-tail-spread')
        n.removeAttribute('data-tail-first')
        n.style.removeProperty('--rs-spread')
      })
      void el.offsetHeight
    }
    const applyMarks = (from: number, s: number) => {
      let first = true
      for (const b of blocks) {
        if (Number(b.getAttribute('data-index')) < from) continue
        b.setAttribute('data-tail-spread', 'true')
        if (first) {
          b.setAttribute('data-tail-first', 'true')
          first = false
        }
        b.style.setProperty('--rs-spread', String(s))
      }
      void el.offsetHeight
    }
    /* 量「末页那几块自身的总高」。不能量 planPageBreaks 的末页高度：后者随舒展变高会重新分页，
       页数一变"末页"就成了另一批块，测出来的数没有可比性（早期按 fill 迭代就是这么越拉越多的）。 */
    const tailHeight = (from: number) => {
      const pr = el.getBoundingClientRect()
      const k = pr.width / A4_W || 1
      let top = Infinity
      let bottom = -Infinity
      for (const b of blocks) {
        if (Number(b.getAttribute('data-index')) < from) continue
        const r = b.getBoundingClientRect()
        if (!r.height) continue
        if (r.top < top) top = r.top
        if (r.bottom > bottom) bottom = r.bottom
      }
      return bottom > top ? (bottom - top) / k : 0
    }

    clearMarks()
    /* 高度用 planPageBreaks 的缺省口径（当前渲染高度），不要传 paperHeight 状态：
       那个状态是在舒展标记挂上去**之前**量的，比真实高度小一截（实测差 200~270px），
       拿它规划会把末尾那段内容裁掉——预览说 2 页、导出按真实高度一算变 3 页，就是这么来的。 */
    const base = planPageBreaks(el)
    let fromIndex = base.tailSpread.fromIndex
    let spread = 1

    if (base.tailSpread.spread > 1.01 && fromIndex >= 0 && base.pageCount > 1) {
      const usable = A4_H - base.marginTop - base.marginBottom
      const h0 = tailHeight(fromIndex)
      const PROBE = 1.6
      applyMarks(fromIndex, PROBE)
      const h1 = tailHeight(fromIndex)
      clearMarks()

      const spaceH = (h1 - h0) / (PROBE - 1)
      const textH = h0 - spaceH
      let target = spaceH > 1 ? (usable * 0.94 - textH) / spaceH : 1
      target = Math.max(1, Math.min(2.4, target))

      /* 硬约束：舒展不能多出页来。多出页就把倍数往回收（最多 3 档），仍不行就放弃舒展。
         宁可留白，也不要让用户拿到一份多出一页、最后一页只有一两行的简历。 */
      if (target > 1.02) {
        for (let i = 0; i < 3; i++) {
          applyMarks(fromIndex, target)
          /* 与导出同一口径（真实渲染高度），否则守卫看不到"多出来的那一页" */
          const p = planPageBreaks(el)
          clearMarks()
          if (p.pageCount <= base.pageCount) break
          target = 1 + (target - 1) * 0.55
          if (target < 1.02) {
            target = 1
            break
          }
        }
      } else {
        target = 1
      }
      spread = +target.toFixed(2)
    }

    clearMarks()
    if (spread > 1.01 && fromIndex >= 0) applyMarks(fromIndex, spread)
    setTailSpread((prev) =>
      prev.fromIndex === fromIndex && Math.abs(prev.spread - spread) < 0.02
        ? prev
        : { fromIndex, spread }
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    /* ⚠️ 依赖里**不能**放 paperHeight。
       历史 bug：tailSpread 改变 → paperHeight effect 重跑 → setPaperHeight →
       重渲染 → 本 effect 因依赖 paperHeight 再跑 → 重新 planPageBreaks 得出不同 spread
       → 又改 tailSpread …… 两个 effect 互相驱动，未开智能一页时表现为「预览疯狂闪动抽搐」。
       本 effect 内部已经用 planPageBreaks(el) 直接实测 DOM，不依赖 paperHeight 状态，
       去掉依赖后链断开为单向（内容变化 → 舒展 → 占位高度）。 */
    content,
    template,
    photo,
    photoScale,
    photoPos,
    density,
    expand,
    smartOnePage,
    contentFit,
  ])

  /* 用与导出一致的分页算法算切点：只在纸张高度/内容变化后重测（量 DOM 有成本）。
     用 layout effect 同步算，避免"页数还是上一轮的 1"这种一拍延迟（导出确认框依赖 pageCount）。
     planPageBreaks 内部会按纸张缩放系数换算回布局坐标。 */
  useLayoutEffect(() => {
    const el = paperRef.current
    if (!el) return
    /* 高度口径与导出完全一致：都用当前渲染高度（见上方舒展 Effect 的注释）。
       两边同源，页数才不会出现"预览 2 页、导出 3 页"。 */
    const plan = planPageBreaks(el)
    setPager((prev) =>
      prev.pageCount === plan.pageCount &&
      prev.marginTop === Math.round(plan.marginTop) &&
      prev.breaks.length === plan.breaks.length &&
      prev.breaks.every((v, i) => Math.abs(v - plan.breaks[i]) < 0.5)
        ? prev
        : {
            breaks: plan.breaks,
            marginTop: Math.round(plan.marginTop),
            pageCount: plan.pageCount,
          }
    )
  }, [paperRef, paperHeight, content, template, photo, photoScale, photoPos, density, expand, contentFit, tailSpread.fromIndex, tailSpread.spread])
  /* 每次渲染后把舒展标记补回去：React 重建块元素会冲掉命令式 Effect 写的属性。
     量测 Effect 已经算好的值就在 tailSpread 里，这里只是重放，不再测量。 */
  useLayoutEffect(() => {
    const el = paperRef.current
    if (!el) return
    el.querySelectorAll<HTMLElement>('[data-tail-spread]').forEach((n) => {
      n.removeAttribute('data-tail-spread')
      n.removeAttribute('data-tail-first')
      n.style.removeProperty('--rs-spread')
    })
    if (tailSpread.fromIndex < 0 || tailSpread.spread <= 1.01) return
    let first = true
    for (const b of Array.from(el.querySelectorAll<HTMLElement>('[data-index]'))) {
      if (Number(b.getAttribute('data-index')) < tailSpread.fromIndex) continue
      b.setAttribute('data-tail-spread', 'true')
      if (first) {
        b.setAttribute('data-tail-first', 'true')
        first = false
      }
      b.style.setProperty('--rs-spread', String(tailSpread.spread))
    }
  })

  /** 内容层是否正在被等比缩放（压缩或放大都算），决定是否给内容层加 transform */
  const fitActive = smartOnePage && contentFit.fit && Math.abs(contentFit.scale - 1) > 0.001

  /* 页面度量上报：状态栏实时页数 / 撑满程度 / 导出超页检测的数据源。
     纸张隐藏时不上报：0 高度量出的 fill 0 会覆盖掉之前量好的真实值。 */
  useEffect(() => {
    if (paperRef.current && paperRef.current.offsetWidth === 0) return
    onMetrics?.({
      pageCount,
      density,
      expand,
      fill: contentFit.fill,
      fitted: density > 0 || expand > 0 || fitActive,
      smartOnePage,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageCount, density, expand, contentFit.fill, fitActive, smartOnePage])

  /* 事件委托：data-index → 块索引 */
  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onLineClick) return
      const target = (e.target as HTMLElement).closest('[data-index]')
      if (target) {
        const index = Number(target.getAttribute('data-index'))
        if (Number.isFinite(index) && index >= 0) onLineClick(index)
      }
    },
    [onLineClick]
  )

  /* 编辑→预览联动：光标跨块时滚动预览到对应块。
     用 getBoundingClientRect 计算偏移（已含纸张 transform scale），
     最近可见块内精确对齐；块窄时按阈值就近吸附 */
  useEffect(() => {
    if (activeIndex === undefined || activeIndex < 0) return
    const vp = viewportRef.current
    if (!vp) return
    const el = vp.querySelector<HTMLElement>(`.resume-paper [data-index="${activeIndex}"]`)
    if (!el) return
    const vpRect = vp.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const below = vpRect.bottom - 24
    const above = vpRect.top
    vp.scrollTop += Math.max(0, elRect.top - above - 16) - Math.max(0, below - elRect.bottom)
  }, [activeIndex])

  /* 主题色覆盖：必须内联在 tpl-* 元素本身——tpl-* 类在自身上定义了 --rs-accent，
     挂在祖先上的覆盖会被近处定义赢过 */
  const accentStyle = accentColor ? ({ ['--rs-accent']: accentColor } as CSSProperties) : undefined

  /* 换模板的柔化：整套排版瞬时替换会「跳」一下，用 240ms 淡入把变化包起来。
     只动 opacity，不参与布局 → 不影响智能一页的高度测量；导出时禁用 */
  const [tplFade, setTplFade] = useState(false)
  useEffect(() => {
    setTplFade(true)
    const t = window.setTimeout(() => setTplFade(false), 280)
    return () => window.clearTimeout(t)
  }, [template])

  /* 节奏档（压缩/舒展）一律由「外层」声明：
     - 量尺分身 → 挂在 measureRef 外层，扫描时临时挂的档才说了算
     - 可见内容 → 挂在 .rs-scale-layer 上，与量尺测到的一致
     模板根本身不再挂节奏类，否则它会盖掉量尺的临时档（详见 RHYTHM_CLASSES 注释） */
  const renderBody = () =>
    isSidebarTemplate ? (
      <div className={`tpl-${template} rs-body ${layoutClass}`.trim()} style={accentStyle}>
        <div className="rs-sidebar">
          <PhotoSpot
            variant="sidebar"
            photo={photo}
            scale={photoTransform.scale}
            pos={photoTransform.pos}
            onChange={onPhotoChange}
            onChangeScale={onPhotoTransform.scale}
            onChangePos={onPhotoTransform.pos}
          />
          <DocBlocks nodes={sidebarNodes} startIndex={0} />
        </div>
        <div className="rs-main">
          <DocBlocks nodes={mainNodes} startIndex={mainStart} />
        </div>
      </div>
    ) : (
      <div
        className={cn(SINGLE_COL_CLASS[template] ?? 'tpl-minimal', layoutClass)}
        style={accentStyle}
      >
        <PhotoSpot
          variant="float"
          photo={photo}
          scale={photoTransform.scale}
          pos={photoTransform.pos}
          onChange={onPhotoChange}
          onChangeScale={onPhotoTransform.scale}
          onChangePos={onPhotoTransform.pos}
        />
        <DocBlocks nodes={mainNodes} startIndex={0} />
      </div>
    )

  return (
    <div
      ref={viewportRef}
      className="relative h-full overflow-auto bg-muted/40 scrollbar-thin dark:bg-black/30"
      onClick={handleClick}
      data-testid="preview-viewport"
    >
      {/* 智能一页测量分身：隐藏、不可交互、不在导出纸张内。

          ⚠️ 两个必须遵守的约束（都是踩过坑换来的）：

          1) 分身外面必须包一层与**纸张同宽（A4_W）**的容器。
             模板内部的 padding 是百分比，百分比基准取决于包含块宽度；
             如果直接把分身挂在预览视口下（窄屏 400px 左右），
             同一个 `padding: 7%` 解析出的像素完全不同，
             实测同内容量出 890px 而真实是 1237px（差 347px）。

          2) 分身的宽度公式必须与真实层一致：`width: (100/scale)%`。
             不要改写成 px——包含块不同会导致百分比布局全部错位。

          宽度来自"已提交的状态"而非"本次要算的结果"，链路单向，不会振荡。 */}
      {smartOnePage && (
        <div
          aria-hidden
          style={{
            position: 'absolute',
            left: -99999,
            top: 0,
            /* 与 .resume-paper 同宽：保证百分比 padding 的解析基准一致 */
            width: A4_W,
            visibility: 'hidden',
            pointerEvents: 'none',
          }}
        >
          <div
            ref={measureRef}
            className={rhythmClass}
            style={{ width: '100%' }}
          >
            {renderBody()}
          </div>
        </div>
      )}
      {/* 占位容器：撑出「纸张缩放后」的滚动高度。
         ⚠️ 高度必须等于 scaleBox 的视觉高度 = paperHeight * scale。
         paperHeight 由下方 effect/ResizeObserver 维护，这里直接消费；
         之前 wrap 高度与 scaleBox 不一致（856 vs 1910），
         是因为内联 height 用了过期状态，滚动容器因此量不到真实高度。 */}
      <div className="mx-auto" style={{ width: A4_W * scale, height: paperHeight * scale }}>
        {/* 缩放占位容器：纸张本体 transform 缩放。relative 供纸张观感浮层定位。
            显式 height=paperHeight：transform 不改变布局盒，
            不写这行时外层只能量到未缩放高度，滚动会提前到底。 */}
        <div
          className="relative"
          style={{
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            /* transform 不影响布局盒，所以这里显式给一个与视觉高度一致的占位高，
               保证外层滚动容器能拿到正确的 scrollHeight */
            height: paperHeight,
            width: A4_W,
          }}
        >
          <div
            ref={paperRef}
            className="resume-paper"
            style={{ minHeight: A4_H, height: fitActive ? A4_H : undefined }}
            data-testid="resume-paper"
          >
            {/* 智能一页内容层 + 节奏档：
                - 压缩：scale < 1 压高度，宽度反向放大保证铺满纸面
                - 舒展：scale > 1 放高度，宽度同样反向收窄，放大后仍恰好铺满
                两者共用同一条公式 width = 100/scale%，故一套逻辑双向通用。
                节奏档（rs-compact/tight/airy/roomy）挂在这一层，与量尺分身同一位置。
                rs-scale-layer 供导出/打印清除缩放（克隆快照或 window.print 恢复线性布局） */}
            <div
              ref={contentRef}
              className={cn('rs-scale-layer', rhythmClass, tplFade && 'tpl-fade')}
              style={{
                transform: fitActive ? `scale(${contentFit.scale})` : undefined,
                transformOrigin: 'top left',
                width: fitActive ? `${100 / contentFit.scale}%` : undefined,
              }}
            >
              {renderBody()}
            </div>

            {/* 分页指示线：位置来自 planPageBreaks，与 PDF 导出的切点逐像素一致；导出时隐藏。
                线上方是上一页的页尾留白，线下方斜纹带是续页的顶部留白（marginTop），
                让"这一页到底在哪儿断"一眼可读。 */}
            {pager.breaks.map((y, i) => (
              <Fragment key={i}>
                {pager.marginTop > 0 && (
                  <div
                    className="page-head-margin"
                    style={{ top: y, height: pager.marginTop }}
                  />
                )}
                <div
                  className="page-break-line"
                  style={{ top: y }}
                  data-label={`第 ${i + 2} 页`}
                />
              </Fragment>
            ))}
          </div>

          {/* 纸张观感浮层：作为纸张的兄弟节点叠在其上。
              放在 paperRef 之外——导出截取 paperRef、打印克隆纸张，都不会带上它，
              因此「降亮度/暖色」只影响屏幕阅读，导出永远是纯白打印件。
              pointer-events:none 保证预览点击定位不被遮挡 */}
          {paperTone !== 'white' && (
            <div aria-hidden className={cn('paper-tone-overlay', `paper-tone-${paperTone}`)} />
          )}
        </div>
      </div>
    </div>
  )
}
