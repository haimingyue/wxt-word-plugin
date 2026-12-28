import { checkOptions } from './optionsBrowser.mjs';
import { checkExperience } from './experienceBrowser.mjs';
import { checkAnki } from './ankiBrowser.mjs';
import { checkPlayer, panelVideo, panelFixture, panelTrack } from './playerBrowser.mjs';
import { checkPages } from './pageBrowser.mjs';
import { parseSubtitles } from '../../book-club/src/features/movie/subtitles.ts';
import { readFile } from 'node:fs/promises';
import { windows, sentences } from './rolling.mjs';
import { chromium } from '../../book-club/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const base = 'http://127.0.0.1:8000';
assert.equal(await fetch(base).then(() => true, () => false), false, 'Do not run this test while the development API is running');
const api = spawn('.venv/bin/python', ['../wxt-word-plugin/tests/local_api.py'], { cwd: '../backend', stdio: 'inherit' });
let context, page;
async function checkBrowser() {
try {
  const deadline = Date.now() + 28000;
  while (Date.now() < deadline) {
    if (api.exitCode !== null) throw new Error('Fixture API failed');
    if (await fetch(base + '/fixture-events').then(r => r.ok, () => false)) break;
    await wait(160);
  }
  assert.deepEqual(await fetch(base + '/fixture-events').then(r => r.json()), []);
  context = await chromium.launchPersistentContext('', {
    channel: 'chrome', headless: true, timeout: 18000,
    ignoreDefaultArgs: ['--disable-extensions'],
    // Only the local fixture API is reachable. In particular a worker restart
    // cannot turn the in-memory Anki tests into requests to a real collection.
    args: ['--enable-unsafe-extension-debugging', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>;127.0.0.1:8000']
  });
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: resolve('.output/chrome-mv3-test') });
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 8000 });
  assert(sw.url().startsWith('chrome-extension://' + id + '/'));
  await sw.evaluate(base => chrome.storage.local.set({ clubSettings: { base } }), base);
  page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => console.error('page error', error.message));
  page.on('console', message => { if (message.type() === 'error') console.error(message.text().slice(0, 160)); });
  if (!process.env.OPTIONS_ONLY) await checkExperience({ page, sw, base });
  await checkOptions(page, sw, id, base);
  if (process.env.OPTIONS_ONLY || process.env.PERSONAL_ONLY) return;
  await page.route('https://example.org/**', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<p>😀 I run and run into a friend every day.</p>' }));
  await page.goto('https://example.org/article?private=1');
  async function select(start, length) {
    await page.evaluate(([start, length]) => {
      const node = document.querySelector('p').firstChild;
      const selection = window.getSelection();
      selection.setBaseAndExtent(node, start, node, start + length);
    }, [start, length]);
    await page.keyboard.press('Shift');
  }
  await sw.evaluate(async () => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    for (let n = 0; n < 20; n++) {
      if (await chrome.tabs.sendMessage(tab.id, { type: 'extension-get-state' }).catch(() => false)) return;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error('Content script not ready');
  });
  await select(13, 3);
  await page.waitForSelector('[data-meaning]:text("fast-12")');
  const lookup = page.locator('#deepseek-meaning-panel');
  await page.waitForSelector('[data-summary]:text("COCA")');
  assert.equal((await lookup.boundingBox()).width, 300);
  assert(await lookup.evaluate(node => node.classList.contains('is-below')));
  assert(!await page.isVisible('[data-translation]'));
  assert(!await page.isVisible('[data-dictionary]'));
  await page.click('[data-details]');
  await page.waitForSelector('#deepseek-meaning-panel:modal [data-translation] mark');
  assert.equal(await page.locator('[data-original] mark').innerText(), 'run');
  assert.equal(await page.locator('[data-original]').evaluate(node => node.firstChild.textContent), '😀 I run and ');
  assert.equal(await page.locator('[data-source-heading]').innerText(), '本次查词');
  await page.waitForSelector('[data-meta]:text("COCA")');
  await page.click('[data-precise]');
  await page.waitForSelector('[data-meaning]:text("precise-12")');
  await page.click('[data-full]');
  await page.waitForSelector('[data-english]:visible');
  assert.doesNotMatch(await page.locator('[data-english]').innerText(), /暂无英文释义/);
  await page.click('[data-full]');
  assert(!await page.isVisible('[data-english]'));
  await page.click('[data-collapse]');
  assert(await page.isVisible('[data-details]'));
  await page.keyboard.press('Enter');
  await page.waitForSelector(':modal [data-meaning]:text("precise-12")');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-details]');
  await page.keyboard.press('Escape');
  await lookup.waitFor({ state: 'detached' });
  assert.deepEqual(await fetch(base + '/fixture-context').then(r => r.json()), [['run', 'fast'], ['run', 'precise']]);
  await select(13, 8);
  await page.waitForSelector('[data-meaning]:text("短语释义")');
  assert.deepEqual(await fetch(base + '/fixture-events').then(r => r.json()), []);
  console.log('OK real dictionary, repeated word, precise lookup and phrase');
  const message = type => sw.evaluate(async type => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    return chrome.tabs.sendMessage(tab.id, { type });
  }, type);
  await page.click('#deepseek-meaning-panel [data-close]');
  assert.equal((await message('extension-translate-page')).total, 1);
  await page.waitForSelector('text=paragraph 译文');
  assert.equal((await message('extension-page-progress')).count, 1);
  await message('extension-restore-page');
  assert.doesNotMatch(await page.locator('body').innerText(), /paragraph 译文/);
  console.log('OK page translation and restoration');
  await checkLookupLayout(page, select, lookup);
  await checkPages({ page, message, base, sw });
  await checkAnki({ page, sw, base });
  if (process.env.PAGE_ONLY === '1') return;
  await sw.evaluate(base => chrome.storage.local.set({ clubSettings: { base, history: true } }), base);
  const videoId = 'abcdefghijk';
  const data = Array.from({length: 245}, (_, n) => {
    const stamp = t => '00:' + String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0') + '.000';
    return stamp(n * 2) + ' --> ' + stamp(n * 2 + (n === 0 ? 1 : 2)) + '\nI run and run ' + n + '.\n';
  }).join('\n');
  const requestedFormats = [];
  const panelRequests = [];
  const nativeRequests = [];
  const nativePath = '/api/timedtext?v=ccWithTrack&lang=en&fmt=json3';
  const late = Promise.withResolvers();
  let lateStarted = false;
  await page.route('https://www.youtube.com/**', r => {
    const url = new URL(r.request().url());
    const v = url.searchParams.get('v');
    const auto = v === 'rollingClip';
    if (url.pathname === '/api/timedtext') {
      if (v === panelVideo) {
        panelRequests.push(url.search);
        return r.fulfill({ contentType: 'text/vtt', body: panelTrack });
      }
      if (v === 'ccWithTrack') {
        nativeRequests.push(url.pathname + url.search);
        const events = [{ tStartMs: 0, dDurationMs: 4000, segs: [{ utf8: 'Player track.' }] }];
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ events }) });
      }
      if (v === 'slowCapt123') {
        lateStarted = true;
        return late.promise.then(() => r.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n' + data }));
      }
      if (!auto) return r.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n' + data });
      requestedFormats.push(url.searchParams.get('fmt'));
      const events = windows.map((utf8, i) => ({
        tStartMs: i * 2000, dDurationMs: 2000,
        segs: i === 4 ? [{ utf8: 'have it, but something that conveys a message.' },
          { utf8: " First, I'm going to play you a", tOffsetMs: 1300 }] : [{ utf8 }]
      }));
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ events }) });
    }
    const track = { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?v=' + v + '&lang=en' };
    if (auto) { track.kind = 'asr'; track.baseUrl += '&kind=asr'; }
    const player = { videoDetails: { videoId: v }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [track] } } };
    let body = '<title>Example: YouTube / 字幕 - YouTube</title><ytd-watch-flexy><div id="movie_player" class="html5-video-player"><video width=640 height=360></video><button class="ytp-subtitles-button" aria-pressed="true"></button></div><div id="secondary"></div></ytd-watch-flexy>' +
      '<script>window.ytInitialPlayerResponse=' + JSON.stringify(player) + '</script>';
    if (v === panelVideo) body = panelFixture + '<script>window.ytInitialPlayerResponse=' + JSON.stringify(player) + '</script>';
    if (v === 'ccWithTrack') {
      body += '<script>const cc = new XMLHttpRequest(); cc.open("GET", "' + nativePath + '", false); cc.send()</script>';
    }
    if (v === 'slowCapt123') {
      body += `<script>
        const watch = document.querySelector('ytd-watch-flexy');
        watch.setAttribute('video-id', 'slowCapt123');
        const video = document.querySelector('video');
        // Use native media metadata so the extension's isolated world sees
        // the same duration and seek position as the player.
        const pcm = new Uint8Array(8000 * 30).fill(128);
        const ascii = s => new TextEncoder().encode(s);
        const media = new Blob([
          ascii('RIFF'), new Uint32Array([36 + pcm.length]), ascii('WAVEfmt '),
          new Uint32Array([16]), new Uint16Array([1, 1]), new Uint32Array([8000, 8000]),
          new Uint16Array([1, 8]), ascii('data'), new Uint32Array([pcm.length]), pcm
        ], { type: 'audio/wav' });
        video.muted = true;
        video.onloadedmetadata = () => { video.currentTime = 5; };
        video.src = URL.createObjectURL(media);
        watch.insertAdjacentHTML('beforeend', '<ytd-watch-metadata video-id="slowCapt123"><ytd-video-description-transcript-section-renderer hidden><div id="primary-button"><button>Show transcript</button></div></ytd-video-description-transcript-section-renderer></ytd-watch-metadata>');
        watch.querySelector('#primary-button button').onclick = () => {
          const panel = document.createElement('ytd-engagement-panel-section-list-renderer');
          panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
          panel.innerHTML = '<ytd-engagement-panel-title-header-renderer><div id="visibility-button"><button>Close</button></div></ytd-engagement-panel-title-header-renderer><textarea></textarea>';
          panel.querySelector('button').onclick = () => panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
          watch.appendChild(panel);
          const lines = [['0:01', 'Opening.'], ['0:05', 'Current example.'], ['0:13', 'Next example.'], ['0:27', 'Last example.']];
          setTimeout(() => {
            for (const [stamp, text] of lines) {
              panel.insertAdjacentHTML('beforeend', '<transcript-segment-view-model><div class="ytwTranscriptSegmentViewModelTimestamp">' + stamp + '</div><div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">ignored</div><span role="text">' + text + '</span></transcript-segment-view-model>');
            }
          }, 100);
        };
      </script>`;
    }
    return r.fulfill({ contentType: 'text/html; charset=utf-8', body });
  });
  const picker = page.locator('#yt-rt-download');
  const save = picker.locator('[data-save]');
  const openPicker = async (mode = 'source', format = 'srt') => {
    await page.click('[data-yt-download]');
    await picker.locator('[data-mode]').selectOption(mode);
    await picker.locator('[data-format]').selectOption(format);
  };
  async function getDownload(button = save) {
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 20000 }), button.click()
    ]);
    const text = await readFile(await file.path(), 'utf8');
    assert(await picker.isHidden());
    return { name: file.suggestedFilename(), text };
  }
  await checkPlayer(page, panelRequests);
  await page.goto('https://www.youtube.com/watch?v=' + videoId);
  await page.waitForSelector('[data-yt-rt-translation]:text("译文 I run and run 0.")', { state: 'attached' });
  await openPicker();
  const full = await getDownload();
  assert.equal(full.name, 'Example YouTube 字幕 - 原文.srt');
  assert.equal(parseSubtitles(full.text).length, 245);
  assert.equal(parseSubtitles(full.text).at(-1).text, 'I run and run 244.');
  await openPicker('translation', 'txt');
  const partial = await getDownload(picker.locator('[data-partial]'));
  assert.match(partial.name, /中文-已译部分.txt$/);
  assert.match(partial.text, /译文 I run and run 0/);
  assert.doesNotMatch(partial.text, /-->|正在翻译|I run and run 244/);
  await openPicker('bilingual', 'vtt');
  assert.match(await picker.locator('[data-summary]').textContent(), /使用 AI 额度/);
  await save.click();
  await picker.getByText('停止补译', { exact: true }).click();
  await picker.getByText('补译并下载', { exact: true }).waitFor();
  const finished = await getDownload();
  assert.match(finished.name, /双语.vtt$/);
  assert.match(finished.text, /^WEBVTT/);
  const pairs = parseSubtitles(finished.text);
  assert.equal(pairs.length, 245);
  assert(pairs.every((item, i) => item.text === 'I run and run ' + i + '.\n译文 I run and run ' + i + '.'));
  console.log('OK Chrome downloads, all 245 sentences beyond the mounted page, partial TXT and complete bilingual VTT after cancel/resume');
  await page.evaluate(() => {
    const video = document.querySelector('video');
    video.currentTime = 1.5;
    video.dispatchEvent(new Event('seeked'));
  });
  await page.waitForSelector('#yt-rt-translate-overlay:not(.is-active)', { state: 'attached' });
  await page.evaluate(() => {
    const video = document.querySelector('video');
    video.playbackRate = 2;
    video.currentTime = 48;
    video.dispatchEvent(new Event('seeked'));
  });
  await page.waitForSelector('[data-yt-rt-translation]:text("译文 I run and run 24.")', { state: 'attached' });
  await page.locator('[data-yt-rt-source] [data-yt-word=run]').nth(1).evaluate(el => el.click());
  await page.waitForSelector('[data-meaning]:text("fast-10")');
  await page.click('[data-details]');
  await page.waitForSelector('[data-source-heading]:text("过去查过")');
  assert.equal(await page.locator('[data-contexts] mark').innerText(), 'run');
  await page.click('#deepseek-meaning-panel [data-close]:visible');
  const history = await fetch(base + '/fixture-events').then(r => r.json());
  assert.equal(history.length, 1);
  assert.equal(history[0].word, 'run');
  assert.equal(history[0].sentence, 'I run and run 24.');
  assert.equal(history[0].site_name, 'www.youtube.com');
  assert(!history[0].source_id.includes(videoId));
  console.log('OK full timeline, gap, 2x seek, word offset in subtitles, history opt-in');
  await page.evaluate(() => {
    history.pushState({}, '', '/watch?v=ZYXWVUTSRQP');
    // Leave the previous player bootstrap in place to exercise stale track rejection.
    document.getElementById('movie_player').insertAdjacentHTML('beforeend', '<div class="ytp-caption-window-container"><span class="ytp-caption-segment">Live caption.</span></div>');
    window.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await page.waitForSelector('[data-yt-rt-translation]:text("译文 Live caption.")', { state: 'attached' });
  await page.evaluate(() => { document.querySelector('.ytp-caption-segment').textContent = 'A live update.'; });
  await page.waitForSelector('[data-yt-rt-translation]:text("译文 A live update.")', { state: 'attached' });
  const rows = page.locator('.yt-rt-item__source');
  const translatedRows = page.locator('.yt-rt-item__translation');
  const original = await rows.first().elementHandle();
  const changeCC = text => page.evaluate(text => { document.querySelector('.ytp-caption-segment').textContent = text; }, text);
  for (const [i, line] of windows.entries()) {
    await changeCC(line);
    await wait(150);
    if (i < 4) assert.equal(await rows.count(), 2, 'a draft was published before the first sentence ended');
  }
  await page.waitForSelector('[data-yt-rt-translation]:text("译文 First,")', { state: 'attached' });
  assert.deepEqual(await rows.allTextContents(), ['Live caption.', 'A live update.', ...sentences]);
  assert.deepEqual((await translatedRows.allTextContents()).slice(2), sentences.map(text => '译文 ' + text));
  assert(await original.evaluate(node => node.isConnected), 'a completed row was replaced');
  await changeCC('a closing thought without punctuation');
  await wait(180);
  await changeCC('');
  await page.waitForSelector('[data-yt-rt-translation]:text("译文 a closing thought without punctuation")', { state: 'attached' });
  assert.equal(await rows.count(), 5);
  await openPicker('bilingual', 'srt');
  const liveFile = await getDownload();
  assert.match(liveFile.name, /双语-实时片段.srt$/);
  assert.equal(parseSubtitles(liveFile.text).length, 5);
  assert.doesNotMatch(liveFile.text, /I run and run/);
  console.log('OK live rolling windows, stable rows, no partial translations and final pause');
  await page.locator('#yt-rt-toggle-btn').evaluate(el => el.click());
  assert.equal(await page.locator('#yt-rt-translate-overlay.is-active').count(), 0);
  await page.locator('#yt-rt-toggle-btn').evaluate(el => el.click());
  await page.evaluate(() => {
    history.pushState({}, '', '/watch?v=anotherTest');
    document.querySelector('.ytp-caption-segment').remove();
    window.ytInitialPlayerResponse = { playabilityStatus: { status: 'LOGIN_REQUIRED' } };
    window.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await page.waitForSelector('.yt-rt-empty:text("需要登录 YouTube")', { state: 'attached' });
  await openPicker();
  assert(await save.isDisabled());
  assert.match(await picker.textContent(), /暂无字幕/);
  await picker.locator('[data-mode]').press('Escape');
  assert(await picker.isHidden());
  console.log('OK SPA navigation, live CC updates, disable and YouTube login notice');
  await page.goto('https://www.youtube.com/watch?v=rollingClip');
  await page.waitForSelector('.yt-rt-item__translation:text("译文 Essentially,")', { state: 'attached' });
  assert.equal(requestedFormats[0], 'json3');
  assert.deepEqual(await rows.allTextContents(), sentences);
  // A paused player prefetches only eight seconds ahead. Bring 9.3s into that window.
  await page.evaluate(() => {
    const video = document.querySelector('video');
    video.currentTime = 2;
    video.dispatchEvent(new Event('seeked'));
  });
  await page.waitForSelector('.yt-rt-item__translation:text("译文 First,")', { state: 'attached' });
  for (const [time, sentence] of [[9.25, sentences[0]], [9.35, sentences[1]], [9.2, sentences[0]]]) {
    await page.evaluate(time => {
      const video = document.querySelector('video');
      video.currentTime = time;
      video.dispatchEvent(new Event('seeked'));
    }, time);
    await page.waitForFunction(text => document.querySelector('[data-yt-rt-translation]')?.textContent === '译文 ' + text, sentence);
    assert.equal(await page.locator('.yt-rt-item.is-active .yt-rt-item__source').textContent(), sentence);
  }
  await openPicker('bilingual', 'srt');
  const two = parseSubtitles((await getDownload()).text);
  assert.equal(two.length, 2);
  assert.equal(two[0].endMs, 9300);
  assert.equal(two[1].startMs, 9300);
  assert.deepEqual(two.map(row => row.text), sentences.map(text => text + '\n译文 ' + text));
  console.log('OK automatic JSON3 captions, seven rolling windows to two sentence pairs, seek at the word boundary');
  await page.goto('https://www.youtube.com/watch?v=ccWithTrack');
  await page.waitForSelector('.yt-rt-item__translation:text("译文 Player track.")', { state: 'attached' });
  assert.deepEqual(nativeRequests, [nativePath, nativePath]);
  assert.equal(await page.locator('.yt-rt-panel__title').textContent(), '字幕轨预译');
  console.log('OK player caption URL preserved without rewriting or format retries');

  await page.goto('https://www.youtube.com/watch?v=slowCapt123');
  await page.waitForFunction(() => {
    const v = document.querySelector('video');
    return v.duration === 30 && v.currentTime === 5 && !v.seeking;
  });
  await page.waitForSelector('.yt-rt-item__translation:text("译文 Next example.")', { state: 'attached' });
  assert(lateStarted);
  assert.equal(await page.locator('.yt-rt-panel__title').textContent(), '文字稿预译');
  const transcript = page.locator('ytd-engagement-panel-section-list-renderer');
  assert.equal(await transcript.getAttribute('visibility'), 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  assert.equal(await page.locator('[data-yt-rt-translation]').textContent(), '译文 Current example.');
  const atSeek = await page.evaluate(() => {
    const video = document.querySelector('video');
    const before = video.currentTime;
    video.currentTime = 13;
    video.dispatchEvent(new Event('seeked'));
    return [before, document.querySelector('[data-yt-rt-translation]').textContent];
  });
  assert.deepEqual(atSeek, [5, '译文 Next example.']);
  late.resolve();
  await wait(500);
  assert.deepEqual(await rows.allTextContents(), ['Opening.', 'Current example.', 'Next example.', 'Last example.']);
  assert.equal(await page.locator('[data-yt-rt-translation]').textContent(), '译文 Next example.');
  await page.evaluate(() => {
    document.querySelector('ytd-engagement-panel-section-list-renderer').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
    document.querySelector('#primary-button button').remove();
    history.pushState({}, '', '/watch?v=otherVideo1');
    document.querySelectorAll('[video-id]').forEach(el => el.setAttribute('video-id', 'otherVideo1'));
    document.getElementById('movie_player').insertAdjacentHTML('beforeend', '<span class="ytp-caption-segment">Another video.</span>');
    window.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await page.waitForSelector('[data-yt-rt-translation]:text("译文 Another video.")', { state: 'attached' });
  await wait(1700);
  assert.deepEqual(await rows.allTextContents(), ['Another video.']);
  assert.equal(await transcript.getAttribute('visibility'), 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
  assert.equal(await page.locator('.yt-rt-panel__title').textContent(), '实时 CC');
  console.log('OK stalled track, transcript pretranslated 8s ahead, synchronous seek, late response and stale SPA transcript ignored');
 } catch(error) {
  console.log('Fixture page', await page?.evaluate(() => [document.body.innerText.slice(0, 450), getSelection()?.toString(), document.querySelector('[data-yt-rt-translation]')?.textContent]));
  throw error;
} finally {
  api.kill('SIGTERM');
  if (context) await context.close();
}
}

await checkBrowser();

async function checkLookupLayout(page, select, lookup) {
  const viewport = page.viewportSize();
  const preview = process.env.LOOKUP_PREVIEW;
  const text = 'The old city provided a beautiful backdrop for the evening concert.';
  await page.setViewportSize({ width: 960, height: 720 });
  await page.evaluate(text => {
    document.title = 'Evening concerts in the old city';
    document.querySelector('p').textContent = text;
  }, text);
  await page.addStyleTag({ content: `
    body { margin: 0; height: 1500px; background: #fffcf8; color: #302821; }
    p { width: min(760px, 92vw); margin: 340px auto 0; font: 24px/1.55 Georgia; }
    dialog, button, strong, span { color: red; font-size: 36px; padding: 20px; text-transform: uppercase; }
    button { width: 100%; background: orange; }
  ` });
  await select(text.indexOf('backdrop'), 'backdrop'.length);
  await page.waitForSelector('[data-meaning]:text("背景")');
  await page.waitForSelector('[data-brief]:text("背景")');
  const box = await lookup.boundingBox();
  assert(box.y + box.height < 340 && box.height < 225);
  if (preview) await page.screenshot({ path: resolve(preview, 'quick.png'), clip: {
    x: Math.floor(box.x) - 75, y: Math.floor(box.y) - 28, width: 450, height: Math.ceil(box.height) + 100
  } });
  await page.click('[data-more]');
  const menu = await page.locator('.bc-menu').boundingBox();
  assert(menu.y + menu.height <= box.y + box.height);
  await page.click('[data-tts-accent]');
  await page.click('[data-more]');
  assert.match(await page.locator('[data-tts-accent]').innerText(), /英式/);
  await page.keyboard.press('Escape');
  await page.click('[data-details]');
  await page.waitForSelector(':modal [data-translation] mark:text("背景")');
  if (preview) await page.screenshot({ path: resolve(preview, 'details.png') });
  await page.setViewportSize({ width: 375, height: 660 });
  assert(await lookup.evaluate(el => [...el.querySelectorAll('.bc-sheet,.bc-body,.bc-actions')].every(node =>
    node.scrollWidth <= node.clientWidth + 1)));
  for (const action of ['data-send-anki', 'data-add-vocab', 'data-phrase']) {
    await page.locator('[' + action + ']').click({ trial: true });
  }
  await page.mouse.move(3, 3);
  if (preview) await page.screenshot({ path: resolve(preview, 'narrow.png') });
  await page.click('[data-collapse]');
  const small = await lookup.boundingBox();
  assert(small.x >= 10 && small.x + small.width <= 365 && small.y > 0 && small.y + small.height < 660);
  await page.click('[data-more]');
  await page.click('[data-translate]');
  await page.waitForSelector(':modal [data-translation]:text("译文")');
  await page.click('[data-more]');
  await page.click('[data-parse]');
  await page.waitForSelector('[data-parse-result] .parse-role-subject:text("The old city")');
  assert.equal(await page.locator('.parse-role-subject').evaluate(el => getComputedStyle(el).borderBottomWidth), '2px');
  await page.mouse.click(8, 8);
  await lookup.waitFor({ state: 'detached' });
  await page.setViewportSize(viewport);
  console.log('OK compact popover, anchored layout, native details, keyboard, site CSS and narrow viewport');
}
