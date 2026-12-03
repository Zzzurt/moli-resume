import { useRef } from 'react'
import { Camera, RefreshCw, Trash2, Move, Maximize2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { compressImage } from '@/lib/fileIO'

interface PhotoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  photo?: string
  scale: number
  pos: { dx: number; dy: number }
  onChange: (photo: string | undefined) => void
  onChangeScale: (scale: number) => void
  onChangePos: (pos: { dx: number; dy: number }) => void
}

const MIN_SCALE = 0.5
const MAX_SCALE = 3

/**
 * 证件照设置弹窗。
 *
 * 为什么需要它：
 * 照片原本只能在「预览」标签的纸张上点选/拖拽/缩放。窄屏（手机）默认停在
 * 「编辑」标签，找不到任何照片入口——用户会认为功能缺失。
 * 这个弹窗把「上传 / 更换 / 移除 / 大小 / 位置」集中成不依赖预览的入口，
 * 编辑态下也能完成全部照片操作。
 */
export function PhotoDialog({
  open,
  onOpenChange,
  photo,
  scale,
  pos,
  onChange,
  onChangeScale,
  onChangePos,
}: PhotoDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('请选择图片文件')
      return
    }
    try {
      const dataUrl = await compressImage(file, 480)
      onChange(dataUrl)
      toast.success('证件照已更新')
    } catch {
      toast.error('图片处理失败，请换一张试试')
    }
  }

  /** 缩放按 10% 步进，越界处禁用按钮（避免连点把照片拉飞） */
  const stepScale = (delta: number) => {
    const next = Math.round((scale + delta) * 10) / 10
    onChangeScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, next)))
  }

  /** 位置按 10px 步进，限制在合理范围内（约半张纸的偏移量） */
  const stepPos = (dx: number, dy: number) => {
    const clamp = (v: number) => Math.max(-200, Math.min(200, v))
    onChangePos({ dx: clamp(pos.dx + dx), dy: clamp(pos.dy + dy) })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm" data-testid="photo-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Camera className="size-4 text-primary" /> 证件照
          </DialogTitle>
          <DialogDescription>
            照片仅保存在本机，不会上传到任何服务器。添加后可在预览里直接拖拽移动。
          </DialogDescription>
        </DialogHeader>

        {/* 预览缩略图 */}
        <div className="flex items-start gap-3">
          <div className="shrink-0">
            {photo ? (
              <img
                src={photo}
                alt="证件照预览"
                className="size-24 rounded-md border object-cover"
                draggable={false}
              />
            ) : (
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex size-24 flex-col items-center justify-center gap-1 rounded-md border border-dashed text-muted-foreground transition-colors hover:border-primary hover:text-primary"
              >
                <Camera className="size-5" />
                <span className="text-[11px]">添加</span>
              </button>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 justify-start gap-1.5 text-xs"
              onClick={() => inputRef.current?.click()}
            >
              {photo ? <RefreshCw className="size-3.5" /> : <Camera className="size-3.5" />}
              {photo ? '更换照片' : '选择照片'}
            </Button>
            {photo && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 justify-start gap-1.5 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => {
                  onChange(undefined)
                  toast.success('证件照已移除')
                }}
              >
                <Trash2 className="size-3.5" /> 移除照片
              </Button>
            )}
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              建议用白底或浅色背景的竖版证件照。
            </p>
          </div>
        </div>

        {/* 大小与位置：仅在有照片时可调 */}
        {photo && (
          <>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <Maximize2 className="size-3.5" /> 大小
                </span>
                <span className="font-mono text-muted-foreground">{scale.toFixed(1)}×</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 flex-1 text-xs"
                  disabled={scale <= MIN_SCALE}
                  onClick={() => stepScale(-0.1)}
                >
                  缩小
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 flex-1 text-xs"
                  disabled={scale >= MAX_SCALE}
                  onClick={() => stepScale(0.1)}
                >
                  放大
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 px-2 text-xs text-muted-foreground"
                  onClick={() => onChangeScale(1)}
                >
                  重置
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <Move className="size-3.5" /> 位置
                </span>
                <span className="font-mono text-muted-foreground">
                  {Math.round(pos.dx)}, {Math.round(pos.dy)}
                </span>
              </div>
              {/* 方向键式布局：手机上比拖拽更精准 */}
              <div className="grid grid-cols-3 gap-1.5">
                <span />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  aria-label="上移"
                  onClick={() => stepPos(0, -10)}
                >
                  ↑
                </Button>
                <span />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  aria-label="左移"
                  onClick={() => stepPos(-10, 0)}
                >
                  ←
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 px-1 text-[11px] text-muted-foreground"
                  onClick={() => onChangePos({ dx: 0, dy: 0 })}
                >
                  居中
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  aria-label="右移"
                  onClick={() => stepPos(10, 0)}
                >
                  →
                </Button>
                <span />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  aria-label="下移"
                  onClick={() => stepPos(0, 10)}
                >
                  ↓
                </Button>
                <span />
              </div>
            </div>
          </>
        )}

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void handleFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
