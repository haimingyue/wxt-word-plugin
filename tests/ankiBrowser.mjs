import assert from 'node:assert/strict'
import { resolve } from 'node:path'

export async function checkAnki({ page, sw, base }) {
  const url = 'https://example.org/anki-fixture'
  const viewport = page.viewportSize()
  const preview = process.env.UX_PREVIEW
  const capture = async name => {
    if (!preview) return
    await page.mouse.move(5, 5)
    await page.screenshot({ path: resolve(preview, name + '.png') })
  }

  // Extension requests originate in the service worker, outside page.route.
  // The browser launcher also blocks the real AnkiConnect port.
  await sw.evaluate(base => {
    const original = globalThis.fetch
    const main = noteId => ({
      noteId, cards: [noteId * 10], modelName: 'COCA30000',
      fields: { Word: { value: 'run' }, Example: { value: 'Old example.' }, Times: { value: '3' } }
    })
    const notes = {
      101: { noteId: 101, cards: [1010], modelName: '生词本', fields: { word: { value: 'run' }, MyExample: { value: 'Keep this.' } } },
      201: main(201), 202: main(202)
    }
    const decks = { 1010: '生词本::Other', 2010: 'COCA30000', 2020: 'COCA30000', 3010: '生词本' }
    const writes = []
    let rejectFirst = true
    const reply = (result, error = null) => Response.json({ result, error })
    globalThis.ankiFixture = { original, writes, notes }
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin === base) return original(input, init)
      if (url.href !== 'http://127.0.0.1:8765/') throw new Error('Unexpected fixture request')
      const { action, params, version } = JSON.parse(init.body)
      if (version !== 6) return reply(null, 'Expected AnkiConnect v6')
      if (action === 'findNotes') {
        if (params.query === '"deck:COCA30000" "note:COCA30000" "Word:run"') return reply([201, 202])
        if (params.query === '"deck:生词本" "note:生词本" "word:run"') return reply(notes[301] ? [101, 301] : [101])
        return reply(null, 'Unexpected deck, model or word')
      }
      if (action === 'notesInfo') return reply(params.notes.map(id => notes[id]))
      if (action === 'getDecks') {
        const groups = {}
        for (const card of params.cards) (groups[decks[card]] ??= []).push(card)
        return reply(groups)
      }
      if (action === 'addNote') {
        if (rejectFirst) {
          rejectFirst = false
          return reply(null, '生词本写入失败，请重试')
        }
        const { deckName, modelName, fields, options } = params.note
        if (deckName !== '生词本' || modelName !== '生词本' || fields.word !== 'run' ||
            options?.duplicateScope !== 'deck' || notes[301]) return reply(null, 'Unexpected new note')
        const values = Object.fromEntries(Object.entries(fields).map(([k, value]) => [k, { value }]))
        notes[301] = { noteId: 301, cards: [3010], modelName, fields: values }
        writes.push(['add', 301])
        return reply(301)
      }
      if (action === 'updateNoteFields') {
        const { id, fields } = params.note
        for (const [key, value] of Object.entries(fields)) notes[id].fields[key] = { value }
        writes.push(['update', id])
        return reply(null)
      }
      if (action === 'addTags') {
        writes.push(['tags', ...params.notes])
        return reply(null)
      }
      return reply(null, 'Unexpected Anki action')
    }
  }, base)

  try {
    const writes = () => sw.evaluate(() => globalThis.ankiFixture.writes)
    const panel = page.locator('#deepseek-meaning-panel')
    const vocab = panel.locator('[data-add-vocab]')
    const main = panel.locator('[data-send-anki]')
    const picker = panel.locator('[data-anki-target]')
    const feedback = text => panel.locator('[data-feedback]').filter({ hasText: text }).waitFor()
    const toast = text => page.locator('#anki-example-toast.active').filter({ hasText: text }).waitFor()
    const lookup = async selector => {
      await page.locator(selector).evaluate(p => {
        const node = p.firstChild
        const start = node.data.indexOf('run')
        getSelection().setBaseAndExtent(node, start, node, start + 3)
      })
      await page.keyboard.press('Shift')
      await panel.locator('[data-meaning]').filter({ hasText: 'fast-' }).waitFor()
      await panel.locator('[data-summary]').filter({ hasText: 'COCA' }).waitFor()
    }
    await page.setViewportSize({ width: 960, height: 740 })
    await page.route(url, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><title>Morning routines</title>
        <style>body { max-width: 580px; margin: 120px auto; font: 24px/1.6 Georgia; color: #352c24; background: #fffcf8 }</style>
        <p id="first">We run at dawn.</p><p id="second">I run each morning.</p>`
    }), { times: 1 })
    await page.goto(url)
    await page.locator('#first .bc-paragraph-star').waitFor()
    await lookup('#first')
    assert((await vocab.boundingBox()).x < (await main.boundingBox()).x)
    await vocab.click()
    await toast('生词本写入失败，请重试')
    assert.deepEqual(await writes(), [])
    assert(await vocab.isEnabled())
    await panel.locator('[data-details]').click()
    assert.equal(await panel.locator('[data-original]').innerText(), 'We run at dawn.')
    assert((await vocab.boundingBox()).x < (await main.boundingBox()).x)
    await vocab.click()
    await feedback('已在生词本新增单词')
    assert.equal(await page.locator('#anki-example-toast.active').count(), 0)
    await vocab.click()
    await feedback('生词本已存在此例句')
    assert.deepEqual(await writes(), [['add', 301]])
    await sw.evaluate(() => chrome.storage.sync.set({ vocabExampleField: '' }))
    await vocab.click()
    await feedback('生词本已存在此单词')
    assert.deepEqual(await writes(), [['add', 301]])
    await capture('anki')
    await sw.evaluate(() => chrome.storage.sync.set({ vocabExampleField: 'MyExample' }))
    await panel.locator('[data-close]:visible').click()
    await panel.waitFor({ state: 'detached' })

    await lookup('#second')
    await panel.locator('[data-details]').click()
    await vocab.click()
    await feedback('已向生词本追加例句')
    const vocabularyWrites = [['add', 301], ['update', 301], ['tags', 301]]
    assert.deepEqual(await writes(), vocabularyWrites)
    await main.click()
    await picker.waitFor()
    assert.equal(await panel.locator('[data-feedback]').textContent(), '')
    assert.deepEqual(await picker.locator('button').allTextContents(), ['笔记 #201', '笔记 #202', '取消'])
    await capture('anki-select')
    await picker.getByText('取消').click()
    await picker.waitFor({ state: 'hidden' })
    assert.deepEqual(await writes(), vocabularyWrites)
    await main.click()
    await picker.getByText('笔记 #202').click()
    await toast('已向主卡追加例句')
    assert.deepEqual(await writes(), [...vocabularyWrites, ['update', 202], ['tags', 202]])
    const notes = await sw.evaluate(() => globalThis.ankiFixture.notes)
    assert.equal(notes[101].fields.MyExample.value, 'Keep this.')
    assert.match(notes[301].fields.MyExample.value, /We run at dawn\..*I run each morning\./)
    assert.equal(notes[201].fields.Example.value, 'Old example.')
    assert.equal(notes[201].fields.Times.value, '3')
    assert.equal(notes[202].fields.Times.value, '4')
    assert.match(notes[202].fields.Example.value.replace(/<[^>]+>/g, ''), /Old example\.I run each morning\./)
    console.log('OK isolated Anki failure, retry, deck-specific creation, deduplication, append and single-note selection')
  } finally {
    await sw.evaluate(() => {
      globalThis.fetch = globalThis.ankiFixture.original
      delete globalThis.ankiFixture
    })
    await page.setViewportSize(viewport)
  }
}
