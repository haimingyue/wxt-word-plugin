import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionKind, createReadingTranslation } from '../lib/readingTranslation.js';

test('selection keeps words and short expressions, and translates punctuated or unpunctuated sentences', () => {
  assert.equal(selectionKind('everyday'), 'word');
  assert.equal(selectionKind('get by'), 'phrase');
  assert.equal(selectionKind('get on with it'), 'phrase');
  for (const line of ['You get by in everyday conversations.', 'You get by in everyday conversations',
    'I can.', 'Can you hear me?', 'It’s late, let’s go.', '“I can!”']) {
    assert.equal(selectionKind(line), 'sentence', line);
  }
  assert.equal(selectionKind('I can', true), 'sentence');
  for (const value of ['中文内容', '1234 234', 'user@example.com', 'http://example.org', 'I know. '.repeat(300)]) {
    assert.equal(selectionKind(value), '', value);
  }
});

test('one-paragraph requests never include neighbours, reuse exact results and respect refresh and clear', async () => {
  const sent = [];
  const reader = createReadingTranslation({ send: async (id, parts, context) => {
    sent.push({ id, parts, context });
    return { success: true, items: ['结果' + sent.length] };
  } });
  const line = 'The same line.';
  const signal = new AbortController().signal;
  assert.equal(await reader.translate(line, signal), '结果1');
  assert.equal(await reader.translate(line, signal), '结果1');
  assert.equal(await reader.translate(line, signal, true), '结果2');
  assert.equal(await reader.translate(line + ' Again.', signal), '结果3');
  reader.clear();
  assert.equal(await reader.translate(line, signal), '结果4');
  assert.equal(sent[0].context, '');
  assert.deepEqual(sent[0].parts, [line]);
  assert.equal(new Set(sent.map(item => item.id)).size, 4);
});

test('cancelled requests cannot populate the cache or send the next chunk', async () => {
  const late = Promise.withResolvers();
  const requests = [];
  const cancelled = [];
  const reader = createReadingTranslation({
    send: async (id, parts) => {
      requests.push({ id, parts });
      return requests.length === 1 ? late.promise : { success: true, items: ['新结果'] };
    },
    cancel: id => cancelled.push(id)
  });
  const controller = new AbortController();
  const source = 'Read this long example. '.repeat(120).trim();
  const pending = reader.translate(source, controller.signal);
  controller.abort();
  late.resolve({ success: true, items: ['过期结果'] });
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(cancelled, [requests[0].id]);
  assert.equal(requests.length, 1);
  assert.equal(await reader.translate(source, new AbortController().signal), '新结果新结果');
  assert.equal(requests.map(r => r.parts[0]).slice(1).join(' '), source);
});
