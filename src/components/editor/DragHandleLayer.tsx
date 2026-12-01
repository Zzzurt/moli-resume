import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Editor } from '@tiptap/react'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import {
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Type,
  List,
  ListOrdered,
  Quote,
  ArrowUp,
  ArrowDown,
  Trash2,
} from 'lucide-react'
import { cn } from '@/lib/utils'

/** 编辑器顶层块 DOM 列表（过滤 gapcursor 等临时装饰元素） */
export function getBlockEls(editor: Editor): HTMLElement[] {
  const pm = editor.view.dom
  return Array.from(pm.children).filter(
    (el) => !(el as HTMLElement).classList?.contains('ProseMirror-gapcursor')
  ) as HTMLElement[]
}

/** 顶层节点偏移量表（用于删除等整块操作） */
function blockOffsets(editor: Editor): { offset: number; node: PMNode }[] {
  const list: { offset: number; node: PMNode }[] = []
  editor.state.doc.forEach((node, offset) => list.push({ offset, node }))
  return list
}

/**
 * 移动顶层块：把 fromIndex 块移动到"原索引 targetIndex 之前"。
 * 通过整体重建文档内容实现，避免琐碎的偏移量计算。
 */
export function moveBlock(editor: Editor, fromIndex: number, targetIndex: number): void {
  const nodes: PMNode[] = []
  editor.state.doc.forEach((n) => nodes.push(n))
  if (fromIndex < 0 || fromIndex >= nodes.length || fromIndex === targetIndex) return
  const [moved] = nodes.splice(fromIndex, 1)
  const insertAt = Math.max(0, Math.min(targetIndex > fromIndex ? targetIndex - 1 : targetIndex, nodes.length))
  /* 边界情况（首块上移 / 末块下移 / 拖到紧邻自身的位置）算出的落点与原位置相同：
     此时不能派发事务——否则文档内容没变，撤销栈却多出一笔记录，
     用户按 Ctrl+Z 会先"撤销"一次什么都没发生 */
  if (insertAt === fromIndex) return
  nodes.splice(insertAt, 0, moved)
  const tr = editor.state.tr
  tr.replaceWith(0, editor.state.doc.content.size, Fragment.fromArray(nodes))
  editor.view.dispatch(tr)
}

/** 把光标放到第 index 块内（供块类型转换命令使用） */
function focusBlock(editor: Editor, index: number): boolean {
  const els = getBlockEls(editor)
  const el = els[index]
  if (!el) return false
  try {
    const pos = editor.view.posAtDOM(el, 0)
    editor.chain().focus().setTextSelection(pos).run()
    return true
  } catch {
    return false
  }
}

interface DragHandleLayerProps {
  editor: Editor
  containerRef: RefObject<HTMLDivElement | null>
}

/**
 * 块级拖拽手柄层：
 * - hover 编辑块 → 左侧浮现 ⠿ 手柄
 * - 拖拽手柄 → 显示插入指示线，松开完成块移动
 * - 点击手柄 → 弹出块菜单（块类型转换 / 上移 / 下移 / 删除）
 */
export function DragHandleLayer({ editor, containerRef }: DragHandleLayerProps) {
  const [handle, setHandle] = useState<{ index: number; top: number; left: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [dropLine, setDropLine] = useState<{ y: number; left: number; width: number } | null>(null)
  const [menu, setMenu] = useState<{ index: number; x: number; y: number } | null>(null)

  const dragRef = useRef<{ fromIndex: number; startY: number; moved: boolean } | null>(null)
  const dropTargetRef = useRef<number | null>(null)
  /** 拖拽期间挂在 window 上的监听清理器：组件若中途卸载需补一次清理 */
  const dragCleanupRef = useRef<(() => void) | null>(null)

  /* 卸载兜底：拖拽过程中被卸载（切页/换简历）时不清理会留下 window 监听与残留状态 */
  useEffect(
    () => () => {
      dragCleanupRef.current?.()
    },
    []
  )

  /** 根据视口坐标定位所在的顶层块，并把手柄贴到该块左侧 */
  const locateBlockAt = useCallback(
    (clientX: number, clientY: number): boolean => {
      const posInfo = editor.view.posAtCoords({ left: clientX, top: clientY })
      if (!posInfo) return false
      const $pos = editor.state.doc.resolve(posInfo.pos)
      if ($pos.depth < 1) return false
      const index = $pos.index(0)
      const el = getBlockEls(editor)[index]
      if (!el) return false
      const rect = el.getBoundingClientRect()
      setHandle({ index, top: rect.top + rect.height / 2 - 11, left: Math.max(rect.left - 32, 2) })
      return true
    },
    [editor]
  )

  /* 鼠标：手柄跟随指针所在块。
     触屏没有 hover，另行用长按唤出（见下一个 effect）。 */
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const onMove = (e: PointerEvent) => {
      // 触屏不走这条路径：滑动选中文字时手柄跟着跳会很干扰
      if (e.pointerType !== 'mouse') return
      const target = e.target as HTMLElement
      // 悬停在手柄/菜单自身时保持显示
      if (target.closest('.drag-handle') || target.closest('.block-menu')) return
      if (dragRef.current || menu) return
      // 存活范围 = 整个编辑面板（含左侧 gutter）：移向手柄途中不消失
      if (!container.contains(target)) {
        setHandle(null)
        return
      }
      locateBlockAt(e.clientX, e.clientY)
    }

    container.addEventListener('pointermove', onMove)
    return () => container.removeEventListener('pointermove', onMove)
  }, [editor, containerRef, menu, locateBlockAt])

  /* 触屏：长按 500ms 唤出块手柄。
     手机上没有任何 hover 可依赖，长按是移动端「块操作」的通用手势。
     期间若手指移动超过 10px 或抬起，就取消（那是滑动选中或滚动，不是长按）。 */
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let timer: number | undefined
    let origin: { x: number; y: number } | null = null

    const cancel = () => {
      if (timer) window.clearTimeout(timer)
      timer = undefined
      origin = null
    }

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return
      const target = e.target as HTMLElement
      // 手柄自身与浮层内的操作不触发长按
      if (target.closest('.drag-handle') || target.closest('.block-menu')) return
      if (target.closest('.bubble-toolbar')) return
      cancel()
      origin = { x: e.clientX, y: e.clientY }
      timer = window.setTimeout(() => {
        if (origin && locateBlockAt(origin.x, origin.y)) {
          // 轻震一下，让用户知道块操作已就绪（部分机型/权限下静默失败，不影响主流程）
          navigator.vibrate?.(12)
        }
        timer = undefined
      }, 500)
    }

    const onMove = (e: PointerEvent) => {
      if (!origin) return
      if (Math.abs(e.clientX - origin.x) > 10 || Math.abs(e.clientY - origin.y) > 10) cancel()
    }

    container.addEventListener('pointerdown', onDown, { passive: true })
    container.addEventListener('pointermove', onMove, { passive: true })
    container.addEventListener('pointerup', cancel, { passive: true })
    container.addEventListener('pointercancel', cancel, { passive: true })
    return () => {
      cancel()
      container.removeEventListener('pointerdown', onDown)
      container.removeEventListener('pointermove', onMove)
      container.removeEventListener('pointerup', cancel)
      container.removeEventListener('pointercancel', cancel)
    }
  }, [containerRef, locateBlockAt])

  /* 滚动时隐藏手柄（fixed 定位会失真） */
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const onScroll = () => setHandle(null)
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => container.removeEventListener('scroll', onScroll)
  }, [containerRef])

  /* 菜单外点击关闭 */
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.block-menu') && !(e.target as HTMLElement).closest('.drag-handle')) {
        setMenu(null)
      }
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [menu])

  const onHandleDown = (e: React.PointerEvent) => {
    if (!handle) return
    e.preventDefault()
    /* 触屏上 pointerdown 默认会触发滚动/选中，这里接管后必须阻止默认行为 */
    e.stopPropagation()
    /* 捕获非空快照：onUp 是提升的函数声明，TS 无法把外层的 null 检查带进它的闭包 */
    const at = handle
    const fromIndex = at.index
    dragRef.current = { fromIndex, startY: e.clientY, moved: false }
    setDragging(true)

    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      if (Math.abs(ev.clientY - d.startY) > 4) d.moved = true
      if (!d.moved) return
      const els = getBlockEls(editor)
      if (els.length === 0) return
      let target = els.length
      for (let i = 0; i < els.length; i++) {
        const r = els[i].getBoundingClientRect()
        if (ev.clientY < r.top + r.height / 2) {
          target = i
          break
        }
      }
      dropTargetRef.current = target
      const container = containerRef.current
      if (container) {
        const y =
          target < els.length
            ? els[target].getBoundingClientRect().top - 2
            : els[els.length - 1].getBoundingClientRect().bottom + 2
        setDropLine({ y, left: container.getBoundingClientRect().left + 10, width: container.clientWidth - 20 })
      }
    }

    /* detach / onUp 用函数声明（提升），避免互相引用时的声明顺序问题 */
    function detach() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      dragCleanupRef.current = null
    }

    function onUp() {
      detach()
      const d = dragRef.current
      dragRef.current = null
      setDragging(false)
      setDropLine(null)
      if (!d) return
      if (d.moved) {
        const target = dropTargetRef.current
        if (target !== null) moveBlock(editor, d.fromIndex, target)
      } else {
        // 点击 → 打开块菜单
        setMenu({ index: d.fromIndex, x: at.left, y: at.top })
      }
    }

    dragCleanupRef.current = () => {
      detach()
      dragRef.current = null
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  /* ---------- 块菜单操作 ---------- */
  const convert = (index: number, run: (editor: Editor) => void) => {
    setMenu(null)
    if (focusBlock(editor, index)) run(editor)
  }
  const moveUp = (index: number) => {
    setMenu(null)
    moveBlock(editor, index, index - 1)
  }
  const moveDown = (index: number) => {
    setMenu(null)
    moveBlock(editor, index, index + 2)
  }
  const removeBlock = (index: number) => {
    setMenu(null)
    const info = blockOffsets(editor)[index]
    if (!info) return
    editor.chain().focus().deleteRange({ from: info.offset, to: info.offset + info.node.nodeSize }).run()
  }

  const currentType = menu ? blockOffsets(editor)[menu.index]?.node.type.name : ''

  return (
    <>
      {handle && !dragging && !menu && (
        <button
          className="drag-handle"
          title="拖拽移动 · 点击打开块菜单"
          aria-label="块操作：拖拽移动或点击打开菜单"
          style={{ left: handle.left, top: handle.top }}
          onPointerDown={onHandleDown}
        >
          <GripVertical className="size-3.5" />
        </button>
      )}

      {dropLine && <div className="drop-line" style={{ left: dropLine.left, top: dropLine.y, width: dropLine.width }} />}

      {menu && (
        <div className="block-menu" style={{ left: menu.x, top: menu.y - 6 }}>
          <div className="bm-title">转为（当前：{typeLabel(currentType)}）</div>
          <button onClick={() => convert(menu.index, (e) => e.chain().setNode('heading', { level: 1 }).run())}>
            <Heading1 className="size-4" /> 标题一
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().setNode('heading', { level: 2 }).run())}>
            <Heading2 className="size-4" /> 标题二
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().setNode('heading', { level: 3 }).run())}>
            <Heading3 className="size-4" /> 标题三
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().setNode('heading', { level: 4 }).run())}>
            <Heading4 className="size-4" /> 标题四
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().setNode('heading', { level: 5 }).run())}>
            <Heading5 className="size-4" /> 标题五
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().setNode('heading', { level: 6 }).run())}>
            <Heading6 className="size-4" /> 标题六
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().setParagraph().run())}>
            <Type className="size-4" /> 正文
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().toggleBulletList().run())}>
            <List className="size-4" /> 无序列表
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().toggleOrderedList().run())}>
            <ListOrdered className="size-4" /> 有序列表
          </button>
          <button onClick={() => convert(menu.index, (e) => e.chain().toggleBlockquote().run())}>
            <Quote className="size-4" /> 引用
          </button>
          <div className="bm-sep" />
          <button onClick={() => moveUp(menu.index)}>
            <ArrowUp className="size-4" /> 上移一块
          </button>
          <button onClick={() => moveDown(menu.index)}>
            <ArrowDown className="size-4" /> 下移一块
          </button>
          <button className={cn('danger')} onClick={() => removeBlock(menu.index)}>
            <Trash2 className="size-4" /> 删除此块
          </button>
        </div>
      )}
    </>
  )
}

function typeLabel(type: string): string {
  const map: Record<string, string> = {
    heading: '标题',
    paragraph: '正文',
    bulletList: '无序列表',
    orderedList: '有序列表',
    blockquote: '引用',
    horizontalRule: '分割线',
    table: '表格',
    image: '图片',
    codeBlock: '代码块',
  }
  return map[type] ?? type
}
