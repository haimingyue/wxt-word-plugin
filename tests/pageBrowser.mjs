import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { resolve } from 'node:path';

export async function checkPages({ page, message, base, sw }) {
  const ui = '.extra-word-page-translation';
  const log = (kind = 'page') => fetch(base + '/fixture-' + kind).then(response => response.json());
  const start = () => message('extension-translate-page');
  const status = () => message('extension-page-progress');
  const stop = () => message('extension-restore-page');
  const ready = async () => {
    for (let i = 0; i < 80; i++) {
      const value = await status();
      if (!value.pageTranslationInFlight) return value;
      await wait(60);
    }
    throw new Error('Page translation still running: ' + JSON.stringify(await status()));
  };
  const open = async body => {
    await page.route('https://example.org/reading', r => r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><head><meta charset="utf-8"></head><body>' + body + '</body></html>'
    }), { times: 1 });
    await page.goto('https://example.org/reading');
    await page.waitForFunction(() => document.body !== null);
    for (let i = 0; i < 30; i++) {
      if ((await status().catch(() => null))?.success) return;
      await wait(50);
    }
    throw new Error('Missing page translation handler');
  };
  const long = 'Even this long paragraph should be translated in full. '.repeat(103).trim();
  await open(`<style>
    body{font:17px/1.5 system-ui;width: min(660px, 90vw); margin:30px auto; color:#263444;}
    #grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}
    #grid>div{background:#1d2939;color:#fff;padding:8px}
    #clamp{display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
    #scroll{height:50px;overflow:auto}
    td,th{padding:6px;text-align:left}
  </style><header><h1>News</h1></header>
  <main><div id="plain">Read <a href="#target">this</a> short article.</div>
  <p id="inline" style="word-break:normal">This <i>is</i> <strong>a</strong> <span>single</span> <em>paragraph</em> <b>with</b> <a href="#b">many</a> <a href="#c">links</a>.</p>
  <div id="grid"><div>Repeated card</div><div>Repeated card</div></div>
  <ul><li>Parent line<ul><li>Nested line</li></ul></li></ul>
  <table><tr><th>Unit</th><td>Visual notes</td></tr></table>
  <p id="clamp">This card has a long heading across a narrow space.</p>
  <dl><dt>Term</dt><dd>Here is a definition.</dd></dl>
  <p>Read the text<span style="display:none">Private hidden</span> carefully.</p>
  <form><p>Private form</p><input value="Private input"></form>
  <div role="textbox">Private textbox</div><div contenteditable>Private editable</div>
  <section translate="no">Private no translate</section>
  <div hidden>Private hidden</div><div aria-hidden="true">Private aria hidden</div>
  <pre><code>Private code</code></pre><div class="notranslate">Private opt out</div>
  <button>Private action</button><p>中文网页使用 AI 功能。</p>
  <div id="scroll"><p>First line.</p><p>Inside a scroll area.</p></div>
  <details><summary>More</summary><p>Revealed later.</p></details>
  <div id="dynamic"></div><section id="extra"></section>
  <p id="long">${long}</p><aside><div id="target">Far below the fold.</div></aside></main>`);
  await page.evaluate(() => {
    document.querySelector('#extra').attachShadow({ mode: 'open' }).innerHTML = '<p>Shadow text.</p>';
    document.querySelector('#plain a').onclick = event => { event.preventDefault(); window.linkClicked = true; };
  });
  const original = await page.locator('body').innerHTML();
  const link = await page.locator('#plain a').elementHandle();
  const from = (await log()).length;
  const started = await start();
  assert(started.success && started.pageTranslationInFlight);
  const done = await ready();
  assert.equal(done.count, done.total);
  assert.equal(done.failed, 0);
  assert.equal(done.count, 19);
  const requests = (await log()).slice(from);
  const input = requests.map(row => row.text).join(' ');
  assert.doesNotMatch(JSON.stringify(requests), /Private|中文网页|Revealed later/);
  assert.match(input, /Read this short article\./);
  assert.match(input, /This is a single paragraph with many links\./);
  assert.match(input, /Read the text carefully/);
  assert.equal(input.split('Repeated card').length - 1, 1);
  assert(requests.length < done.count && requests.some(row => row.style.includes('News') && row.text.includes('【P2】')));
  assert.equal(await page.locator('#grid > div > ' + ui).count(), 2);
  assert.equal(await page.locator('#grid > *').count(), 2);
  assert.equal(await page.locator('tr > *').count(), 2);
  assert.equal(await page.locator('li > ' + ui).count(), 2);
  assert.equal(await page.locator('th > ' + ui + ',td > ' + ui).count(), 2);
  assert.equal(await page.locator('#extra ' + ui).count(), 1);
  assert.match(await page.locator('#target ' + ui).innerText(), /Far below/);
  assert.equal(await page.locator('#inline ' + ui).count(), 1);
  assert.equal((await page.locator('#long ' + ui).textContent()).match(/should be translated/g)?.length, 103);
  assert.equal(await page.locator('#grid ' + ui).first().evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)');
  assert(await page.locator('#clamp').evaluate(el => el.clientHeight >= el.scrollHeight - 1));
  assert.equal(await page.locator('#plain a').evaluate((a, old) => a === old, link), true);
  await page.locator('#plain a').click();
  assert(await page.evaluate(() => window.linkClicked));
  if (process.env.PAGE_PREVIEW) await page.screenshot({ path: process.env.PAGE_PREVIEW, caret: 'initial' });
  await page.evaluate(() => {
    document.querySelector('#dynamic').innerHTML = '<p>Late news.</p>';
    document.querySelector('details').open = true;
    document.querySelector('#scroll').scrollTop = 100;
  });
  await page.waitForSelector('#dynamic .extra-word-page-translation');
  await page.waitForSelector('details p .extra-word-page-translation');
  await page.evaluate(() => { document.querySelector('#dynamic p').firstChild.data = 'Revised news.'; });
  await page.waitForSelector('#dynamic .extra-word-page-translation:text("Revised news.")');
  assert.equal(await page.locator('#dynamic ' + ui).count(), 1);
  await page.evaluate(() => {
    document.querySelector('#dynamic').replaceChildren();
    document.querySelector('details').open = false;
  });
  await stop();
  assert.equal(await page.locator('body').innerHTML(), original);
  assert.equal(await page.locator(ui).count(), 0);
  console.log('OK whole page, long text, nested lists, tables, cards, shadow DOM, privacy, dynamic content and exact restoration');

  await open('<div id="empty"></div>');
  const empty = await start();
  assert(empty.pageTranslated && !empty.total);
  await page.evaluate(() => { document.querySelector('#empty').innerHTML = '<p>Broken batch one.</p><p>Broken batch two.</p>'; });
  await page.waitForSelector('p:last-child .extra-word-page-translation');
  assert.deepEqual(await page.locator(ui).allTextContents(), ['paragraph 译文 Broken batch one.', 'paragraph 译文 Broken batch two.']);
  await stop();
  await open('<h2>Retry once</h2><h2>Other section</h2>');
  // Open the actual popup document in an inactive tab. Its activeTab queries
  // and extension messages still target the example article.
  const [popup] = await Promise.all([
    page.context().waitForEvent('page', { timeout: 6000 }),
    sw.evaluate(() => chrome.tabs.create({ url: chrome.runtime.getURL('popup.html'), active: false }))
  ]);
  popup.setDefaultTimeout(6000);
  await popup.waitForSelector('#status-badge:text("待命")');
  assert(await popup.locator('.popup').evaluate(el => el.scrollWidth <= 360 && el.scrollHeight <= 600));
  if (process.env.OPTIONS_PREVIEW) {
    await popup.locator('.popup').screenshot({ path: resolve(process.env.OPTIONS_PREVIEW, 'settings-popup.png') });
  }
  const click = selector => popup.locator(selector).evaluate(button => button.click());
  await click('#btn-translate-page');
  await popup.waitForSelector('#btn-retry-page:visible');
  const failed = await ready();
  assert.equal(failed.failed, 1);
  assert.equal(failed.count, 1);
  await click('#btn-retry-page');
  await popup.waitForSelector('#page-state:text("已翻译 2 / 2")');
  assert.equal((await ready()).count, 2);
  assert.equal((await log()).filter(row => row.text === 'Other section').length, 1);
  await click('#btn-translate-page');
  await popup.waitForSelector('#btn-translate-page:text("翻译整页")');
  assert.equal(await page.locator(ui).count(), 0);
  await open('<p>Slow paragraph.</p>');
  await click('#btn-translate-page');
  await page.waitForSelector('.extra-word-page-translation-spinner');
  await popup.waitForSelector('#btn-translate-page:text("停止翻译并恢复原文")');
  await click('#btn-translate-page');
  await popup.waitForSelector('#btn-translate-page:text("翻译整页")');
  assert.equal(await page.locator('.extra-word-page-translation-spinner').count(), 0);

  console.log('OK real popup controls, progress, retry, stop and restore');
  await page.evaluate(() => { document.querySelector('p').textContent = 'Replacement paragraph.'; });
  await start();
  await page.waitForSelector('p .extra-word-page-translation:text("Replacement paragraph.")');
  await wait(750);
  assert.equal(await page.locator(ui).count(), 1);
  assert.doesNotMatch(await page.locator('body').innerText(), /Slow paragraph/);
  await stop();
  console.log('OK delayed page, malformed batch fallback, partial failure, retry, cancel and restart');
  await checkReading({ page, open, log, start, stop, ready, popup, click });
  await checkParagraphStars({ page, open, log, start, stop, ready });
  await popup.close();
}

export async function checkParagraphStars({ page, open, log, start, stop, ready }) {
  const before = (await log()).length;
  await open(`<style>.collapsed {display:none}</style><article>
    <p id="short">Go!</p><ul><li>Thank you</li></ul>
    <div id="wrapped"><span><strong>We arrived.</strong> It was late.</span></div>
    <div id="lines">This is one<br>
      <strong>1.1.</strong> <a href="#part">Nuclear diplomacy
        events</a><br> <br>Next paragraph.</div>
    <div id="nested"><span><em>First part.</em><br><br>Second part.</span></div>
    <div id="late"><span><i>...</i></span></div>
    <section class="collapsed"><p>Hidden at first.</p></section>
    <table><tr><td>Read this example.</td></tr></table>
    <div id="controls"><p><span><a href="/">Just a link.</a></span></p>
      <nav><p>Read more.</p></nav><div>Home page</div><p translate="no">Private.</p></div>
  </article>`);
  const stars = selector => page.locator(selector + ' .bc-paragraph-star');
  await stars('#short').waitFor();
  assert.equal(await stars('li').count(), 1);
  assert.equal(await stars('td').count(), 1);
  assert.equal(await stars('#wrapped').count(), 1);
  assert.equal(await stars('#lines').count(), 2);
  assert.equal(await stars('#nested').count(), 2);
  assert.equal(await stars('#controls').count(), 0);
  assert.equal(await stars('section').count(), 0);
  assert.equal(await stars('#late').count(), 0);
  await page.evaluate(() => {
    document.querySelector('section').classList.remove('collapsed');
    document.querySelector('table').classList.add('notranslate');
    document.querySelector('#late i').firstChild.data = 'Added later.';
  });
  await stars('section').waitFor();
  await stars('#late').waitFor();
  assert.equal(await stars('td').count(), 0);
  assert.equal((await log()).length, before);
  for (const [selector, index] of [['#wrapped', 0], ['#lines', 0], ['#lines', 1], ['#nested', 0], ['#nested', 1]]) {
    await stars(selector).nth(index).click();
    await page.locator(selector + ' .bc-paragraph-result').nth(index).filter({ hasText: /段译|译文/ }).waitFor();
  }
  assert.deepEqual((await log()).slice(before).map(row => row.text), [
    'We arrived. It was late.', '【P1】This is one\n【P2】1.1. Nuclear diplomacy events', 'Next paragraph.', 'First part.', 'Second part.'
  ]);
  assert.equal(await page.locator('#lines .bc-paragraph-result').first().innerText(), '段译 This is one\n段译 1.1. Nuclear diplomacy events');
  await stars('#lines').first().click();
  assert.deepEqual(await page.locator('#lines .bc-paragraph-result').allTextContents(), ['paragraph 译文 Next paragraph.']);
  await page.evaluate(() => {
    document.querySelector('#nested em').firstChild.data = 'Edited first part.';
    document.querySelector('section').style.display = 'none';
  });
  await stars('section').waitFor({ state: 'detached' });
  assert.deepEqual(await page.locator('#nested .bc-paragraph-result').allTextContents(), ['paragraph 译文 Second part.']);
  await page.locator('section').evaluate(el => el.style.display = 'block');
  await stars('section').waitFor();
  await start();
  assert.equal(await page.locator('.bc-paragraph-star,.bc-paragraph-result').count(), 0);
  // Finish the explicit full-page requests before measuring passive star insertion.
  await ready();
  const translated = page.locator('#lines .extra-word-page-translation');
  assert.equal(await translated.count(), 2);
  assert.equal((await translated.first().innerText()).split('\n').length, 2);
  assert.equal(await page.locator('#nested .extra-word-page-translation').count(), 2);
  await stop();
  await page.waitForFunction(() => document.querySelectorAll('.bc-paragraph-star').length === 9);
  const after = (await log()).length;
  await page.evaluate(() => {
    const feed = document.createElement('section');
    feed.id = 'feed';
    document.body.append(feed);
    for (let i = 0; i < 300; i++) {
      const item = document.createElement('div');
      item.innerHTML = '<strong>Welcome!</strong> <span>Read this paragraph.</span>';
      feed.append(item);
    }
  });
  await page.waitForFunction(() => document.querySelectorAll('#feed .bc-paragraph-star').length === 300);
  assert.deepEqual((await log()).slice(after).map(row => row.text), []);
  console.log('OK one star per paragraph, inline formatting, short replies, blank lines, visibility and independent results');
}

async function checkReading({ page, open, log, start, stop, ready, popup, click }) {
  const line = 'You get by in everyday conversations.';
  const full = line + ' You can also ask for directions.';
  const before = (await log()).length;
  const preview = process.env.READING_PREVIEW;
  const capture = async name => {
    if (preview) await page.screenshot({ path: resolve(preview, name + '.png'), caret: 'initial' });
  };
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 540, height: 440 });
  await open(`<style>
    body { margin:0;background:#fffcf8;color:#332c26;font:20px/1.75 system-ui; }
    article { width:310px;margin:64px auto 0; }
    h2 { font:650 22px/1.3 system-ui;margin:0; }
    p { margin:10px 0; }
    button { background: red; color: white; width:100%; margin: 50px; font-size:32px; text-transform:uppercase; }
    a { color:inherit; }
    section {margin-top:500px;}
  </style><article><h2>B1 Intermediate</h2>
  <p id="sample">${line} You can also <a href="#directions">ask for directions</a>.</p></article>
  <section>
  <div id="late"></div><div id="slow">Slow paragraph request.</div><p id="retry">Please retry this paragraph.</p>
  <nav><p>Do not translate navigation.</p></nav>
  <form><p>Do not translate this form.</p></form>
  <div contenteditable><p>Do not translate editable content.</p></div>
  <p translate="no">No automatic actions here.</p><p hidden>Hidden content is private.</p>
  <div role="textbox"><p>Never translate a text field.</p></div>
  <p><a href="/">Link text only here.</a></p><p>这是一个中文的段落。</p>
  <pre><code>Leave this text alone.</code></pre></section>`);
  const star = page.locator('#sample .bc-paragraph-star');
  const slot = page.locator('#sample .bc-paragraph-result');
  const panel = page.locator('#deepseek-meaning-panel.bc-sentence');
  await star.waitFor();
  assert.equal(await page.locator('.bc-paragraph-star').count(), 3);
  assert.equal((await log()).length, before);
  assert.equal(await page.locator('#sample').textContent(), full);
  const drag = async (selector = '#sample', text = line, overStar = false) => {
    const [first, last] = await page.locator(selector).evaluate((p, { length, overStar }) => {
      const range = document.createRange();
      range.setStart(p.firstChild, 0);
      range.setEnd(p.firstChild, length);
      const rects = [...range.getClientRects()];
      if (overStar) rects.push(p.querySelector('.bc-paragraph-star').getBoundingClientRect());
      return [rects[0], rects.at(-1)].map(r => ({ left: r.left, right: r.right, y: r.top + r.height / 2 }));
    }, { length: text.length, overStar });
    await page.mouse.move(first.left + 1, first.y);
    await page.mouse.down();
    await page.mouse.move(overStar ? (last.left + last.right) / 2 : last.right - 0.5, last.y, { steps: 6 });
    await page.mouse.up();
    assert.equal(await page.evaluate(() => getSelection().toString().trim()), text);
  };
  await drag();
  await panel.locator('[data-translation]:text("你能应付日常对话。")').waitFor();
  assert.equal(await panel.locator('[data-original]').textContent(), line);
  assert.deepEqual((await log()).slice(before).map(r => r.text), [line]);
  await capture('selection');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await page.mouse.click(8, 8);
  await capture('star');
  await star.click();
  await page.locator('#sample .bc-paragraph-result:text("也能向别人问路")').waitFor();
  await page.mouse.move(8, 8);
  await capture('paragraph');
  assert.deepEqual((await log()).slice(before).map(r => r.text), [line, full]);
  await star.click();
  await slot.waitFor({ state: 'detached' });
  await star.focus();
  await page.keyboard.press('Enter');
  await slot.waitFor();
  assert.equal((await log()).length, before + 2);
  await start();
  assert.equal(await page.locator('.bc-paragraph-star,.bc-paragraph-result').count(), 0);
  await ready();
  assert.equal(await page.locator('#sample .extra-word-page-translation').count(), 1);
  await stop();
  await star.waitFor();
  await page.locator('#slow .bc-paragraph-star').click();
  await page.locator('#slow [aria-busy="true"]').click();
  await page.evaluate(() => { document.querySelector('#late').innerHTML = '<p>Newly added content.</p>'; });
  await page.locator('#late .bc-paragraph-star').click();
  await page.locator('#late .bc-paragraph-result:text("译文")').waitFor();
  await page.evaluate(() => { document.querySelector('#late p').firstChild.data = 'Different content here.'; });
  await page.locator('#late .bc-paragraph-result').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#late .bc-paragraph-star').count(), 1);
  await page.locator('#retry .bc-paragraph-star').click();
  await page.locator('#retry .bc-paragraph-result button').click();
  await page.locator('#retry .bc-paragraph-result:text("译文")').waitFor();
  assert.equal(await page.locator('#slow .bc-paragraph-result').count(), 0);
  await click('#toggle-paragraph-stars');
  await popup.waitForSelector('#status-badge:text("已关闭段末星标")');
  assert.equal(await page.locator('.bc-paragraph-star,.bc-paragraph-result').count(), 0);
  await click('#toggle-selection-meaning');
  await popup.waitForSelector('#status-badge:text("已关闭划词与划句")');
  await page.evaluate(() => window.scrollTo(0, 0));
  await drag();
  await wait(160);
  assert.equal(await panel.count(), 0);
  await click('#toggle-paragraph-stars');
  await star.waitFor();
  assert(!await popup.locator('#toggle-selection-meaning').isChecked());
  await click('#toggle-selection-meaning');
  await popup.waitForSelector('#status-badge:text("已开启划词与划句")');
  const after = (await log()).length;
  await page.evaluate(() => {
    const section = document.querySelector('section');
    section.innerHTML = '<p>English text in a long article.</p>'.repeat(300);
  });
  await page.waitForFunction(() => document.querySelectorAll('section .bc-paragraph-star').length === 300);
  assert.equal((await log()).length, after);
  await page.setViewportSize(viewport);
  console.log('OK trusted multiline selection, exact paragraph star, cache, cancel, retry, dynamic text, filters and switches');

  await open(`<style>body { margin:40px; font:20px/2 monospace; }</style>
    <article><p id="word">run with me.</p><p id="comma">walk, then run.</p>
    <p id="sentence">We walked home together.</p><p id="end">A different ending.</p>
    <p id="optout" translate="no">Keep this private.</p><p id="edit" contenteditable>Private notes.</p></article>`);
  await page.locator('#end .bc-paragraph-star').waitFor();
  const lookup = page.locator('#deepseek-meaning-panel');
  const meaning = lookup.locator('[data-meaning]:text("fast-")');
  const sentences = (await log()).length;
  const words = (await log('context')).length;
  await drag('#word', 'run');
  await meaning.waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.click(8, 8);
  await drag('#word', 'run');
  await meaning.waitFor();
  await page.keyboard.press('Shift');
  await wait(200);
  assert.equal((await log('context')).length, words + 2);
  await page.locator('#word').evaluate(p => getSelection().extend(p.firstChild, p.firstChild.length));
  await page.keyboard.press('Shift');
  await panel.locator('[data-translation]:text("run with me.")').waitFor();
  await page.keyboard.press('Escape');

  await page.locator('article').evaluate(el => {
    for (const type of ['mousedown', 'mouseup']) el.addEventListener(type, event => event.stopPropagation());
  });
  await drag('#comma', 'walk,');
  await meaning.waitFor();
  assert.equal(await lookup.locator('#bc-lookup-word').textContent(), 'walk');
  await page.keyboard.press('Escape');
  await drag('#sentence', 'We walked home together.');
  await panel.locator('[data-translation]:text("We walked home together.")').waitFor();
  await page.keyboard.press('Escape');
  await drag('#end', 'A different ending.', true);
  await panel.locator('[data-translation]:text("A different ending.")').waitFor();
  await page.keyboard.press('Escape');
  // A site can change the selection's privacy settings during the keyup delay.
  await page.locator('#word').evaluate(p => {
    getSelection().setBaseAndExtent(p.firstChild, 0, p.firstChild, 3);
    document.addEventListener('keyup', () => { p.translate = false; }, { once: true });
  });
  await page.keyboard.press('Shift');
  await wait(200);
  assert.equal(await lookup.count(), 0);
  for (const [selector, text] of [['#optout', 'Keep this private.'], ['#edit', 'Private']]) {
    await drag(selector, text);
    await wait(200);
    assert.equal(await lookup.count(), 0);
  }
  assert.deepEqual((await log('context')).slice(words).map(([word]) => word), ['run', 'run', 'walk']);
  assert.deepEqual((await log()).slice(sentences).map(row => row.text),
    ['run with me.', 'We walked home together.', 'A different ending.']);
  console.log('OK rapid reselection, Shift expansion, stopped events, punctuation, star and private selections');
}
