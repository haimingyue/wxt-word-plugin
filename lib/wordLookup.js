// The popover and the modal share the same controls and live results. Changing
// views must never start another translation, dictionary or history request.
const paths = {
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  close: '<path d="m4 4 16 16M4 20 20 4"/>',
  collapse: '<path d="M4 20l6-6m-6 0h6v6M20 4l-6 6m0-6v6h6"/>',
  sound: '<path fill="currentColor" d="M2 9h4l6-5v16l-6-5H2z"/><path d="M16 9q3 3 0 6m3-9q6 6 0 12"/>',
  star: '<path d="M12 2l3.1 6.4 7 1-5.1 5 1.2 7L12 18l-6.2 3.4 1.2-7-5.1-5 7-1z"/>',
  send: '<path d="M22 2 2 10l8 4 4 8zM10 14 22 2"/>',
  arrow: '<path stroke-width="2.5" d="M4 12h16m-7-7 7 7-7 7"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  page: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>'
};

function icon(name, size = 17) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}

function writeSentence(container, { sentence, word, targetStart }) {
  // The API uses code points, while JS string offsets count UTF-16 code units.
  const points = Array.from(sentence);
  const end = targetStart + Array.from(word).length;
  const match = points.slice(targetStart, end).join('');
  if (!Number.isInteger(targetStart) || match.toLowerCase() !== word.toLowerCase()) {
    container.textContent = sentence;
    return;
  }
  const mark = document.createElement('mark');
  mark.textContent = match;
  container.replaceChildren(points.slice(0, targetStart).join(''), mark, points.slice(end).join(''));
}

export function createWordLookup(data) {
  const panel = document.createElement('dialog');
  panel.className = 'bc-lookup';
  panel.lang = 'zh-CN';
  panel.translate = false;
  panel.setAttribute('aria-labelledby', 'bc-lookup-word');
  panel.innerHTML = `
    <div class="bc-sheet">
      <div class="bc-heading">
        <strong id="bc-lookup-word" lang="en"></strong>
        <span class="bc-quick" data-summary></span>
        <div class="bc-audio">
          <span data-phonetic></span>
          <button type="button" data-tts-word title="读单词" aria-label="读单词">${icon('sound', 19)}</button>
        </div>
        <div class="bc-tools">
          <button type="button" data-more title="更多操作" aria-label="更多操作" aria-expanded="false">${icon('more', 19)}</button>
          <button type="button" data-collapse class="bc-detail" title="收起详情" aria-label="收起详情">${icon('collapse', 19)}</button>
          <button type="button" data-close class="bc-detail" title="关闭" aria-label="关闭">${icon('close', 20)}</button>
          <div class="bc-menu" hidden>
            <button type="button" data-tts-accent></button>
            <button type="button" data-tts-sentence>读句子</button>
            <button type="button" data-translate>翻译整句</button>
            <button type="button" data-parse>句子解析</button>
            <button type="button" class="bc-quick" data-close>关闭</button>
          </div>
        </div>
      </div>
      <div class="bc-detail" data-meta></div>
      <div class="bc-body">
        <div class="bc-main">
          <div class="bc-quick bc-row"><span>词典义</span><span data-brief>正在查词…</span></div>
          <div class="bc-row" role="status">
            <span class="bc-quick">本句</span><strong class="bc-detail">本句含义</strong>
            <span data-meaning>正在查询句中义…</span>
          </div>
          <div data-setup></div>
          <div class="bc-detail">
            <div data-original lang="en"></div>
            <div data-translation class="is-muted">点击“翻译整句”</div>
            <div data-notice role="status"></div>
            <div data-parse-result></div>
            <div class="bc-context">
              <strong>辨析句中义</strong><span>结合词典再调用一次 AI</span>
              <button type="button" data-precise>深入判断</button>
            </div>
            <div class="bc-definitions">
              <strong>词典义项</strong>
              <div data-dictionary>正在查词…</div>
              <span>以下为全部词典义项，未必适用于本句。</span>
            </div>
            <button type="button" data-full aria-expanded="false">
              <strong>英文释义</strong><span>展开</span>${icon('down', 15)}
            </button>
            <div data-english hidden></div>
          </div>
        </div>
        <div class="bc-detail bc-source">
          <strong data-source-heading>本次查词</strong>
          <div data-source-subtitle>当前网页中的语境</div>
          <div data-contexts></div>
        </div>
      </div>
      <div class="bc-actions">
        <button type="button" data-add-vocab title="加入 Anki 生词本，已有单词只追加例句">
          <span class="bc-quick">${icon('star')}生词本</span><span class="bc-detail">加入生词本<small>新建或追加例句</small></span>
        </button>
        <button type="button" data-send-anki title="追加例句到 Anki 主卡">
          <span class="bc-quick">${icon('send', 16)}追加主卡</span><span class="bc-detail">追加主卡例句<small>仅更新已有主卡</small></span>
        </button>
        <button type="button" class="bc-quick" data-details aria-haspopup="dialog">查看详情 ${icon('arrow', 14)}</button>
        <button type="button" class="bc-detail" data-phrase>检测短语</button>
      </div>
      <div data-anki-target hidden></div>
      <div data-feedback role="status"></div>
    </div>`;
  panel.querySelector('#bc-lookup-word').textContent = data.word;
  writeSentence(panel.querySelector('[data-original]'), data);
  renderSources(panel, [{ ...data, time: new Date() }]);
  return panel;
}

function renderSources(panel, sources) {
  panel.querySelector('[data-contexts]').replaceChildren(...sources.map(item => {
    const line = document.createElement('div');
    line.className = 'bc-source-item';
    line.innerHTML = `<div lang="en"></div><div class="bc-origin">${icon('page', 13)}<span></span></div><time></time>`;
    writeSentence(line.firstChild, item);
    const label = line.querySelector('span');
    label.textContent = item.sourceTitle || location.hostname;
    label.title = label.textContent;
    line.querySelector('time').textContent = item.time.toLocaleString('zh-CN', { hour12: false });
    return line;
  }));
}

// Only keep successfully recorded lookups from this document in memory.
// Do not fetch other pages' private history into an arbitrary host page.
export function createPageLookups() {
  let url;
  const words = new Map();
  return {
    clear() { words.clear(); },
    recorded(panel, data) {
      if (data.sourceUrl !== location.href) return;
      if (url !== location.href) {
        url = location.href;
        words.clear();
      }
      const key = data.word.toLowerCase();
      const recent = words.get(key) || [];
      recent.unshift({ ...data, time: new Date() });
      recent.length = Math.min(5, recent.length);
      words.set(key, recent);
      if (words.size > 64) words.delete(words.keys().next().value);
      if (!panel.isConnected) return;
      panel.querySelector('[data-source-heading]').textContent = '过去查过';
      panel.querySelector('[data-source-subtitle]').textContent = '本页最近查词，含本次';
      renderSources(panel, recent);
    }
  };
}

export function toggleEnglish(panel, expanded) {
  const button = panel.querySelector('[data-full]');
  button.setAttribute('aria-expanded', String(expanded));
  button.querySelector('span').textContent = expanded ? '收起' : '展开';
  const english = panel.querySelector('[data-english]');
  english.hidden = !expanded;
  if (expanded && panel.matches(':modal')) {
    const scrollArea = panel.querySelector(matchMedia('(max-width: 660px)').matches ? '.bc-body' : '.bc-main');
    const delta = english.getBoundingClientRect().bottom - scrollArea.getBoundingClientRect().bottom;
    if (delta > 0) scrollArea.scrollTop += Math.min(delta + 6, button.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top);
  }
}

export function renderDictionary(panel, entry, tags, full) {
  const chinese = (entry.translation || '词典暂无中文释义').replace(/\\n/g, '\n');
  panel.querySelector('[data-meta]').textContent = tags.join(' · ');
  panel.querySelector('[data-summary]').textContent = entry.coca_rank ? 'COCA ' + entry.coca_rank : tags[0] || '';
  panel.querySelector('[data-brief]').textContent = chinese.split('\n').find(Boolean) || chinese;
  panel.querySelector('[data-dictionary]').textContent = chinese;
  if (full) {
    const text = [entry.definition, entry.detail, entry.exchange].filter(Boolean).join('\n').replace(/\\n/g, '\n');
    panel.querySelector('[data-english]').textContent = text || '暂无英文释义';
    toggleEnglish(panel, true);
  }
}

export function createSentenceLookup(sentence) {
  const panel = document.createElement('dialog');
  panel.className = 'bc-lookup bc-sentence';
  panel.lang = 'zh-CN';
  panel.translate = false;
  panel.setAttribute('aria-label', '划句翻译');
  panel.innerHTML = `
    <div class="bc-sheet">
      <div class="bc-sentence-head">
        <strong>划句翻译</strong>
        <button type="button" data-tts-sentence aria-label="读句子" title="读句子">${icon('sound', 17)}</button>
        <button type="button" data-close aria-label="关闭" title="关闭">${icon('close', 16)}</button>
      </div>
      <div lang="en" data-original></div>
      <div data-translation role="status"></div>
      <div data-parse-result></div>
      <div class="bc-sentence-footer">
        <button type="button" data-tts-accent></button>
        <button type="button" data-translate>重新翻译</button>
        <button type="button" data-parse>句子解析</button>
      </div>
    </div>`;
  panel.querySelector('[data-original]').textContent = sentence;
  return panel;
}

export function mountLookup(panel, initialRect, anchorElement, dismiss) {
  const selection = window.getSelection();
  const range = !anchorElement && selection?.rangeCount && !selection.isCollapsed
    ? selection.getRangeAt(0).cloneRange() : null;
  const sheet = panel.querySelector('.bc-sheet');
  const details = panel.querySelector('[data-details]');
  const collapse = panel.querySelector('[data-collapse]');
  const more = panel.querySelector('[data-more]');
  const menu = panel.querySelector('.bc-menu');
  const controller = new AbortController();
  const { signal } = controller;
  const viewport = window.visualViewport;
  const highlight = range && window.Highlight ? new Highlight(range) : null;
  panel.classList.toggle('has-range', !!range);
  if (highlight) CSS.highlights.set('bc-lookup-selection', highlight);

  function place() {
    if (panel.classList.contains('is-expanded') || !panel.isConnected) return;
    const rangeRect = range?.getBoundingClientRect();
    const rect = (anchorElement?.isConnected && anchorElement.getBoundingClientRect())
      || (rangeRect?.height && rangeRect) || initialRect;
    const x = viewport?.offsetLeft || 0;
    const y = viewport?.offsetTop || 0;
    const width = (viewport?.width || document.documentElement.clientWidth) - 24;
    const bottom = y + (viewport?.height || innerHeight) - 12;
    const center = rect ? rect.left + rect.width / 2 : x + 162;
    const w = Math.min(details ? 300 : 368, width);
    const left = Math.max(x + 12, Math.min(center - w / 2, x + 12 + width - w));
    panel.style.setProperty('--bc-width', w + 'px');
    const above = rect ? rect.top - y - 22 : 0;
    const below = rect ? bottom - rect.bottom - 10 : bottom - y - 12;
    const under = above < sheet.scrollHeight + 2 && below > above;
    const available = Math.min(bottom - y - 12, Math.max(120, under ? below : above));
    panel.style.setProperty('--bc-height', available + 'px');
    panel.style.setProperty('--bc-arrow', Math.min(w - 16, Math.max(16, center - left)) + 'px');
    panel.classList.toggle('is-below', under);
    panel.classList.toggle('has-anchor', !!rect);
    const top = !rect ? y + 12 : under ? rect.bottom + 10 : rect.top - sheet.offsetHeight - 10;
    panel.style.setProperty('--bc-x', left + 'px');
    panel.style.setProperty('--bc-y', Math.max(y + 12, Math.min(top, bottom - sheet.offsetHeight)) + 'px');
  }

  function setMenu(open) {
    if (!menu) return;
    menu.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
    if (open) menu.firstElementChild.focus({ preventScroll: true });
  }

  function setExpanded(expand) {
    setMenu(false);
    panel.close();
    panel.classList.toggle('is-expanded', expand);
    sheet.scrollTop = 0;
    if (expand) {
      panel.showModal();
      collapse.focus({ preventScroll: true });
    } else {
      panel.setAttribute('open', '');
      place();
      details.focus({ preventScroll: true });
    }
  }

  details?.addEventListener('click', () => setExpanded(true));
  collapse?.addEventListener('click', () => setExpanded(false));
  more?.addEventListener('click', () => setMenu(menu.hidden));
  // Translate and parse have their output in the detail view.
  menu?.addEventListener('click', event => {
    if (!event.target.closest('button')) return;
    setMenu(false);
    if (event.target.closest('[data-translate],[data-parse]') && !panel.matches(':modal')) setExpanded(true);
    else more.focus({ preventScroll: true });
  }, true);
  panel.addEventListener('click', event => {
    if (!event.target.closest('.bc-tools')) setMenu(false);
    if (event.target === panel) {
      const box = panel.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) dismiss();
    }
  });
  panel.addEventListener('cancel', event => {
    event.preventDefault();
    if (details) setExpanded(false);
    else dismiss();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !panel.isConnected) return;
    event.preventDefault();
    event.stopPropagation();
    if (menu && !menu.hidden) {
      setMenu(false);
      more.focus({ preventScroll: true });
    } else if (panel.matches(':modal')) setExpanded(false);
    else dismiss();
  }, { capture: true, signal });
  const observer = new ResizeObserver(place);
  observer.observe(sheet);
  window.addEventListener('resize', place, { signal });
  window.addEventListener('scroll', place, { capture: true, passive: true, signal });
  viewport?.addEventListener('resize', place, { signal });
  viewport?.addEventListener('scroll', place, { signal });
  panel.setAttribute('open', '');
  place();
  panel._dispose = () => {
    controller.abort();
    panel._translation?.abort();
    observer.disconnect();
    clearTimeout(panel.querySelector('[data-feedback]')?._timer);
    if (highlight && CSS.highlights.get('bc-lookup-selection') === highlight) CSS.highlights.delete('bc-lookup-selection');
    panel.close();
  };
}
