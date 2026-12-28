import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export const panelVideo = 'bcPanelView';
const cues = [
  "Let's start with an idea atlas.",
  'What happens when you explore a new topic?',
  'First, focus on the main ideas.',
  'You can use a different color and shape for each idea.',
  'Then connect the ideas to each other.',
  'What patterns do you see?',
  'Try making a map of your own.'
];

export const panelTrack = 'WEBVTT\n\n' + cues.map((line, i) => {
  const stamp = value => '00:00:' + String(value).padStart(2, '0') + '.000';
  return stamp(i * 4) + ' --> ' + stamp((i + 1) * 4) + '\n' + line + '\n';
}).join('\n');

export const panelFixture = `<!doctype html><style>
  body { margin:0; color:#fff; font:14px/1.5 system-ui; }
  ytd-watch-flexy { display:grid; grid-template-columns:minmax(0,1fr) 408px; gap:16px; padding:16px; }
  #movie_player { position:relative; height:480px; background:#f6f2e9; border-radius:12px; overflow:hidden; }
  #movie_player video { display:block;width:100%;height:100%; }
  #secondary { height:480px; }
  #movie_player .slide { position:absolute;left:0;right:0;top:22%; text-align:center; color:#45392e; }
  .slide strong { font:normal 48px/1.4 Georgia; }
  .slide div { font:600 12px system-ui; letter-spacing:3px; color:#98684b; margin-bottom:10px; }
  .chrome { display:flex; justify-content:space-between; align-items:center; position:absolute;bottom:0;left:0;right:0;
    height:48px;padding:0 14px; background:linear-gradient(transparent,#0009); }
  .chrome:before { content:""; position:absolute; top:0;left:14px;right:14px;height:3px;background:linear-gradient(90deg,#ff2850 43%,#39291d44 43%); }
  .ytp-left-controls { display:flex; align-items:center; gap:15px; text-shadow:0 1px 3px #000; }
  .ytp-subtitles-button { color:white;background:#252525bd;padding:3px 6px;border:0;border-radius:5px; }
  html[dark] body { background:#121212; }
  html[dark] #movie_player { background:#222321; }
  html[dark] #movie_player .slide,html[dark] .slide div { color:#fffbf2; }
  @media(max-width:880px) { ytd-watch-flexy {grid-template-columns:minmax(0,1fr) 300px} }
</style>
<ytd-watch-flexy>
  <div id="primary-inner">
  <div id="movie_player" class="html5-video-player">
    <video muted></video>
    <div class="slide"><div>VISUAL THINKING</div><strong>The Idea Atlas</strong></div>
    <div class="chrome">
      <div class="ytp-left-controls"><span>▶</span><span>0:12 / 0:28</span></div>
      <div class="ytp-right-controls"><button class="ytp-subtitles-button" aria-pressed="false" onclick="this.setAttribute('aria-pressed','true')">CC</button></div>
    </div>
  </div>
  <div id="below"></div>
  </div>
  <div id="secondary"></div>
</ytd-watch-flexy>`;

function seek(page, seconds) {
  return page.locator('video').evaluate((video, time) => {
    video.currentTime = time;
    video.dispatchEvent(new Event('seeked'));
  }, seconds);
}

export async function checkCaptionViews(page) {
  const strip = page.locator('#yt-rt-translate-overlay');
  const source = strip.locator('[data-yt-rt-source]');
  const position = name => page.locator('[data-caption-position="' + name + '"]');
  const player = page.locator('#movie_player');
  const current = await source.innerText();
  const area = await player.boundingBox();
  const floating = async () => {
    const box = await strip.boundingBox();
    assert(box && box.y >= area.y && box.y + box.height <= (await player.locator('.chrome').boundingBox()).y);
    assert(await strip.locator('[data-yt-rt-overlay-drag]').isVisible());
    assert.deepEqual(await player.locator('video').boundingBox(), area);
    assert.equal((await page.locator('#below').boundingBox()).y, area.y + area.height);
  };
  assert.equal(await position('float').getAttribute('aria-pressed'), 'true');
  await floating();
  await position('below').click();
  const band = await strip.boundingBox();
  assert(band.y >= area.y + area.height);
  assert((await page.locator('#below').boundingBox()).y >= band.y + band.height);
  const panel = await page.locator('#yt-rt-translate-panel').boundingBox();
  assert(Math.abs(panel.y + panel.height - band.y - band.height) < 1);
  await position('sidebar').click();
  assert(await strip.isHidden());
  assert.equal(await page.locator('.is-active .yt-rt-item__source').innerText(), current);
  const toggle = page.locator('#yt-rt-panel-toggle-btn');
  await toggle.click();
  await floating();
  await toggle.click();
  assert(await strip.isHidden());
  await position('float').click();
  await floating();

  const chinese = player.locator('#yt-rt-player-controls #yt-rt-chinese-btn');
  const overlayText = strip.locator('[data-yt-rt-translation]');
  const rowText = page.locator('.yt-rt-item.is-active .yt-rt-item__translation');
  const word = source.locator('[data-yt-word="color"]');
  const anchor = await word.elementHandle();
  assert.match(await chinese.innerText(), /显示/);
  await chinese.click();
  assert.match(await chinese.innerText(), /隐藏/);
  assert(await overlayText.isHidden());
  assert.equal(await page.locator('.yt-rt-item__translation:visible').count(), 0);
  assert.equal(await source.innerText(), current);
  await chinese.click();
  assert.match(await chinese.innerText(), /遮挡/);
  const overlayMask = overlayText.locator('button.yt-rt-mask');
  const rowMask = rowText.locator('button.yt-rt-mask');
  const checkMask = async (mask, open) => {
    assert.equal(await mask.getAttribute('aria-expanded'), String(open));
    await page.waitForFunction(([span, opacity]) => getComputedStyle(span).opacity === opacity,
      [await mask.locator('span').elementHandle(), open ? '1' : '0']);
  };
  for (const mask of [overlayMask, rowMask]) {
    await checkMask(mask, false);
    await mask.hover();
    await checkMask(mask, true);
    await page.mouse.move(12, 12);
    await checkMask(mask, false);
  }
  // A click on another translation must not activate the surrounding row.
  await page.locator('.yt-rt-item').nth(4).locator('button.yt-rt-mask').click();
  assert.equal(await source.innerText(), current);
  // Trial checks the actual hit target without adding to the lookup history.
  assert(await anchor.evaluate(el => el.isConnected), 'changing Chinese detached the English lookup anchor');
  await word.click({ trial: true });
  await page.mouse.move(12, 12);
  await overlayMask.focus();
  await checkMask(overlayMask, true);
  await seek(page, 16);
  await source.filter({ hasText: cues[4] }).waitFor();
  await checkMask(overlayMask, false);
  await seek(page, 12);
  await source.filter({ hasText: current }).waitFor();
  await checkMask(overlayMask, false);
  await chinese.click();
  assert.match(await chinese.innerText(), /显示/);
  for (const text of [overlayText, rowText]) {
    await text.filter({ hasText: '颜色' }).waitFor();
    assert.equal(await text.locator('button.yt-rt-mask').count(), 0);
  }
  assert.equal(await source.innerText(), current);
  assert.deepEqual(await player.boundingBox(), area);
}

export async function checkPlayer(page, requests) {
  const size = page.viewportSize();
  const preview = process.env.PLAYER_PREVIEW;
  await page.setViewportSize({ width: 1308, height: 752 });
  await page.goto('https://www.youtube.com/watch?v=' + panelVideo);
  const panel = page.locator('#yt-rt-translate-panel');
  const controls = page.locator('#yt-rt-player-controls');
  const master = controls.locator('#yt-rt-toggle-btn');
  const sidebar = controls.locator('#yt-rt-panel-toggle-btn');
  const source = page.locator('[data-yt-rt-source]');
  const translated = page.locator('[data-yt-rt-translation]');
  await page.waitForSelector('.yt-rt-empty:text("开启 YouTube 字幕")');
  assert.equal(requests.length, 0);
  assert.equal(await sidebar.innerText(), '加载字幕');
  assert.equal(await panel.locator('[data-yt-rt-load-cc]').innerText(), '加载字幕');
  assert(await controls.evaluate(node => node.parentElement.classList.contains('ytp-left-controls')));
  assert((await sidebar.boundingBox()).x > (await master.boundingBox()).x);
  await sidebar.click();
  await page.waitForSelector('.yt-rt-item.is-active');
  await panel.locator('.yt-rt-item__translation:text("核心观点")').waitFor();
  assert.equal(await panel.locator('[data-yt-rt-load-cc]').innerText(), '刷新字幕');
  assert.equal((await page.locator('video').boundingBox()).height, (await page.locator('#movie_player').boundingBox()).height);
  assert.equal(await page.locator('.ytp-subtitles-button').getAttribute('aria-pressed'), 'true');
  assert.equal(await sidebar.innerText(), '收起字幕栏');
  const original = await panel.locator('.yt-rt-item').first().elementHandle();
  const loaded = requests.length;
  assert(loaded > 0);
  await sidebar.click();
  assert(await panel.isHidden());
  assert.equal(await master.getAttribute('aria-pressed'), 'true');
  assert.equal(await sidebar.getAttribute('aria-expanded'), 'false');
  await seek(page, 12);
  await page.waitForSelector('[data-yt-rt-translation]:text("颜色")');
  await panel.locator('.yt-rt-item__translation:text("联系起来")').waitFor({ state: 'attached' });
  assert.equal(await source.innerText(), cues[3]);
  assert(await page.locator('ytd-watch-flexy').evaluate(el => el.classList.contains('yt-rt-hide-native-captions')));
  await sidebar.click();
  await panel.waitFor();
  assert.equal(await panel.locator('.is-active .yt-rt-item__play').innerText(), '00:00:12');
  assert.equal(await panel.locator('[aria-current="time"]').count(), 1);
  assert.equal(await panel.locator('.is-active .yt-rt-item__source').innerText(), cues[3]);
  await checkCaptionViews(page);
  assert(await panel.locator('.yt-rt-item').first().evaluate((el, old) => el === old, original));
  assert.equal(requests.length, loaded);
  await page.mouse.move(12, 12);
  const capture = async name => {
    if (preview) await page.locator('ytd-watch-flexy').screenshot({ path: resolve(preview, name + '.png') });
  };
  assert(await panel.evaluate(element => {
    const active = element.querySelector('.is-active').getBoundingClientRect();
    const list = element.querySelector('.yt-rt-panel__list').getBoundingClientRect();
    return active.top >= list.top && active.bottom <= list.bottom;
  }));
  await capture('youtube');
  await page.evaluate(() => document.documentElement.setAttribute('dark', ''));
  assert.equal(await panel.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(25, 26, 29)');
  await capture('youtube-dark');
  await page.locator('[data-yt-rt-hide]').click();
  assert(await panel.isHidden());
  assert.equal(await sidebar.innerText(), '显示字幕栏');
  await sidebar.press('Enter');
  assert(await panel.isVisible());
  await master.click();
  assert(await panel.isHidden() && await translated.isHidden());
  assert.equal(await sidebar.innerText(), '加载字幕');
  await sidebar.click();
  await panel.waitFor();
  assert.equal(await master.getAttribute('aria-pressed'), 'true');
  assert.equal(requests.length, loaded);
  await page.setViewportSize({ width: 842, height: 512 });
  await page.waitForSelector('#yt-rt-player-controls.is-compact');
  assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert(await controls.evaluate(el => el.getBoundingClientRect().right < document.querySelector('.ytp-subtitles-button').getBoundingClientRect().left));
  await page.locator('.yt-rt-item__play').nth(1).click();
  assert.equal(await page.locator('video').evaluate(video => video.currentTime), 4);
  await page.evaluate(() => {
    const bar = document.querySelector('.ytp-left-controls');
    bar.replaceChildren();
    window.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await sidebar.waitFor();
  assert.equal(await controls.count(), 1);
  assert.equal(await sidebar.getAttribute('aria-expanded'), 'true');
  await page.setViewportSize({ width: 1308, height: 752 });
  await seek(page, 12);
  await checkRefresh(page, panel, master, sidebar, capture);
  await page.setViewportSize(size);
  console.log('OK player CC load, panel-only toggle, native captions, cache, current time, dark mode, compact controls and toolbar remount');
}

async function checkRefresh(page, panel, master, sidebar, capture) {
  const refresh = panel.locator('[data-yt-rt-load-cc]');
  const rows = panel.locator('.yt-rt-item__source');
  const status = panel.locator('[data-yt-status]');
  const picker = panel.locator('#yt-rt-download');
  const current = panel.locator('.is-active .yt-rt-item__source');
  const download = async button => {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    return readFile(await file.path(), 'utf8');
  };
  const player = await page.evaluate(() => {
    document.documentElement.removeAttribute('dark');
    const original = window.ytInitialPlayerResponse;
    window.ytInitialPlayerResponse = { playabilityStatus: { status: 'LOGIN_REQUIRED' } };
    return original;
  });
  await panel.locator('.is-active .yt-rt-item__translation:text("颜色")').waitFor();
  const original = await current.elementHandle();
  await panel.locator('[data-yt-download]').click();
  await picker.locator('[data-mode]').selectOption('bilingual');
  await refresh.click();
  await panel.getByText('刷新中…', { exact: true }).waitFor();
  assert(await refresh.isDisabled());
  assert.deepEqual(await rows.allTextContents(), cues);
  assert(await picker.isVisible());
  await status.filter({ hasText: '已保留现有字幕' }).waitFor();
  assert(await original.evaluate(el => el.isConnected));
  assert.equal(await refresh.innerText(), '刷新字幕');
  assert.equal(await picker.locator('[data-mode]').inputValue(), 'bilingual');
  await page.mouse.move(12, 12);
  await capture('youtube-refresh-failed');
  const partial = picker.locator('[data-partial]');
  const file = await download(await partial.isVisible() ? partial : picker.locator('[data-save]'));
  assert(file.includes(cues[3]) && file.includes('颜色和形状'));

  // A real retry must replace same-ID rows even while the old track is cached.
  await page.evaluate(value => { window.ytInitialPlayerResponse = value; }, player);
  const isTrack = url => url.pathname === '/api/timedtext' && url.searchParams.get('v') === panelVideo;
  const updated = 'Now use a new color.';
  await page.route(isTrack, r => r.fulfill({ contentType: 'text/vtt', body: panelTrack.replace(cues[3], updated) }), { times: 1 });
  await refresh.click();
  await current.filter({ hasText: updated }).waitFor();
  assert.equal(await status.textContent(), '');
  assert.equal(await rows.count(), cues.length);
  assert.match(await panel.locator('.yt-rt-item__translation').nth(2).textContent(), /核心观点/);
  await page.locator('[data-yt-rt-translation]:text("译文 Now use a new color.")').waitFor();

  // Close before a late result arrives, then switch to a live-only video.
  const release = Promise.withResolvers();
  await page.route(isTrack, async route => {
    await release.promise;
    await route.fulfill({ contentType: 'text/vtt', body: panelTrack });
  }, { times: 1 });
  await Promise.all([page.waitForRequest(req => isTrack(new URL(req.url()))), refresh.click()]);
  // The track request is still held. Reopen the picker and verify the actual export.
  await panel.locator('[data-yt-download]').click();
  await picker.locator('[data-mode]').selectOption('bilingual');
  assert(await refresh.isDisabled());
  await capture('youtube-refreshing');
  const duringRefresh = await download(await partial.isVisible() ? partial : picker.locator('[data-save]'));
  assert(duringRefresh.includes(updated) && duringRefresh.includes('译文 ' + updated));
  assert(await refresh.isDisabled());
  await master.click();
  await sidebar.click();
  const response = page.waitForResponse(res => isTrack(new URL(res.url())));
  release.resolve();
  await response;
  await panel.getByText('刷新字幕', { exact: true }).waitFor();
  assert.equal(await current.innerText(), updated);
  await page.evaluate(() => {
    history.pushState({}, '', '/watch?v=bcLiveRetry');
    window.ytInitialPlayerResponse = { playabilityStatus: { status: 'LOGIN_REQUIRED' } };
    document.querySelector('#movie_player').insertAdjacentHTML('beforeend',
      '<div class="ytp-caption-window-container"><span class="ytp-caption-segment">First live line.</span></div>');
    window.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await panel.locator('.yt-rt-item__translation:text("译文 First live line.")').waitFor();
  await panel.getByText('刷新字幕', { exact: true }).waitFor();
  await refresh.click();
  await page.locator('.ytp-caption-segment').evaluate(el => { el.textContent = 'Another live line.'; });
  await status.filter({ hasText: '已保留现有字幕' }).waitFor();
  await panel.locator('.yt-rt-item__translation:text("译文 Another live line.")').waitFor();
  assert.deepEqual(await rows.allTextContents(), ['First live line.', 'Another live line.']);
  await panel.locator('[data-yt-download]').click();
  await picker.locator('[data-mode]').selectOption('source');
  const live = await download(picker.locator('[data-save]'));
  assert.match(live, /First live line\.[\s\S]+Another live line\./);
  assert(!live.includes(updated));
  console.log('OK refresh keeps downloads, retries uncached tracks, rejects stale results and continues live capture');
}
