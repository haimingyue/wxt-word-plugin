import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subtitleFile } from '../lib/subtitleFile.js';
import { parseSubtitles } from '../../book-club/src/features/movie/subtitles.ts';

const items = [
  { source: 'First sentence.', translation: '第一句。', videoTimeSeconds: 1.4326, endTimeSeconds: 3.151 },
  { source: 'Another sentence.', translation: '第二句。', videoTimeSeconds: 3601.23, endTimeSeconds: 3603 }
];

for (const format of ['srt', 'vtt']) test(format + ' round trips bilingual text and precise timings through Book Club', async () => {
  const file = subtitleFile({ items, title: 'Case: 1/2 - YouTube', format, mode: 'bilingual' });
  assert.equal(file.name, 'Case 1 2 - 双语.' + format);
  const text = await file.text();
  assert.match(text, format === 'srt' ? /^1\r\n00:00:01,433/ : /^WEBVTT\n\n00:00:01\.433/);
  const cues = parseSubtitles(text);
  assert.deepEqual(cues.map(c => [c.startMs, c.endMs, c.text]), [
    [1433, 3151, 'First sentence.\n第一句。'],
    [3601230, 3603000, 'Another sentence.\n第二句。']
  ]);
});

test('TXT supports reading without timestamps and truncates unsafe video titles by byte size', async () => {
  const file = subtitleFile({ items, title: '../*<:>?|\\' + '课😀'.repeat(100), format: 'txt', mode: 'translation' });
  assert.equal(await file.text(), '第一句。\r\n\r\n第二句。\r\n');
  assert(Buffer.byteLength(file.name) < 255);
  assert.doesNotMatch(file.name, /[<>*?:/|\\]|^\./);
  assert.match(file.name, /中文\.txt$/);
});

test('partial downloads are explicit, omit missing rows, and keep original cue times', async () => {
  const incomplete = [{ ...items[0], translation: '', error: 'should not appear' }, items[1]];
  const data = { items: incomplete, title: 'Video', format: 'srt', mode: 'bilingual' };
  assert.throws(() => subtitleFile(data), /未翻译/);
  assert.throws(() => subtitleFile({ ...data, items: [] }), /还没有/);
  assert.equal(parseSubtitles(await subtitleFile({ ...data, mode: 'source' }).text()).length, 2);
  const file = subtitleFile({ ...data, partial: true });
  assert.match(file.name, /已译部分/);
  assert.deepEqual(parseSubtitles(await file.text()).map(c => [c.startMs, c.text]), [[3601230, 'Another sentence.\n第二句。']]);
});

test('live export sorts seeks and assigns nonzero times to simultaneous updates', async () => {
  const records = [18, 10, 10, 10, 13].map((time, i) => ({
    source: 'Part ' + i, videoTimeSeconds: time, endTimeSeconds: time + 0.01
  }));
  const file = subtitleFile({ items: records, format: 'srt', mode: 'source', live: true });
  assert.match(file.name, /实时片段/);
  const rows = parseSubtitles(await file.text());
  assert.deepEqual(rows.map(row => row.text), ['Part 1', 'Part 2', 'Part 3', 'Part 4', 'Part 0']);
  assert(rows.every((row, i) => row.endMs > row.startMs && (!rows[i + 1] || row.endMs <= rows[i + 1].startMs)));
  assert.equal(records[0].videoTimeSeconds, 18);
});

test('embedded markup and fake timing lines cannot create extra WebVTT cues', async () => {
  const file = subtitleFile({ items: [{ ...items[0], source: 'x & y <tag>\n\n00:01 --> 00:02' }], format: 'vtt', mode: 'source' });
  const data = await file.text();
  assert.equal(data.match(/-->/g).length, 1);
  assert.doesNotMatch(data, /<tag>/);
  assert.equal(parseSubtitles(data).length, 1);
});
