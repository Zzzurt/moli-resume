import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { parseDoc, splitSidebarNodes, topNodes } from '@/lib/docUtils'
import { markdownToDoc } from '@/lib/editorSetup'
import { DocBlocks } from '@/components/preview/DocRenderer'
import type { TemplateId } from '@/types'

/** A4 @ 96dpi 宽（与 Preview 一致） */
const A4_W = 794

/**
 * 文档实时缩略卡片：把任意文档按指定模板渲染成 A4 整页等比缩进容器。
 * 复用场景：模板选择面板、列表页简历卡片。
 * - 固定纸宽 + transform scale，容器按 A4 比例裁切"恰好一页"缩略
 * - 不做智能一页密度分级（缩略图只需首屏形态）
 */
export function ResumeThumb({
  template,
  content,
  accentColor,
  emptyHint,
}: {
  template: TemplateId
  /** Tiptap JSON 字符串（空串 = 空白文档，显示占位） */
  content: string
  /** 主题色覆盖（作用到模板 --rs-accent）；空 = 模板默认色 */
  accentColor?: string
  /** 空文档时在纸张中央显示的提示文案 */
  emptyHint?: string
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)

  /* 卡片尺寸由网格决定 → ResizeObserver 实时算缩放比。
     ⚠️ 缩放策略：**以宽度为主，高度不足时裁切**，而不是压缩到整页可见。
     原因：窄屏单列时卡宽约 360px，若强行让 1123px 高的整页塞进 200px 高，
     缩放比只有 0.18，缩略图里的文字小到完全看不清，失去"一眼识别文档"的意义。
     现在改为按宽度缩放（0.45 左右），只露出页面上部，
     观感更接近真实的"文档缩略图"。
     同时留一个下限保护：若卡宽极窄（多列布局），也不至于缩得过头。 */
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const byWidth = el.clientWidth / A4_W
      /* 允许轻微裁切，但不允许缩到看不清：最小 0.3（约 238px 宽的内容） */
      setScale(Math.max(0.3, Math.min(byWidth, 1)))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const doc = useMemo(() => {
    const t = (content ?? '').trim()
    if (!t) return null
    /* 已是 Tiptap JSON：直接解析；旧版 Markdown（未迁移）经转换兜底，保证缩略图有内容 */
    const parsed = parseDoc(t)
    if (parsed) return parsed
    try {
      return markdownToDoc(content) ?? null
    } catch {
      return null
    }
  }, [content])
  const isEmpty = !doc || !doc.content || doc.content.length === 0
  const isSidebar = template === 'modern' || template === 'sleek'
  const split = useMemo(
    () => (isSidebar && doc ? splitSidebarNodes(doc) : null),
    [doc, isSidebar]
  )
  /* 主题色覆盖必须内联在 tpl-* 元素本身（与 Preview 同理） */
  const accentStyle = accentColor ? ({ ['--rs-accent']: accentColor } as CSSProperties) : undefined

  return (
    <div
      ref={boxRef}
      /* ⚠️ 单列（手机）时若按 A4 比例自然撑开，卡宽接近屏宽 → 高度被放大到一屏，
         一张卡就占满整个列表，「3 份文档」只能看到 1 个。
         这里给缩略区一个高度上限：窄屏 200px、宽屏 260px，
         内部仍是 A4 等比缩放，只是裁到顶部一小段作为"文档样貌"。
         object-top 的效果靠 overflow-hidden + 顶部对齐实现。 */
      className="relative h-[200px] w-full overflow-hidden bg-white sm:h-[260px]"
      data-testid="resume-thumb"
    >
      {scale > 0 && (
        /* 顶部对齐的缩放层：富余宽度居中，内容超出容器高度部分被 overflow-hidden 裁掉
           （露出页面上部即可识别文档，不必压缩整页） */
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2"
          style={{ width: A4_W * scale }}
        >
          <div
            className="origin-top-left"
            style={{ width: A4_W, transform: `scale(${scale})` }}
          >
          {isEmpty ? (
            /* 空白文档占位：虚线 A4 轮廓 + 居中提示，让空态可感知 */
            <div
              className={isSidebar ? 'tpl-modern rs-body' : 'tpl-minimal'}
              style={{ width: A4_W, minHeight: 1123 }}
            >
              <div className="flex h-full items-center justify-center" style={{ minHeight: 1123 }}>
                <div className="mx-6 flex w-full flex-1 items-center justify-center rounded border border-dashed border-gray-200 dark:border-gray-700">
                  <span className="pb-1 text-sm text-gray-400 dark:text-gray-500">
                    {emptyHint ?? '空白简历'}
                  </span>
                </div>
              </div>
            </div>
          ) : isSidebar && split ? (
            <div className={`tpl-${template} rs-body`} style={accentStyle}>
              <div className="rs-sidebar">
                <DocBlocks nodes={split.sidebar} startIndex={0} />
              </div>
              <div className="rs-main">
                <DocBlocks nodes={split.main} startIndex={0} />
              </div>
            </div>
          ) : (
            <div className={`tpl-${template}`} style={accentStyle}>
              <DocBlocks nodes={doc ? topNodes(doc) : []} startIndex={0} />
            </div>
          )}
          </div>
        </div>
      )}
      {/* 底部渐隐：44px（桌面）/ 32px（手机），把裁切藏进渐变里，
          不再出现「一行字被卡片底边从中间横切」。 */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white to-transparent sm:h-11"
      />
    </div>
  )
}