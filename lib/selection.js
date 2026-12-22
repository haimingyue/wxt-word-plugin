import { wordLookupContext, selectedWordStart } from '../../book-club/src/components/reader/wordLookupContext.ts';
import { buildMarkedChineseMeaningParts } from '../../book-club/src/components/reader/chineseMeaningParser.ts';
export { canLookupExpression } from '../../book-club/src/features/word-lookup/phrases.ts';

export function selectionContext(text, word, start) {
  if (start < 0 || text.slice(start, start + word.length).toLowerCase() !== word.toLowerCase()) {
    return { sentence: word, targetStart: 0 };
  }
  const context = wordLookupContext(text, start, start + word.length);
  let sentence = context.sentence;
  let targetStart = selectedWordStart(sentence, context.parts, word);
  const points = [...sentence];
  if (points.length > 2000) {
    const from = Math.max(0, Math.min(points.length - 2000, (targetStart ?? 0) - 900));
    sentence = points.slice(from, from + 2000).join('');
    if (targetStart !== undefined) targetStart -= from;
  }
  return { sentence, targetStart };
}

export function translationParts(result) {
  const text = result.sentence_translation.replace(/\\n/g, '\n').trim();
  const parts = buildMarkedChineseMeaningParts(text, [result.context_meaning || ''].filter(Boolean),
    { inferFromMarker: true, fallbackToCandidates: false });
  return result.highlight_available === false ? parts.map(part => ({ ...part, highlight: false })) : parts;
}
