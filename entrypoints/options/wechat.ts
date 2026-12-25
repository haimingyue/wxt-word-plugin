import { browser } from 'wxt/browser'
import type { Browser } from 'wxt/browser'
import { production, development, request } from '../../lib/bookClub'
import { readSettings } from './options'

type Proof = { attempt_id: string; proof: string }
type Start = Proof & { authorization_url: string; expires_in: number }
type Login = { access_token: string; expires_in: number; user: { id: string } }

const unavailable = '微信授权窗口加载失败，请重新扫码'
const expired = '微信授权已过期，请重新扫码'
const cancelled = '已取消微信登录'

// Runs in Chrome's isolated world, only in the top frame of our own popup.
// The browser handles the HttpOnly cookie. Nothing is read from the site's
// login session, written to its storage, or passed through page messages.
async function postInPopup(expected: string, base: string, proof: Proof | null) {
  if (location.href !== expected || location.origin !== new URL(base).origin || window !== window.top) {
    return { error: '授权页面已变更，请重新扫码' }
  }
  const status = document.createElement('div')
  status.textContent = proof ? '正在确认微信登录…' : '正在打开微信扫码…'
  status.setAttribute('role', 'status')
  status.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;background:#faf9f6;color:#64381f;font:16px system-ui'
  if (document.documentElement) document.documentElement.append(status)
  else document.addEventListener('DOMContentLoaded', () => document.documentElement.append(status), { once: true })
  try {
    const res = await fetch(base + '/auth/wechat/' + (proof ? 'complete' : 'start'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify(proof ? { ...proof, action: 'login' } : { intent: 'login' })
    })
    const data = await res.json()
    if (!res.ok) return { error: typeof data?.detail === 'string' ? data.detail : '微信登录暂不可用' }
    return { data }
  } catch {
    return { error: '无法连接 Book Club，请重试' }
  }
}

async function popupRequest<T>(tabId: number, expected: string, base: string, proof: Proof | null = null): Promise<T> {
  const [injected] = await browser.scripting.executeScript({
    target: { tabId, frameIds: [0] }, world: 'ISOLATED', injectImmediately: true, func: postInPopup,
    args: [expected, base, proof] as [string, string, Proof | null],
  }).catch(() => [])
  const result = injected?.result
  if (injected?.frameId !== 0 || !result?.data) throw new Error(result?.error || unavailable)
  return result.data
}

function authorizationUrl(start: Start, base: string) {
  const url = new URL(start.authorization_url, base)
  const query = url.searchParams
  if (url.origin !== 'https://open.weixin.qq.com' || url.pathname !== '/connect/qrconnect' ||
      url.username || url.password || query.get('redirect_uri') !== base + '/auth/wechat/callback' ||
      query.get('response_type') !== 'code' || query.get('scope') !== 'snsapi_login' ||
      ['appid', 'state', 'response_type', 'scope', 'redirect_uri'].some(key => !query.get(key) || query.getAll(key).length !== 1) ||
      !/^[a-f0-9]{48}$/.test(start.attempt_id) ||
      !/^[A-Za-z0-9_-]{43}$/.test(start.proof) || !Number.isFinite(start.expires_in) || start.expires_in <= 0) {
    throw new Error('微信授权信息无效，请检查登录服务')
  }
  return url.href
}

// Ignore the provider's private navigations. Only the initiating tab and
// the fixed Book Club return URL can advance this attempt.
function waitForPage(tabId: number, expected: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const origin = new URL(expected).origin
    function finish(error?: Error) {
      browser.tabs.onUpdated.removeListener(updated)
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve()
    }
    function abort() { finish(signal.reason) }
    function updated(id: number, _: unknown, tab: Browser.tabs.Tab) {
      if (id !== tabId || !tab.url) return
      if (tab.url === expected) finish()
      else if (tab.url.startsWith(origin + '/login')) finish(new Error('微信授权未完成或与本次扫码不匹配，请重试'))
    }
    browser.tabs.onUpdated.addListener(updated)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    else void browser.tabs.get(tabId).then(tab => updated(tabId, null, tab), () => finish(new Error(cancelled)))
  })
}

export async function loginWithWechat(base: string, cancel: AbortSignal, onScan: () => void) {
  if (base !== production && base !== development) throw new Error('登录服务无效')
  // Start at the site's public capability endpoint in a dedicated first-party
  // window, without opening a second website login or touching an existing tab.
  const initial = base + '/auth/wechat/config#book-club-extension'
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, cancel])
  const popup = await browser.windows.create({ url: initial, type: 'popup', width: 500, height: 620, focused: true })
  const tabId = popup?.tabs?.[0]?.id
  if (tabId === undefined) {
    if (popup?.id !== undefined) await browser.windows.remove(popup.id).catch(() => {})
    throw new Error(unavailable)
  }
  const removed = (id: number) => {
    if (id === tabId) controller.abort(new Error(cancelled))
  }
  const changed = (changes: Record<string, unknown>, area: string) => {
    if (area === 'local' && ('clubSession' in changes || 'clubSettings' in changes)) {
      controller.abort(new Error('账号或服务已切换，请重新扫码'))
    }
  }
  const close = () => { void browser.tabs.remove(tabId).catch(() => {}) }
  const timeout = () => controller.abort(new Error(expired))
  let timer = window.setTimeout(timeout, 25000)
  browser.tabs.onRemoved.addListener(removed)
  browser.storage.onChanged.addListener(changed)
  signal.addEventListener('abort', close, { once: true })
  try {
    await waitForPage(tabId, initial, signal)
    signal.throwIfAborted()
    const start = await popupRequest<Start>(tabId, initial, base)
    signal.throwIfAborted()
    const url = authorizationUrl(start, base)
    const ttl = Math.min(300, start.expires_in) * 1000
    const deadline = Date.now() + ttl
    window.clearTimeout(timer)
    timer = window.setTimeout(timeout, ttl)
    await browser.tabs.update(tabId, { url })
    signal.throwIfAborted()
    onScan()
    const callback = new URL('/login/wechat?attempt=' + start.attempt_id, base).href
    await waitForPage(tabId, callback, signal)
    signal.throwIfAborted()
    if (Date.now() >= deadline) throw new Error(expired)
    const login = await popupRequest<Login>(tabId, callback, base, {
      attempt_id: start.attempt_id, proof: start.proof
    })
    if (typeof login.access_token !== 'string' || !login.access_token || !login.user?.id ||
        !Number.isFinite(login.expires_in) || login.expires_in <= 0) throw new Error('微信登录响应异常')
    const user = await request(base, '/auth/me', undefined, { token: login.access_token, timeout: 6000, signal })
    if (user.id !== login.user.id) throw new Error('微信登录账号不匹配')
    if (((await readSettings()).base || production) !== base) throw new Error('服务已切换，请重试')
    signal.throwIfAborted()
    if (Date.now() >= deadline) throw new Error(expired)
    browser.storage.onChanged.removeListener(changed)
    const username = user.name || user.email || '微信用户'
    await browser.storage.local.set({ clubSession: {
      base, token: login.access_token, expires: Date.now() + login.expires_in * 1000, username
    } })
    return username
  } catch (err) {
    if (signal.aborted) throw signal.reason
    throw err
  } finally {
    window.clearTimeout(timer)
    browser.tabs.onRemoved.removeListener(removed)
    browser.storage.onChanged.removeListener(changed)
    signal.removeEventListener('abort', close)
    close()
  }
}
