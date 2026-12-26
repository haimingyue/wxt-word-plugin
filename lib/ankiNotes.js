// Anki's deck search also includes subdecks. Updating fields affects every
// card on a note, so check the actual decks before offering a write target.
function searchValue(value) {
  return value.replace(/[\\"*_]/g, '\\$&');
}

function plainText(html) {
  return html.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

const invalidTarget = '无法确认 Anki 笔记或所属牌组，请刷新 Anki 后重试';

export async function findMatchingNotes(invoke, deck, model, field, word) {
  if (!deck || !model || !field || !word) throw new Error('请在 Anki 设置中选择牌组、笔记模板和单词字段');
  const query = `"deck:${searchValue(deck)}" "note:${searchValue(model)}" "${searchValue(field)}:${searchValue(word)}"`;
  const ids = await invoke('findNotes', { query });
  if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new Error(invalidTarget);
  if (!ids.length) return [];
  const notes = await invoke('notesInfo', { notes: ids });
  if (!Array.isArray(notes) || notes.length !== ids.length) throw new Error(invalidTarget);
  const matches = notes.filter(note => {
    if (!ids.includes(note?.noteId) || !note.modelName) throw new Error(invalidTarget);
    if (note.modelName !== model) return false;
    const value = note.fields?.[field]?.value;
    if (typeof value !== 'string') throw new Error('请检查 Anki 模板中的单词字段');
    return plainText(value) === word.trim().toLowerCase();
  });
  if (!matches.length) return [];
  const cards = matches.flatMap(note => {
    if (!Array.isArray(note.cards) || !note.cards.length || !note.cards.every(Number.isSafeInteger)) throw new Error(invalidTarget);
    return note.cards;
  });
  const groups = await invoke('getDecks', { cards });
  const known = new Set(Object.values(groups || {}).flat());
  if (cards.some(id => !known.has(id))) throw new Error(invalidTarget);
  const target = new Set(Object.hasOwn(groups, deck) ? groups[deck] : []);
  return matches.filter(note => {
    if (!note.cards.some(id => target.has(id))) return false;
    if (!note.cards.every(id => target.has(id))) throw new Error('这条 Anki 笔记跨多个牌组，未修改。请先在 Anki 中核对。');
    return true;
  });
}

export function chooseNote(notes, selectedId) {
  if (selectedId != null) {
    const note = notes.find(item => item.noteId === selectedId);
    if (!note) throw new Error('所选笔记已变化，未修改。请重新选择。');
    return { note };
  }
  // Never expose private fields from other Anki notes to the page.
  if (notes.length > 1) return { choices: notes.map(note => note.noteId) };
  return { note: notes[0] };
}

// A second lookup can produce a different gloss or translation. The source
// sentence identifies the example. Keep existing HTML untouched on a repeat.
export function appendExample(current, next) {
  if (!next) return current;
  const identity = value => plainText(value.replace(/<div[^>]*data-anki-(?:translation|meaning)[^>]*>[\s\S]*?<\/div>/gi, ''));
  const target = identity(next);
  if (!target || current.split(/<br\s*\/?>|\n/i).some(part => identity(part) === target)) return current;
  return current ? current + '<br>' + next : next;
}

export async function saveVocabulary(invoke, config, { word, entry, example, tags, selectedId }) {
  const { vocabDeck: deckName, vocabModel: modelName, vocabWordField: wordField, vocabExampleField: exampleField } = config;
  if (wordField && wordField === exampleField) throw new Error('请为生词本的单词和例句选择不同字段');
  const matches = await findMatchingNotes(invoke, deckName, modelName, wordField, word);
  const { note, choices } = chooseNote(matches, selectedId);
  if (choices) return { choices };
  if (note) {
    if (!exampleField || !example) return { message: '生词本已存在此单词' };
    const current = note.fields[exampleField]?.value;
    if (typeof current !== 'string') throw new Error('请检查生词本模板的例句字段');
    const updated = appendExample(current, example);
    if (updated === current) return { message: '生词本已存在此例句' };
    await invoke('updateNoteFields', { note: { id: note.noteId, fields: { [exampleField]: updated } } });
    if (tags.length) {
      try { await invoke('addTags', { notes: [note.noteId], tags: tags.join(' ') }); }
      catch { return { message: '已向生词本追加例句，标签添加失败' }; }
    }
    return { message: '已向生词本追加例句' };
  }

  const fields = {};
  for (const key of ['Phonetic', 'Definition', 'Translation', 'Pos', 'Collins', 'Oxford', 'Tag', 'Bnc', 'Frq', 'Exchange', 'Detail', 'Audio']) {
    const field = config['vocab' + key + 'Field'];
    if (field) fields[field] = String(entry[key.toLowerCase()] ?? '');
  }
  // The dictionary's display spelling may differ from its vocabulary key.
  fields[wordField] = word;
  if (exampleField) fields[exampleField] = example;
  const options = {
    allowDuplicate: false, duplicateScope: 'deck',
    duplicateScopeOptions: { deckName, checkChildren: false, checkAllModels: false }
  };
  const id = await invoke('addNote', { note: { deckName, modelName, fields, options, tags } });
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('未确认新增成功，请在 Anki 中核对生词本');
  return { message: '已在生词本新增单词' };
}
