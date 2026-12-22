// @ts-nocheck
import { server } from '../../lib/bookClub';
let captchaId = '';
let captchaRevision = 0;
const captchaButton = document.getElementById('captcha');
const DEFAULT_CONFIG = {
  deck: '词根词缀记单词',
  model: '词根词缀记单词',
  wordField: 'Word',
  exampleField: 'Example',
  sourceField: 'Source',
  phraseDeck: '短语',
  phraseModel: '短语',
  phraseField: 'Phrase',
  reasonField: 'Reason',
  examplesField: 'Examples',
  vocabDeck: '生词本',
  vocabModel: '生词本',
  vocabWordField: 'word',
  vocabPhoneticField: 'phonetic',
  vocabDefinitionField: 'definition',
  vocabTranslationField: 'translation',
  vocabPosField: 'pos',
  vocabCollinsField: 'collins',
  vocabOxfordField: 'oxford',
  vocabTagField: 'tag',
  vocabBncField: 'bnc',
  vocabFrqField: 'frq',
  vocabExchangeField: 'exchange',
  vocabDetailField: 'detail',
  vocabAudioField: 'audio',
  vocabExampleField: 'example',
};
const ANKI_URL = 'http://127.0.0.1:8765';
const MODEL_FIELD_MAP = {
  model: 'main-field-options',
  phraseModel: 'phrase-field-options',
  vocabModel: 'vocab-field-options'
};

const form = document.getElementById('config-form');
const statusEl = document.getElementById('status');
const authStatusEl = document.getElementById('auth-status');
const loginBtn = document.getElementById('btn-login');
const logoutBtn = document.getElementById('btn-logout');

document.addEventListener('DOMContentLoaded', () => {
  restore()
    .then(() => {
      bindDeckListeners();
      bindModelListeners();
      return Promise.all([loadAnkiLists(), refreshAuthStatus()]);
    })
    .catch((err) => status(err?.message || '加载失败'));
});
form.addEventListener('submit', saveConfig);
document.getElementById('credentials').addEventListener('keydown', event => {
  if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
    event.preventDefault();
    if (!loginBtn.disabled) handleLogin();
  }
});
document.getElementById('btn-ping').addEventListener('click', ping);
document.getElementById('btn-load-anki').addEventListener('click', loadAnkiLists);
loginBtn.addEventListener('click', handleLogin);
logoutBtn.addEventListener('click', handleLogout);

async function restore() {
  const stored = await chrome.storage.sync.get(DEFAULT_CONFIG);
  form.deck.value = stored.deck || DEFAULT_CONFIG.deck;
  form.model.value = stored.model || DEFAULT_CONFIG.model;
  form.wordField.value = stored.wordField || DEFAULT_CONFIG.wordField;
  form.exampleField.value = stored.exampleField || DEFAULT_CONFIG.exampleField;
  form.sourceField.value = stored.sourceField ?? DEFAULT_CONFIG.sourceField;
  form.phraseDeck.value = stored.phraseDeck || DEFAULT_CONFIG.phraseDeck;
  form.phraseModel.value = stored.phraseModel || DEFAULT_CONFIG.phraseModel;
  form.phraseField.value = stored.phraseField || DEFAULT_CONFIG.phraseField;
  form.reasonField.value = stored.reasonField || DEFAULT_CONFIG.reasonField;
  form.examplesField.value = stored.examplesField || DEFAULT_CONFIG.examplesField;
  form.vocabDeck.value = stored.vocabDeck || DEFAULT_CONFIG.vocabDeck;
  form.vocabModel.value = stored.vocabModel || DEFAULT_CONFIG.vocabModel;
  form.vocabWordField.value = stored.vocabWordField || DEFAULT_CONFIG.vocabWordField;
  form.vocabPhoneticField.value =
    stored.vocabPhoneticField || DEFAULT_CONFIG.vocabPhoneticField;
  form.vocabDefinitionField.value =
    stored.vocabDefinitionField || DEFAULT_CONFIG.vocabDefinitionField;
  form.vocabTranslationField.value =
    stored.vocabTranslationField || DEFAULT_CONFIG.vocabTranslationField;
  form.vocabPosField.value = stored.vocabPosField || DEFAULT_CONFIG.vocabPosField;
  form.vocabCollinsField.value =
    stored.vocabCollinsField || DEFAULT_CONFIG.vocabCollinsField;
  form.vocabOxfordField.value =
    stored.vocabOxfordField || DEFAULT_CONFIG.vocabOxfordField;
  form.vocabTagField.value = stored.vocabTagField || DEFAULT_CONFIG.vocabTagField;
  form.vocabBncField.value = stored.vocabBncField || DEFAULT_CONFIG.vocabBncField;
  form.vocabFrqField.value = stored.vocabFrqField || DEFAULT_CONFIG.vocabFrqField;
  form.vocabExchangeField.value =
    stored.vocabExchangeField || DEFAULT_CONFIG.vocabExchangeField;
  form.vocabDetailField.value =
    stored.vocabDetailField || DEFAULT_CONFIG.vocabDetailField;
  form.vocabAudioField.value =
    stored.vocabAudioField || DEFAULT_CONFIG.vocabAudioField;
  form.vocabExampleField.value =
    stored.vocabExampleField || DEFAULT_CONFIG.vocabExampleField;
  const { clubSettings = {} } = await chrome.storage.local.get('clubSettings');
  form.backendBaseUrl.value = server(clubSettings.base);
  form.syncHistory.checked = !!clubSettings.history;
  form.translationService.value = clubSettings.direct ? 'direct' : 'club';
  form.deepseekApiKey.value = clubSettings.key || '';
  form.deepseekModel.value = clubSettings.model || 'deepseek-chat';
  showService();
  status('已加载');
}

async function saveConfig(event) {
  event.preventDefault();
  const config = {
    deck: form.deck.value.trim(),
    model: form.model.value.trim(),
    wordField: form.wordField.value.trim(),
    exampleField: form.exampleField.value.trim(),
    sourceField: form.sourceField.value.trim(),
    phraseDeck: form.phraseDeck.value.trim() || DEFAULT_CONFIG.phraseDeck,
    phraseModel: form.phraseModel.value.trim() || DEFAULT_CONFIG.phraseModel,
    phraseField: form.phraseField.value.trim() || DEFAULT_CONFIG.phraseField,
    reasonField: form.reasonField.value.trim() || DEFAULT_CONFIG.reasonField,
    examplesField: form.examplesField.value.trim() || DEFAULT_CONFIG.examplesField,
    vocabDeck: form.vocabDeck.value.trim() || DEFAULT_CONFIG.vocabDeck,
    vocabModel: form.vocabModel.value.trim() || DEFAULT_CONFIG.vocabModel,
    vocabWordField: form.vocabWordField.value.trim() || DEFAULT_CONFIG.vocabWordField,
    vocabPhoneticField:
      form.vocabPhoneticField.value.trim() || DEFAULT_CONFIG.vocabPhoneticField,
    vocabDefinitionField:
      form.vocabDefinitionField.value.trim() || DEFAULT_CONFIG.vocabDefinitionField,
    vocabTranslationField:
      form.vocabTranslationField.value.trim() ||
      DEFAULT_CONFIG.vocabTranslationField,
    vocabPosField: form.vocabPosField.value.trim() || DEFAULT_CONFIG.vocabPosField,
    vocabCollinsField:
      form.vocabCollinsField.value.trim() || DEFAULT_CONFIG.vocabCollinsField,
    vocabOxfordField:
      form.vocabOxfordField.value.trim() || DEFAULT_CONFIG.vocabOxfordField,
    vocabTagField: form.vocabTagField.value.trim() || DEFAULT_CONFIG.vocabTagField,
    vocabBncField: form.vocabBncField.value.trim() || DEFAULT_CONFIG.vocabBncField,
    vocabFrqField: form.vocabFrqField.value.trim() || DEFAULT_CONFIG.vocabFrqField,
    vocabExchangeField:
      form.vocabExchangeField.value.trim() || DEFAULT_CONFIG.vocabExchangeField,
    vocabDetailField:
      form.vocabDetailField.value.trim() || DEFAULT_CONFIG.vocabDetailField,
    vocabAudioField:
      form.vocabAudioField.value.trim() || DEFAULT_CONFIG.vocabAudioField,
    vocabExampleField:
      form.vocabExampleField.value.trim() || DEFAULT_CONFIG.vocabExampleField,
  };
  await chrome.storage.sync.set(config);
  const ok = await saveService();
  status(ok ? '已保存' : '已保存 Anki 设置，请检查翻译设置');
}

function showService() {
  document.getElementById('direct').hidden = form.translationService.value !== 'direct';
}

async function saveService() {
  const direct = form.translationService.value === 'direct';
  const key = form.deepseekApiKey.value.trim();
  if (direct && !key) { setAuthStatus('请填写个人 Key 后再保存'); return false; }
  await chrome.storage.local.set({ clubSettings: {
    base: form.backendBaseUrl.value, history: form.syncHistory.checked, direct, key,
    model: form.deepseekModel.value.trim() || 'deepseek-chat'
  } });
  setAuthStatus('翻译和历史设置已保存');
  return true;
}

form.translationService.addEventListener('change', showService);
document.getElementById('save-service').addEventListener('click', saveService);
form.backendBaseUrl.addEventListener('change', async () => {
  const { clubSettings = {} } = await chrome.storage.local.get('clubSettings');
  await chrome.storage.local.remove('clubSession');
  await chrome.storage.local.set({ clubSettings: { ...clubSettings, base: form.backendBaseUrl.value, history: false } });
  form.syncHistory.checked = false;
  form.backendPassword.value = '';
  form.backendEmail.value = '';
  renderAuthStatus(null);
});
captchaButton.addEventListener('click', refreshCaptcha);

async function refreshCaptcha() {
  const revision = ++captchaRevision;
  captchaId = '';
  form.captchaCode.value = '';
  captchaButton.textContent = '加载中…';
  try {
    const res = await sendMessage({ type: 'auth-captcha' });
    if (revision !== captchaRevision || res?.base && res.base !== form.backendBaseUrl.value) return;
    if (!res?.success || !res.captcha?.image?.startsWith('data:image/')) throw new Error(res?.message || '验证码无效');
    captchaId = res.captcha.captcha_id;
    const image = new Image();
    image.alt = '图形验证码，点击刷新';
    image.src = res.captcha.image;
    captchaButton.replaceChildren(image);
  } catch (error) {
    if (revision !== captchaRevision) return;
    captchaButton.textContent = '重试获取验证码';
    setAuthStatus(error.message);
  }
}

async function handleLogin() {
  const payload = {
    base: form.backendBaseUrl.value, email: form.backendEmail.value.trim(),
    password: form.backendPassword.value, captchaId, captchaCode: form.captchaCode.value.trim()
  };
  if (!payload.email || !payload.password || !payload.captchaId || !payload.captchaCode) {
    setAuthStatus('请填写邮箱、密码和图形验证码');
    return;
  }
  setAuthButtonsLoading(true);
  setAuthStatus('登录中…');
  try {
    const res = await sendMessage({ type: 'auth-login', payload });
    if (!res?.success) throw new Error(res?.message || '登录失败');
    form.backendPassword.value = '';
    renderAuthStatus(res.auth);
  } catch (error) {
    setAuthStatus(error.message);
    await refreshCaptcha();
  } finally {
    setAuthButtonsLoading(false);
  }
}

async function handleLogout() {
  const res = await sendMessage({ type: 'auth-logout' });
  if (res?.success) renderAuthStatus(null);
  else setAuthStatus(res?.message || '退出失败');
}

async function refreshAuthStatus() {
  const res = await sendMessage({ type: 'auth-get-status', payload: { refresh: true } });
  renderAuthStatus(res?.auth);
  if (!res?.success) setAuthStatus(res?.message || '获取账号状态失败');
}

function renderAuthStatus(auth) {
  const loggedIn = !!auth?.loggedIn;
  document.getElementById('credentials').hidden = loginBtn.hidden = loggedIn;
  logoutBtn.hidden = !loggedIn;
  setAuthStatus(loggedIn ? '已登录 · ' + auth.username : '未登录，可查词典释义');
  if (!loggedIn) refreshCaptcha();
}

function setAuthStatus(text) {
  if (!authStatusEl) return;
  authStatusEl.textContent = text;
}

function setAuthButtonsLoading(loading) {
  form.backendBaseUrl.disabled = captchaButton.disabled = loginBtn.disabled = loading;
  logoutBtn.disabled = loading;
  loginBtn.textContent = loading ? '处理中...' : '登录账号';
}

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message || '请求失败'));
        return;
      }
      resolve(response);
    });
  });
}

function ping() {
  status('检查中...');
  chrome.runtime.sendMessage({ type: 'ping-anki' }, (res) => {
    if (res?.success) {
      status('AnkiConnect 正常');
    } else {
      status(`失败：${res?.message || '无法连接到 8765 端口'}`);
    }
  });
}

function status(text) {
  statusEl.textContent = text;
}

async function loadAnkiLists() {
  status('加载 Anki 列表中...');
  try {
    const [decks, models] = await Promise.all([
      ankiInvoke('deckNames'),
      ankiInvoke('modelNames')
    ]);
    fillDatalist('deck-options', decks);
    fillDatalist('model-options', models);
    fillDeckSelects(decks);
    fillModelSelects(models);
    await Promise.all([
      updateFieldOptions('model', 'main-field-options'),
      updateFieldOptions('phraseModel', 'phrase-field-options'),
      updateFieldOptions('vocabModel', 'vocab-field-options')
    ]);
    syncFieldSelects();
    status('已加载 Anki 列表');
  } catch (err) {
    status(`加载失败：${err?.message || err}`);
  }
}

function bindModelListeners() {
  form.model.addEventListener('change', () => {
    syncModelSelect('model');
    updateFieldOptions('model', 'main-field-options');
  });
  form.phraseModel.addEventListener('change', () => {
    syncModelSelect('phraseModel');
    updateFieldOptions('phraseModel', 'phrase-field-options');
  });
  form.vocabModel.addEventListener('change', () => {
    syncModelSelect('vocabModel');
    updateFieldOptions('vocabModel', 'vocab-field-options');
  });
  bindModelSelects();
}

function bindDeckListeners() {
  form.deck.addEventListener('change', () => {
    syncDeckSelect('deck');
  });
  form.phraseDeck.addEventListener('change', () => {
    syncDeckSelect('phraseDeck');
  });
  form.vocabDeck.addEventListener('change', () => {
    syncDeckSelect('vocabDeck');
  });
  bindDeckSelects();
}

async function updateFieldOptions(modelInputName, datalistId) {
  const modelName = form[modelInputName]?.value?.trim();
  if (!modelName) {
    fillDatalist(datalistId, []);
    return;
  }
  try {
    const fields = await ankiInvoke('modelFieldNames', { modelName });
    fillDatalist(datalistId, fields);
    syncFieldSelects();
  } catch (err) {
    fillDatalist(datalistId, []);
  }
}

function fillDatalist(id, items) {
  const list = document.getElementById(id);
  if (!list) return;
  list.innerHTML = '';
  (items || []).forEach((item) => {
    const option = document.createElement('option');
    option.value = item;
    list.appendChild(option);
  });
}

function fillModelSelects(models) {
  const selects = document.querySelectorAll('[data-model-select]');
  selects.forEach((select) => {
    const inputName = select.dataset.modelSelect;
    const current = form[inputName]?.value?.trim() || '';
    fillSelect(select, models, current, '选择模板');
  });
}

function fillSelect(select, items, selected, placeholderText) {
  select.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = placeholderText || '请选择';
  select.appendChild(placeholder);
  (items || []).forEach((item) => {
    const option = document.createElement('option');
    option.value = item;
    option.textContent = item;
    select.appendChild(option);
  });
  if (selected) {
    select.value = selected;
  }
}

function fillDeckSelects(decks) {
  const selects = document.querySelectorAll('[data-deck-select]');
  selects.forEach((select) => {
    const inputName = select.dataset.deckSelect;
    const current = form[inputName]?.value?.trim() || '';
    fillSelect(select, decks, current, '选择牌组');
  });
}

function bindModelSelects() {
  const selects = document.querySelectorAll('[data-model-select]');
  selects.forEach((select) => {
    select.addEventListener('change', () => {
      const modelName = select.value || '';
      const inputName = select.dataset.modelSelect;
      if (!inputName) return;
      if (modelName) {
        form[inputName].value = modelName;
      }
      const datalistId = MODEL_FIELD_MAP[inputName];
      if (datalistId) {
        updateFieldOptions(inputName, datalistId);
      }
    });
  });
  bindFieldSelects();
}

function bindDeckSelects() {
  const selects = document.querySelectorAll('[data-deck-select]');
  selects.forEach((select) => {
    select.addEventListener('change', () => {
      const deckName = select.value || '';
      const inputName = select.dataset.deckSelect;
      if (!inputName) return;
      if (deckName) {
        form[inputName].value = deckName;
      }
    });
  });
}

function syncModelSelect(inputName) {
  const select = document.querySelector(`[data-model-select="${inputName}"]`);
  if (!select) return;
  select.value = form[inputName]?.value?.trim() || '';
}

function syncDeckSelect(inputName) {
  const select = document.querySelector(`[data-deck-select="${inputName}"]`);
  if (!select) return;
  select.value = form[inputName]?.value?.trim() || '';
}

function bindFieldSelects() {
  const selects = document.querySelectorAll('[data-field-select]');
  selects.forEach((select) => {
    select.addEventListener('change', () => {
      const fieldName = select.value || '';
      const inputName = select.dataset.fieldSelect;
      if (!inputName) return;
      if (fieldName) {
        form[inputName].value = fieldName;
      }
      syncFieldSelects();
    });
  });
}

function syncFieldSelects() {
  const selects = document.querySelectorAll('[data-field-select]');
  selects.forEach((select) => {
    const inputName = select.dataset.fieldSelect;
    const listId = select.dataset.fieldList;
    if (!inputName || !listId) return;
    const options = Array.from(document.querySelectorAll(`#${listId} option`)).map(
      (opt) => opt.value
    );
    const current = form[inputName]?.value?.trim() || '';
    select.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '选择字段';
    select.appendChild(placeholder);
    options.forEach((value) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    });
    if (current) {
      select.value = current;
    }
  });
}

async function ankiInvoke(action, params = {}) {
  const res = await fetch(ANKI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params })
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error);
  return json.result;
}

