<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { browser } from 'wxt/browser'
import { production, server } from '../../lib/bookClub'
import {
  providers, readDirectSettings, resolveDirect, resolveEndpoint, testProfile,
  type DirectProfile, type ProviderId
} from '../../lib/directAi'
import { readSettings, errorText, message } from './options'
import AccountPanel from './AccountPanel.vue'
import AnkiPanel from './AnkiPanel.vue'

const sections = [
  { id: 'account', title: '账号', icon: 'M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM5 20v-1a7 5 0 0 1 14 0v1' },
  { id: 'translation', title: '翻译', icon: 'M3 5h12M9 2v3M12 5c0 5-3 9-9 12M5 9c1 3 3 5 6 6m1 6 4.5-12 4.5 12m-7.5-4h6' },
  { id: 'anki', title: 'Anki', icon: 'M3 9h18v12H3zM5 5.5h14M7 2h10' }
] as const
type Section = typeof sections[number]['id']
type Stored = Awaited<ReturnType<typeof readSettings>>
const section = ref<Section>('account')
const openedAccount = ref(false)
const openedAnki = ref(false)
const ready = ref(false)
const base = ref<string>(production)
const settings = reactive({ service: 'club', ...readDirectSettings({}) })
const stored = shallowRef({ direct: false, history: false, ...readDirectSettings({}) })
const historyEnabled = ref(false), historySaving = ref(false)
const historyNotice = ref(''), historyError = ref('')
const historyDirty = computed(() => historyEnabled.value !== stored.value.history)
const activeProvider = computed(() => providers.find(item => item.id === stored.value.provider)!)
const activeProfile = computed(() => stored.value.profiles[stored.value.provider])
const serviceReady = ref<boolean>()
const direct = computed(() => settings.service === 'direct')
const provider = computed(() => providers.find(item => item.id === settings.provider)!)
const profile = computed(() => settings.profiles[settings.provider])
const configured = computed(() => !!stored.value.profiles[settings.provider].key)
const editing = computed(() => {
  if (!direct.value) return false
  const draft = currentProfile(), saved = stored.value.profiles[settings.provider]
  return draft.key !== saved.key || draft.model !== saved.model || draft.endpoint !== saved.endpoint
})
const pending = computed(() => direct.value !== stored.value.direct ||
  (direct.value && (settings.provider !== stored.value.provider || editing.value)))
const changedAddress = reactive(new Set<ProviderId>())
const destination = computed(() => {
  try { return resolveEndpoint(profile.value.endpoint).url }
  catch { return '' }
})
const notice = ref(''), error = ref(''), saving = ref(false)
const loadError = ref('')
const testing = shallowRef<AbortController>()
const testError = ref(''), testedMs = ref<number>()
const serviceState = computed(() => {
  if (testing.value) return '正在测试连接…'
  if (testedMs.value !== undefined) {
    const status = pending.value ? '连接可用，尚未启用' : '连接可用，已启用'
    return `${status} · ${testedMs.value} 毫秒`
  }
  if (editing.value) return '修改未保存'
  if (pending.value) return '尚未启用'
  if (serviceReady.value === undefined) return '正在检查服务…'
  if (!serviceReady.value) return direct.value ? '请检查配置和访问权限' : '登录后即可翻译'
  return '已启用'
})

function resetFeedback() {
  testing.value?.abort()
  testing.value = undefined
  testedMs.value = undefined
  testError.value = notice.value = error.value = ''
}

function openRoute() {
  const hash = location.hash.slice(1)
  const target = hash === 'personal' ? 'translation' : hash
  section.value = sections.find(item => item.id === target)?.id ?? 'account'
  if (hash === 'personal') settings.service = 'direct'
  if (section.value === 'anki') openedAnki.value = true
  if (section.value === 'account') openedAccount.value = true
  resetFeedback()
  window.scrollTo(0, 0)
}

function navigate(target: Section | 'personal') {
  history.replaceState(null, '', '#' + target)
  openRoute()
}

watch(historyEnabled, () => { historyNotice.value = historyError.value = '' })
watch(settings, resetFeedback, { flush: 'sync' })

function remember(saved: Stored) {
  if (!historyDirty.value) historyEnabled.value = !!saved.history
  if (stored.value.direct !== !!saved.direct || stored.value.provider !== (saved.provider ?? 'deepseek')) serviceReady.value = undefined
  stored.value = { direct: !!saved.direct, history: !!saved.history, ...readDirectSettings(saved) }
}

let check = 0
async function checkService() {
  const revision = ++check
  const result = await message<{ ready: boolean }>('club-ready').catch(() => null)
  if (revision === check) serviceReady.value = !!result?.ready
}

function storageChanged(changes: Record<string, { newValue?: unknown }>, area: string) {
  if (area !== 'local') return
  if (changes.clubSettings) {
    const next = (changes.clubSettings.newValue ?? {}) as Stored
    if (server(next.base) === base.value) remember(next)
  }
  if (changes.clubSettings || changes.clubSession) void checkService()
}

onMounted(async () => {
  try {
    const saved = await readSettings()
    base.value = server(saved.base)
    settings.service = saved.direct ? 'direct' : 'club'
    remember(saved)
    Object.assign(settings, readDirectSettings(saved))
    openRoute()
    window.addEventListener('hashchange', openRoute)
    browser.storage.onChanged.addListener(storageChanged)
    void checkService()
    ready.value = true
  } catch (err) { loadError.value = errorText(err) }
})

onBeforeUnmount(() => {
  resetFeedback()
  window.removeEventListener('hashchange', openRoute)
  browser.storage.onChanged.removeListener(storageChanged)
})

function resetServer(next: string) {
  base.value = next
  historyEnabled.value = false
  stored.value = { ...stored.value, history: false }
  historyNotice.value = historyError.value = ''
  void checkService()
  resetFeedback()
}

function changeAddress(endpoint: string) {
  const current = profile.value
  // Never forward a previously entered credential to a different origin.
  if (current.key && current.endpoint) {
    let same = false
    try { same = new URL(current.endpoint).origin === new URL(endpoint).origin } catch {}
    if (!same) {
      current.key = ''
      changedAddress.add(settings.provider)
    }
  }
  current.endpoint = endpoint
}

function currentProfile(): DirectProfile {
  const { key, endpoint, model } = profile.value
  return { key: key.trim(), endpoint: endpoint.trim(), model: model.trim() }
}

async function authorize(id: ProviderId, value: DirectProfile) {
  const { origin, permission } = resolveDirect(id, value)
  const granted = await browser.permissions.request({ origins: [permission] })
  if (!granted) throw new Error(`未获准访问 ${origin}，请允许插件访问该地址后重试。`)
}

async function testConnection() {
  if (testing.value || saving.value) return
  resetFeedback()
  const controller = new AbortController()
  testing.value = controller
  const id = settings.provider, value = currentProfile()
  try {
    await authorize(id, value)
    if (controller.signal.aborted) return
    // A test may also restore revoked access to the already saved service.
    if (!pending.value) void checkService()
    const ms = await testProfile(id, value, controller.signal)
    if (!controller.signal.aborted) testedMs.value = ms
  } catch (err) {
    if (!controller.signal.aborted) testError.value = errorText(err)
  } finally {
    if (testing.value === controller) testing.value = undefined
  }
}

async function latestSettings() {
  const saved = await readSettings()
  if (server(saved.base) !== base.value) throw new Error('服务已切换，请重新打开设置')
  return saved
}

async function saveHistory() {
  if (!historyDirty.value || historySaving.value || saving.value) return
  historySaving.value = true
  historyNotice.value = historyError.value = ''
  try {
    const saved = await latestSettings()
    const next = { ...saved, history: historyEnabled.value }
    await browser.storage.local.set({ clubSettings: next })
    remember(next)
    historyNotice.value = '历史同步偏好已保存'
  } catch (err) { historyError.value = errorText(err) }
  finally { historySaving.value = false }
}

async function saveService() {
  if (saving.value || testing.value || historySaving.value) return
  resetFeedback()
  saving.value = true
  try {
    const id = settings.provider, value = currentProfile()
    if (direct.value) await authorize(id, value)
    // Keep profiles changed in another settings tab. Save only the visible one.
    const saved = await latestSettings()
    const next = readDirectSettings(saved)
    if (direct.value) {
      next.provider = id
      next.profiles[id] = value
    }
    const updated = { base: base.value, history: !!saved.history, direct: direct.value, ...next }
    await browser.storage.local.set({ clubSettings: updated })
    remember(updated)
    if (direct.value) {
      settings.profiles[id] = value
      changedAddress.delete(id)
    } else if (location.hash === '#personal') {
      history.replaceState(null, '', '#translation')
    }
    await checkService()
    notice.value = '翻译设置已保存'
  } catch (err) { error.value = errorText(err) }
  finally { saving.value = false }
}

async function clearProfile() {
  if (saving.value || testing.value || historySaving.value) return
  const { id, label } = provider.value
  if (!window.confirm(`清除 ${label} 的 API Key、地址和模型设置？如正在使用该配置，插件将切回 Book Club 账号。`)) return
  resetFeedback()
  saving.value = true
  try {
    const saved = await latestSettings()
    const next = readDirectSettings(saved)
    const fallback = saved.direct && next.provider === id
    next.profiles[id] = readDirectSettings({}).profiles[id]
    const updated = { base: base.value, history: !!saved.history, direct: !!saved.direct && !fallback, ...next }
    await browser.storage.local.set({ clubSettings: updated })
    remember(updated)
    settings.profiles[id] = next.profiles[id]
    changedAddress.delete(id)
    if (fallback) {
      settings.service = 'club'
      history.replaceState(null, '', '#translation')
    }
    await checkService()
    notice.value = fallback ? `已清除 ${label} 配置，已切回 Book Club 账号` : `已清除 ${label} 配置`
  } catch (err) { error.value = errorText(err) }
  finally { saving.value = false }
}
</script>

<template>
  <nav aria-label="插件设置">
    <button v-for="item in sections" :key="item.id" type="button" :id="'nav-' + item.id"
      :aria-pressed="section === item.id" @click="navigate(item.id)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="item.icon" /></svg>{{ item.title }}
    </button>
    <a class="website" href="https://english.tlpy8.com/tools/" target="_blank" rel="noopener noreferrer"
      title="访问官网，下载英语指北客户端（在新标签页打开）">
      官网<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M7 5h12v12" /></svg>
    </a>
  </nav>
  <p v-if="!ready" role="status" class="panel">{{ loadError || '正在读取设置…' }}</p>
  <template v-else>
    <AccountPanel v-if="openedAccount" v-show="section === 'account'" :key="base" :base="base" :saving="saving || historySaving"
      :active="section === 'account'" @server="resetServer" @translation="navigate('translation')" @personal="navigate('personal')" />
    <form v-if="section === 'translation'" class="panel" aria-labelledby="nav-translation" novalidate @submit.prevent="saveService">
      <div>
        <h1>翻译服务</h1>
        <div id="active-service" role="status">
          <span>{{ serviceReady === undefined ? '正在检查' : serviceReady ? '当前使用' : '翻译待设置' }}</span>
          <strong v-if="stored.direct">{{ activeProvider.label }} · <bdi>{{ activeProfile.model }}</bdi></strong>
          <strong v-else>Book Club 账号</strong>
          <button v-if="serviceReady === false && !stored.direct" type="button" class="link" @click="navigate('account')">登录</button>
          <span v-else-if="serviceReady === false">请检查配置和访问权限</span>
        </div>
      </div>
      <fieldset class="stack service" :disabled="saving || historySaving">
        <div class="stack" :class="{ 'service-pickers': direct }">
          <label>翻译方式
            <select v-model="settings.service" name="translationService">
              <option value="club">Book Club 账号</option>
              <option value="direct">个人 API Key</option>
            </select>
          </label>
          <label v-if="direct">服务商
            <select v-model="settings.provider" name="directProvider">
              <option v-for="item in providers" :key="item.id" :value="item.id">{{ item.label }}</option>
            </select>
          </label>
        </div>
        <p v-if="!direct" class="hint attached">沿用 Book Club 账号的 AI 设置和额度。</p>
        <div v-else id="direct" :key="provider.id" class="stack">
          <label>API 地址
            <input :value="profile.endpoint" name="directBaseUrl" type="url" :placeholder="provider.endpoint || 'https://api.example.com/v1'"
              autocomplete="off" spellcheck="false" required aria-describedby="api-destination"
              @input="changeAddress(($event.target as HTMLInputElement).value)" />
          </label>
          <p id="api-destination" class="hint attached">
            <template v-if="destination">翻译内容和 Key 将发送至 <bdi>{{ destination }}</bdi></template>
            <template v-else>填写 HTTPS 基础地址或完整的 /chat/completions 地址。本机 localhost 和 127.0.0.1 也可使用 HTTP。</template>
          </p>
          <label>模型名称
            <input v-model="profile.model" name="directModel" :placeholder="provider.model || '填写服务商提供的模型 ID'"
              autocomplete="off" spellcheck="false" required />
          </label>
          <div>
            <div class="row">
              <label for="direct-key">API Key</label>
              <button v-if="configured" id="clear-direct" class="link" type="button"
                :disabled="!!testing" @click="clearProfile">清除已存配置</button>
            </div>
            <input id="direct-key" v-model="profile.key" name="directApiKey" type="password" autocomplete="off" required
              placeholder="输入个人 API Key" aria-describedby="key-storage" />
            <p id="key-storage" class="hint">
              <template v-if="changedAddress.has(provider.id) && !profile.key">API 地址已更改，请重新输入对应的 Key。</template>
              <template v-else>个人 Key 保存在本机。无需登录 Book Club，翻译使用所选服务商的额度。</template>
            </p>
          </div>
        </div>
        <div class="service-actions">
          <p id="service-state" role="status" :class="{ pending, tested: testedMs !== undefined }">{{ serviceState }}</p>
          <div class="row">
            <button v-if="direct" id="test-direct" type="button" :disabled="!!testing" aria-describedby="test-hint" @click="testConnection">
              {{ testing ? '测试中…' : '测试连接' }}
            </button>
            <button id="save-service" class="primary" :disabled="!!testing">
              {{ saving ? '保存中…' : '保存并启用' }}
            </button>
          </div>
          <p v-if="direct" id="test-hint" class="hint">测试会发送一条简短请求，可能消耗额度。测试不会保存设置。</p>
          <p v-if="error || testError" class="error" role="alert">{{ error || testError }}</p>
          <p v-else-if="notice" class="hint" role="status">
            {{ notice }}。<template v-if="serviceReady && !pending">返回原网页，点击「翻译刚才这段」。整页翻译已暂停时，在插件弹窗点「继续翻译」。</template>
          </p>
        </div>
      </fieldset>
    </form>
    <form v-if="section === 'translation'" class="panel history" aria-label="历史同步偏好" @submit.prevent="saveHistory">
      <label class="row">同步查词历史到 Book Club
        <input v-model="historyEnabled" name="syncHistory" type="checkbox" role="switch" :disabled="saving || historySaving" />
      </label>
      <p class="hint">开启后会记录单词、原句、网页标题和站点。关闭后，查词和翻译仍会向所选服务发送对应内容。</p>
      <div class="row">
        <span id="history-status" :class="historyError ? 'error' : 'hint'" role="status">
          {{ historyError || historyNotice || (historyDirty ? '同步偏好未保存' : stored.history ? '已开启' : '已关闭') }}
        </span>
        <button id="save-history" type="submit" :disabled="!historyDirty || saving || historySaving">
          {{ historySaving ? '保存中…' : '保存同步偏好' }}
        </button>
      </div>
    </form>
    <AnkiPanel v-if="openedAnki" v-show="section === 'anki'" />
  </template>
</template>

<style scoped>
.website {
  align-self: center; display: inline-flex; align-items: center; gap: 2px;
  min-height: 32px; padding: 0 8px 0 16px; border-left: 1px solid var(--line);
  font-weight: 600; text-decoration: none;
}
.website svg { width: 16px; height: 16px; }
.website:hover { text-decoration: underline; }
.service { margin: 0; padding: 0; border: 0; }
#active-service {
  display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px;
  margin-top: 10px; padding: 8px 11px; border-radius: 9px;
  color: var(--muted); font-size: 13px; background: var(--wash);
}
#active-service strong { color: var(--ink); overflow-wrap: anywhere; }
#active-service button { margin-left: auto; }
#direct-key { margin-top: 6px; }
.service-actions { display: grid; gap: 8px; }
.service-actions .hint, .history .hint { margin: 0; }
#test-direct { flex: 0 0 40%; min-height: 44px; }
#service-state { color: var(--muted); font-size: 13px; font-weight: 600; }
#service-state.pending { color: var(--brand); }
#service-state.tested { color: #326746; }
.history { border-top: 1px solid var(--line); gap: 8px; }
#save-history { flex: none; font-size: 13px; }
#save-history:disabled { color: var(--muted); }
@media (min-width: 420px) {
  .service-pickers { grid-template-columns: 2fr 3fr; }
}
</style>
