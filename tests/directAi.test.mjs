import { test } from 'node:test'
import assert from 'node:assert/strict'
import { providers, readDirectSettings, resolveDirect, resolveEndpoint, requestDirect, testProfile } from '../lib/directAi.ts'
import { personalKeyAccess } from '../lib/bookClub.ts'

test('only an active VIP or SVIP session may configure or use a personal key', () => {
  const session = Date.now() + 60_000
  const expires = session - 30_000
  for (const tier of ['vip', 'svip']) {
    const membership = { active: true, tier, expires_at: new Date(expires).toISOString() }
    assert.deepEqual(personalKeyAccess({ id: 'reader', membership }, session), { userId: 'reader', expires })
    assert.equal(personalKeyAccess({ id: 'reader', membership: { ...membership, expires_at: null } }, session).expires, session)
    assert.throws(() => personalKeyAccess({ id: 'reader', membership }, Date.now() - 1), { status: 403 })
  }
  for (const membership of [undefined, {}, { active: false, tier: 'vip' }, { active: 'false', tier: 'svip' },
    { active: true, tier: 'free' }, { active: true, tier: 'vip', expires_at: 'invalid' },
    { active: true, tier: 'vip', expires_at: new Date(0).toISOString() }]) {
    assert.throws(() => personalKeyAccess({ id: 'reader', membership }, session), { status: 403 })
  }
})

const endpoints = {
  deepseek: 'https://api.deepseek.com/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  claude: 'https://api.anthropic.com/v1/chat/completions',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
  siliconflow: 'https://api.siliconflow.cn/v1/chat/completions',
  custom: 'https://gateway.test/proxy/v1/chat/completions'
}
const messages = [{ role: 'user', content: 'Read this sentence.' }]
const custom = { key: 'fixture-only', model: 'company/model-1', endpoint: 'https://gateway.test/proxy/v1/' }

test('the legacy secret stays with DeepSeek and a saved profile cannot inherit a different credential', () => {
  const { provider, profiles } = readDirectSettings({ direct: true, key: ' old-key ', model: 'my-old-model' })
  assert.equal(provider, 'deepseek')
  assert.equal(profiles.deepseek.key, 'old-key')
  assert.equal(profiles.deepseek.model, 'my-old-model')
  assert.equal(readDirectSettings({ model: 'deepseek-chat' }).profiles.deepseek.model, 'deepseek-flash')
  assert.equal(Object.values(profiles).filter(item => item.key).length, 1)
  const settings = readDirectSettings({ provider: 'custom', profiles: { custom }, key: 'stale' })
  assert.equal(settings.provider, 'custom')
  assert.deepEqual(settings.profiles.custom, custom)
  assert.equal(settings.profiles.deepseek.key, '')
  assert.throws(() => resolveDirect('unknown', custom))
})

test('resolve base and complete URLs once and request permission only for that host', () => {
  assert.deepEqual(resolveEndpoint('http://127.0.0.1:11434/v1/'), {
    url: 'http://127.0.0.1:11434/v1/chat/completions', origin: 'http://127.0.0.1:11434', permission: 'http://127.0.0.1/*'
  })
  assert.equal(resolveEndpoint('http://localhost:1234').url, 'http://localhost:1234/v1/chat/completions')
  assert.equal(resolveEndpoint('https://gateway.test').url, 'https://gateway.test/v1/chat/completions')
  assert.equal(resolveEndpoint(endpoints.custom + '/').url, endpoints.custom)
  for (const endpoint of ['', 'javascript:alert(0)', 'file:///tmp/api', 'http://gateway.test', 'https://*.test',
    'https://foo:pass@host.test/v1', 'https://foo.test?key=private', 'https://foo.test/#bar', 'http://localhost.example']) {
    assert.throws(() => resolveEndpoint(endpoint), endpoint)
  }
  for (const value of [{ key: '' }, { key: 'a\rb' }, { endpoint: '' }, { model: ' ' }]) {
    assert.throws(() => resolveDirect('custom', { ...custom, ...value }))
  }
})

test('all seven routes use their own key, model, endpoint and provider-specific parameters', async t => {
  const { profiles } = readDirectSettings({})
  assert.deepEqual(providers.map(item => item.id), Object.keys(endpoints))
  for (const { id } of providers) {
    const profile = id === 'custom' ? custom : { ...profiles[id], key: 'only-' + id }
    const route = resolveDirect(id, profile)
    assert.ok(route.model)
    let calls = 0
    const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
      calls++
      assert.equal(url, endpoints[id])
      assert.equal(init.method, 'POST')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.redirect, 'error')
      assert.equal(init.headers.Authorization, 'Bearer ' + profile.key)
      assert.equal(init.headers['anthropic-dangerous-direct-browser-access'], id === 'claude' ? 'true' : undefined)
      const data = JSON.parse(init.body)
      assert.equal(data.model, profile.model)
      assert.deepEqual(data.messages, messages)
      assert(!init.body.includes(profile.key))
      if (id === 'openai') assert.ok(data.max_completion_tokens > 0 && !('max_tokens' in data))
      if (id === 'deepseek') assert.deepEqual(data.thinking, { type: 'disabled' })
      if (id === 'qwen' || id === 'siliconflow') assert.equal(data.enable_thinking, false)
      return Response.json({ choices: [{ message: { content: ' 译文 ' }, finish_reason: 'stop' }] })
    })
    assert.equal(await requestDirect(route, messages), '译文')
    assert.equal(calls, 1)
    mock.mock.restore()
  }
})

test('connection checks use a short prompt, no page text, and never expose a raw upstream error', async t => {
  const route = resolveDirect('custom', custom)
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, endpoints.custom)
    assert.deepEqual(JSON.parse(init.body).messages, [{ role: 'user', content: 'Reply only: OK' }])
    return Response.json({ choices: [{ message: { content: 'OK' } }] })
  })
  assert.ok(await testProfile('custom', custom) >= 0)
  mock.mock.mockImplementation(async () => Response.json({ error: { message: custom.key } }, { status: 401 }))
  await assert.rejects(requestDirect(route, messages), e => e.status === 401 && !e.message.includes(custom.key))
  mock.mock.mockImplementation(async () => Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 }))
  await assert.rejects(requestDirect(route, messages), e => e.status === 402)
  mock.mock.mockImplementation(async () => Response.json({ choices: [] }))
  await assert.rejects(requestDirect(route, messages), e => e.code === 'invalid_response')
  await assert.rejects(requestDirect(route, messages, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(mock.mock.callCount(), 4)
})
