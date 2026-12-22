import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsChinese, pagePrompt, pageResults, splitPageText, PAGE_BATCH_CHARS } from '../lib/pageText.js';

test('titles, short labels and mixed paragraphs translate, Chinese UI, links and addresses stay intact', () => {
  for (const value of ['Why?', 'News', 'AI', 'The term 读书 means reading a book.']) assert(needsChinese(value));
  for (const value of ['42', '你好', '使用 AI 翻译文章', 'https://example.com/a', 'me@example.org', 'www.example.org']) {
    assert.equal(needsChinese(value), false, value);
  }
});

test('split at sentence boundaries and keep every character of a long unbroken phrase', () => {
  const first = 'Here is a short sentence.';
  const long = (first + ' ').repeat(240).trim();
  const chunks = splitPageText(long);
  assert(chunks.length > 1 && chunks.every(text => text.length <= PAGE_BATCH_CHARS && text.endsWith('.')));
  assert.equal(chunks.join(' '), long);
  const wide = 'A'.repeat(2399) + '😀' + 'b'.repeat(2700);
  const pieces = splitPageText(wide);
  assert(pieces.every(text => text.isWellFormed() && text.length <= PAGE_BATCH_CHARS));
  assert.equal(pieces.join(''), wide);
});

test('request keeps a bounded reference separate from the text and preserves paragraph numbering', () => {
  const {text, style} = pagePrompt(['Cover', 'About the book'], 'Reading tips ' + 'x'.repeat(800));
  assert.equal(text, '【P1】Cover\n【P2】About the book');
  assert.match(style, /Reading tips/);
  assert(style.length <= 500);
  assert.equal(pagePrompt(['Only one paragraph.']).text, 'Only one paragraph.');
  assert.throws(() => pagePrompt(['a'.repeat(PAGE_BATCH_CHARS + 1)]));
  assert.throws(() => pagePrompt(['']));
});

test('refuse to pair malformed or missing translations with page paragraphs', () => {
  assert.deepEqual(pageResults('【P1】封面\n【P2】关于本书', 2), ['封面', '关于本书']);
  for (const response of ['封面', '【P1】封面【P2】', '【P2】关于本书【P1】封面', '【P1】重复【P1】重复',
    '前言【P1】封面【P2】关于本书', '【P1】封面【P2】关于本书【P3】多出一段']) {
    assert.equal(pageResults(response, 2), null);
  }
  assert.deepEqual(pageResults(' 正文。 ', 1), ['正文。']);
  assert.equal(pageResults(' ', 1), null);
});
