import { nextChineseDisplay, subtitleDisplayLabel } from '../../book-club/src/features/movie/subtitleDisplay.ts';

const displayKey = 'yt-rt-chinese-display-v1';

// Only real translations get a mask. Keep loading and error messages readable.
function makeMask(text) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'yt-rt-mask';
  const span = document.createElement('span');
  span.textContent = text;
  button.append(span);
  function reveal(visible) {
    button.setAttribute('aria-expanded', String(visible));
    button.setAttribute('aria-label', visible ? text : '查看中文字幕');
    span.setAttribute('aria-hidden', String(!visible));
  }
  reveal(false);
  // Movement is intentional. Replacing a cue under a stationary pointer must
  // not reveal the next translation automatically.
  button.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse' && button.getAttribute('aria-expanded') !== 'true') reveal(true);
  });
  button.addEventListener('pointerleave', () => reveal(false));
  button.addEventListener('pointerdown', event => {
    event.stopPropagation();
    if (event.pointerType === 'mouse' || !event.isPrimary) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    reveal(true);
  });
  button.addEventListener('lostpointercapture', () => reveal(false));
  button.addEventListener('focus', () => reveal(true));
  button.addEventListener('blur', () => reveal(false));
  button.addEventListener('click', event => {
    event.stopPropagation();
    if (!event.detail || event.pointerType === 'mouse') reveal(true);
  });
  button.addEventListener('dblclick', event => event.stopPropagation());
  button.addEventListener('keydown', event => event.stopPropagation());
  return button;
}

export function createChineseCaptions(showSidebar) {
  let saved;
  try { saved = localStorage.getItem(displayKey); } catch (_) {}
  let display = { visible: saved !== 'hidden', masked: saved === 'masked' };
  // Keep the previous sidebar-only preference until the user selects a mode.
  if (['visible', 'hidden', 'masked'].includes(saved)) showSidebar = true;

  function updateButton(button) {
    const label = subtitleDisplayLabel(display);
    const next = subtitleDisplayLabel(nextChineseDisplay(display));
    button.querySelector('span').textContent = '中文' + label;
    button.dataset.mode = display.masked ? 'masked' : display.visible ? 'visible' : 'hidden';
    button.setAttribute('aria-label', '中文字幕' + label + '，点击切换为' + next);
    button.title = '中文字幕' + label + '，点击切换为' + next + '。遮挡时悬停或按住查看';
  }

  function bind(button, onChange) {
    updateButton(button);
    button.addEventListener('click', () => {
      display = nextChineseDisplay(display);
      showSidebar = true;
      updateButton(button);
      try { localStorage.setItem(displayKey, button.dataset.mode); } catch (_) {}
      onChange();
    });
  }

  function render(line, item, placeholder = '') {
    const text = String(item?.translation || '').trim();
    const sidebar = line.classList.contains('yt-rt-item__translation');
    line.hidden = !display.visible || (sidebar && !showSidebar);
    if (line.hidden) {
      line.textContent = '';
    } else if (display.masked && text) {
      line.replaceChildren(makeMask(text));
    } else {
      line.textContent = text || placeholder;
    }
  }

  return { bind, render };
}
