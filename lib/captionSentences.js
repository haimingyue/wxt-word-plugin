// YouTube may send a moving two-line window, one line at a time, or a
// progressively extended phrase. Only the new words belong on the timeline.
const MAX_WORDS = 44;
const MAX_CHARS = 250;
const MAX_SECONDS = 18;
const mark = /[.!?…。！？]["'”’）)\]]*$/u;
const abbreviation = /^(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|[a-z]|(?:[a-z]\.)+[a-z])\.$/i;
const clause = /^(?:but|because|which|so|although|however|then|when|while|and|if|or|that|whereas)$/i;

function key(text) {
  return text.toLowerCase().replace(/[’‘]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || text;
}

function endsSentence(text) {
  if (!mark.test(text)) return false;
  if (abbreviation.test(text) && !/^I\.$/.test(text)) return false;
  return true;
}

function joinWords(words) {
  return words.map(word => word.text).join(' ')
    .replace(/\s+([,.:;!?。！？，])/gu, '$1')
    .replace(/([\p{L}])-\s+(?=\p{Ll})/gu, '$1-')
    .trim();
}

function overlap(tail, incoming, continuous) {
  for (let count = Math.min(tail.length, incoming.length); count > 0; count--) {
    const from = tail.length - count;
    if (!incoming.slice(0, count).every((token, i) => token.key === tail[from + i].key)) continue;
    // Preserve real repeated utterances, e.g. two adjacent "Yes." cues.
    if (!continuous && endsSentence(tail.at(-1).text) && count === incoming.length) continue;
    if (count === 1 && !continuous && tail.length > 1 && incoming.length > 1 &&
        tail.at(-1).text !== incoming[0].text) continue;
    return count;
  }
  return 0;
}

// ASR transcripts often have neither capitals nor full stops. Look across
// YouTube's rows for a fresh subject + predicate or a change of topic.
const unfinished = new Set((
  'a an the my your his her our their its to of at from for with about into on in by as and or but ' +
  'because that which how why what when where if while is am are was were be been have has can could ' +
  'will would should not very more than i we they'
).split(' '));
const verbs = new Set((
  'am is are was were have has had do did does can could may might should would will must want need ' +
  'think know like use see get make take start go show look let find work put read write mean say said hope'
).split(' '));
const isVerb = value => verbs.has(value) || /^[a-z]+ed$/.test(value);
const transition = /^(?:for (?:example|instance)|in (?:fact|other words|contrast)|when it comes to|on the other hand|let's|let me|however|finally|next up|here's|that's why)\b/;
const topic = /^(?:in (?:my |the )?(?:previous|earlier|next|last|this) (?:videos?|lessons?|examples?|sections?|part|case)|the (?:first|second|third|next|last) (?:example|point|step|thing) (?:is|was))\b/;
const newContext = /^in (?:this|the) (?:\S+ ){0,3}(?:approach|method|case|example|version|scenario)\b/;
const subject = /^(?:i|we|you|it|he|she|they|this|that|there|these|those|here)$/;
const contraction = /^(?:i|we|you|it|he|she|they|there|that)'(?:m|ve|re|d|s|ll)$/;
const leadIn = /^(?:as well as |and |but |so |now |then |today )/;

function startsThought(words, i) {
  const next = words.slice(i, i + 6).map(word => word.key).join(' ').replace(leadIn, '');
  if (transition.test(next) || topic.test(next) || newContext.test(next)) return true;
  const [first, verb] = next.split(' ');
  if (!contraction.test(first) && !(subject.test(first) && isVerb(verb))) return false;
  // Keep dependent clauses and introductions attached to their main clause.
  const previous = words[i - 1].key;
  if (/^(?:think|know|hope|believe|say|said|guess|sure|whether|before|after|until|like|show|showed|tell|told|let|help)$/.test(previous)) return false;
  if (i < 10 && words.slice(0, i).some(word => /^(?:when|if|while|although|since|unless)$/.test(word.key))) return false;
  if (i < 10 && /^(?:for|in|as|before|after|to)$/.test(words[0].key) &&
      !words.slice(1, i).some(word => isVerb(word.key))) return false;
  return true;
}

// The 44-word window is lookahead, not a desired subtitle length. Use the
// first reliable boundary, then prefer a pause or clause over a mid-phrase cut.
function speechBreak(words, force) {
  const limit = Math.min(28, words.length - 3);
  let best = 0, bestScore = -Infinity;
  for (let i = 4; i <= limit; i++) {
    const left = words[i - 1], right = words[i];
    if (unfinished.has(left.key) || /[-–]$/.test(left.text)) continue;
    const pause = right.start - left.end;
    if (pause >= 0.65 || right.afterPause || startsThought(words, i)) return i;
    const punctuation = /[,;:，；：—]$/.test(left.text);
    const score = (punctuation ? 12 : clause.test(right.key) ? 7 : 0) +
      (pause >= 0.25 ? 5 : 0) - Math.abs(i - Math.min(16, words.length * 0.65));
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (!force && words.length <= 24 && joinWords(words).length <= 155) return words.length;
  return best || Math.max(1, Math.round(words.length * 0.65));
}

// Preserve JSON3 segment times. Where YouTube gives only a range for a
// whole chunk, interpolate boundaries for the words in that chunk.
export function segmentOffsets(event) {
  const parts = event.segs || [];
  if (!parts.some(part => Number.isFinite(part.tOffsetMs))) return undefined;
  const offsets = [];
  let continuation = false;
  for (const part of parts) {
    const text = String(part.utf8 || '');
    for (const match of text.matchAll(/\S+/gu)) {
      if (!match.index && continuation) continue;
      offsets.push(Math.max(0, Number(part.tOffsetMs) || 0) / 1000);
    }
    continuation = /\S$/u.test(text);
  }
  return offsets;
}

function timeWords(words, start, end, offsets) {
  let from = 0;
  while (from < words.length) {
    const begin = start + (offsets?.[from] || 0);
    // With word-level JSON3 timing the previous end is interpolated to
    // this start, so detect a pause before that information is lost.
    if (offsets && from > 0 && (from === 1 || offsets[from - 1] > offsets[from - 2]) &&
        offsets[from] - offsets[from - 1] >= 1.1) words[from].afterPause = true;
    let to = from + 1;
    while (to < words.length && !(offsets?.[to] > offsets?.[from])) to++;
    const until = to === words.length ? end : Math.min(end, start + offsets[to]);
    const step = (until - begin) / (to - from);
    for (let i = from; i < to; i++) {
      words[i].start = begin + step * (i - from);
      words[i].end = begin + step * (i - from + 1);
    }
    from = to;
  }
}

export function createCaptionReader({ live = false } = {}) {
  let tail = [];
  let pending = [];
  let lastEnd = -Infinity;
  let previousWindow = [];

  function take(size = pending.length) {
    const words = pending.splice(0, size);
    return {
      source: joinWords(words), translation: '',
      videoTimeSeconds: words[0].start,
      endTimeSeconds: Math.max(words[0].start + 0.01, words.at(-1).end)
    };
  }

  function flush() {
    const ready = [];
    while (pending.length) ready.push(take(speechBreak(pending, false)));
    return ready;
  }

  function reset() {
    pending = [];
    tail = [];
    previousWindow = [];
    lastEnd = -Infinity;
  }

  function push({ source, videoTimeSeconds: start, endTimeSeconds = start, offsets }) {
    const text = source.trim().replace(/([。！？])(?=\S)/gu, '$1 ');
    if (!text || !Number.isFinite(start)) return [];
    const end = Math.max(start, endTimeSeconds);
    const words = text.split(/\s+/u).map(value => ({ text: value, key: key(value) }));
    const ready = [];
    const gap = start - lastEnd;
    if (gap > (live ? 5 : 1.2)) {
      ready.push(...flush());
      reset();
    }

    // VTT often inserts a very short frame with just the retained row.
    // A live roll can leave just the last row on screen for several seconds.
    // Don't republish it as a new sentence when the top row disappears.
    const retainedRow = live && words.length >= 3 && words.length <= previousWindow.length &&
      words.every((word, i) => word.key === previousWindow[previousWindow.length - words.length + i].key);
    const continuous = retainedRow || gap < -0.01 || (live ? gap < 0.4 : end - start < 0.12);
    let count = overlap(tail, words, continuous);
    // ASR can revise the final word(s) of the visible window. Only replace
    // an unfinished suffix. Committed sentences remain immutable.
    if (!count && (live || continuous) && pending.length) {
      let common = 0;
      while (common < Math.min(previousWindow.length, words.length) &&
             words[common].key === previousWindow[common].key) common++;
      const revised = previousWindow.length - common;
      if (common >= 3 && revised > 0 && revised <= Math.min(3, pending.length) &&
          common < words.length && previousWindow.at(-1) === pending.at(-1)) {
        pending.splice(-revised);
        tail.splice(-revised);
        count = common;
      }
    }
    if (count && pending.length) {
      // Punctuation may arrive one roll later, even inside the shared
      // portion. Only the still-unpublished words can be corrected.
      const shared = Math.min(count, pending.length);
      let pos = pending.length - shared;
      for (let i = count - shared; i < count; i++) {
        const corrected = words[i].text;
        if (mark.test(corrected) || /[,;:]$/.test(corrected)) pending[pos].text = corrected;
        if (endsSentence(pending[pos++].text)) {
          ready.push(take(pos));
          pos = 0;
        }
      }
    }

    const novel = words.slice(count);
    const timed = offsets?.length === words.length && offsets.every((time, i) =>
      Number.isFinite(time) && time >= 0 && time < end - start && (!i || time >= offsets[i - 1]));
    timeWords(novel, start, end, timed ? offsets.slice(count) : undefined);
    if (novel.length && pending.length && pending.at(-1).end > start) pending.at(-1).end = start;
    if (!novel.length && pending.length) pending.at(-1).end = end;
    previousWindow = [...tail.slice(tail.length - count), ...novel];
    tail = [...tail, ...novel].slice(-96);
    lastEnd = end;

    for (const word of novel) {
      if (pending.length && (word.text === '>>' || word.text === '—' || /^\[(?:Music|Applause|Laughter)\]$/i.test(word.text))) {
        ready.push(take());
      }
      pending.push(word);
      if (endsSentence(word.text) || /^\[(?:Music|Applause|Laughter)\]$/i.test(word.text)) {
        ready.push(take());
      } else if (pending.length >= MAX_WORDS || joinWords(pending).length > MAX_CHARS ||
                 (pending.length >= 10 && word.end - pending[0].start >= (live ? 8 : MAX_SECONDS))) {
        ready.push(take(speechBreak(pending, true)));
      }
    }
    return ready;
  }

  return { push, flush, reset, get hasDraft() { return pending.length > 0; } };
}

export function sentenceTimeline(items, videoKey) {
  const reader = createCaptionReader();
  const sentences = [];
  for (const item of items.slice().sort((a, b) => a.videoTimeSeconds - b.videoTimeSeconds)) {
    sentences.push(...reader.push(item));
  }
  sentences.push(...reader.flush());
  for (const [i, sentence] of sentences.entries()) {
    sentence.id = videoKey + '-sentence-' + i;
    const next = sentences[i + 1];
    if (next) sentence.endTimeSeconds = Math.min(sentence.endTimeSeconds, next.videoTimeSeconds);
  }
  return sentences;
}
