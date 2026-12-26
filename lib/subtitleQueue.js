// A cue owns its translation. An old response must never become the current
// subtitle merely because it arrived last.
export function cueAt(items, seconds) {
  // Chrome can truncate an interpolated seek target to whole microseconds.
  // A pause immediately after the seek should still show the selected sentence.
  const latestStart = seconds + 0.000001;
  let low = 0, high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (items[mid].videoTimeSeconds <= latestStart) low = mid + 1;
    else high = mid;
  }
  const index = low - 1;
  const cue = items[index];
  return cue && seconds < cue.endTimeSeconds ? index : -1;
}

export function createSubtitleQueue({ send, cancel, changed, report, now = Date.now }) {
  const jobs = new Map();
  let attempts = new WeakMap();
  let blockedUntil = 0;
  let stopped = false;
  let latency = 2500;
  let latest = null;
  let retryTimer;
  let completion = null;

  // One optional background batch shares the playback queue's two slots.
  // Snapshot the rows, but keep their object identities for in-flight reuse.
  function complete(items) {
    if (completion || stopped) return Promise.reject(new Error('请检查翻译设置后点击「刷新字幕」'));
    return new Promise((resolve, reject) => {
      completion = { items: items.slice(), resolve, reject, id: null };
      pump();
    });
  }

  function cancelCompletion(error = new DOMException('已停止补译', 'AbortError')) {
    if (!completion) return;
    const task = completion;
    completion = null;
    drop(task.id);
    task.reject(error);
  }

  function drop(id) {
    if (!jobs.delete(id)) return;
    cancel(id);
  }

  function reset() {
    cancelCompletion();
    for (const id of jobs.keys()) drop(id);
    clearTimeout(retryTimer);
    attempts = new WeakMap();
    blockedUntil = 0;
    stopped = false;
    latest = null;
    report('');
  }

  function scheduleRetry(ms) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => pump(), Math.max(10, ms));
  }

  // Retry only the current failed live cue, never the archived backlog.
  function retryLiveCue(item) {
    if (stopped || !latest?.live || !item?.error || latest.items[latest.index] !== item ||
        (attempts.get(item)?.count || 0) < 3) return;
    attempts.delete(item);
    item.error = '';
    changed(item);
    pump();
  }

  async function dispatch(group, items, task = null) {
    const first = group[0].index, last = group.at(-1).index;
    const context = list => list.map(item => item.source).join(' ').slice(0, 400);
    const batch = {
      items: group.map(({ index, source }) => ({ id: String(index), text: source })),
      context_before: context(items.slice(Math.max(0, first - 2), first)),
      context_after: context(items.slice(last + 1, last + 3))
    };
    const id = crypto.randomUUID();
    const start = now();
    jobs.set(id, group);
    if (task) task.id = id;
    try {
      const result = await send(id, batch);
      if (!jobs.has(id)) return;
      const translations = new Map(result.map(value => [value.id, value.text]));
      if (result.length !== group.length || translations.size !== group.length || group.some(({ index }) => !translations.get(String(index))?.trim())) {
        throw new Error('字幕译文编号不完整');
      }
      latency = Math.min(12000, latency * 0.6 + (now() - start) * 0.4);
      if (blockedUntil <= now()) report('');
      for (const { item, source, index } of group) {
        if (item.source !== source) continue;
        attempts.delete(item);
        item.error = '';
        item.translation = translations.get(String(index)).trim();
        changed(item);
      }
    } catch (error) {
      if (!jobs.has(id)) return;
      if (error.code === 'configuration' || [401, 402, 403, 409].includes(error.status)) {
        stopped = true;
        cancelCompletion(error);
        for (const other of jobs.keys()) if (other !== id) drop(other);
        report(error.message);
        return;
      }
      const busy = error.status === 429;
      const delay = busy ? 2500 : 750;
      for (const { item, source } of group) {
        if (item.source !== source) continue;
        const count = 1 + (attempts.get(item)?.count || 0);
        const wait = Math.max(error.retryMs || 0, delay * 2 ** Math.min(4, count - 1));
        attempts.set(item, { count, until: now() + wait });
        if (count >= 3) {
          item.error = '此句暂时无法翻译，请点击「刷新字幕」重试';
          changed(item);
        }
        if (busy || !error.status || error.status >= 500) blockedUntil = Math.max(blockedUntil, now() + wait);
      }
      report(error.message || '翻译暂不可用');
      scheduleRetry(Math.max(delay, blockedUntil - now()));
    } finally {
      if (jobs.delete(id)) pump();
    }
  }

  function pump() {
    if (stopped || blockedUntil > now()) return;
    if (latest) pumpPlayback();
    const task = completion;
    if (!task || jobs.has(task.id)) return;
    const { items } = task;
    const start = items.findIndex(item => !item.translation);
    if (start === -1) {
      completion = null;
      task.resolve();
      return;
    }
    if (jobs.size >= 2) return;
    const item = items[start];
    const retry = attempts.get(item);
    if (item.error || retry?.count >= 3 || !item.source || item.source.length > 6000) {
      cancelCompletion(new Error(item.error || '无法补译，请点击「刷新字幕」重试'));
      return;
    }
    if (retry?.until > now()) {
      scheduleRetry(retry.until - now());
      return;
    }
    const pending = new Set(Array.from(jobs.values()).flat().map(entry => entry.item));
    const group = collectBatch(items, start, items.length, pending, Infinity, retry ? 1 : 10);
    if (group.length) dispatch(group, items, task);
  }

  function collectBatch(items, start, end, pending, through, limit) {
    const group = [];
    let chars = 0;
    for (let i = start; i < end && group.length < limit; i++) {
      const next = items[i];
      if (next.videoTimeSeconds > through || pending.has(next) || next.translation || next.error ||
          (group.length && attempts.has(next)) || !next.source || chars + next.source.length > (group.length ? 1800 : 6000)) break;
      group.push({ item: next, source: next.source, index: i });
      chars += next.source.length;
    }
    return group;
  }

  function pumpPlayback() {
    const { items, index, seconds, rate, paused, live } = latest;
    const horizon = paused ? 8 : Math.min(60, Math.max(18, latency / 1000 * 4 + 8) * rate);
    const through = seconds + horizon;
    // Wait until the buffer is about half full before topping it up. Otherwise
    // every cue entering the horizon would create a separate AI call.
    const refillAt = paused ? through : seconds + horizon * 0.55;
    const pending = new Set();
    for (const group of jobs.values()) {
      for (const { item, source } of group) if (item.source === source) pending.add(item);
    }
    if (live) {
      // A single roll-up may finish multiple sentences. Translate the most
      // recent one first, then fill every remaining completed row.
      for (let i = index; i >= 0 && jobs.size < 2; i--) {
        const item = items[i], retry = attempts.get(item);
        if (item.translation || pending.has(item) || retry?.count >= 3 || retry?.until > now() || !item.source) continue;
        dispatch([{ index: i, item, source: item.source }], items);
      }
      return;
    }
    const end = Math.min(items.length, index + 32);
    for (let i = index; i < end && jobs.size < 2;) {
      const item = items[i];
      if (item.videoTimeSeconds > refillAt) break;
      const retry = attempts.get(item);
      if (item.translation || pending.has(item) || retry?.count >= 3 || retry?.until > now() || !item.source) {
        i++;
        continue;
      }
      // Give the current cue its own request. Increase batch size as
      // the playback buffer fills.
      const lead = (item.videoTimeSeconds - seconds) / rate;
      const limit = i === index || retry ? 1 : lead < 5 ? 4 : 10;
      const group = collectBatch(items, i, end, pending, through, limit);
      if (group.length) {
        i += group.length;
        dispatch(group, items);
      } else {
        if (!item.error) {
          item.error = '本段字幕过长';
          changed(item);
        }
        i++;
      }
    }
  }

  function update({ items, index, seconds, rate = 1, paused = false, live = false, seek = false }) {
    if (index < 0 || !items[index]) {
      latest = null;
      if (seek) for (const id of jobs.keys()) if (id !== completion?.id) drop(id);
      if (completion) pump();
      return;
    }
    if (latest && latest.items !== items && !live) reset();
    latest = { items, index, seconds, rate: Math.max(0.25, rate || 1), paused, live };
    for (const [id, group] of jobs) {
      // Keep a useful batch across short seeks, discard requests from an
      // unrelated part of the timeline before reserving the two network slots.
      if (seek && id !== completion?.id && !group.some(entry => entry.index >= index && entry.index < index + 12)) drop(id);
    }
    pump();
  }
  return { update, reset, retryLiveCue, complete, cancelCompletion };
}
