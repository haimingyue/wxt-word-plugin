<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { browser } from 'wxt/browser'
import { ClubError, development, production, request } from '../../lib/bookClub'
import { readSettings, errorText, message } from './options'
import { loginWithWechat } from './wechat'
import wechatIcon from '../../../book-club/src/assets/community/wechat-logo.png'

type Auth = { loggedIn: boolean; username: string; base: string }
type Challenge = { attemptId: string; expiresIn: number; resendAfter: number }
type Captcha = { captcha_id: string; image: string }
const props = defineProps<{ base: string; saving: boolean; active: boolean }>()
const emit = defineEmits<{ server: [base: string]; translation: []; personal: [] }>()
const user = ref(''), busy = ref('init'), error = ref('')
type Method = 'wechat' | 'sms' | 'email'
const method = ref<Method>('wechat')
const wechatAvailable = ref<boolean>()
const scanning = ref(false)
const waiting = computed(() => busy.value === 'wechat')
let flow: AbortController | undefined
const smsAvailable = ref<boolean>(), checking = ref(false)
const phone = ref(''), code = ref(''), codeField = ref<HTMLInputElement>()
const number = computed(() => phone.value.trim().replace(/[\s-]/g, '').replace(/^\+86/, ''))
const validPhone = computed(() => /^1[3-9]\d{9}$/.test(number.value))
const phoneTouched = ref(false)
const invalidPhone = computed(() => phoneTouched.value && !!number.value && !validPhone.value)
const attempt = ref(''), expires = ref(0), resend = ref(0), now = ref(Date.now())
const remaining = computed(() => Math.max(0, Math.ceil((resend.value - now.value) / 1000)))
const expired = computed(() => !!attempt.value && now.value >= expires.value)
const unbound = ref(false)
const email = ref(''), password = ref(''), captchaCode = ref('')
const captcha = ref<Captcha>(), refreshing = ref(false), captchaError = ref('')
const canSend = computed(() => smsAvailable.value && validPhone.value && !remaining.value && !busy.value)
const canLogin = computed(() => method.value === 'sms'
  ? !!attempt.value && !expired.value && /^\d{6}$/.test(code.value)
  : !!(email.value.trim() && password.value && captcha.value && captchaCode.value.trim()))
const tick = window.setInterval(() => { now.value = Date.now() }, 1000)
window.addEventListener('pagehide', cancelWechat)
watch(() => props.active, active => { if (!active) cancelWechat() })
onBeforeUnmount(() => {
  cancelWechat()
  window.removeEventListener('pagehide', cancelWechat)
  clearInterval(tick)
})

async function discoverWechat() {
  try {
    const config = await request(props.base, '/auth/wechat/config', undefined, { timeout: 5000 })
    wechatAvailable.value = config.enabled === true
  } catch { wechatAvailable.value = false }
  if (!wechatAvailable.value && method.value === 'wechat' && !busy.value) selectMethod('sms')
}

function cancelWechat() {
  if (!flow) return
  flow.abort(new Error('已取消微信登录'))
  flow = undefined
  busy.value = ''
}

async function openWechat() {
  if (busy.value) return
  const current = new AbortController()
  flow = current
  busy.value = 'wechat'
  scanning.value = false
  error.value = ''
  try {
    if (wechatAvailable.value !== true) await discoverWechat()
    if (flow !== current) return
    if (!wechatAvailable.value) throw new Error('微信登录暂不可用，请改用手机号或邮箱登录')
    const name = await loginWithWechat(props.base, current.signal, () => { scanning.value = true })
    if (flow !== current) return
    user.value = name
    resetCredentials()
  } catch (err) {
    if (flow === current) error.value = errorText(err)
  } finally {
    if (flow === current) {
      flow = undefined
      busy.value = ''
    }
  }
}

watch(number, clearChallenge)
function clearChallenge() {
  code.value = attempt.value = error.value = ''
  unbound.value = false
}

function selectMethod(next: Method) {
  if (waiting.value && next === 'wechat') return
  cancelWechat()
  if (busy.value) return
  method.value = next
  error.value = ''
  if (next === 'email' && !captcha.value) void refreshCaptcha()
  if (next === 'sms' && !smsAvailable.value) void checkSms()
}

async function checkSms() {
  if (checking.value) return
  checking.value = true
  try {
    smsAvailable.value = (await message<{ enabled: boolean }>('auth-sms-config', { base: props.base })).enabled
  } catch { smsAvailable.value = false }
  finally { checking.value = false }
  if (!smsAvailable.value && method.value === 'sms') selectMethod('email')
}

async function refreshCaptcha() {
  if (refreshing.value) return
  refreshing.value = true
  captcha.value = undefined
  captchaError.value = captchaCode.value = ''
  try {
    const res = await message<{ base: string; captcha: Captcha }>('auth-captcha')
    if (res.base !== props.base || !res.captcha?.image?.startsWith('data:image/')) throw new Error('请重新打开设置获取验证码')
    captcha.value = res.captcha
  } catch (err) { captchaError.value = errorText(err) }
  finally { refreshing.value = false }
}

async function sendCode() {
  now.value = Date.now()
  if (!canSend.value) return
  busy.value = 'send'
  error.value = ''
  try {
    const res = await message<Challenge>('auth-sms-start', { base: props.base, phone: number.value })
    clearChallenge()
    now.value = Date.now()
    attempt.value = res.attemptId
    expires.value = now.value + res.expiresIn * 1000
    resend.value = now.value + res.resendAfter * 1000
    await nextTick()
    codeField.value?.focus()
  } catch (err) {
    error.value = errorText(err)
    if (err instanceof ClubError && err.status === 429) resend.value = Date.now() + (err.retryMs || 60000)
  } finally { busy.value = '' }
}

function resetCredentials() {
  clearChallenge()
  phoneTouched.value = false
  email.value = password.value = captchaCode.value = phone.value = ''
  captcha.value = undefined
  captchaError.value = ''
}

async function login() {
  if (method.value === 'wechat') return openWechat()
  now.value = Date.now()
  if (busy.value || !canLogin.value) return
  busy.value = 'login'
  error.value = ''
  const sms = method.value === 'sms'
  try {
    const payload = sms
      ? { attemptId: attempt.value, code: code.value }
      : { email: email.value.trim(), password: password.value, captchaId: captcha.value?.captcha_id, captchaCode: captchaCode.value.trim() }
    const res = await message<{ auth?: Auth; unbound?: boolean }>(
      sms ? 'auth-sms-login' : 'auth-login', { ...payload, base: props.base })
    if (res.unbound) {
      clearChallenge()
      unbound.value = true
      return
    }
    if (!res.auth?.loggedIn) throw new Error('登录未完成，请重试')
    user.value = res.auth.username || 'Book Club 用户'
    resetCredentials()
  } catch (err) {
    if (!sms) void refreshCaptcha()
    else if (err instanceof ClubError) {
      if ([409, 429].includes(err.status)) clearChallenge()
      if (err.status === 403) codeField.value?.select()
    }
    error.value = errorText(err)
  } finally { busy.value = '' }
}

async function logout() {
  busy.value = 'logout'
  try {
    await message('auth-logout')
    user.value = ''
    resetCredentials()
    if (method.value === 'email') void refreshCaptcha()
    if (method.value === 'wechat') void discoverWechat()
    else if (method.value === 'sms') void checkSms()
  } catch (err) { error.value = errorText(err) }
  finally { busy.value = '' }
}

async function changeServer(event: Event) {
  const select = event.target as HTMLSelectElement
  const base = select.value
  select.value = props.base
  if (busy.value || props.saving || base === props.base) return
  busy.value = 'server'
  try {
    const clubSettings = await readSettings()
    await browser.storage.local.remove('clubSession')
    await browser.storage.local.set({ clubSettings: { ...clubSettings, base, history: false } })
    emit('server', base)
  } catch (err) { error.value = errorText(err) }
  finally { busy.value = '' }
}

onMounted(async () => {
  try {
    const { auth } = await message<{ auth: Auth }>('auth-get-status', { refresh: true })
    if (auth.loggedIn) user.value = auth.username || 'Book Club 用户'
  } catch (err) { error.value = errorText(err) }
  finally { busy.value = '' }
  if (!user.value) void discoverWechat()
})
</script>

<template>
  <section class="panel account" aria-labelledby="nav-account">
    <div class="identity">
      <img src="/icon/128.png" width="60" height="60" alt="" />
      <div>
        <h1>{{ user || '登录 Book Club' }}</h1>
        <p v-if="user" class="success signed-in">已登录，可返回原网页继续阅读</p>
        <p v-else class="hint">使用账号额度，或免登录配置个人 Key。</p>
      </div>
    </div>
    <p v-if="busy === 'init'" class="hint" role="status">正在读取账号…</p>
    <template v-else-if="user">
      <div class="signed-actions">
        <button type="button" class="row" @click="emit('translation')">翻译服务与查词历史
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
        </button>
        <button id="btn-logout" class="row" type="button" :disabled="!!busy" @click="logout">退出登录
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H4v16h6m0-8h11m-4-4 4 4-4 4"/></svg>
        </button>
      </div>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
    </template>
    <form v-else id="credentials" class="stack" @submit.prevent="login">
      <button type="button" id="use-personal" :disabled="!!busy && !waiting" @click="emit('personal')">
        使用个人 Key
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </button>
      <div role="group" aria-label="登录方式" class="segmented methods">
        <button type="button" id="login-wechat" :aria-pressed="method === 'wechat'" :disabled="!!busy && !waiting" @click="selectMethod('wechat')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V4h4m10 0h4v4m0 8v4h-4M7 20H3v-4M3 12h18"/></svg>
          微信扫码
        </button>
        <button type="button" id="login-sms" :aria-pressed="method === 'sms'" :disabled="!!busy && !waiting" @click="selectMethod('sms')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="2" width="13" height="20" rx="2.5"/><path d="M11 18.5h2"/></svg>
          手机验证码
        </button>
        <button type="button" id="login-email" :aria-pressed="method === 'email'" :disabled="!!busy && !waiting" @click="selectMethod('email')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/></svg>
          邮箱密码
        </button>
      </div>
      <template v-if="method === 'wechat'">
        <div class="wechat" role="status">
          <img :src="wechatIcon" width="44" height="44" alt="" />
          <strong>{{ waiting ? (scanning ? '请用微信扫一扫' : '正在打开授权窗口…') : '使用微信登录' }}</strong>
          <p class="hint">{{ waiting ? '在手机上确认后，授权窗口将自动关闭。' : '请使用已绑定 Book Club 账号的微信扫码。' }}</p>
        </div>
        <button v-if="waiting" id="cancel-wechat" type="button" @click="cancelWechat">取消扫码</button>
        <button v-else id="open-wechat" class="primary" type="submit">
          {{ error ? '重新扫码' : '打开微信扫码窗口' }}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 4h7v7m0-7L9 15M9 5H4v15h15v-5"/></svg>
        </button>
        <p v-if="error.includes('未绑定')" class="hint">请先在主站登录原账号，前往「个人中心 → 账号安全」绑定微信。
          <a v-if="base === production" href="https://books-club.cn/settings/security" target="_blank" rel="noopener noreferrer">前往绑定</a>
        </p>
      </template>
      <template v-else-if="method === 'sms'">
        <label>手机号
          <span class="phone">
            <span>+86</span>
            <input v-model="phone" type="tel" name="phone" inputmode="tel" autocomplete="tel-national" maxlength="20"
              :aria-invalid="invalidPhone" @blur="phoneTouched = true"
              placeholder="输入中国大陆手机号" :readonly="!!busy" required />
          </span>
        </label>
        <p v-if="invalidPhone" class="error attached" role="alert">请输入 11 位中国大陆手机号</p>
        <div>
          <label for="code">短信验证码</label>
          <div class="code-row">
            <input id="code" v-model.trim="code" ref="codeField" type="text" name="smsCode" inputmode="numeric"
              maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code" :readonly="!!busy" placeholder="输入 6 位验证码" required />
            <button id="send-sms" type="button" :disabled="!canSend" @click="sendCode">
              {{ busy === 'send' ? '发送中…' : remaining ? remaining + ' 秒后重发' : attempt ? '重新获取' : '获取验证码' }}
            </button>
          </div>
        </div>
        <p v-if="unbound" class="hint attached" role="status">
          该手机号尚未绑定账号。请先用原账号登录主站，在「个人中心 → 账号安全」绑定手机号。
          <a v-if="base === production" href="https://books-club.cn/login?mode=sms" target="_blank" rel="noopener noreferrer">打开主站</a>
        </p>
        <p v-else-if="!error && attempt" class="hint attached" role="status">
          {{ expired ? '验证码已过期，请重新获取' : '验证码已发送，请查看短信' }}
        </p>
      </template>
      <template v-else>
        <p v-if="smsAvailable === false" class="hint attached">短信登录暂不可用，可先用邮箱登录，或点击「手机验证码」重试。</p>
        <label>邮箱<input v-model.trim="email" name="backendEmail" type="email" autocomplete="username" placeholder="输入邮箱地址" required /></label>
        <label>密码<input v-model="password" name="backendPassword" type="password" autocomplete="current-password" placeholder="输入密码" required /></label>
        <div>
          <label for="captcha-code">图形验证码</label>
          <div class="code-row">
            <input id="captcha-code" v-model.trim="captchaCode" name="captchaCode" autocomplete="off" maxlength="16" placeholder="输入图中字符" required />
            <button type="button" id="captcha" aria-label="刷新图形验证码" title="点击刷新验证码" :disabled="refreshing || !!busy" @click="refreshCaptcha">
              <img v-if="captcha" alt="图形验证码" :src="captcha.image" />
              <template v-else>{{ refreshing ? '加载中…' : '点击重试' }}</template>
            </button>
          </div>
        </div>
        <p v-if="captchaError" role="alert" class="error">{{ captchaError }}</p>
      </template>
      <p v-if="error" role="alert" id="auth-status" class="error">{{ error }}</p>
      <button v-if="method !== 'wechat'" id="btn-login" type="submit" class="primary" :disabled="!!busy || !canLogin">{{ busy === 'login' ? '登录中…' : '登录' }}</button>
    </form>
    <div class="divider">
      <label class="row server">连接服务
        <select name="backendBaseUrl" :value="base" :disabled="!!busy || saving" @change="changeServer">
          <option :value="production">正式服务 · books-club.cn</option>
          <option :value="development">本机开发 · 127.0.0.1:8000</option>
        </select>
      </label>
      <p v-if="user" class="hint">切换服务会退出当前账号，并关闭历史同步。</p>
    </div>
  </section>
</template>
