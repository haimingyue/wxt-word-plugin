<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { browser } from 'wxt/browser'
import { ankiDefaults, type AnkiKey } from '../../lib/ankiConfig'
import { errorText, message } from './options'

const groups = [
  { name: '单词', deck: 'deck', model: 'model',
    fields: [['wordField', '单词'], ['exampleField', '例句'], ['sourceField', '来源（可选）']] },
  { name: '短语', deck: 'phraseDeck', model: 'phraseModel',
    fields: [['phraseField', '短语'], ['reasonField', '释义说明'], ['examplesField', '例句']] },
  { name: '生词本', deck: 'vocabDeck', model: 'vocabModel',
    fields: [
      ['vocabWordField', '单词'], ['vocabPhoneticField', '音标'], ['vocabDefinitionField', '英文释义'],
      ['vocabTranslationField', '中文释义'], ['vocabPosField', '词性分布'], ['vocabCollinsField', '柯林斯星级'],
      ['vocabOxfordField', '牛津 3000'], ['vocabTagField', '考试标签'], ['vocabBncField', 'BNC 词频'],
      ['vocabFrqField', 'FRQ 词频'], ['vocabExchangeField', '词形变化'], ['vocabDetailField', '扩展'],
      ['vocabAudioField', '音频'], ['vocabExampleField', '例句']
    ] }
] as const
const index = ref(0), group = computed(() => groups[index.value])
const config = reactive({ ...ankiDefaults })
const decks = ref<string[]>([]), models = ref<string[]>([]), fields = ref<string[]>([])
const ready = ref(false), busy = ref(false), online = ref(false)
const status = ref(''), fieldError = ref(''), saved = ref(''), saveError = ref('')
const model = computed(() => config[group.value.model])

function options(key: AnkiKey, list: string[]) {
  const current = config[key]
  return current && !list.includes(current) ? [current, ...list] : list
}

async function list(action: string, params = {}): Promise<string[]> {
  const res = await fetch('http://127.0.0.1:8765', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params }), signal: AbortSignal.timeout(5000)
  })
  const data = await res.json()
  if (!res.ok || data.error || !Array.isArray(data.result)) throw new Error('列表读取失败')
  return data.result
}

async function load(ping = false) {
  busy.value = true
  online.value = false
  status.value = '正在连接 Anki…'
  try {
    if (ping) await message('ping-anki')
    const result = await Promise.all([list('deckNames'), list('modelNames')])
    decks.value = result[0]
    models.value = result[1]
    online.value = true
    status.value = 'AnkiConnect 已连接'
  } catch {
    status.value = '未连接。请打开 Anki 并启用 AnkiConnect，再刷新列表。'
  } finally { busy.value = false }
}

watch([model, online], async ([modelName, connected], _, onCleanup) => {
  fields.value = []
  fieldError.value = ''
  if (!connected || !modelName) return
  let stale = false
  onCleanup(() => { stale = true })
  try {
    const result = await list('modelFieldNames', { modelName })
    if (!stale) fields.value = result
  } catch {
    if (!stale) fieldError.value = '读取字段失败，请检查所选模板。已保留原有设置。'
  }
})
watch(config, () => { saved.value = saveError.value = '' })

async function save() {
  busy.value = true
  try {
    await browser.storage.sync.set({ ...config })
    saveError.value = ''
    saved.value = 'Anki 设置已保存'
  } catch (err) { saveError.value = errorText(err) }
  finally { busy.value = false }
}

onMounted(async () => {
  try {
    const stored = await browser.storage.sync.get(ankiDefaults)
    for (const key of Object.keys(ankiDefaults) as AnkiKey[]) {
      if (typeof stored[key] === 'string' && (stored[key] || key === 'sourceField')) config[key] = stored[key]
    }
    ready.value = true
    await load()
  } catch (err) { status.value = errorText(err) }
})
</script>

<template>
  <form id="config-form" class="panel" aria-labelledby="nav-anki" @submit.prevent="save">
    <div>
      <div class="row">
        <h1>Anki 牌组与字段</h1>
        <button type="button" class="link" id="btn-ping" :disabled="busy || !ready" @click="load(true)">测试连接</button>
      </div>
      <div class="row">
        <p id="status" role="status" :class="online ? 'success' : 'hint'">{{ status }}</p>
        <button type="button" class="link" id="btn-load-anki" :disabled="busy || !ready" @click="load()">刷新列表</button>
      </div>
    </div>
    <div class="segmented" role="group" aria-label="卡片类型">
      <button v-for="(item, i) in groups" :key="item.name" type="button" :aria-pressed="index === i" @click="index = i">{{ item.name }}</button>
    </div>
    <div class="stack" :key="group.name">
      <div class="anki-target">
        <label>牌组
          <select :name="group.deck" v-model="config[group.deck]" :title="config[group.deck]" :disabled="!decks.length">
            <option v-for="name in options(group.deck, decks)" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <label>笔记模板
          <select :name="group.model" v-model="config[group.model]" :title="config[group.model]" :disabled="!models.length">
            <option v-for="name in options(group.model, models)" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
      </div>
      <p v-if="fieldError" role="alert" class="error">{{ fieldError }}</p>
      <div class="fields divider">
        <label v-for="[key, label] in group.fields" :key="key">{{ label }}
          <select :name="key" v-model="config[key]" :disabled="!fields.length">
            <option v-if="key === 'sourceField'" value="">不填入来源</option>
            <option v-for="name in options(key, fields)" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
      </div>
    </div>
    <div class="save-anki">
      <p v-if="saveError" class="error" role="alert">{{ saveError }}</p>
      <p v-else-if="saved" class="success" role="status">{{ saved }}</p>
      <button class="primary" :disabled="busy || !ready">保存 Anki 设置</button>
    </div>
  </form>
</template>
