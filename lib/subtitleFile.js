import { serializeSubtitles } from '../../book-club/src/features/movie/subtitles.ts';

const labels = { source: '原文', bilingual: '双语', translation: '中文' };
const mime = { srt: 'application/x-subrip', vtt: 'text/vtt', txt: 'text/plain' };

function filename(title, suffix) {
  const name = String(title || '').replace(/\s*-\s*YouTube\s*$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  // Leave room for the type, language, partial marker and browser copy suffix.
  const encoder = new TextEncoder();
  let safe = '', bytes = 0;
  for (const char of name) {
    bytes += encoder.encode(char).length;
    if (bytes > 165) break;
    safe += char;
  }
  return (safe.trim() || 'YouTube') + ' - ' + suffix;
}

function line(value, format) {
  const text = String(value || '').replace(/\u0000/g, '').replace(/\s+/gu, ' ').trim();
  if (format === 'txt') return text;
  // Caption text is data, never markup or a new timestamp.
  return (format === 'vtt' ? text.replace(/&/g, '&amp;') : text)
    .replace(/</g, '&lt;').replace(/-->/g, '--&gt;');
}

// Live CC only tells us when a line appeared. Use the next line as an upper
// bound and divide a simultaneous update among the sentences it contains.
function assignLiveTimes(cues) {
  cues.sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < cues.length;) {
    const start = cues[i].startMs;
    let j = i + 1;
    while (j < cues.length && cues[j].startMs === start) j++;
    const duration = Math.min(cues[j]?.startMs - start || Infinity,
      Math.max(3000 * (j - i), ...cues.slice(i, j).map(cue => cue.endMs - start)));
    const step = Math.max(1, duration / (j - i));
    for (let k = i; k < j; k++) {
      const cue = cues[k];
      cue.startMs = start + Math.round(step * (k - i));
      const bound = start + Math.round(step * (k - i + 1));
      cue.endMs = cue.endMs - cue.startMs >= 500 ? Math.min(bound, cue.endMs) : bound;
    }
    i = j;
  }
}

export function subtitleFile({ items, format, mode, title, live = false, partial = false }) {
  if (!Object.hasOwn(mime, format) || !Object.hasOwn(labels, mode)) throw new Error('不支持的字幕格式');
  const cues = [];
  for (const item of items) {
    const source = line(item.source, format);
    const translation = line(item.translation, format);
    if (!source || !Number.isFinite(item.videoTimeSeconds)) continue;
    if (mode !== 'source' && !translation) {
      if (partial) continue;
      throw new Error('还有字幕未翻译，请补译或只下载已译部分');
    }
    const text = mode === 'source' ? source : mode === 'translation' ? translation : source + '\n' + translation;
    const startMs = Math.max(0, Math.round(item.videoTimeSeconds * 1000));
    const endMs = Math.max(startMs + 1, Math.round(item.endTimeSeconds * 1000) || startMs + 2000);
    cues.push({ id: String(cues.length), text, startMs, endMs });
  }
  if (!cues.length) throw new Error('还没有可以下载的字幕');
  if (live) assignLiveTimes(cues);
  const body = format === 'txt'
    ? cues.map(cue => cue.text).join('\n\n') + '\n'
    : serializeSubtitles(cues, format);
  const suffix = [labels[mode], live && '实时片段', partial && '已译部分'].filter(Boolean).join('-');
  const content = format === 'vtt' ? body : '\uFEFF' + body.replace(/\n/g, '\r\n');
  return new File([content], filename(title, suffix + '.' + format), { type: mime[format] + ';charset=utf-8' });
}
