import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ankiDefaults } from '../lib/ankiConfig.ts';
import { appendExample, findMatchingNotes, saveVocabulary } from '../lib/ankiNotes.js';

const example = '<div data-anki-sentence="true">We run.</div><div data-anki-meaning="true">跑步</div>';
const input = { word: 'run', entry: { word: 'running', translation: '跑' }, example, tags: ['web-read'] };
function note(id, word = 'run', text = '') {
  return { noteId: id, modelName: '生词本', cards: [id * 10], fields: { word: { value: word }, example: { value: text } } };
}

// No network. Simulate even overbroad or stale search results from AnkiConnect.
function fixture(notes, groups, newId = 120) {
  const writes = [], queries = [];
  const invoke = async (action, params) => {
    if (action === 'findNotes') {
      queries.push(params.query);
      return notes.map(item => item.noteId);
    }
    if (action === 'notesInfo') return notes;
    if (action === 'getDecks') return groups;
    writes.push({ action, ...params });
    return action === 'addNote' ? newId : null;
  };
  return { writes, queries, invoke, save: (selectedId) => saveVocabulary(invoke, ankiDefaults, { ...input, selectedId }) };
}

test('vocabulary writes only the exact word, model and deck, excluding subdecks', async () => {
  const notes = [note(1, 'running'), note(2), { ...note(3), modelName: 'Main' }, note(4, '<b>RUN</b>', 'Prior<br/>text')];
  const f = fixture(notes, { 生词本: [40], '生词本::Other': [20] });
  assert.match((await f.save()).message, /追加/);
  assert.deepEqual(f.queries, ['"deck:生词本" "note:生词本" "word:run"']);
  assert.deepEqual(f.writes, [
    { action: 'updateNoteFields', note: { id: 4, fields: { example: 'Prior<br/>text<br>' + example } } },
    { action: 'addTags', notes: [4], tags: 'web-read' }
  ]);
});

test('an existing word with the example field disabled reports no change and causes no writes', async () => {
  const f = fixture([note(1)], { 生词本: [10] });
  const result = await saveVocabulary(f.invoke, { ...ankiDefaults, vocabExampleField: '' }, input);
  assert.equal(result.message, '生词本已存在此单词');
  assert.deepEqual(f.writes, []);
});

test('only another deck matches, so create the canonical vocabulary key under deck-scoped duplicate rules', async () => {
  const f = fixture([note(1)], { Other: [10] });
  assert.match((await f.save()).message, /新增/);
  assert.equal(f.writes.length, 1);
  const { action, note: created } = f.writes[0];
  assert.equal(action, 'addNote');
  assert.equal(created.deckName, '生词本');
  assert.equal(created.modelName, '生词本');
  assert.equal(created.fields.word, 'run');
  assert.equal(created.fields.example, example);
  assert.equal(created.fields.translation, '跑');
  assert.equal(created.options.duplicateScope, 'deck');
  assert.deepEqual(created.options.duplicateScopeOptions, { deckName: '生词本', checkChildren: false, checkAllModels: false });
  await assert.rejects(fixture([], {}, null).save(), /未确认/);
});

test('a repeated source sentence does not write, reformat old HTML or duplicate a changed gloss', async () => {
  const old = 'Before<br/> <div data-anki-sentence="true">We <b>run</b>.</div><div data-anki-meaning="true">跑</div>';
  const f = fixture([note(1, 'run', old)], { 生词本: [10] });
  assert.match((await f.save()).message, /已存在/);
  assert.deepEqual(f.writes, []);
  assert.equal(appendExample('We run.', '<span>We run.</span><div data-anki-translation="true">跑。</div>'), 'We run.');
});

test('multiple matches require an explicit current ID, no bulk changes and no replacement after a stale selection', async () => {
  const f = fixture([note(1), note(2)], { 生词本: [10, 20] });
  assert.deepEqual(await f.save(), { choices: [1, 2] });
  await assert.rejects(f.save(3), /已变化/);
  assert.deepEqual(f.writes, []);
  await f.save(2);
  assert.deepEqual(f.writes.map(item => item.note?.id ?? item.notes), [2, [2]]);
  assert.equal(f.queries.length, 3);
  const moved = fixture([], {});
  await assert.rejects(moved.save(2), /已变化/);
  assert.deepEqual(moved.writes, []);
});

test('shared or unverified card ownership and invalid field mappings fail before writing', async () => {
  for (const groups of [{ 生词本: [10], Other: [11] }, { 生词本: [10] }]) {
    const f = fixture([{ ...note(1), cards: [10, 11] }], groups);
    await assert.rejects(f.save(), /牌组/);
    assert.deepEqual(f.writes, []);
  }
  const missing = fixture([{ ...note(1), fields: { word: { value: 'run' } } }], { 生词本: [10] });
  await assert.rejects(missing.save(), /例句字段/);
  assert.deepEqual(missing.writes, []);
});

test('main card queries escape wildcards, quotes and backslashes', async () => {
  const f = fixture([], {});
  await findMatchingNotes(f.invoke, 'Deck "A"', 'COCA_Deck', 'Word', 'a*b\\c');
  assert.equal(f.queries[0], String.raw`"deck:Deck \"A\"" "note:COCA\_Deck" "Word:a\*b\\c"`);
});
