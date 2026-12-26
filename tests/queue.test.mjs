import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubtitleQueue, cueAt } from '../lib/subtitleQueue.js';
import { contextPayload, production, development, request, server, translateCues } from '../lib/bookClub.ts';
import { canLookupExpression, selectionContext, translationParts } from '../lib/selection.js';

function timeline(length, step = 2) {
  return Array.from({ length }, (_, index) => ({
    source: 'Caption ' + index, translation: '', videoTimeSeconds: step * index, endTimeSeconds: step * (index + 1)
  }));
}
function driver(items) {
  const calls = [], cancelled = [], events = [], errors = [];
  let clock = 0;
  const queue = createSubtitleQueue({
    send(id, batch) {
      const task = Promise.withResolvers();
      calls.push({ id, batch, ...task, started: clock });
      return task.promise;
    },
    cancel: id => cancelled.push(id),
    changed: item => events.push(item.source),
    report: message => errors.push(message),
    now: () => clock
  });
  const update = (index, extra = {}) => queue.update({ items, index, seconds: items[index]?.videoTimeSeconds, ...extra });
  const finish = async call => {
    call.resolve(call.batch.items.map(({ id, text }) => ({ id, text: '译 ' + text })).reverse());
    await call.promise;
    await Promise.resolve();
  };
  return { calls, cancelled, events, errors, update, finish, queue, advance: value => { clock = value; } };
}

test('selected spelling, Unicode code point, sentence boundaries and repeated words', () => {
  const word = 'running', text = 'Stop. 😀 Keep running and running.';
  const selected = selectionContext(text, word, text.lastIndexOf(word));
  assert.deepEqual(selected, { sentence: '😀 Keep running and running.', targetStart: 19 });
  const payload = contextPayload({ ...selected, word, dictionary: 'v. 跑；跑，奔跑\\n行驶', precise: true });
  assert.deepEqual(payload.dictionary_meanings, ['跑', '奔跑', '行驶']);
  assert.equal(payload.target_start, 19);
  assert.equal(payload.word, word);
  assert.equal(payload.refresh, true);
  assert.equal(payload.mode, 'precise');
  assert.equal(canLookupExpression('get on with it'), true);
  assert.equal(canLookupExpression('This is a sentence.'), false);
  const parts = translationParts({ sentence_translation: '他在[[奔跑]]。', context_meaning: '奔跑' });
  assert.equal(parts.find(p => p.highlight).text, '奔跑');
  const long = 'a'.repeat(2400) + ' running';
  const range = selectionContext(long, 'running', long.lastIndexOf('running'));
  assert.equal(range.sentence.slice(range.targetStart), 'running');
  assert.equal(range.sentence.length, 2000);
});

test('only Book Club servers, valid bearer and quota/Retry-After surfaced', async t => {
  assert.equal(server('http://obsolete.invalid'), production);
  assert.equal(server(development), development);
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, production + '/ai/translate-subtitles');
    assert.equal(opts.headers.Authorization, 'Bearer mock');
    assert.equal(opts.redirect, 'error');
    return Response.json({}, { status: 429, headers: { 'Retry-After': '5' } });
  });
  await assert.rejects(request(production, '/ai/translate-subtitles', {}, { token: 'mock' }), { status: 429, retryMs: 5000 });
});

test('shared Book Club validator reorders results and rejects missing, duplicate or unsafe cues', async () => {
  const items = [{ id: 'x', text: 'A' }, { id: 'y', text: 'B' }];
  const batch = { items, context_before: '', context_after: '' };
  assert.deepEqual(await translateCues(batch, async () => ({ items: [...items].reverse() })), items);
  for (const result of [items.slice(1), [items[0], items[0]], [items[0], { id: 'y', text: '<img>' }]]) {
    await assert.rejects(translateCues(batch, async () => ({ items: result })));
  }
});

test('no previous/early subtitle in gaps or past the final cue, supports long timelines', () => {
  const items = timeline(5000);
  items[0].endTimeSeconds = 1;
  assert.equal(cueAt(items, -1), -1);
  assert.equal(cueAt(items, 1.5), -1);
  assert.equal(cueAt(items, 2), 1);
  assert.equal(cueAt(items, 9800), 4900);
  assert.equal(cueAt(items, 10000), -1);
});

test('cold start, no duplicate submissions, context and reversed responses', async () => {
  const items = timeline(100);
  const d = driver(items);
  for (let i = 0; i < 20; i++) d.update(10);
  assert.equal(d.calls.length, 2);
  assert.deepEqual(d.calls[0].batch.items, [{ id: '10', text: 'Caption 10' }]);
  assert.equal(d.calls[0].batch.context_before, 'Caption 8 Caption 9');
  await d.finish(d.calls[1]);
  assert.equal(items[11].translation, '译 Caption 11');
  assert.equal(items[10].translation, '');
  await d.finish(d.calls[0]);
  assert.equal(items[10].translation, '译 Caption 10');
  d.queue.reset();
});

test('seeking cancels obsolete work, ignores late responses and reuses completed cues', async () => {
  const items = timeline(200);
  const d = driver(items);
  d.update(0);
  d.update(120, { seek: true });
  assert.equal(d.cancelled.length, 2);
  assert.equal(d.calls[2].batch.items[0].id, '120');
  await d.finish(d.calls[0]);
  assert.deepEqual(d.events, []);
  await d.finish(d.calls[2]);
  d.update(0, { seek: true });
  d.update(120, { seek: true });
  assert.equal(d.calls.filter(call => call.batch.items.some(i => i.id === '120')).length, 1);
  d.queue.reset();
  await d.finish(d.calls[3]);
  assert.deepEqual(d.events, ['Caption 120']);
});

test('a single live update can finish multiple sentences, each translated once', async () => {
  const items = timeline(4);
  const d = driver(items);
  d.update(3, { live: true });
  d.update(3, { live: true });
  assert.equal(d.calls.length, 2);
  for (let i = 0; i < 4; i++) await d.finish(d.calls[i]);
  assert.deepEqual(d.events, ['Caption 3', 'Caption 2', 'Caption 1', 'Caption 0']);
  assert.equal(d.calls.length, 4);
  d.queue.reset();
});

test('a stale response cannot publish an incomplete translation', async () => {
  const items = timeline(1);
  const d = driver(items);
  d.update(0, { live: true });
  items[0].source += ' extended';
  d.update(0, { live: true });
  await d.finish(d.calls[0]);
  assert.equal(items[0].translation, '');
  assert.deepEqual(d.events, []);
  await d.finish(d.calls[1]);
  assert.equal(items[0].translation, '译 Caption 0 extended');
  d.queue.reset();
});

test('rejected personal model stops subtitle retries and further prefetch', async () => {
  const d = driver(timeline(100));
  d.update(0);
  const started = d.calls.length;
  d.calls[0].reject(Object.assign(new Error('invalid model'), { status: 400, code: 'configuration' }));
  await Promise.resolve();
  d.advance(25000);
  d.update(60);
  assert.equal(d.calls.length, started);
  assert.equal(d.errors.at(-1), 'invalid model');
  d.queue.reset();
});

test('rate limit backs off globally, quota exhaustion halts until account reset', async () => {
  const d = driver(timeline(100));
  d.update(0);
  d.calls[0].reject(Object.assign(new Error('busy'), { status: 429, retryMs: 8000 }));
  await Promise.resolve();
  d.advance(7500);
  d.update(30, { seek: true });
  assert.equal(d.calls.length, 2);
  d.advance(8100);
  d.update(30);
  assert.equal(d.calls.length, 4);
  d.calls[2].reject(Object.assign(new Error('quota'), { status: 402 }));
  await Promise.resolve();
  d.advance(25000);
  d.update(60);
  assert.equal(d.calls.length, 4);
  d.queue.reset();
  d.update(60);
  assert.equal(d.calls.length, 6);
  d.queue.reset();
});

for (const rate of [1, 1.5, 2]) test('continuous playback at ' + rate + 'x with simulated network', async t => {
  const items = timeline(120, 2), d = driver(items);
  let ready = 0, peak = 0, previous = -1;
  for (let ms = 0; ms < 240000 / rate; ms += 50) {
    d.advance(ms);
    for (const call of d.calls) {
      const latency = 1000 + 200 * call.batch.items.length;
      if (call.done || ms < call.started + latency) continue;
      call.done = true;
      await d.finish(call);
    }
    const seconds = ms * rate / 1000;
    const index = cueAt(items, seconds);
    if (index !== previous && items[index].translation) ready++;
    previous = index;
    d.update(index, { seconds, rate });
    peak = Math.max(peak, d.calls.filter(call => !call.done).length);
  }
  const count = d.calls.reduce((total, call) => total + call.batch.items.length, 0);
  t.diagnostic('ready at cue start ' + ready + '/120, submitted cues ' + count + ', total requests ' + d.calls.length + ', peak requests ' + peak);
  assert.equal(peak, 2);
  assert.equal(count, 120);
  assert(d.calls.length < 36);
  assert(ready >= 116);
  d.queue.reset();
});

test('translation for download shares current jobs, fills beyond paused prefetch and survives a seek', async () => {
  const items = timeline(55);
  items[18].translation = '已有译文';
  const d = driver(items);
  d.update(0, { paused: true });
  const ready = d.queue.complete(items);
  assert.equal(d.calls.length, 2);
  let n = 0;
  while (n < d.calls.length && n < 25) {
    await d.finish(d.calls[n++]);
    if (n === 2) d.update(40, { paused: true, seek: true });
    assert(d.calls.length - n <= 2);
  }
  await ready;
  assert(items.every(item => item.translation));
  assert.equal(items[18].translation, '已有译文');
  const submitted = d.calls.flatMap(call => call.batch.items.map(item => item.text));
  assert.equal(submitted.length, 54);
  assert.equal(new Set(submitted).size, 54);
  assert.deepEqual(d.cancelled, []);
  d.queue.reset();
});

test('stopping download cancels only the extra job, late responses are ignored, retry reuses progress', async () => {
  const items = timeline(24);
  const d = driver(items);
  const ready = d.queue.complete(items);
  await d.finish(d.calls[0]);
  d.update(22, { paused: true });
  d.queue.cancelCompletion();
  await assert.rejects(ready, { name: 'AbortError' });
  assert.deepEqual(d.cancelled, [d.calls[1].id]);
  await d.finish(d.calls[1]);
  assert.equal(items[10].translation, '');
  assert(items[0].translation);
  const resumed = d.queue.complete(items);
  for (let n = 2; n < d.calls.length && n < 12; n++) await d.finish(d.calls[n]);
  await resumed;
  assert(items.every(item => item.translation));
  d.queue.reset();
});

test('changing video or exhausting quota interrupts completion without creating a partial download', async () => {
  const items = timeline(11);
  const d = driver(items);
  const first = d.queue.complete(items);
  d.queue.reset();
  await assert.rejects(first, { name: 'AbortError' });
  await d.finish(d.calls[0]);
  const second = d.queue.complete(items);
  d.calls[1].reject(Object.assign(new Error('额度不足'), { status: 402 }));
  await assert.rejects(second, /额度不足/);
  assert.equal(d.calls.length, 2);
  assert(items.every(item => !item.translation));
  d.queue.reset();
});
