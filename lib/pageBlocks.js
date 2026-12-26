import { joinPageText, needsChinese, normalizeLines } from './pageText.js';

export const pageUI = '.extra-word-page-translation, .extra-word-page-translation-spinner, .bc-paragraph-star, .bc-paragraph-result';
export const exclude = [
  pageUI, '#anki-example-panel', '#anki-example-toast', '#deepseek-meaning-panel',
  '#yt-rt-translate-panel', '#yt-rt-translate-overlay', '#yt-rt-player-controls',
  'script', 'style', 'template', 'noscript', 'svg', 'canvas', 'iframe', 'object', 'video', 'audio',
  'form', 'input', 'button', 'textarea', 'select', 'option', 'pre', 'code', 'kbd', 'samp', 'math',
  '[hidden]', '[inert]', '[aria-hidden="true"]', '[translate="no" i]', '.notranslate',
  '[contenteditable]:not([contenteditable="false" i])', '[role="textbox"]', '[role="searchbox"]',
  '[role="button"]', '[role="toolbar"]', '[role="menu"]', '[role="menubar"]', '[role="dialog"]',
  'dialog', 'menu', '.ytp-caption-window-container', '#movie_player'
].join(',');
const heading = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
const block = 'p,li,blockquote,figcaption,summary,caption,td,th,dd,dt,address,article,section,main,' + heading;

export function isPageChange(change) {
  const target = change.target.nodeType === Node.TEXT_NODE ? change.target.parentElement : change.target;
  if (target?.closest?.(pageUI)) return false;
  if (change.type === 'attributes') {
    if (target.parentElement?.closest(exclude)) return false;
    if (['class', 'style'].includes(change.attributeName) && (!target.childNodes.length || target.matches(exclude))) return false;
    return true;
  }
  if (target?.closest?.(exclude)) return false;
  if (change.type === 'characterData') return true;
  return [...change.addedNodes, ...change.removedNodes].some(node =>
    node.nodeType === Node.TEXT_NODE || (node.nodeType === Node.ELEMENT_NODE && !node.matches(pageUI)));
}

function formatting(element) {
  if (element.matches(exclude) || element.isContentEditable) return null;
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0' ||
      style.contentVisibility === 'hidden') return null;
  return style.display;
}

// Walk the rendered text in document order. A run owns only its inline
// descendants, so a list item's introduction and its nested list both survive.
export function pageBlocks(body, observeRoot, shallow = false) {
  const blocks = [];
  let title = '';

  function visit(host, layout) {
    let text = '', anchor = null;
    let lastText = null, firstBreak = null, hasProse = false;
    const separateChildren = /flex|grid/.test(layout);
    const isHeading = host.matches(heading);
    function flush(boundary) {
      const source = normalizeLines(text);
      if (anchor && (!shallow || hasProse) && needsChinese(source)) {
        // Several paragraphs can share one outer span. Place each result after
        // the last complete inline node before the break, not after the span.
        if (boundary && anchor.contains(boundary)) {
          anchor = lastText;
          while (!anchor.parentNode.contains(boundary)) anchor = anchor.parentNode;
        }
        if (isHeading) title = source.slice(0, 80);
        blocks.push({ host, anchor, source, title });
      }
      text = '';
      anchor = null;
      lastText = firstBreak = null;
      hasProse = false;
    }
    function inline(node, outer) {
      if (node.nodeType === Node.TEXT_NODE) {
        // HTML formatting newlines normally render as spaces. Respect CSS
        // that explicitly preserves them, without using visual line wraps.
        const raw = node.data;
        const preserve = /[\r\n]/.test(raw) &&
          /^(pre|pre-line|pre-wrap|break-spaces)$/.test(getComputedStyle(node.parentElement || host).whiteSpace);
        text += preserve ? raw : raw.replace(/[\r\n]+/g, ' ');
        if (node.data.trim()) {
          anchor = outer;
          lastText = node;
          firstBreak = null;
          if (shallow) {
            if (!hasProse && /\p{L}/u.test(node.data) && !node.parentElement.closest('a,[role="link"]')) hasProse = true;
          }
        }
        return;
      }
      if (!(node instanceof HTMLElement) || node.matches(pageUI)) return;
      if (node.tagName === 'BR') {
        if (!formatting(node)) return;
        if (firstBreak) {
          flush(firstBreak);
        } else {
          text += '\n';
          if (!shallow || !node.closest('a,[role="link"]')) firstBreak = node;
        }
        return;
      }
      const display = formatting(node);
      if (!display) return;
      if (node.matches(block) || node.shadowRoot || separateChildren ||
          (node.tagName === 'A' && node.querySelector('div,p,h1,h2,h3,h4,h5,h6')) ||
          !['inline', 'contents', 'inline-block'].includes(display)) {
        flush(node);
        if (!shallow) visit(node, display);
        return;
      }
      for (const child of node.childNodes) inline(child, outer);
    }
    function children(parent) {
      for (const node of parent.childNodes) {
        if (host.tagName === 'DETAILS' && !host.open && node.nodeName !== 'SUMMARY') continue;
        inline(node, node);
      }
      flush();
    }
    children(host);
    if (!shallow && host.shadowRoot) {
      observeRoot(host.shadowRoot);
      children(host.shadowRoot);
    }
  }
  const layout = formatting(body);
  if (layout && (!shallow || ['block', 'list-item', 'flow-root', 'table-cell', '-webkit-box'].includes(layout))) visit(body, layout);
  return blocks;
}

export function renderBlock(record) {
  const { anchor, parts } = record;
  const complete = parts.every(part => part.value);
  const busy = !complete && parts.some(part => part.job);
  if (!anchor.isConnected || (!complete && !busy)) {
    record.slot?.remove();
    record.slot = null;
    return;
  }
  if (!record.slot) {
    const slot = document.createElement('span');
    slot.translate = false;
    slot.lang = 'zh-Hans';
    slot.dir = 'ltr';
    record.slot = slot;
  }
  const slot = record.slot;
  const className = complete ? 'extra-word-page-translation' : 'extra-word-page-translation-spinner';
  if (slot.className !== className) {
    slot.className = className;
    if (busy) slot.setAttribute('aria-hidden', 'true');
    else {
      slot.removeAttribute('aria-hidden');
      slot.textContent = joinPageText(parts.map(part => part.value), record.layout.lineEnds);
      // Document stylesheets don't reach a site's open shadow trees.
      if (anchor.getRootNode() instanceof ShadowRoot) {
        slot.style.cssText = 'display:block;white-space:pre-line;overflow-wrap:anywhere;line-height:1.7;margin-top:.3em;color:inherit';
      }
    }
  }
  // Keep translations inside the original cell, list item or grid card.
  // Wrapping or moving the author's nodes would break links and event listeners.
  if (anchor.nextSibling !== slot) anchor.after(slot);
}
