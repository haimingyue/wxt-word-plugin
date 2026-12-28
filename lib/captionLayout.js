// Keep the same interactive sentence when switching between the three views.
const positionKey = 'yt-rt-caption-position-v1';
const positions = ['below', 'float', 'sidebar'];

export function controlsHeight(player, width) {
  const toolbar = player?.querySelector('.ytp-chrome-bottom');
  return Math.max(width >= 1000 ? 76 : 56, (toolbar?.offsetHeight || 0) + 10);
}

export function createCaptionLayout() {
  let position = 'float';
  let fittedVideo;
  try {
    const saved = localStorage.getItem(positionKey);
    if (positions.includes(saved)) position = saved;
  } catch (_) {}

  function bind(panel, onChange) {
    const buttons = panel.querySelectorAll('[data-caption-position]');
    const update = () => {
      for (const button of buttons) {
        button.setAttribute('aria-pressed', String(button.dataset.captionPosition === position));
      }
    };
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const next = button.dataset.captionPosition;
        if (position === next || !positions.includes(next)) return;
        position = next;
        try { localStorage.setItem(positionKey, position); } catch (_) {}
        update();
        onChange();
      });
    }
    update();
  }

  function reset() {
    if (!fittedVideo) return;
    fittedVideo.classList.remove('yt-rt-fit-video');
    fittedVideo.style.removeProperty('--yt-rt-frame-width');
    fittedVideo.style.removeProperty('--yt-rt-frame-height');
    fittedVideo = null;
  }

  function place(overlay, video, { ready, sidebar, fullscreen }) {
    const player = video?.closest('#movie_player');
    const watch = player?.closest('ytd-watch-flexy');
    const width = player?.getBoundingClientRect().width || 0;
    const height = player?.clientHeight || 0;
    // A collapsed transcript must not leave the viewer without any captions.
    const onlyList = position === 'sidebar' && sidebar;
    const below = ready && position === 'below' && watch && width && height &&
      !player.matches('.ytp-player-minimized, .ad-showing');
    const theater = below && player.closest('#full-bleed-container');
    const metadata = below && watch.querySelector('#below');
    // Use document flow whenever there is room. This preserves the original
    // video size and leaves the native controls and the whole picture intact.
    const outside = below && !fullscreen && window.innerHeight - height >= 166 &&
      (theater || (metadata?.clientWidth && !metadata.contains(player) && metadata));
    const inset = below && !outside && (fullscreen || theater || metadata?.clientWidth) &&
      height >= 360 && width >= 400;
    if (!inset || fittedVideo !== video) reset();
    overlay.classList.toggle('is-list-only', onlyList);
    overlay.classList.toggle('is-below', Boolean(outside || inset));
    overlay.classList.toggle('is-inset', Boolean(inset));
    const panel = document.getElementById('yt-rt-translate-panel');
    if (!outside) panel?.style.removeProperty('--yt-rt-strip-extra');
    if (!outside && !inset) return false;

    overlay.style.removeProperty('left');
    overlay.style.removeProperty('top');
    overlay.style.removeProperty('max-width');
    const overlap = sidebar && panel?.classList.contains('is-over-player') ? panel.offsetWidth : 0;
    const available = width - overlap;
    setSize(overlay, '--yt-rt-strip-width', available);
    if (outside) {
      if (theater) {
        if (theater.nextElementSibling !== overlay) theater.after(overlay);
      } else if (metadata.previousElementSibling !== overlay) metadata.before(overlay);
      if (panel) setSize(panel, '--yt-rt-strip-extra', overlay.getBoundingClientRect().height);
      return true;
    }

    // In fullscreen there is no page below the player. Fit the entire video
    // above a stable caption lane, leaving the playback controls accessible.
    // The lane stays put through pauses in speech and late translations.
    if (overlay.parentElement !== player) player.appendChild(overlay);
    const controls = controlsHeight(player, width);
    const minimum = Math.round(Math.max(98, Math.min(134, available * 0.12)));
    const lines = overlay.querySelector('.yt-rt-overlay__lines');
    const strip = Math.min(Math.floor(height * 0.4), Math.max(minimum, lines.offsetHeight + 2));
    setSize(overlay, '--yt-rt-controls', controls);
    setSize(overlay, '--yt-rt-strip-height', strip);
    fittedVideo = video;
    setSize(video, '--yt-rt-frame-width', available);
    setSize(video, '--yt-rt-frame-height', height - controls - strip);
    video.classList.toggle('yt-rt-fit-video', true);
    return true;
  }

  return { bind, place, reset };
}

function setSize(node, name, px) {
  const value = px + 'px';
  if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
}
