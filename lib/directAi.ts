import { DIRECT_AI_PRESETS } from '../../book-club/src/features/ai-direct/providers.ts'
import { normalizeDirectAIBaseURL } from '../../book-club/src/features/ai-direct/settings.ts'
import { directChat, testDirectAIConnection } from '../../book-club/src/features/ai-direct/transport.ts'
import { DirectAIError, type DirectAIConnection, type DirectAIMessage } from '../../book-club/src/features/ai-direct/types.ts'

const providerIds = ['deepseek', 'openai', 'gemini', 'claude', 'qwen', 'siliconflow', 'custom'] as const
export type ProviderId = typeof providerIds[number]
export type DirectProfile = { key: string; endpoint: string; model: string; owner?: string }
export type DirectSettings = { provider: ProviderId; profiles: Record<ProviderId, DirectProfile> }

export const providers = providerIds.map(id => {
  if (id === 'custom') return { id, label: '自定义（OpenAI 兼容）', endpoint: '', model: '' }
  const preset = DIRECT_AI_PRESETS.find(item => item.provider_type === id)!
  return {
    id, label: id === 'qwen' ? '通义千问（阿里云百炼）' : preset.label, endpoint: preset.base_url,
    model: id === 'deepseek' ? 'deepseek-flash' : preset.recommended_models[0]
  }
})

const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

// The original single key was used only with DeepSeek. Never copy it to a
// different service, even when an incomplete or unknown profile is selected.
export function readDirectSettings(saved: unknown): DirectSettings {
  const raw = (saved ?? {}) as Partial<DirectSettings> & { key?: string; model?: string }
  const profiles = {} as DirectSettings['profiles']
  for (const { id, endpoint, model } of providers) {
    const item = raw.profiles?.[id]
    if (item) {
      profiles[id] = {
        key: text(item.key), endpoint: text(item.endpoint), model: text(item.model),
        ...(item.owner ? { owner: item.owner } : {})
      }
    } else if (id === 'deepseek' && !raw.profiles) {
      const legacy = text(raw.model)
      profiles[id] = { key: text(raw.key), endpoint, model: legacy && legacy !== 'deepseek-chat' ? legacy : model }
    } else {
      profiles[id] = { key: '', endpoint, model }
    }
  }
  const provider = providers.find(item => item.id === raw.provider)?.id ?? 'deepseek'
  return { provider, profiles }
}

export function resolveEndpoint(endpoint: string) {
  if (!/^https?:\/\//i.test(endpoint.trim()) || /[\s\\?#]/.test(endpoint.trim())) {
    throw new Error('请输入完整的 API 地址，不能包含空格、查询参数或片段')
  }
  const parsed = new URL(normalizeDirectAIBaseURL(endpoint))
  if (parsed.hostname.includes('*')) throw new Error('请输入具体的 API 主机名')
  if (parsed.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
    throw new Error('请使用 HTTPS 地址，仅本机 localhost 和 127.0.0.1 可使用 HTTP')
  }
  const { origin, hostname, protocol } = parsed
  // A bare official host uses that provider's path. Most private gateways
  // expose /v1, and explicit paths always take precedence.
  const base = parsed.pathname === '/'
    ? providers.find(item => item.endpoint && new URL(item.endpoint).origin === origin)?.endpoint ?? origin + '/v1'
    : parsed.href
  const url = base.endsWith('/chat/completions') ? base : base + '/chat/completions'
  return { url, origin, permission: protocol + '//' + hostname + '/*' }
}

export function resolveDirect(id: ProviderId, profile: DirectProfile) {
  const preset = providers.find(item => item.id === id)
  if (!preset) throw new Error('请选择支持的服务商')
  const apiKey = text(profile.key), model = text(profile.model)
  if (!apiKey) throw new Error('请输入个人 API Key')
  if (/[^\x21-\x7e]/.test(apiKey)) throw new Error('API Key 中有空格或无效字符')
  if (!model || /[\r\n]/.test(model)) throw new Error('请输入模型名称')
  const endpoint = resolveEndpoint(profile.endpoint)
  const connection: DirectAIConnection = {
    id, name: preset.label, provider_type: id, base_url: endpoint.url, api_key: apiKey
  }
  return { ...endpoint, connection, model }
}

export async function testProfile(id: ProviderId, profile: DirectProfile, signal?: AbortSignal) {
  const { connection, model } = resolveDirect(id, profile)
  const result = await testDirectAIConnection(connection, model, { signal })
  return result.latency_ms
}

export async function requestDirect(
  route: ReturnType<typeof resolveDirect>, messages: DirectAIMessage[], signal?: AbortSignal
) {
  try {
    const result = await directChat({ connection: route.connection, model: route.model, messages, signal })
    return result.text.trim()
  } catch (error) {
    if (error instanceof DirectAIError && error.code === 'quota') {
      throw new DirectAIError('quota', error.message, 402)
    }
    throw error
  }
}
