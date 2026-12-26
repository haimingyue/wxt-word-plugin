import assert from 'node:assert/strict'

// Chrome's optional-host confirmation is a browser dialog outside the page.
// Simulate its two answers in the settings tab only, never the service worker.
export async function checkPermissionChoice(page, storage) {
  const original = (await storage()).clubSettings
  const provider = page.locator('[name=directProvider]')
  await provider.selectOption('openai')
  await page.fill('[name=directApiKey]', 'fixture-openai')
  const active = page.locator('#active-service')
  assert.match(await active.innerText(), /DeepSeek/)
  assert.equal(await page.locator('#service-state').innerText(), '修改未保存')
  await page.evaluate(() => {
    window.requestedHosts = []
    chrome.permissions.request = async ({ origins }) => {
      window.requestedHosts.push(origins)
      return window.requestedHosts.length === 2
    }
  })
  await page.click('#save-service')
  await page.getByText(/未获准访问/).waitFor()
  assert.deepEqual((await storage()).clubSettings, original)
  assert.match(await active.innerText(), /DeepSeek/)
  await page.click('#save-service')
  await page.getByText('翻译设置已保存').waitFor()
  assert.deepEqual(await page.evaluate(() => window.requestedHosts), [
    ['https://api.openai.com/*'], ['https://api.openai.com/*']
  ])
  const saved = (await storage()).clubSettings
  assert.equal(saved.provider, 'openai')
  await active.filter({ hasText: '翻译待设置' }).waitFor()
  assert.match(await active.innerText(), /OpenAI/)
  assert.doesNotMatch(await page.locator('#service-state').innerText(), /已启用/)
  assert.equal(saved.profiles.openai.key, 'fixture-openai')
  assert.deepEqual(saved.profiles.deepseek, original.profiles.deepseek)
  // The isolated browser hasn't granted this host. The background must refuse
  // to send a key even when storage says the profile has been selected.
  const result = await page.evaluate(() => chrome.runtime.sendMessage({
    type: 'club-page', payload: { requestId: 'no-permission', parts: ['Stay local.'] }
  }))
  assert.equal(result.status, 403)
  assert.match(result.message, /尚未授权/)
  await page.reload()
  await page.click('#nav-translation')
  await provider.waitFor()
  console.log('OK simulated permission choices and real background refusal for ungranted host')
}

export async function checkDirectRequests(page) {
  const send = async (type, payload) => {
    const res = await page.evaluate(msg => chrome.runtime.sendMessage(msg), { type, payload })
    assert.equal(res?.success, true, type + ' failed')
    return res
  }
  assert.equal((await send('club-ready')).ready, true)
  const context = await send('club-context', { word: 'word', sentence: 'Custom word.', targetStart: 7 })
  assert.equal(context.result.context_meaning, '直连释义')
  const article = await send('club-page', { requestId: 'page', parts: ['First page.', 'Next page.'] })
  assert.deepEqual(article.items, ['直连第一页', '直连下一页'])
  const batch = { items: [{ id: 'cue', text: 'Custom caption.' }], context_before: '', context_after: '' }
  const subtitles = await send('club-subtitles', { requestId: 'subs', batch })
  assert.deepEqual(subtitles.items, [{ id: 'cue', text: '直连字幕' }])
  const sentence = await send('deepseek-translate-sentence', { sentence: 'Custom sentence.' })
  assert.equal(sentence.message, '直连整句')
  const analysis = await send('deepseek-parse-sentence', { sentence: 'Custom analysis.' })
  assert.equal(JSON.parse(analysis.message).translation, '直连解析')
  const phrase = await send('deepseek-detect-phrase', { keyword: 'get', sentence: 'We get by.' })
  assert.deepEqual(phrase.message, { isPhrase: true, phrase: 'get by', meaning: '直连短语' })
  console.log('OK custom endpoint, credential and model across all six direct AI actions')
}
