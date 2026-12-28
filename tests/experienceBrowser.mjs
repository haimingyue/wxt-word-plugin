import assert from 'node:assert/strict'
import { resolve } from 'node:path'

// A new reader starts without a session or key. All gateway responses and
// counters here come from the local fixture, never from a personal account.
export async function checkExperience({ page, sw, base }) {
  const viewport = page.viewportSize()
  const requests = () => fetch(base + '/fixture-direct').then(r => r.json())
  const capture = async (name, locator) => {
    if (process.env.UX_PREVIEW) await locator.screenshot({ path: resolve(process.env.UX_PREVIEW, name + '.png') })
  }
  const open = async body => {
    const url = 'https://example.org/first-read'
    await page.route(url, r => r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><style>body {max-width:590px;margin:54px auto;color:#362e28;background:#fffdf9;font:21px/1.6 Georgia} article {padding:12px 20px}</style><article>' + body + '</article>'
    }), { times: 1 })
    await page.goto(url)
    await page.bringToFront()
  }
  const newTab = async action => {
    const [tab] = await Promise.all([page.context().waitForEvent('page', { timeout: 8000 }), action()])
    tab.setDefaultTimeout(8000)
    return tab
  }
  const popup = async () => {
    const tab = await newTab(() => sw.evaluate(() => chrome.tabs.create({
      url: chrome.runtime.getURL('popup.html'), active: false
    })))
    await tab.waitForSelector('#status-badge:is(:text("待命"),:text("翻译待设置"),:text("翻译已暂停"))')
    assert(await tab.locator('.popup').evaluate(el => el.scrollWidth <= 360 && el.scrollHeight <= 600))
    return tab
  }
  const click = (tab, id) => tab.locator(id).evaluate(button => button.click())
  const save = async (tab, model) => {
    await tab.fill('[name=directModel]', model)
    await tab.click('#save-service')
    await tab.getByText('翻译设置已保存').waitFor()
    await tab.locator('#active-service').filter({ hasText: model }).waitFor()
    await tab.close()
    await page.bringToFront()
  }
  const selectRun = async () => {
    // Move keyboard focus back to the document after using a star with Enter.
    await page.mouse.click(24, 24)
    await page.locator('#repeat').evaluate(p => {
      const node = p.firstChild
      const start = node.data.lastIndexOf('run')
      getSelection().setBaseAndExtent(node, start, node, start + 3)
    })
    await page.keyboard.press('Shift')
    // This fixture deliberately falls back to the bundled dictionary for guests.
    await page.locator('[data-brief]').filter({ hasText: '跑' }).waitFor()
  }
  await page.setViewportSize({ width: 960, height: 740 })
  await open('<p id="repeat">😀 I run and run into a friend every day.</p><p id="end">The last train arrived. We walked home together.</p>')
  const star = page.locator('#end .bc-paragraph-star')
  await star.waitFor()
  const size = await star.boundingBox()
  assert(size.width >= 24 && size.height >= 24)
  await selectRun()
  await page.locator('[data-setup]').getByText('登录 Book Club').waitFor()
  await capture('lookup-setup', page.locator('#deepseek-meaning-panel'))
  await page.keyboard.press('Escape')
  await page.locator('#deepseek-meaning-panel').waitFor({ state: 'detached' })
  await star.click()
  const loginAction = page.locator('#end').getByRole('button', { name: '登录 Book Club' })
  await loginAction.waitFor()
  await capture('star-setup', page.locator('article'))
  let tab = await popup()
  const checkWebsite = async link => {
    assert(await link.isVisible())
    assert.equal(await link.getAttribute('href'), 'https://english.tlpy8.com/tools/')
    assert.equal(await link.getAttribute('target'), '_blank')
  }
  await checkWebsite(tab.getByRole('link', { name: /官网与下载/ }))
  assert(await tab.locator('#btn-translate-page').isHidden())
  assert(await tab.locator('#btn-personal').isHidden())
  assert(!await tab.locator('.is-success').count())
  await capture('popup-setup', tab.locator('.popup'))
  const blocked = await sw.evaluate(async () => {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
    return chrome.tabs.sendMessage(active.id, { type: 'extension-translate-page' })
  })
  assert.equal(blocked.success, false)
  assert.equal(await page.locator('.bc-paragraph-star').count(), 2)
  const login = await newTab(() => click(tab, '#btn-login'))
  await login.locator('#credentials').waitFor()
  assert.equal(new URL(login.url()).hash, '#account')
  await login.close()
  await tab.close()
  await page.bringToFront()
  const personal = await newTab(() => loginAction.click())
  await personal.click('#login-email')
  await personal.fill('[name=backendEmail]', 'test@example.org')
  await personal.fill('[name=backendPassword]', 'fixture-only')
  await personal.fill('[name=captchaCode]', '1234')
  await personal.click('#btn-login')
  await personal.locator('#btn-logout').waitFor()
  await page.locator('#end').getByText('翻译刚才这段').waitFor()
  await capture('star-resume', page.locator('article'))
  await personal.click('#nav-translation')
  await personal.selectOption('[name=translationService]', 'direct')
  await personal.selectOption('[name=directProvider]', 'custom')
  await checkWebsite(personal.getByRole('link', { name: '官网', exact: true }))
  assert.equal(new URL(personal.url()).hash, '#translation')
  await personal.fill('[name=directBaseUrl]', base + '/gateway/v1')
  await personal.fill('[name=directApiKey]', 'fixture-custom')
  await save(personal, 'fixture/model')
  assert.deepEqual(await requests(), [])
  await star.click()
  await page.waitForSelector('#end .bc-paragraph-result:text("末班车")')
  assert.equal(await star.getAttribute('aria-label'), '收起本段译文')
  await capture('star-translated', page.locator('article'))
  await star.press('Enter')
  assert.equal(await page.locator('.bc-paragraph-result').count(), 0)
  console.log('OK logged-out dictionary, both setup routes, stars retained, explicit resume and keyboard collapse')

  await selectRun()
  await page.locator('[data-meaning]').filter({ hasText: '偶遇' }).waitFor()
  await page.click('[data-details]')
  await page.click('[data-precise]')
  await page.locator('[data-notice]').filter({ hasText: '第二个 run' }).waitFor()
  assert.equal(await page.locator('[data-original]').evaluate(el => el.firstChild.textContent), '😀 I run and ')
  assert.deepEqual(await requests(), Array(3).fill(['fixture/model', 1]))
  await capture('precise', page)
  console.log('OK personal deep lookup, dictionary candidates, exact second occurrence after emoji and supporting phrase')

  await open('<p>这里暂时没有英文段落。</p>')
  tab = await popup()
  await click(tab, '#btn-translate-page')
  await tab.waitForSelector('#status-badge:text("等待英文内容")')
  assert.equal(await tab.locator('.is-success').count(), 0)
  await capture('popup-empty', tab.locator('.popup'))
  await click(tab, '#btn-translate-page')
  await tab.waitForSelector('#btn-translate-page:text("翻译整页")')
  await tab.close()
  await open(Array.from({ length: 12 }, (_, i) => '<p>Story number ' + (i + 1) + '.</p>').join(''))
  await page.waitForSelector('.bc-paragraph-star')
  const change = async model => {
    const current = await popup()
    const edit = await newTab(() => click(current, '#btn-edit-service'))
    await current.close()
    await save(edit, model)
  }
  await change('missing-model')
  tab = await popup()
  assert.match(await tab.locator('#service-label').innerText(), /自定义.*missing-model/)
  await click(tab, '#btn-translate-page')
  await tab.waitForSelector('#page-state:text("模型名称")')
  assert.equal(await tab.locator('.is-success').count(), 0)
  await capture('popup-invalid', tab.locator('.popup'))
  assert.deepEqual((await requests()).slice(3), [['missing-model', 6]])
  await tab.close()
  await change('empty-credit')
  tab = await popup()
  await click(tab, '#btn-retry-page')
  await tab.waitForSelector('#page-state:text("余额")')
  assert.deepEqual((await requests()).slice(4), [['empty-credit', 6]])
  await tab.close()
  await change('partial')
  tab = await popup()
  await click(tab, '#btn-retry-page')
  await tab.waitForSelector('#page-state:text("已译 6 / 12")')
  await capture('popup-partial', tab.locator('.popup'))
  // History preferences must never discard an active translation.
  await sw.evaluate(async () => {
    const { clubSettings } = await chrome.storage.local.get('clubSettings')
    await chrome.storage.local.set({ clubSettings: { ...clubSettings, history: true } })
  })
  await tab.waitForSelector('#page-state:text("已译 6 / 12")')
  await tab.close()
  await change('fixture/model')
  tab = await popup()
  await tab.waitForSelector('#page-state:text("配置已更新")')
  assert.equal(await page.locator('.extra-word-page-translation').count(), 6)
  assert.deepEqual((await requests()).slice(5), [['partial', 6], ['partial', 6]])
  await click(tab, '#btn-retry-page')
  await tab.waitForSelector('#status-badge.is-success:text("翻译完成")')
  assert.equal(await page.locator('.extra-word-page-translation').count(), 12)
  assert.deepEqual((await requests()).slice(7), [['fixture/model', 6]])
  await capture('popup-finished', tab.locator('.popup'))
  await click(tab, '#btn-translate-page')
  await tab.waitForSelector('#btn-translate-page:text("翻译整页")')
  await tab.close()
  await page.waitForSelector('.bc-paragraph-star')
  assert.equal(await page.locator('.bc-paragraph-star').count(), 12)
  console.log('OK empty page, 12 paragraphs rejected in 1 request, quota paused, retained 6, resumed only missing 6')
  await sw.evaluate(async base => {
    await chrome.storage.local.remove('clubSession')
    await chrome.storage.local.set({ clubSettings: { base } })
  }, base)
  await page.setViewportSize(viewport)
}
