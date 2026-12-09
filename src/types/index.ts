export type TemplateId =
  | 'minimal'
  | 'classic'
  | 'modern'
  | 'tech'
  | 'elegant'
  | 'sleek'
  | 'business'
  | 'pill'

export interface Resume {
  id?: number
  title: string
  /** Tiptap JSON 字符串（块级文档模型）；旧版数据为 Markdown，加载时自动迁移 */
  content: string
  template: TemplateId
  /** 证件照（压缩后的 dataURL，仅存本机） */
  photo?: string
  /** 证件照缩放倍数（相对基础尺寸，拖拽手柄调整） */
  photoScale?: number
  /** 证件照相对默认位置的像素偏移（预览中拖拽移动） */
  photoPos?: { dx: number; dy: number }
  createdAt: number
  updatedAt: number
}

export type ThemeMode = 'light' | 'dark'

/** 手动排版档位：标准 / 紧凑 / 宽松（用户固定偏好；智能一页在其上自动收紧） */
export type LayoutMode = 'standard' | 'compact' | 'loose'

/**
 * 预览纸张观感（仅影响屏幕阅读，导出恒为纯白纸——简历的最终形态是打印件）。
 * white 亮白 / dim 降亮度（深色工作区下长时间看不刺眼）/ warm 暖色纸
 */
export type PaperTone = 'white' | 'dim' | 'warm'

export interface AppSettings {
  theme: ThemeMode
  aiBaseUrl: string
  aiApiKey: string
  aiModel: string
  /** AI 模型多配置档（保存的多套 Base URL / Key / 模型） */
  aiProfiles?: AiProfile[]
  /** 当前启用的 AI 配置档 id */
  activeProfileId?: string
  /**
   * 是否启用模型思考模式（DeepSeek V4 等推理模型专用）。
   *
   * 默认 false：简历润色/精简这类改写任务不需要长思维链，
   * 关掉后响应明显更快、也不为思维链 token 付费。
   * 需要更强推理（如复杂 JD 匹配分析）时可打开。
   */
  aiThinking?: boolean
  /**
   * 思考强度（仅思考模式开启时生效）。
   * low 更快更省；high 是 DeepSeek 默认；max 最强但最慢。
   */
  aiReasoningEffort?: 'low' | 'high' | 'max'
  /** 编辑器/预览 分栏占比（左侧，0-1） */
  splitRatio: number
  /** 智能一页：内容超一页时自动缩放至恰好一页 */
  smartOnePage: boolean
  /** 主题色覆盖（作用到模板的 --rs-accent）；空 = 跟随模板默认 */
  accentColor?: string
  /** 手动排版档位 */
  layout: LayoutMode
  /** 预览纸张观感（仅预览；导出恒为纯白） */
  paperTone?: PaperTone
}

/** AI 模型配置档 */
export interface AiProfile {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  model: string
}

/** 语法检查返回的单条建议 */
export interface GrammarSuggestion {
  original: string
  suggestion: string
  reason: string
}

/** AI 对话响应的统一结构 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export const TEMPLATES: {
  id: TemplateId
  name: string
  description: string
  /** 列表页模板色点 */
  dotClass: string
  /** 头部模板选择器色块（含边框） */
  chipClass: string
}[] = [
  {
    id: 'minimal',
    name: '简约',
    description: '无衬线极简 · 黑白留白',
    dotClass: 'bg-[#0f766e]',
    chipClass: 'border-[#0f766e]/40 bg-[#0f766e]',
  },
  {
    id: 'classic',
    name: '经典',
    description: '衬线排印 · 传统正式',
    dotClass: 'bg-[#7c2d12]',
    chipClass: 'border-[#7c2d12]/40 bg-[#7c2d12]',
  },
  {
    id: 'modern',
    name: '现代',
    description: '深色侧栏 · 双栏布局',
    dotClass: 'bg-[#1e40af]',
    chipClass: 'border-[#1e40af]/40 bg-[#1e40af]',
  },
  {
    id: 'tech',
    name: '标准',
    description: '单栏黑白 · 高密度 · ATS 友好',
    dotClass: 'bg-gray-800',
    chipClass: 'border-gray-800/40 bg-gray-800',
  },
  {
    id: 'elegant',
    name: '雅致',
    description: '翡翠绿强调 · 大节标题 · 层次分明',
    dotClass: 'bg-[#57534e]',
    chipClass: 'border-[#57534e]/40 bg-[#57534e]',
  },
  {
    id: 'sleek',
    name: '清爽',
    description: '浅色双栏 · 天蓝强调 · 明快分区',
    dotClass: 'bg-[#0395de]',
    chipClass: 'border-[#0395de]/40 bg-[#0395de]',
  },
  {
    id: 'business',
    name: '商务',
    description: '蓝色商务风 · 竖条节标题 · 国内主流',
    dotClass: 'bg-[#2d6cdf]',
    chipClass: 'border-[#2d6cdf]/40 bg-[#2d6cdf]',
  },
  {
    id: 'pill',
    name: '胶囊',
    description: '顶部色带 · 居中胶囊标题 · 国内 Markdown 风',
    dotClass: 'bg-[#3b82f6]',
    chipClass: 'border-[#3b82f6]/40 bg-[#3b82f6]',
  },
]

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  /* OpenAI 兼容网关。默认指向 DeepSeek 官方端点与最新主力模型
     （V4.1 Flash，1M 上下文，支持思考模式）。
     旧模型名 deepseek-chat / deepseek-reasoner 已下线，不要再用。
     设置页还提供「快速选择服务商」可一键切到 V4 Pro 或通义千问。 */
  aiBaseUrl: 'https://api.deepseek.com',
  aiApiKey: '',
  aiModel: 'deepseek-flash',
  /* 简历改写任务不需要长思维链：默认关闭思考模式，
     响应更快、不产生思维链 token 费用。需要更强推理可在设置里打开。 */
  aiThinking: false,
  aiReasoningEffort: 'high',
  aiProfiles: [],
  splitRatio: 0.42,
  smartOnePage: true,
  layout: 'standard',
  paperTone: 'white',
}
