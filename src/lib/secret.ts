/**
 * 本地敏感字段加密（API Key）
 *
 * ===== 威胁模型（先说清楚它防什么、不防什么） =====
 * 防：
 *  - 数据库文件被明文读取（备份导出、开发者工具里翻 IndexedDB、
 *    其他 App 通过 WebView 数据目录间接读取）
 *  - 用户误把备份 JSON 分享出去时，Key 不以明文形式泄露
 *
 * 不防：
 *  - 有 root 权限的攻击者（密钥也在同一台设备的同一份存储里，可一并取出）
 *  - 恶意脚本在本应用同源下执行（它能直接调用解密函数）
 *
 * 换句话说：这是**降低泄露面**，不是密码学意义上的安全存储。
 * 真要更强，得用 Android Keystore（硬件支持），那需要原生插件。
 * 这里用 WebCrypto 做到"零依赖、跨平台可用、密钥不落盘为明文"。
 *
 * ===== 实现 =====
 * - 设备密钥：首次运行时随机生成 32 字节，存 IndexedDB 的 settings 表
 *   （键名 `__deviceKey`）。它不是"秘密"，但让密文无法被离线批量解开，
 *   因为攻击者必须先拿到同一条记录。
 * - 加密：AES-GCM 256，随机 12 字节 IV，输出 base64(iv + ciphertext)
 * - 前缀 `enc:v1:` 用于区分是否已加密，便于兼容旧的明文数据。
 */

const PREFIX = 'enc:v1:'

/** 由原始字节导入 AES-GCM 密钥 */
async function importKey(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** 获取（必要时创建）设备密钥。由 db 层提供读写，避免循环依赖 */
export async function encryptSecret(
  plain: string,
  getDeviceKey: () => Promise<string | null>,
  setDeviceKey: (v: string) => Promise<void>
): Promise<string> {
  if (!plain) return ''
  // 已加密则原样返回，避免重复加密
  if (plain.startsWith(PREFIX)) return plain
  if (typeof crypto?.subtle === 'undefined') return plain // 环境不支持则退化为明文

  try {
    let keyB64 = await getDeviceKey()
    if (!keyB64) {
      const fresh = crypto.getRandomValues(new Uint8Array(32))
      keyB64 = toBase64(fresh)
      await setDeviceKey(keyB64)
    }
    const key = await importKey(fromBase64(keyB64))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = new TextEncoder().encode(plain)
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data)
    const packed = new Uint8Array(iv.length + cipher.byteLength)
    packed.set(iv, 0)
    packed.set(new Uint8Array(cipher), iv.length)
    return PREFIX + toBase64(packed)
  } catch {
    /* 加密失败不应阻塞用户：退化为明文，功能优先 */
    return plain
  }
}

/** 解密；非加密格式（旧数据/明文）原样返回 */
export async function decryptSecret(
  stored: string,
  getDeviceKey: () => Promise<string | null>
): Promise<string> {
  if (!stored) return ''
  if (!stored.startsWith(PREFIX)) return stored
  if (typeof crypto?.subtle === 'undefined') return ''

  try {
    const keyB64 = await getDeviceKey()
    if (!keyB64) return ''
    const key = await importKey(fromBase64(keyB64))
    const packed = fromBase64(stored.slice(PREFIX.length))
    const iv = packed.slice(0, 12)
    const cipher = packed.slice(12)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher)
    return new TextDecoder().decode(plain)
  } catch {
    /* 密钥丢失或数据损坏：返回空串，让用户重新填 Key（比崩掉好） */
    return ''
  }
}

/** 判断某值是否已加密 */
export function isEncrypted(v: string): boolean {
  return typeof v === 'string' && v.startsWith(PREFIX)
}
