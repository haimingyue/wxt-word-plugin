import { validateSubtitleBatch, validateSubtitleResult, type SubtitleTranslationBatch } from '../../book-club/src/features/ai-direct/subtitles.ts'
import { cleanChineseMeaning } from '../../book-club/src/components/reader/chineseMeaningParser.ts'

export const production = 'https://books-club.cn/api'
export const development = 'http://127.0.0.1:8000'
export const server = (value: unknown) => value === development ? development : production
export const membershipRequired = '配置和使用个人 Key 需要有效的 VIP 或 SVIP。'

export class ClubError extends Error {
  status: number
  retryMs: number
  constructor(message: string, status = 0, retryMs = 0) {
    super(message)
    this.status = status
    this.retryMs = retryMs
  }
}

// Only a fresh authenticated profile can grant access. A balance, a future
// subscription or the presence of a saved provider key is not a membership.
export function personalKeyAccess(user: {
  id?: string
  membership?: { active?: boolean; tier?: string; expires_at?: string | null }
}, sessionExpires: number) {
  const membership = user.membership
  const expires = membership?.expires_at == null
    ? sessionExpires : Math.min(sessionExpires, Date.parse(membership.expires_at))
  if (!user.id || membership?.active !== true || !['vip', 'svip'].includes(membership.tier ?? '') ||
      !Number.isFinite(expires) || expires <= Date.now()) {
    throw new ClubError(membershipRequired, 403)
  }
  return { userId: user.id, expires }
}

type Options = { token?: string; signal?: AbortSignal; timeout?: number }
export async function request(base: string, path: string, body?: unknown, options: Options = {}) {
  const timeout = AbortSignal.timeout(options.timeout ?? 25000)
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token) headers.Authorization = 'Bearer ' + options.token
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch(server(base) + path, {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: JSON.stringify(body), credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
    })
  } catch {
    if (options.signal?.aborted) throw options.signal.reason
    throw new ClubError(timeout.aborted ? 'Book Club 请求超时' : '无法连接 Book Club，请检查网络和服务地址')
  }
  const data = await response.json().catch(() => null)
  signal.throwIfAborted()
  if (!response.ok) {
    const login = path === '/auth/login'
    const messages: Record<number, string> = {
      401: login ? '邮箱或密码错误' : '登录已失效，请在插件设置里重新登录',
      402: 'AI 额度不足，请查看 Book Club 账户额度',
      403: login ? '验证码错误或已过期，请重试'
        : data?.detail?.code === 'membership_required' ? membershipRequired : '当前账号没有使用权限',
      422: login ? '请检查邮箱、密码和验证码' : '请求参数无效，请缩短选中的内容后重试',
      429: '服务繁忙，稍后自动重试',
      502: '翻译结果不完整', 503: 'AI 服务暂不可用', 504: 'AI 请求超时',
    }
    const retry = response.headers.get('Retry-After') || ''
    const retryMs = Number.isFinite(+retry) ? +retry * 1000 : Date.parse(retry) - Date.now()
    const message = path.startsWith('/auth/sms/')
      ? (typeof data?.detail === 'string' && data.detail) || '短信验证暂不可用，请稍后重试'
      : messages[response.status] || 'Book Club 请求失败（' + response.status + '）'
    throw new ClubError(message,
      response.status, Math.max(0, retryMs || 0))
  }
  if (!data || typeof data !== 'object') throw new ClubError('Book Club 响应格式异常', 502)
  return data
}

export function contextPayload(input: { word: string; sentence: string; targetStart?: number; dictionary?: string; precise?: boolean }) {
  const { word, sentence, targetStart } = input
  const dictionary = (input.dictionary || '').replace(/\\n/g, '\n')
  const meanings = dictionary.split(/[\n,，;；、/]/g).map(cleanChineseMeaning).filter(text => /[\u4e00-\u9fff]/.test(text))
  return {
    word, sentence, dictionary_meanings: [...new Set(meanings)].slice(0, 64),
    target_start: targetStart, mode: input.precise ? 'precise' : 'fast', refresh: !!input.precise,
  }
}

export async function translateCues(batch: SubtitleTranslationBatch, submit: (value: SubtitleTranslationBatch) => Promise<unknown>) {
  validateSubtitleBatch(batch)
  const result = await submit(batch)
  return validateSubtitleResult(result, batch.items)
}
