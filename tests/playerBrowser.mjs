import assert from 'node:assert/strict';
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
  #movie_player { position:relative; background:#f6f2e9; border-radius:12px; overflow:hidden; }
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
  <div id="movie_player" class="html5-video-player">
    <video muted></video>
    <div class="slide"><div>VISUAL THINKING</div><strong>The Idea Atlas</strong></div>
    <div class="chrome">
      <div class="ytp-left-controls"><span>▶</span><span>0:12 / 0:28</span></div>
      <div class="ytp-right-controls"><button class="ytp-subtitles-button" aria-pressed="false" onclick="this.setAttribute('aria-pressed','true')">CC</button></div>
    </div>
  </div>
  <div id="secondary"></div>
</ytd-watch-flexy>`;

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
  const seek = async seconds => page.locator('video').evaluate((video, time) => {
    video.currentTime = time;
    video.dispatchEvent(new Event('seeked'));
  }, seconds);
  await page.waitForSelector('.yt-rt-empty:text("开启 YouTube 字幕")');
  assert.equal(requests.length, 0);
  assert.equal(await sidebar.innerText(), '加载字幕');
  assert(await controls.evaluate(node => node.parentElement.classList.contains('ytp-left-controls')));
  assert((await sidebar.boundingBox()).x > (await master.boundingBox()).x);
  await sidebar.click();
  await page.waitForSelector('.yt-rt-item.is-active');
  await panel.locator('.yt-rt-item__translation:text("核心观点")').waitFor();
  assert.equal((await panel.boundingBox()).height, (await page.locator('video').boundingBox()).height);
  assert.equal(await page.locator('.ytp-subtitles-button').getAttribute('aria-pressed'), 'true');
  assert.equal(await sidebar.innerText(), '收起字幕栏');
  const original = await panel.locator('.yt-rt-item').first().elementHandle();
  const loaded = requests.length;
  assert(loaded > 0);
  await sidebar.click();
  assert(await panel.isHidden());
  assert.equal(await master.getAttribute('aria-pressed'), 'true');
  assert.equal(await sidebar.getAttribute('aria-expanded'), 'false');
  await seek(12);
  await page.waitForSelector('[data-yt-rt-translation]:text("颜色")');
  await panel.locator('.yt-rt-item__translation:text("联系起来")').waitFor({ state: 'attached' });
  assert.equal(await source.innerText(), cues[3]);
  assert(await page.locator('ytd-watch-flexy').evaluate(el => el.classList.contains('yt-rt-hide-native-captions')));
  await sidebar.click();
  await panel.waitFor();
  assert.equal(await panel.locator('.is-active .yt-rt-item__play').innerText(), '00:00:12');
  assert.equal(await panel.locator('[aria-current="time"]').count(), 1);
  assert.equal(await panel.locator('.is-active .yt-rt-item__source').innerText(), cues[3]);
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
  await page.setViewportSize(size);
  console.log('OK player CC load, panel-only toggle, native captions, cache, current time, dark mode, compact controls and toolbar remount');
}
