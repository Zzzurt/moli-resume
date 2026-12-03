import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

const Dialog = DialogPrimitive.Root
const DialogTrigger = DialogPrimitive.Trigger
const DialogPortal = DialogPrimitive.Portal
const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        /* ===== 安全区适配（Android edge-to-edge 必改）=====
           原实现：top-[50%] + translate-y-[-50%]，相对**整个视口**居中。
           edge-to-edge 下该视口包含状态栏区域，于是较高的弹窗会向上溢出
           到状态栏里——设置页、模板选择、历史版本、JD 匹配都会「顶到」
           系统图标下面，顶部按钮点不到。

           ===== 为什么改成「贴底面板」（用户反馈的横条的正解）=====
           居中版本在弹窗下方**必然留出一条 24~56px 的缝**：弹窗高度受
           safe-area 限制，不可能占满整屏。而遮罩层是全屏的深色
           （bg-black/60），那条缝里露出的就是遮罩——表现为「页面最下面
           一条灰色横条」：贯通整屏、纯色、不可拖动，**且只有弹窗页才有**
           （列表页没有遮罩，所以没有这条）。实测：safe-bottom=24 时缝隙
           32px、=16 时 24px、=48 时 56px，与截图完全吻合。

           手机的正确形态是 bottom sheet：面板从屏幕底部弹出、底边严丝合缝
           贴住屏幕边，内容自己按 --safe-bottom 让开手势条，于是弹窗与屏幕
           之间不再有缝，那条横条从根上消失。桌面端仍是居中对话框。

           定位不再用 left-50%/translate-x：改用 left-0 right-0 + mx-auto，
           避免小数视口宽度（如 411.43px）下 transform 偏离半个像素造成溢出。 */
        'fixed left-0 right-0 z-50 mx-auto grid w-full max-w-lg gap-4 border bg-background shadow-lg duration-200',
        /* 窄屏：贴底面板
           ⚠️ 不要用 max-sm:p-5：`padding` 简写会把下面那条 padding-bottom
           一起重置（同层叠里后者被覆盖），导致底部的安全区留白失效。
           所以这里的四向内边距全部逐条写，底部那条留给下一行单独处理。 */
        'max-sm:bottom-0 max-sm:top-auto max-sm:rounded-t-2xl max-sm:border-b-0',
        'max-sm:px-5 max-sm:pt-5',
        /* 贴底时底部留出手势条/导航栏高度，最后一行内容不被压住。
           ⚠️ 用 --safe-inset-bottom（原生直接注入的原始值），不要用 --safe-bottom：
           后者在 html.is-native 下是 clamp(16px, var(--safe-inset-bottom), 200px)
           这条变量链，实测经过 clamp 后可能退化成下限，导致底部留白偏小。 */
        'max-sm:pb-[calc(1.25rem_+_var(--safe-inset-bottom,0px))]',
        /* 高度上限：贴底面板只需让开状态栏（底部已贴屏幕边，不能再减 safe-bottom） */
        'max-sm:max-h-[calc(var(--app-height)_-_var(--safe-top)_-_12px)]',
        /* 桌面：居中对话框 */
        'sm:top-[calc(50%_+_var(--safe-top)_/_2_-_var(--safe-bottom)_/_2)] sm:bottom-auto sm:translate-y-[-50%]',
        'sm:max-h-[calc(var(--app-height)_-_var(--safe-top)_-_var(--safe-bottom)_-_16px)]',
        'sm:rounded-lg sm:border-b sm:p-6',
        /* ⚠️ overflow-x-hidden 不能省：只写 overflow-y-auto 时，CSS 规范会把
           overflow-x 的 computed 值提升成 auto；而 .scrollbar-thin 是**经典式**
           滚动条（真实占位 8px），任何 1px 横向溢出都会在底部画出横条。
           锁死横向后纵向滚动完全不受影响。 */
        'overflow-y-auto overflow-x-hidden scrollbar-thin',
        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
        className
      )}
      {...props}
    >
      {children}
      <DialogPrimitive.Close className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none">
        <X className="h-4 w-4" />
        <span className="sr-only">关闭</span>
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPortal>
))
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col space-y-1.5 text-center sm:text-left', className)} {...props} />
)
DialogHeader.displayName = 'DialogHeader'

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2', className)}
    {...props}
  />
)
DialogFooter.displayName = 'DialogFooter'

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('text-lg font-semibold leading-none tracking-tight', className)}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-muted-foreground', className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
