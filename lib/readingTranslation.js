import { joinPageText, needsChinese, normalizeLines, PAGE_BATCH_CHARS, PAGE_BATCH_SIZE, planPageText } from './pageText.js';
import { canLookupExpression } from './selection.js';

// A drag often includes the closing quote or punctuation after a word.
// Keep punctuation in multi-word selections and in the surrounding sentence.
export function readingSelectionText(raw) {
  const text = normalizeLines(raw);
  if (text.length > 2000) return '';
  if (/\s/.test(text)) return text;
  return text.replace(/^[\p{Ps}\p{Pi}"']+|[\p{Pe}\p{Pf}"'.,;:!?…。，、；：！？]+$/gu, '');
}

// A sentence can be selected without its final period. Preserve short phrase
// lookups inside a sentence, but translate a complete line as selected.
export function selectionKind(text, wholeLine = false) {
  if (!text || text.length > 2000) return '';
  if (text.length <= 64 && /^[A-Za-z][A-Za-z’‘'-]*$/.test(text)) return 'word';
  if (!needsChinese(text)) return '';
  if (text.includes('\n')) return 'sentence';
  if (!/[A-Za-z].*\s.*[A-Za-z]/.test(text)) return '';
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
    const { chunks, lineEnds } = planPageText(text);
    const output = [];
    async function request(batch) {
      signal.throwIfAborted();
      const id = 'reading-' + ++sequence;
      const stop = () => cancel(id);
      signal.addEventListener('abort', stop, { once: true });
      try {
        const response = await send(id, batch, '');
        signal.throwIfAborted();
        if (!response?.success) {
          throw Object.assign(new Error(response?.message || '未收到译文，请重试'), { setup: response?.setup });
        }
        return response.items;
      } finally {
        signal.removeEventListener('abort', stop);
      }
    }

    // Number lines within the existing paragraph request. If a model drops
    // markers, retry only that malformed batch without guessing the alignment.
    for (let start = 0; start < chunks.length;) {
      let end = start + 1, size = chunks[start].length;
      while (end < chunks.length && end - start < PAGE_BATCH_SIZE && size + chunks[end].length <= PAGE_BATCH_CHARS) {
        size += chunks[end++].length;
      }
      const batch = chunks.slice(start, end);
      const items = await request(batch);
      if (Array.isArray(items) && items.length === batch.length && items.every(item => item?.trim())) {
        output.push(...items.map(item => item.trim()));
      } else {
        if (batch.length === 1) throw new Error('未收到译文，请重试');
        for (const line of batch) {
          const single = await request([line]);
          if (!single?.[0]?.trim()) throw new Error('未收到译文，请重试');
          output.push(single[0].trim());
        }
      }
      start = end;
    }
    signal.throwIfAborted();
    const result = joinPageText(output, lineEnds);
    cache.set(text, result);
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    return result;
  }
  return { translate, clear: () => cache.clear() };
}
