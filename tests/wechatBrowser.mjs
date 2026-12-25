// Run with a temporary account database, the real Book Club OAuth endpoints
// and a simulated WeChat provider. No WeChat or production account is used.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from '../../book-club/node_modules/playwright/index.mjs'

const base = 'http://127.0.0.1:8000'
assert(!await fetch(base).then(() => true, () => false), 'Stop the development API before running this isolated test')
const tmp = await mkdtemp(join(tmpdir(), 'bc-extension-wechat-'))
const api = spawn('.venv/bin/python', [
  'tests/wechat_login_browser_fixture.py', '--port', '8000', '--origin', base,
  '--database', join(tmp, 'test.sqlite'), '--sms-auth'
], {
  cwd: '../backend', stdio: 'inherit',
  env: {
    PATH: process.env.PATH, HOME: tmp, PYTHONPATH: resolve('../backend'),
    DATABASE_URL: 'sqlite:///:memory:', BOOK_STORAGE_DIR: join(tmp, 'storage'), BOOK_DATA_DIR: join(tmp, 'data'),
    STORAGE_BACKEND: 'local', AI_PROVIDER: 'mock', LLM_PROVIDER: 'mock', AUTO_CREATE_SCHEMA: 'false',
    AI_PRICE_SYNC_ENABLED: 'false', AI_ACCOUNTING_RECOVERY_ENABLED: 'false',
    WECHAT_ENABLED: 'false', WECHAT_LOGIN_ENABLED: 'false', JWT_SECRET: 'isolated-extension-login-fixture-only',
    OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1'
  }
})
let context
try {
  let ready = false
  for (let i = 0; i < 90 && api.exitCode === null; ++i) {
    if (await fetch(base + '/__fixture/health').then(r => r.ok, () => false)) { ready = true; break }
    await wait(150)
  }
  assert(ready, 'Temporary API did not start')
  context = await chromium.launchPersistentContext('', {
    channel: 'chrome', headless: true, timeout: 18000,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  })
  const cdp = await context.browser().newBrowserCDPSession()
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve('.output/chrome-mv3') })
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 8000 })
  await sw.evaluate(base => chrome.storage.local.set({ clubSettings: { base } }), base)
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  let mode = 'normal'
  let completions = 0
  const origins = []
  await context.route(base + '/auth/wechat/start', async route => {
    origins.push(route.request().headers().origin)
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    // The web fixture normally uses a Vite /api reverse proxy. The extension
    // talks to the loopback API directly, with no /api prefix.
    const data = await response.json()
    const url = new URL(data.authorization_url)
    url.searchParams.set('redirect_uri', base + '/auth/wechat/callback')
    if (mode === 'expiry') data.expires_in = 1
    if (mode === 'bad-origin') url.hostname = 'invalid.example'
    data.authorization_url = url.href
    await route.fulfill({ response, json: data })
  })
  await context.route(base + '/auth/wechat/complete', async route => {
    origins.push(route.request().headers().origin)
    completions++
    assert.equal(route.request().postDataJSON().action, 'login')
    if (mode === 'wrong-user') {
      const response = await route.fetch()
      const data = await response.json()
      data.user.id = 'wrong-reader'
      return route.fulfill({ response, json: data })
    }
    await route.continue()
  })
  await context.route(base + '/login**', route => route.fulfill({
    contentType: 'text/html', body: '<main>Book Club</main>'
  }))
  await context.route('https://open.weixin.qq.com/connect/qrconnect**', route =>
    route.fulfill({ contentType: 'text/html', body: '<main id="wechat">WeChat</main>' }))
  const evidence = () => fetch(base + '/__fixture/evidence').then(res => res.json())
  const initial = await evidence()
  const session = () => page.evaluate(async () => (await chrome.storage.local.get('clubSession')).clubSession?.username || '')
  const open = page.locator('#open-wechat')
  const error = page.locator('#auth-status')
  const capture = async name => {
    if (!process.env.OPTIONS_PREVIEW) return
    await page.mouse.move(0, 0)
    await page.locator('#options').screenshot({ path: resolve(process.env.OPTIONS_PREVIEW, name + '.png') })
  }
  const begin = async () => {
    const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 6000 }), open.click()])
    popup.setDefaultTimeout(6500)
    try {
      await popup.waitForSelector('#wechat')
    } catch {
      throw new Error('QR window failed: ' + await page.locator('#credentials').innerText())
    }
    return popup
  }
  const confirm = async (popup, code) => {
    const url = new URL(popup.url())
    const callback = new URL(url.searchParams.get('redirect_uri'))
    callback.searchParams.set('state', url.searchParams.get('state'))
    callback.searchParams.set('code', code)
    await popup.evaluate(url => { location.href = url }, callback.href)
    return callback.href
  }
  await page.setViewportSize({ width: 400, height: 560 })
  await page.goto('chrome-extension://' + id + '/options.html')
  await open.waitFor()
  await capture('settings-wechat')
  let popup = await begin()
  await capture('settings-wechat-wait')
  const callback = await confirm(popup, 'existing-wechat')
  await page.locator('#btn-logout').waitFor().catch(async () => {
    throw new Error('Login failed: ' + await page.locator('#options').innerText())
  })
  assert.equal(await session(), '已有微信读者')
  assert.deepEqual(origins, [base, base])
  assert.equal(completions, 1)
  const replay = await context.request.get(callback, { maxRedirects: 0 })
  assert.equal(replay.status(), 303)
  assert.equal(replay.headers().location, base + '/login?wechat_error=callback')
  assert(!await page.evaluate(async () => {
    const stored = JSON.stringify(await chrome.storage.local.get(null))
    return /"proof"|"attempt_id"|"authorization_url"/.test(stored)
  }))
  await page.reload()
  await page.locator('#btn-logout').waitFor()
  await page.click('#btn-logout')
  await open.waitFor()
  assert.equal(await session(), '')
  console.log('OK start, first-party cookie, callback, replay rejection, account verification, refresh and logout')

  popup = await begin()
  await confirm(popup, 'unlinked-reader')
  await page.getByText(/请先在主站登录原账号/).waitFor()
  assert.deepEqual(await evidence(), initial)
  assert.equal(await session(), '')
  popup = await begin()
  await popup.close()
  await error.filter({ hasText: '取消' }).waitFor()
  popup = await begin()
  await Promise.all([popup.waitForEvent('close'), page.click('#login-sms')])
  await page.locator('[name=phone]').waitFor()
  assert(popup.isClosed())
  await page.click('#login-wechat')
  popup = await begin()
  await Promise.all([popup.waitForEvent('close'), page.click('#cancel-wechat')])
  await open.waitFor()
  assert(popup.isClosed())
  popup = await begin()
  await popup.evaluate(url => { location.href = url }, base + '/login/wechat?attempt=' + '0'.repeat(48))
  await error.filter({ hasText: '不匹配' }).waitFor()
  mode = 'expiry'
  popup = await begin()
  await error.filter({ hasText: '过期' }).waitFor()
  mode = 'bad-origin'
  await open.click()
  await error.filter({ hasText: '授权信息无效' }).waitFor()
  assert.equal(completions, 2)
  mode = 'wrong-user'
  popup = await begin()
  await confirm(popup, 'existing-wechat')
  await error.filter({ hasText: '账号不匹配' }).waitFor()
  assert.equal(await session(), '')
  mode = 'normal'
  popup = await begin()
  await Promise.all([
    popup.waitForEvent('close'),
    page.evaluate(() => chrome.storage.local.set({ clubSettings: { base: 'https://books-club.cn/api' } }))
  ])
  await error.filter({ hasText: '已切换' }).waitFor()
  assert.equal(completions, 3)
  assert.equal(await session(), '')
  assert.deepEqual(await evidence(), initial)
  console.log('OK unbound account, no creation, close, method switch, cancel, unrelated callback, expiry, invalid provider, account mismatch and server change')
} finally {
  await context?.close()
  if (api.exitCode === null) {
    const exit = once(api, 'exit')
    api.kill()
    await exit
  }
  await rm(tmp, { recursive: true, force: true })
}
