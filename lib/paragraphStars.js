import { exclude, isPageChange, pageBlocks, pageUI } from './pageBlocks.js';

const paragraphs = 'p,li,dd,blockquote,figcaption,[role="paragraph"],div,span';
const skip = exclude + ',a,nav,header,footer,label,summary,[role="link"],[role="navigation"],' +
  '.reader-paragraph-actions,.study-sentence-translations';
const words = /[a-z]+(?:['’-][a-z]+)*/gi;

function readParagraph(host) {
  if (!host.isConnected || host.closest(skip) || host.isContentEditable ||
      host.querySelector('.reader-paragraph-actions,.study-sentence-translate')) return;
  if (host.closest('details:not([open])') || !host.getClientRects().length) return;
  // One inline run only. Never add a grid item, wrap a link, or split a text node.
  const runs = pageBlocks(host, null, true);
  if (runs.length !== 1) return;
  const block = runs[0];
  const count = block.source.match(words)?.length || 0;
  if (count < 2 || (count < 5 && !/[.!?…]["’”')\]]?$/.test(block.source) &&
      !host.matches('p,blockquote,figcaption,[role="paragraph"]'))) return;
  if (block.anchor instanceof Element && block.anchor.matches('a') &&
      block.anchor.textContent.trim() === block.source) return;
  return block;
}

function close(record) {
  record.controller?.abort();
  record.controller = null;
  record.slot?.remove();
  record.slot = null;
  record.button.setAttribute('aria-expanded', 'false');
  record.button.removeAttribute('aria-busy');
  record.button.title = '翻译本段';
}

export function createParagraphStars(translate) {
  const records = new Map();
  const dirty = new Set();
  const added = new Set();
  let observer, timer, prune;

  function remove(record) {
    close(record);
    record.button.remove();
    records.delete(record.host);
  }

  async function open(record) {
    const { button, host, anchor, source } = record;
    const controller = new AbortController();
    const { signal } = controller;
    record.controller = controller;
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-busy', 'true');
    button.title = '正在翻译，点击取消';
    const slot = document.createElement('span');
    record.slot = slot;
    slot.className = 'bc-paragraph-result';
    slot.translate = false;
    slot.lang = 'zh-Hans';
    slot.setAttribute('role', 'status');
    slot.textContent = '正在翻译…';
    button.after(slot);
    try {
      const result = await translate(source, signal);
      if (signal.aborted) return;
      const current = readParagraph(host);
      if (current?.source !== source || current.anchor !== anchor) {
        reconcile(host, current);
        return;
      }
      slot.textContent = result;
    } catch (error) {
      if (signal.aborted) return;
      slot.textContent = error.message || '翻译失败';
      slot.classList.add('is-error');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = '重试';
      retry.addEventListener('click', event => {
        if (!event.isTrusted || records.get(host) !== record) return;
        event.stopPropagation();
        close(record);
        button.focus({ preventScroll: true });
        toggle(record);
      });
      slot.append(retry);
    } finally {
      if (!signal.aborted) {
        record.controller = null;
        button.removeAttribute('aria-busy');
        button.title = '收起本段译文';
      }
    }
  }

  function toggle(record) {
    if (record.slot) return close(record);
    const current = readParagraph(record.host);
    if (records.get(record.host) !== record || current?.source !== record.source ||
        current.anchor !== record.anchor) return reconcile(record.host, current);
    void open(record);
  }

  function reconcile(host, block) {
    const old = records.get(host);
    if (old && block && old.source === block.source && old.anchor === block.anchor &&
        old.anchor.nextSibling === old.button && (!old.slot || old.slot.isConnected)) return;
    if (old) remove(old);
    if (!block) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bc-paragraph-star';
    button.translate = false;
    button.title = '翻译本段';
    button.setAttribute('aria-label', '翻译本段');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', event => {
      if (!event.isTrusted || records.get(host) !== block) return;
      event.preventDefault();
      event.stopPropagation();
      toggle(block);
    });
    block.button = button;
    records.set(host, block);
    block.anchor.after(button);
  }

  // Narrow the work on live sites to newly inserted subtrees and changed
  // paragraphs. Avoid measuring every wrapper div on the page.
  function collect(host) {
    if (records.has(host) || !host.matches('div,span') ||
        [...host.childNodes].some(n => n.nodeType === Node.TEXT_NODE && /[a-z]{2}/i.test(n.data))) {
      dirty.add(host);
    }
  }

  function flush() {
    timer = 0;
    for (const root of added) {
      if (!root.isConnected || root.closest(skip)) continue;
      if (root.matches(paragraphs)) collect(root);
      root.querySelectorAll(paragraphs).forEach(collect);
    }
    added.clear();
    if (prune) {
      for (const record of records.values()) {
        if (!record.host.isConnected || !record.button.isConnected) dirty.add(record.host);
      }
      prune = false;
    }
    // Batch all geometry reads before any insertions. A long article should
    // not force a fresh layout for every paragraph.
    const updates = Array.from(dirty, host => [host, readParagraph(host)]);
    dirty.clear();
    for (const [host, block] of updates) reconcile(host, block);
  }

  function changed(changes) {
    for (const change of changes) {
      if (!isPageChange(change)) continue;
      if (change.removedNodes.length) prune = true;
      const target = change.target instanceof Element ? change.target : change.target.parentElement;
      if (!target) continue;
      const host = target.closest(paragraphs);
      if (host) collect(host);
      // Text can change inside several nested formatting spans.
      for (let parent = host?.parentElement; parent; parent = parent.parentElement) {
        if (records.has(parent)) dirty.add(parent);
        if (parent.matches('p,li,dd,blockquote,figcaption,[role="paragraph"]')) {
          collect(parent);
          break;
        }
      }
      if (change.type === 'attributes') {
        added.add(target);
        for (const item of records.keys()) if (target.contains(item)) dirty.add(item);
      }
      for (const node of change.addedNodes) {
        if (node instanceof HTMLElement && !node.matches(pageUI)) added.add(node);
      }
    }
    if (!timer && (dirty.size || added.size || prune)) timer = setTimeout(flush, 140);
  }

  function setEnabled(enabled) {
    if (enabled === !!observer) return;
    if (!enabled) {
      observer.disconnect();
      observer = null;
      clearTimeout(timer);
      timer = 0;
      prune = false;
      dirty.clear();
      added.clear();
      for (const record of records.values()) remove(record);
      return;
    }
    if (!document.body) return;
    observer = new MutationObserver(changed);
    observer.observe(document.documentElement, {
      childList: true, characterData: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-hidden', 'translate', 'contenteditable', 'inert']
    });
    added.add(document.body);
    flush();
  }

  return { setEnabled };
}
