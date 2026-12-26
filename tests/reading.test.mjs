import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readingSelectionText, selectionKind, createReadingTranslation } from '../lib/readingTranslation.js';

test('dragging over punctuation looks up the original word without rewriting a sentence', () => {
  for (const [raw, word] of [['walk,', 'walk'], [' “run!” ', 'run'], ['Hello!', 'Hello'],
    ['(well-known)', 'well-known'], ['‘don’t’', 'don’t'], ['read。', 'read']]) {
    assert.equal(readingSelectionText(raw), word);
    assert.equal(selectionKind(readingSelectionText(raw)), 'word');
  }
  assert.equal(readingSelectionText(' “Are\n you sure?” '), '“Are\nyou sure?”');
  assert.equal(selectionKind('One\nTwo'), 'sentence');
  for (const value of ['...', '“user@example.com”', 'example.org.', 'https://example.org/', '12.34', 'a'.repeat(65)]) {
    assert.equal(selectionKind(readingSelectionText(value)), '', value);
  }
});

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

test('preserve explicit lines across batches, blank lines and long chunks without changing ordinary text', async () => {
  const sent = [];
  const reader = createReadingTranslation({
    send: async (_id, parts) => {
      sent.push(parts);
      return { success: true, items: parts.map(part => part.startsWith('x') ? '长' : '译' + part) };
    }
  });
  const signal = new AbortController().signal;
  const lines = ['Title', '1. A', '1.1. B', '1.2. C', '1.3. D', '1.4. E'];
  const text = [...lines, '', 'Title', 'x'.repeat(2401)].join('\n');
  const expected = [...lines.map(line => '译' + line), '', '译Title', '长长'].join('\n');
  assert.equal(await reader.translate(text, signal), expected);
  assert.equal(await reader.translate(text, signal), expected);
  assert.deepEqual(sent.map(parts => parts.length), [6, 1, 1, 1]);
  assert.deepEqual(sent[0], lines);
  assert.equal(await reader.translate(lines.join(' '), signal), '译' + lines.join(' '));
});

test('missing batch markers fall back by line, but a rejected model stops immediately', async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const reader = createReadingTranslation({
    send: async (_id, parts) => {
      calls.push(parts);
      if (parts[0] === 'Invalid') return { success: false, setup: 'personal', message: '检查模型' };
      return { success: true, items: parts.length === 1 ? ['译' + parts[0]] : null };
    }
  });
  assert.equal(await reader.translate('One\nTwo', signal), '译One\n译Two');
  await assert.rejects(reader.translate('Invalid\nModel', signal), { setup: 'personal' });
  assert.deepEqual(calls, [['One', 'Two'], ['One'], ['Two'], ['Invalid', 'Model']]);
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
