// @ts-nocheck
const statusBadgeEl = document.getElementById('status-badge');
const pageStateEl = document.getElementById('page-state');
const selectionToggleEl = document.getElementById('toggle-selection-meaning');
const starsToggleEl = document.getElementById('toggle-paragraph-stars');
const translatePageBtn = document.getElementById('btn-translate-page');
const optionsBtn = document.getElementById('btn-options');
const pingBtn = document.getElementById('btn-ping');
const serviceLabel = document.getElementById('service-label');
const editServiceBtn = document.getElementById('btn-edit-service');
const loginBtn = document.getElementById('btn-login');
const personalBtn = document.getElementById('btn-personal');
let service = { ready: false };

for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', async () => {
    const result = await chrome.runtime.sendMessage({
      type: 'club-open-settings', payload: { section: button.dataset.section }
    }).catch(() => null);
    if (!result?.success) setStatus('设置打开失败', 'error');
  });
}

const DEFAULT_PREFS = {
  selectionMeaningEnabled: true,
  paragraphStarsEnabled: true
};

let popupState = {
  prefs: { ...DEFAULT_PREFS },
  pageTranslated: false,
  pageTranslationInFlight: false
};

optionsBtn.addEventListener('click', () => {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    window.open(chrome.runtime.getURL('options.html'));
  }
});

pingBtn.addEventListener('click', () => {
  setStatus('检查中...', 'busy');
  chrome.runtime.sendMessage({ type: 'ping-anki' }, (res) => {
    if (res?.success) {
      setStatus('AnkiConnect 正常', 'success');
    } else {
      setStatus(`失败：${res?.message || '无法连接到 8765 端口'}`, 'error');
    }
  });
});

function bindPreference(control, key, label) {
  control.addEventListener('change', async () => {
    const checked = control.checked;
    selectionToggleEl.disabled = starsToggleEl.disabled = true;
    setStatus('保存中...', 'busy');
    try {
      const result = await sendMessageToActiveTab({
        type: 'extension-set-prefs', payload: { [key]: checked }
      });
      if (!result?.success) throw new Error(result?.message || '保存失败');
      Object.assign(popupState.prefs, result.prefs);
      setStatus((checked ? '已开启' : '已关闭') + label, 'success');
    } catch (error) {
      setStatus(error.message || '保存失败', 'error');
    } finally {
      selectionToggleEl.disabled = starsToggleEl.disabled = false;
      renderPopupState();
    }
  });
}

bindPreference(selectionToggleEl, 'selectionMeaningEnabled', '划词与划句');
bindPreference(starsToggleEl, 'paragraphStarsEnabled', '段末星标');

const retryPageBtn = document.getElementById('btn-retry-page');
let pendingAction = false;
let progressTimer;
let revision = 0;

translatePageBtn.addEventListener('click', () => {
  runPageAction(popupState.pageTranslated ? 'extension-restore-page' : 'extension-translate-page');
});
retryPageBtn.addEventListener('click', () => runPageAction('extension-retry-page'));

async function runPageAction(type) {
  if (pendingAction) return;
  clearTimeout(progressTimer);
  const current = ++revision;
  pendingAction = true;
  renderPopupState();
  try {
    const response = await sendMessageToActiveTab({ type });
    if (!response?.success) throw new Error(response?.message || '操作失败');
    Object.assign(popupState, response);
    if (type === 'extension-restore-page') setStatus('已恢复原文');
    else showProgress();
  } catch (error) {
    await readService();
    setStatus(error.message, 'error');
  } finally {
    pendingAction = false;
    renderPopupState();
    scheduleProgress(current);
  }
}

function scheduleProgress(current) {
  if (!popupState.pageTranslated || current !== revision) return;
  progressTimer = setTimeout(async () => {
    const result = await sendMessageToActiveTab({ type: 'extension-page-progress' }).catch(() => null);
    if (current !== revision) return;
    if (!result?.success) {
      setStatus('页面已变化，请重新打开插件', 'error');
      return;
    }
    Object.assign(popupState, result);
    if (!popupState.pageTranslated) await readService();
    showProgress();
    renderPopupState();
    scheduleProgress(current);
  }, popupState.pageTranslationInFlight ? 500 : 1500);
}

async function readService() {
  service = await chrome.runtime.sendMessage({ type: 'club-ready' });
  if (!service?.success) throw new Error('无法读取翻译设置');
  serviceLabel.textContent = !service.ready ? '词典可用 · 翻译待设置'
    : [service.label, service.model].filter(Boolean).join(' · ');
  serviceLabel.title = serviceLabel.textContent;
}

function showProgress() {
  const { pageTranslated, count, total, failed, error, pageTranslationInFlight } = popupState;
  if (!pageTranslated) return setStatus(service.ready ? '待命' : '翻译待设置');
  if (error) return setStatus('翻译已暂停', 'error');
  if (!total) return setStatus('等待英文内容');
  if (pageTranslationInFlight) return setStatus('翻译中', 'busy');
  if (failed) return setStatus(count ? '部分失败' : '翻译失败', 'error');
  if (count === total) return setStatus('翻译完成', 'success');
}

async function initPopup() {
  clearTimeout(progressTimer);
  const current = ++revision;
  setStatus('正在读取页面状态...', 'busy');
  await readService();
  renderPopupState();
  const response = await sendMessageToActiveTab({ type: 'extension-get-state' });
  if (current !== revision) return;
  if (!response?.success) {
    setStatus(response?.message || '当前页面不可用', 'error');
    return;
  }
  Object.assign(popupState, response);
  renderPopupState();
  scheduleProgress(current);
  showProgress();
}

function renderPopupState() {
  const { prefs, pageTranslated, pageTranslationInFlight, total, count, failed, error, setup } = popupState;
  selectionToggleEl.checked = prefs.selectionMeaningEnabled !== false;
  starsToggleEl.checked = prefs.paragraphStarsEnabled !== false;
  const needsSetup = !service.ready && !pageTranslated;
  loginBtn.hidden = !needsSetup || (service.direct && service.status !== 401);
  personalBtn.hidden = !needsSetup || !service.direct;
  editServiceBtn.hidden = needsSetup;
  translatePageBtn.hidden = needsSetup;
  translatePageBtn.disabled = retryPageBtn.disabled = pendingAction;
  translatePageBtn.classList.toggle('is-restoring', pageTranslated);
  translatePageBtn.textContent = !pageTranslated ? '翻译整页 · 中英对照'
    : pageTranslationInFlight ? '停止翻译并恢复原文' : !total ? '退出等待' : '恢复原文';
  retryPageBtn.hidden = !pageTranslated || (!failed && !error) || !service.ready;
  retryPageBtn.textContent = error ? '继续翻译' : '重试失败段落';
  if (setup === 'account' || setup === 'usage') editServiceBtn.dataset.section = 'account';
  else editServiceBtn.dataset.section = service.direct ? 'personal' : 'translation';
  editServiceBtn.textContent = editServiceBtn.dataset.section === 'account' ? '查看账号' : '修改配置';
  pageStateEl.textContent = needsSetup ? service.message
    : !pageTranslated ? '优先翻译当前屏幕，再继续翻译整页。'
    : error ? (count ? '已译 ' + count + ' / ' + total + ' 段。' : '') + error
    : !total ? '尚未找到可翻译的英文，正在等待页面内容。'
    : (pageTranslationInFlight ? '翻译中' : '已翻译') + ' ' + count + ' / ' + total + ' 段' +
      (failed ? '，' + failed + ' 段失败' : '');
}

const refresh = () => initPopup().catch(error => setStatus(error.message || '初始化失败', 'error'));
refresh();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.clubSession || changes.clubSettings)) refresh();
});

function setStatus(text, type = '') {
  statusBadgeEl.textContent = text || '待命';
  statusBadgeEl.className = 'status-badge';
  if (type === 'success') statusBadgeEl.classList.add('is-success');
  if (type === 'busy') statusBadgeEl.classList.add('is-busy');
  if (type === 'error') statusBadgeEl.classList.add('is-error');
}

async function sendMessageToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    return { success: false, message: '未找到当前标签页' };
  }

  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (message.type === 'extension-page-progress') return { success: false, message: msg };
    if (
      !msg.toLowerCase().includes('receiving end does not exist') &&
      !msg.toLowerCase().includes('could not establish connection')
    ) {
      return { success: false, message: msg || '页面通信失败' };
    }
  }

  try {
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ['content-scripts/content.css']
    });
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content-scripts/content.js']
    });
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (err) {
    return { success: false, message: String(err?.message || err || '页面通信失败') };
  }
}
