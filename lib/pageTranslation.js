import { PAGE_BATCH_CHARS, PAGE_BATCH_SIZE, planPageText } from './pageText.js';
import { isPageChange, pageBlocks, renderBlock } from './pageBlocks.js';

export function createPageTranslation({ send, cancel, notify }) {
  let enabled = false;
  let records = new Map();
  let units = new Map();
  const jobs = new Map();
  const visible = new Set();
  const cache = new Map();
  let observer, viewport, scanTimer, retryTimer;
  let blocked = '', retryAt = 0, sequence = 0;
  let setup = '', firstBatch = false;

  function state() {
    let count = 0, failed = 0;
    for (const record of records.values()) {
      if (record.parts.every(part => part.value)) count++;
      else if (record.parts.some(part => part.error)) failed++;
    }
    return {
      pageTranslated: enabled, count, failed, total: records.size, error: blocked, setup,
      pageTranslationInFlight: enabled && !blocked && (jobs.size > 0 || count + failed < records.size)
    };
  }

  function stopJob(id) {
    const group = jobs.get(id);
    if (!group) return;
    jobs.delete(id);
    for (const part of group) part.job = null;
    cancel(id);
  }

  function stop() {
    enabled = false;
    clearTimeout(scanTimer);
    clearTimeout(retryTimer);
    scanTimer = retryTimer = 0;
    observer?.disconnect();
    viewport?.disconnect();
    window.removeEventListener('pagehide', stop);
    for (const id of jobs.keys()) stopJob(id);
    for (const record of records.values()) record.slot?.remove();
    records.clear();
    units.clear();
    visible.clear();
    cache.clear();
    blocked = setup = '';
    retryAt = 0;
    return state();
  }

  function schedule(changes) {
    if (!enabled || scanTimer || !changes.some(isPageChange)) return;
    scanTimer = setTimeout(scan, 180);
  }

  function observe(root) {
    observer.observe(root, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-hidden', 'translate', 'contenteditable', 'inert', 'class', 'style']
    });
  }

  function scan() {
    clearTimeout(scanTimer);
    scanTimer = 0;
    observer.disconnect();
    observe(document.documentElement);
    const next = new Map();
    const needed = new Map();
    const hosts = new Set();
    const blocks = document.body ? pageBlocks(document.body, observe) : [];
    for (const block of blocks) {
      const { anchor, host, source, title } = block;
      const old = records.get(anchor);
      const same = old && old.source === source && old.title === title && old.host === host;
      const record = same ? old : block;
      if (!same) record.layout = planPageText(source);
      record.parts = record.layout.chunks.map(text => {
        const key = JSON.stringify([title, text]);
        if (!needed.has(key)) {
          const part = units.get(key) || { key, text, title, value: cache.get(key) || '', tries: 0 };
          part.hosts = [];
          needed.set(key, part);
        }
        const part = needed.get(key);
        part.hosts.push(host);
        return part;
      });
      hosts.add(host);
      next.set(anchor, record);
    }
    for (const [anchor, old] of records) {
      if (next.get(anchor) !== old) old.slot?.remove();
      if (!hosts.has(old.host)) {
        viewport.unobserve(old.host);
        visible.delete(old.host);
      }
    }
    for (const host of hosts) viewport.observe(host);
    records = next;
    units = needed;
    for (const [id, group] of jobs) {
      if (!group.some(part => units.get(part.key) === part)) stopJob(id);
    }
    pump();
  }

  function start(direct = false) {
    if (enabled) return state();
    if (!document.body) throw new Error('页面主体不可用');
    enabled = true;
    // Validate the first real batch before sending more text to a personal gateway.
    firstBatch = direct;
    observer = new MutationObserver(schedule);
    viewport = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
    });
    window.addEventListener('pagehide', stop);
    try {
      scan();
      return state();
    } catch (error) {
      stop();
      throw error;
    }
  }

  function retry(direct = false) {
    if (!enabled) return state();
    blocked = setup = '';
    firstBatch = direct;
    retryAt = 0;
    for (const part of units.values()) {
      part.error = '';
      part.tries = 0;
    }
    pump();
    return state();
  }

  function nextGroup(list) {
    const ready = part => !part.value && !part.job && !part.error;
    const onScreen = host => {
      if (visible.size) return visible.has(host);
      const rect = host.getBoundingClientRect();
      return rect.bottom >= 0 && rect.top < innerHeight;
    };
    let first = list.findIndex(part => ready(part) && part.hosts.some(onScreen));
    if (first < 0) first = list.findIndex(ready);
    if (first < 0) return null;
    const group = [list[first]];
    let length = list[first].text.length;
    for (let i = first + 1; i < list.length && group.length < PAGE_BATCH_SIZE; i++) {
      const part = list[i];
      if (!ready(part) || part.solo || group[0].solo || part.title !== group[0].title ||
          length + part.text.length > PAGE_BATCH_CHARS) break;
      length += part.text.length;
      group.push(part);
    }
    const prior = list[first - 1], after = list[first + group.length];
    const context = [
      group[0].title,
      prior?.title === group[0].title && prior.text.slice(-80),
      prior?.title === group[0].title && prior.value?.slice(-55),
      after?.title === group[0].title && after.text.slice(0, 65)
    ].filter(Boolean).join(' / ');
    return { group, context };
  }

  function pump() {
    if (!enabled) return;
    if (!blocked && retryAt > Date.now()) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(pump, retryAt - Date.now());
    } else if (!blocked && !scanTimer && jobs.size < 2) {
      const list = [...units.values()];
      while (jobs.size < (firstBatch ? 1 : 2)) {
        const batch = nextGroup(list);
        if (!batch) break;
        dispatch(batch.group, batch.context);
      }
    }
    for (const record of records.values()) renderBlock(record);
  }

  function pause(message, action = '') {
    blocked = message;
    setup = action;
    for (const id of jobs.keys()) stopJob(id);
    notify(message);
  }

  async function dispatch(group, context) {
    // The page's HTTP context may not expose crypto.randomUUID().
    // The background also scopes each ID by tab and document.
    const id = 'page-' + (++sequence);
    jobs.set(id, group);
    for (const part of group) part.job = id;
    try {
      const result = await send(id, group.map(part => part.text), context);
      if (!jobs.has(id)) return;
      if (!result?.success) throw Object.assign(new Error(result?.message || '网页翻译失败'), {
        status: result?.status, retryMs: result?.retryMs, setup: result?.setup, code: result?.code
      });
      firstBatch = false;
      if (!Array.isArray(result.items) || result.items.length !== group.length ||
          group.some((_, i) => !result.items[i]?.trim())) {
        if (group.length === 1) throw new Error('未收到完整译文');
        for (const part of group) part.solo = true;
        return;
      }
      group.forEach((part, i) => {
        if (units.get(part.key) !== part) return;
        part.value = result.items[i].trim();
        cache.set(part.key, part.value);
        if (cache.size > 500) cache.delete(cache.keys().next().value);
      });
    } catch (error) {
      if (!jobs.has(id)) return;
      if (error.setup || [401, 402, 403, 409].includes(error.status)) {
        pause(error.message, error.setup);
      } else if (error.status === 429) {
        if (group.some(part => part.tries >= 2)) pause('服务繁忙，请稍后重试');
        else {
          for (const part of group) part.tries++;
          retryAt = Date.now() + Math.max(error.retryMs || 0, 2000 * group[0].tries);
        }
      } else if (group.length > 1 && (error.status === 413 || (!error.code && [422, 502].includes(error.status)))) {
        for (const part of group) part.solo = true;
      } else if (error.status === 0 || error.status === 400 || error.code === 'provider') {
        pause(error.message);
      } else {
        for (const part of group) part.error = error.message;
      }
    } finally {
      if (jobs.delete(id)) for (const part of group) part.job = null;
      if (enabled) {
        // A framework may have recycled the node while this request ran.
        // Reconcile sources before allowing a late response to render.
        if (scanTimer) scan();
        else pump();
      }
    }
  }

  function settingsChanged() {
    if (!enabled || (!blocked && !state().failed)) return stop();
    pause('配置已更新，点击继续翻译剩余段落。');
  }

  return { start, stop, retry, state, settingsChanged };
}
