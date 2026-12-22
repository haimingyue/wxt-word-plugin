import { needsChinese, splitPageText } from './pageText.js';
import { canLookupExpression } from './selection.js';

// A sentence can be selected without its final period. Preserve short phrase
// lookups inside a sentence, but translate a complete line as selected.
export function selectionKind(text, wholeLine = false) {
  if (!text || text.length > 2000) return '';
  if (text.length <= 64 && /^[A-Za-z][A-Za-z’‘'-]*$/.test(text)) return 'word';
  if (!needsChinese(text) || !/[A-Za-z].*\s.*[A-Za-z]/.test(text)) return '';
  if (!wholeLine && canLookupExpression(text) && text.split(' ').length <= 4) return 'phrase';
  return 'sentence';
}

// Explicit paragraph clicks and sentence selections share only exact matches.
// Do not send neighbouring paragraphs or the page title for either operation.
export function createReadingTranslation({ send, cancel }) {
  const cache = new Map();
  let sequence = 0;
  async function translate(text, signal, refresh = false) {
    signal.throwIfAborted();
    if (!refresh && cache.has(text)) return cache.get(text);
    const output = [];
    for (const part of splitPageText(text)) {
      const id = 'reading-' + ++sequence;
      const stop = () => cancel(id);
      signal.addEventListener('abort', stop, { once: true });
      try {
        const response = await send(id, [part], '');
        signal.throwIfAborted();
        if (!response?.success || !response.items?.[0]?.trim()) {
          throw new Error(response?.message || '未收到译文，请重试');
        }
        output.push(response.items[0].trim());
      } finally {
        signal.removeEventListener('abort', stop);
      }
    }
    const result = output.join('');
    cache.set(text, result);
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    return result;
  }
  return { translate, clear: () => cache.clear() };
}
