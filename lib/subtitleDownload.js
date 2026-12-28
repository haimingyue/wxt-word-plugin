import { subtitleFile } from './subtitleFile.js';

function save(file) {
  const link = document.createElement('a');
  link.download = file.name;
  link.href = URL.createObjectURL(file);
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}

export function mountSubtitleDownload(panel, read, queue, notify) {
  const toggle = panel.querySelector('[data-yt-download]');
  const controls = panel.querySelector('#yt-rt-download');
  controls.innerHTML = `
    <div class="yt-rt-download__choices">
      <select aria-label="字幕内容" data-mode>
        <option value="source">原文</option>
        <option value="bilingual">双语</option>
        <option value="translation">仅中文</option>
      </select>
      <select aria-label="文件格式" data-format>
        <option value="srt">SRT</option>
        <option value="vtt">WebVTT</option>
        <option value="txt">TXT 纯文本</option>
      </select>
    </div>
    <div role="status" data-summary></div>
    <div class="yt-rt-download__actions">
      <button type="button" class="yt-rt-btn" data-partial>仅下载已译</button>
      <button type="button" class="yt-rt-btn" data-save></button>
    </div>`;
  const mode = controls.querySelector('[data-mode]');
  const format = controls.querySelector('[data-format]');
  const summary = controls.querySelector('[data-summary]');
  const saveButton = controls.querySelector('[data-save]');
  const partialButton = controls.querySelector('[data-partial]');
  let active = null;

  function refresh() {
    if (controls.hidden) return;
    const { items, live, canTranslate } = active || read();
    const done = items.reduce((n, item) => n + Number(!!item.translation), 0);
    const missing = mode.value !== 'source' && done < items.length;
    const scope = live ? '实时 CC 已收录' : '完整字幕';
    const info = [scope + ' ' + items.length + ' 句'];
    if (live && format.value !== 'txt') info.push('时间为估算值');
    if (active) info.push('正在补译，已译 ' + done + ' / ' + items.length + ' 句');
    else if (missing) {
      info.push('已译 ' + done + ' 句');
      info.push(canTranslate ? '补译剩余 ' + (items.length - done) + ' 句会使用 AI 额度' : '请在插件设置中检查翻译服务');
    }
    summary.textContent = items.length ? info.join(' · ') : '暂无字幕，请点击「加载字幕」或等待第一句结束。';
    partialButton.hidden = !!active || !missing || !done;
    mode.disabled = format.disabled = !!active;
    saveButton.disabled = !active && (!items.length || (missing && !canTranslate));
    saveButton.textContent = active ? '停止补译' : missing ? '补译并下载' : '下载 ' + format.value.toUpperCase();
    toggle.textContent = active ? '补译中' : '下载字幕';
  }

  function close() {
    if (active) queue.cancelCompletion();
    active = null;
    controls.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.textContent = '下载字幕';
  }

  async function download(event) {
    if (!event.isTrusted || controls.hidden || panel.classList.contains('is-hidden')) return;
    if (active) {
      queue.cancelCompletion();
      return;
    }
    const partial = event.currentTarget === partialButton;
    const state = read();
    const snapshot = { ...state, items: state.items.slice(), mode: mode.value, format: format.value, partial };
    if (!snapshot.items.length) return refresh();
    try {
      if (!partial && snapshot.mode !== 'source' && snapshot.items.some(item => !item.translation)) {
        if (!snapshot.canTranslate || saveButton.textContent !== '补译并下载') return refresh();
        active = snapshot;
        refresh();
        await queue.complete(snapshot.items);
        if (active !== snapshot || read().videoId !== snapshot.videoId) return;
      }
      save(subtitleFile(snapshot));
      close();
    } catch (error) {
      if (error.name !== 'AbortError') notify(error.message || '下载失败，请重试');
    } finally {
      if (active === snapshot) active = null;
      refresh();
    }
  }

  toggle.addEventListener('click', () => {
    if (!controls.hidden) {
      if (!active) close();
      else saveButton.focus();
      return;
    }
    controls.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    refresh();
  });
  controls.addEventListener('change', refresh);
  controls.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape' && !active) {
      close();
      toggle.focus();
    }
  });
  saveButton.addEventListener('click', download);
  partialButton.addEventListener('click', download);
  return { refresh, close };
}
