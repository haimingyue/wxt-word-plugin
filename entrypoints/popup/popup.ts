// @ts-nocheck
const statusBadgeEl = document.getElementById('status-badge');
const pageStateEl = document.getElementById('page-state');
const selectionToggleEl = document.getElementById('toggle-selection-meaning');
const starsToggleEl = document.getElementById('toggle-paragraph-stars');
const translatePageBtn = document.getElementById('btn-translate-page');
const optionsBtn = document.getElementById('btn-options');
const pingBtn = document.getElementById('btn-ping');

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
    setStatus(type === 'extension-restore-page' ? '已恢复原文' : '已开启对照', 'success');
  } catch (error) {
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
    renderPopupState();
    scheduleProgress(current);
  }, popupState.pageTranslationInFlight ? 500 : 1500);
}

async function initPopup() {
  const current = revision;
  setStatus('正在读取页面状态...', 'busy');
  const response = await sendMessageToActiveTab({ type: 'extension-get-state' });
  if (current !== revision) return;
  if (!response?.success) {
    setStatus(response?.message || '当前页面不可用', 'error');
    return;
  }
  Object.assign(popupState, response);
  renderPopupState();
  scheduleProgress(current);
  setStatus('待命');
}

function renderPopupState() {
  const { prefs, pageTranslated, pageTranslationInFlight, total, count, failed, error } = popupState;
  selectionToggleEl.checked = prefs.selectionMeaningEnabled !== false;
  starsToggleEl.checked = prefs.paragraphStarsEnabled !== false;
  translatePageBtn.disabled = retryPageBtn.disabled = pendingAction;
  translatePageBtn.classList.toggle('is-restoring', pageTranslated);
  translatePageBtn.textContent = !pageTranslated ? '翻译整页 · 中英对照'
    : pageTranslationInFlight ? '停止翻译并恢复原文' : '恢复原文';
  retryPageBtn.hidden = !pageTranslated || (!failed && !error);
  pageStateEl.textContent = !pageTranslated ? '优先翻译当前屏幕，再继续翻译整页。'
    : error ? error
    : !total ? '尚未找到可翻译的英文，正在等待页面内容。'
    : (pageTranslationInFlight ? '翻译中' : '已翻译') + ' ' + count + ' / ' + total + ' 段' +
      (failed ? '，' + failed + ' 段失败' : '');
}

initPopup().catch(error => setStatus(error.message || '初始化失败', 'error'));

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
