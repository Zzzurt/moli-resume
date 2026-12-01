/**
 * 原生平台桥接（Android / Capacitor）
 *
 * 为什么要这一层：
 * Web 端导出走 `a.download` + Blob URL，在 Android WebView 里**不生效**
 * （WebView 没有下载管理器接管，点击后毫无反应）。因此原生壳里必须改为：
 * 把字节写进应用文档目录 → 调系统分享面板让用户存到文件/相册/发给别人。
 *
 * 设计原则：
 * - 所有导出调用点保持原签名，本模块内部判断平台，Web 与原生共用一套调用
 * - 插件全部动态 import：Web 构建产物不因这几个包变大一倍，也不影响 PWA
 * - 任何原生路径失败都回落到 Web 的下载实现，保证「功能永不比改造前更差」
 */

/** 是否运行在 Capacitor 原生壳内（Web 端为 false） */
export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  return typeof cap?.isNativePlatform === 'function' && cap.isNativePlatform() === true
}

/** Blob → base64（Capacitor Filesystem 的 writeFile 只接受 base64 或字符串） */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取文件数据失败'))
    reader.onload = () => {
      const result = String(reader.result)
      // dataURL 形如 "data:application/pdf;base64,JVBERi0..."，取逗号后的部分
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.readAsDataURL(blob)
  })
}

/** 去掉文件名里的路径分隔符与非法字符，避免写入失败 */
function safeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'export'
}

export interface SaveResult {
  /** 实际保存方式：native = 已写入磁盘并可分享；web = 浏览器下载 */
  via: 'native' | 'web'
  /** 原生保存后的可读路径（用于提示用户「文件已保存到…」） */
  uri?: string
}

/**
 * 保存文件：原生写盘 + 分享，Web 走浏览器下载。
 *
 * @param blob     文件内容
 * @param filename 建议文件名（含扩展名）
 * @param mime     用于分享面板识别类型（原生层按扩展名判断，这里保留以便 Web 端复用）
 */
export async function saveFile(blob: Blob, filename: string, mime: string): Promise<SaveResult> {
  const name = safeFilename(filename)
  void mime

  if (!isNativeApp()) {
    downloadBlob(blob, name)
    return { via: 'web' }
  }

  try {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ])

    const base64 = await blobToBase64(blob)
    /* Directory.Documents：Android 上是应用专属文档目录（无需存储权限，
       targetSdk 33+ 也无需 MANAGE_EXTERNAL_STORAGE）。用户通过分享面板
       把文件另存到「下载」或直接发出去，这是移动端最自然的导出路径。 */
    const { uri } = await Filesystem.writeFile({
      path: name,
      data: base64,
      directory: Directory.Documents,
      recursive: true,
    })

    // 弹系统分享面板：存到文件 / 发微信 / 发邮件都由系统接管
    try {
      await Share.share({
        title: name,
        url: uri,
        dialogTitle: '导出简历',
      })
    } catch {
      /* 用户取消分享不算失败：文件已经落盘，路径已返回给调用方提示 */
    }

    return { via: 'native', uri }
  } catch (e) {
    // 原生路径任何异常都回落，不让用户拿不到文件
    console.warn('[moli] 原生保存失败，回落到浏览器下载：', e)
    downloadBlob(blob, name)
    return { via: 'web' }
  }
}

/** 文本内容保存（.md / .json 等），原生与 Web 统一入口 */
export async function saveTextFile(
  content: string,
  filename: string,
  mime: string
): Promise<SaveResult> {
  return saveFile(new Blob([content], { type: `${mime};charset=utf-8` }), filename, mime)
}

/** 触发浏览器下载：统一处理「插入 DOM → 点击 → 延迟回收」，跨浏览器更稳 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  // Safari 要求节点在文档中 click 才生效
  document.body.appendChild(a)
  a.click()
  a.remove()
  /* 立即 revoke 会让部分浏览器来不及取数据（下载被取消）：
     延迟回收，给下载留出启动时间 */
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function downloadFile(
  content: string,
  filename: string,
  mime: string
): Promise<SaveResult> {
  return saveTextFile(content, filename, mime)
}

/**
 * 字节 → 文本。
 * 先按 UTF-8 解；出现替换字符说明不是 UTF-8 —— Windows 上的中文 .md 常存成 GBK，
 * 直接按 UTF-8 读会整篇乱码。此时用 GBK 复解，取替换字符更少的一侧。
 */
function decodeBytes(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  const badCount = (s: string) => (s.match(/\uFFFD/g) ?? []).length
  if (badCount(utf8) === 0) return utf8
  try {
    const gbk = new TextDecoder('gbk').decode(bytes)
    return badCount(gbk) < badCount(utf8) ? gbk : utf8
  } catch {
    // 环境不支持 gbk 标签：保持 UTF-8 结果
    return utf8
  }
}

/** 打开文件选择框，读取为文本；用户取消时同样 resolve(null) */
export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    let settled = false
    const done = (v: { name: string; text: string } | null) => {
      if (settled) return
      settled = true
      resolve(v)
    }
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) {
        done(null)
        return
      }
      const reader = new FileReader()
      reader.onload = () => done({ name: file.name, text: decodeBytes(reader.result as ArrayBuffer) })
      reader.onerror = () => done(null)
      reader.readAsArrayBuffer(file)
    }
    /* 取消选择时不会触发 change：不处理会让 await 永久挂起、界面毫无反馈 */
    input.oncancel = () => done(null)
    input.click()
  })
}

/** 安全解析 JSON 文件 */
export function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

/** 从文件名推导简历标题（去扩展名） */
export function titleFromFilename(name: string): string {
  return name.replace(/\.(md|markdown|txt)$/i, '').trim() || '未命名简历'
}

/** 读取图片文件并压缩为 dataURL（最长边不超过 maxDim） */
export function compressImage(file: File, maxDim = 480): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read failed'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('decode failed'))
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('canvas unavailable'))
          return
        }
        // JPEG 不支持透明 → 白底填充
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, w, h)
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}
