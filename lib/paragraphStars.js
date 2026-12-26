import { exclude, isPageChange, pageBlocks, pageUI } from './pageBlocks.js';

const prose = 'p,li,dd,blockquote,figcaption,[role="paragraph"]';
const paragraphs = prose + ',div,span,article,section,main,td,body';
const inlineMarkup = 'span,b,strong,i,em,u,s,del,ins,mark,small,sub,sup,q,cite,abbr,time,font';
const skip = exclude + ',a,nav,header,footer,label,summary,[role="link"],[role="navigation"],' +
  '.reader-paragraph-actions,.study-sentence-translations';
const words = /[a-z]+(?:['’-][a-z]+)*/gi;

// Skip structural wrappers before measuring layout. A paragraph's text can
// be entirely inside spans or emphasis tags.
function hasInlineContent(host) {
  for (const node of host.childNodes) {
    if (node.nodeType === Node.TEXT_NODE ? /[a-z]/i.test(node.data) : node.matches?.(inlineMarkup)) return true;
  }
  return false;
}

function readParagraphs(host) {
  const semantic = host.matches(prose);
  if (!host.isConnected || (!semantic && !hasInlineContent(host)) || host.closest(skip) || host.isContentEditable ||
      host.querySelector('.reader-paragraph-actions,.study-sentence-translate')) return [];
  if (host.closest('details:not([open])') || !host.getClientRects().length) return [];
  // Short replies are common in prose. Keep the label filter for generic containers.
  return pageBlocks(host, null, true).filter(({ source }) =>
    semantic || /[.!?…]["’”')\]]?$/.test(source) || (source.match(words)?.length || 0) >= 5);
}

function close(record) {
  record.controller?.abort();
  record.controller = null;
  record.slot?.remove();
  record.slot = null;
  record.needsSetup = false;
  record.button.setAttribute('aria-expanded', 'false');
  record.button.removeAttribute('aria-busy');
  record.button.title = '翻译本段';
  record.button.setAttribute('aria-label', record.button.title);
}

export function createParagraphStars(translate, addSetupActions) {
  const records = new Map();
  const dirty = new Set();
  const added = new Set();
  let observer, timer, prune, lastSetup;

  function remove(record) {
    if (lastSetup === record) lastSetup = null;
    close(record);
    record.button.remove();
  }

  function isCurrent(record) {
    return records.get(record.host)?.get(record.anchor) === record;
  }

  function createSlot(record) {
    const { button } = record;
    button.setAttribute('aria-expanded', 'true');
    const slot = document.createElement('span');
    record.slot = slot;
    slot.className = 'bc-paragraph-result';
    slot.translate = false;
    slot.lang = 'zh-Hans';
    slot.setAttribute('role', 'status');
    button.after(slot);
    return slot;
  }

  function addRetry(record, label) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = label;
    retry.addEventListener('click', event => {
      if (!event.isTrusted || !isCurrent(record)) return;
      event.stopPropagation();
      close(record);
      record.button.focus({ preventScroll: true });
      toggle(record);
    });
    record.slot.append(retry);
  }

  async function open(record) {
    const { button, host, source } = record;
    const controller = new AbortController();
    const { signal } = controller;
    record.controller = controller;
    const slot = createSlot(record);
    slot.textContent = '正在翻译…';
    button.setAttribute('aria-busy', 'true');
    button.title = '正在翻译，点击取消';
    button.setAttribute('aria-label', button.title);
    try {
      const result = await translate(source, signal);
      if (signal.aborted) return;
      reconcile(host, readParagraphs(host));
      if (isCurrent(record)) slot.textContent = result;
    } catch (error) {
      if (signal.aborted) return;
      slot.textContent = error.message || '翻译失败';
      slot.classList.add('is-error');
      if (error.setup) {
        record.needsSetup = true;
        lastSetup = record;
        slot.addEventListener('click', event => {
          if (event.isTrusted && isCurrent(record)) lastSetup = record;
        }, true);
        addSetupActions(slot, error.setup);
      }
      if (error.setup !== 'account') addRetry(record, '重试');
    } finally {
      if (!signal.aborted) {
        record.controller = null;
        button.removeAttribute('aria-busy');
        button.title = slot.classList.contains('is-error') ? '收起翻译提示' : '收起本段译文';
        button.setAttribute('aria-label', button.title);
      }
    }
  }

  function toggle(record) {
    if (record.slot) return close(record);
    reconcile(record.host, readParagraphs(record.host));
    if (isCurrent(record)) void open(record);
  }

  function addButton(block) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bc-paragraph-star';
    button.translate = false;
    button.title = '翻译本段';
    button.setAttribute('aria-label', '翻译本段');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', event => {
      if (!event.isTrusted || !isCurrent(block)) return;
      event.preventDefault();
      event.stopPropagation();
      toggle(block);
    });
    block.button = button;
    block.anchor.after(button);
  }

  // A single container may hold multiple paragraphs separated by blank lines
  // or nested blocks. Keep translations on the runs that haven't changed.
  function reconcile(host, blocks) {
    const previous = records.get(host);
    if (!previous && !blocks.length) return;
    const next = new Map();
    for (const block of blocks) {
      const { anchor } = block;
      const old = previous?.get(anchor);
      if (old && old.source === block.source && anchor.nextSibling === old.button &&
          (!old.slot || old.button.nextSibling === old.slot)) {
        next.set(anchor, old);
      } else {
        addButton(block);
        next.set(anchor, block);
      }
    }
    if (previous) {
      for (const [anchor, old] of previous) if (next.get(anchor) !== old) remove(old);
    }
    if (next.size) records.set(host, next);
    else records.delete(host);
  }

  function flush() {
    timer = 0;
    for (const root of added) {
      if (!root.isConnected) continue;
      // A previously readable subtree may have just opted out of translation.
      if (root.closest(skip) && !root.querySelector('.bc-paragraph-star')) continue;
      if (root.matches(paragraphs)) dirty.add(root);
      root.querySelectorAll(paragraphs).forEach(host => dirty.add(host));
    }
    added.clear();
    if (prune) {
      for (const [host, runs] of records) {
        if (!host.isConnected || [...runs.values()].some(record => !record.button.isConnected)) dirty.add(host);
      }
      prune = false;
    }
    // Batch all geometry reads before any insertions. A long article should
    // not force a fresh layout for every paragraph.
    const updates = Array.from(dirty, host => [host, readParagraphs(host)]);
    dirty.clear();
    for (const [host, blocks] of updates) reconcile(host, blocks);
  }

  function changed(changes) {
    for (const change of changes) {
      if (!isPageChange(change) &&
          !(change.attributeName === 'class' && change.target.classList.contains('notranslate'))) continue;
      if (change.removedNodes.length) prune = true;
      const target = change.target instanceof Element ? change.target : change.target.parentElement;
      if (!target) continue;
      // The enclosing paragraph may have had no text on the first scan.
      for (let host = target.closest(paragraphs); host; host = host.parentElement?.closest(paragraphs)) {
        dirty.add(host);
        if (!host.matches('span')) break;
      }
      if (change.type === 'attributes') added.add(target);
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
      for (const runs of records.values()) for (const record of runs.values()) remove(record);
      records.clear();
      return;
    }
    if (!document.body) return;
    observer = new MutationObserver(changed);
    observer.observe(document.documentElement, {
      childList: true, characterData: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'open', 'aria-hidden', 'translate', 'contenteditable', 'inert', 'class', 'style']
    });
    added.add(document.body);
    flush();
  }

  // Retain only the failed position across a settings change. Never re-send text automatically.
  function pending() {
    if (!lastSetup?.needsSetup) return;
    const { host, anchor, source } = lastSetup;
    return { host, anchor, source };
  }

  function offerResume({ host, anchor, source }) {
    const record = records.get(host)?.get(anchor);
    if (!record || record.source !== source || record.slot) return;
    createSlot(record).textContent = '翻译设置已更新';
    record.button.title = '收起翻译提示';
    record.button.setAttribute('aria-label', record.button.title);
    addRetry(record, '翻译刚才这段');
  }

  return { setEnabled, pending, offerResume };
}
