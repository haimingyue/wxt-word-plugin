<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue'
import { browser } from 'wxt/browser'
import { production, server } from '../../lib/bookClub'
import { readSettings, errorText } from './options'
import AccountPanel from './AccountPanel.vue'
import AnkiPanel from './AnkiPanel.vue'

const sections = [
  { id: 'account', title: '账号', icon: 'M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM5 20v-1a7 5 0 0 1 14 0v1' },
  { id: 'translation', title: '翻译', icon: 'M3 5h12M9 2v3M12 5c0 5-3 9-9 12M5 9c1 3 3 5 6 6m1 6 4.5-12 4.5 12m-7.5-4h6' },
  { id: 'anki', title: 'Anki', icon: 'M3 9h18v12H3zM5 5.5h14M7 2h10' }
] as const
const section = ref<typeof sections[number]['id']>('account')
const openedAnki = ref(false)
const ready = ref(false)
const base = ref<string>(production)
const settings = reactive({ history: false, service: 'club', key: '', model: 'deepseek-chat' })
const notice = ref(''), error = ref(''), saving = ref(false)
const loadError = ref('')

watch(section, value => {
  if (value === 'anki') openedAnki.value = true
  window.scrollTo(0, 0)
})
watch(settings, () => { notice.value = error.value = '' })

onMounted(async () => {
  try {
    const saved = await readSettings()
    base.value = server(saved.base)
    settings.service = saved.direct ? 'direct' : 'club'
    settings.history = !!saved.history
    settings.key = saved.key || ''
    settings.model = saved.model || 'deepseek-chat'
    ready.value = true
  } catch (err) { loadError.value = errorText(err) }
})

function resetServer(next: string) {
  base.value = next
  settings.history = false
  notice.value = error.value = ''
}

async function saveService() {
  if (saving.value) return
  const direct = settings.service === 'direct'
  const key = settings.key.trim()
  if (direct && !key) { error.value = '请输入个人 API Key'; return }
  saving.value = true
  try {
    const clubSettings = await readSettings()
    if (server(clubSettings?.base) !== base.value) throw new Error('服务已切换，请重新打开设置')
    await browser.storage.local.set({ clubSettings: {
      base: base.value, history: settings.history, direct, key, model: settings.model.trim() || 'deepseek-chat'
    } })
    notice.value = '翻译设置已保存'
    error.value = ''
  } catch (err) { error.value = errorText(err) }
  finally { saving.value = false }
}
</script>

<template>
  <nav aria-label="插件设置">
    <button v-for="item in sections" :key="item.id" type="button" :id="'nav-' + item.id"
      :aria-pressed="section === item.id" @click="section = item.id">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="item.icon" /></svg>{{ item.title }}
    </button>
  </nav>
  <p v-if="!ready" role="status" class="panel">{{ loadError || '正在读取设置…' }}</p>
  <template v-else>
    <AccountPanel v-show="section === 'account'" :key="base" :base="base" :saving="saving" :active="section === 'account'"
      @server="resetServer" @translation="section = 'translation'" />
    <form v-show="section === 'translation'" class="panel" aria-labelledby="nav-translation" @submit.prevent="saveService">
      <div>
        <h1>翻译服务</h1>
        <p class="hint">用于句中释义、网页翻译和 YouTube 双语字幕。</p>
      </div>
      <label>服务提供方
        <select v-model="settings.service" name="translationService">
          <option value="club">Book Club 账号</option>
          <option value="direct">个人 DeepSeek Key 直连</option>
        </select>
      </label>
      <p v-if="settings.service === 'club'" class="hint attached">沿用 Book Club 账号的 AI 设置和额度。</p>
      <div v-else id="direct" class="stack">
        <p class="hint attached">翻译内容会发送给 DeepSeek，API Key 仅保存在本机。</p>
        <label>API Key<input v-model="settings.key" name="deepseekApiKey" type="password" autocomplete="off" placeholder="输入个人 API Key" required /></label>
        <label>模型<input v-model="settings.model" name="deepseekModel" placeholder="deepseek-chat" /></label>
      </div>
      <div class="divider">
        <label class="row">同步查词历史到 Book Club
          <input v-model="settings.history" name="syncHistory" type="checkbox" role="switch" />
        </label>
        <p class="hint">开启后会记录单词、原句、网页标题和站点。关闭后，查词和翻译仍会向所选服务发送对应内容。</p>
      </div>
      <button id="save-service" class="primary" :disabled="saving">{{ saving ? '保存中…' : '保存翻译设置' }}</button>
      <p v-if="error || notice" :class="error ? 'error' : 'success'" role="status">{{ error || notice }}</p>
    </form>
    <AnkiPanel v-if="openedAnki" v-show="section === 'anki'" />
  </template>
</template>
