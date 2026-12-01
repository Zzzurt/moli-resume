/**
 * AI 服务商预设（OpenAI 兼容端点）
 *
 * 用途：设置页「快速选择」——点一下就把 Base URL + 模型填好，用户只需再填 API Key。
 * 手动填写的字段仍优先保留，预设只是帮他少打几个字，不覆盖已输入的内容。
 *
 * 数据来源（2026-11 核对）：
 * - DeepSeek 官方「模型 & 价格」：模型名 deepseek-flash / deepseek-v4-pro，
 *   OpenAI 格式 Base URL 为 https://api.deepseek.com
 *   旧名 deepseek-chat / deepseek-reasoner 已下线（请求会被路由到 V4.1 Flash）
 * - 通义千问 DashScope 兼容端点沿用项目原有默认值
 */
export interface AiPreset {
  id: string
  /** 显示名（附模型版本，便于用户知道当前是哪个档） */
  name: string
  /** 一句话说明，帮助选择 */
  note: string
  baseUrl: string
  model: string
  /** 是否为该服务商的推荐/最新模型 */
  recommended?: boolean
}

export const AI_PRESETS: AiPreset[] = [
  {
    id: 'deepseek-flash',
    name: 'DeepSeek · V4.1 Flash',
    note: '最新主力模型，1M 上下文，支持思考模式，性价比高',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    recommended: true,
  },
  {
    id: 'deepseek-pro',
    name: 'DeepSeek · V4 Pro',
    note: '更强推理与写作质量，价格约为 Flash 的 3~4 倍',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-pro',
  },
  {
    id: 'dashscope-qwen',
    name: '通义千问 · qwen-plus',
    note: '阿里百炼兼容端点，国内直连稳定',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
  },
]
