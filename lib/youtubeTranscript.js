import { sentenceTimeline } from './captionSentences.js';

const panelSelector = 'ytd-engagement-panel-section-list-renderer';
const expanded = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
const rowSelector = 'transcript-segment-view-model, ytd-transcript-segment-renderer';
const rowOwners = new WeakMap();

function timestamp(text) {
  const value = text?.trim();
  if (!/^(?:\d+:)?\d+:[0-5]\d$/.test(value)) return NaN;
  const parts = value.split(':').map(Number);
  if (parts.length === 3 && parts[1] >= 60) return NaN;
  return parts.reduce((time, part) => time * 60 + part, 0);
}

// The transcript has second-resolution start times, not word offsets. Only
// accept a whole, ordered track, never a search result or a partial render.
export function transcriptTimeline(rows, duration, videoId) {
  if (!Number.isFinite(duration) || duration <= 0 || rows.length < 2) return [];
  const cues = [];
  for (const { time, text } of rows) {
    const start = timestamp(time);
    const source = text?.replace(/\s+/gu, ' ').trim();
    const previous = cues.at(-1);
    if (!source || !Number.isFinite(start) || start >= duration || (previous && start < previous.videoTimeSeconds)) return [];
    if (start === previous?.videoTimeSeconds) {
      previous.source += ' ' + source;
      continue;
    }
    if (previous) previous.endTimeSeconds = Math.min(start, previous.videoTimeSeconds + 20);
    cues.push({ source, videoTimeSeconds: start, endTimeSeconds: Math.min(duration, start + 10) });
  }
  const margin = Math.min(45, duration * 0.25 + 5);
  if (cues.length < 2 || cues[0].videoTimeSeconds > margin || duration - cues.at(-1).videoTimeSeconds > margin) return [];
  return sentenceTimeline(cues, videoId);
}

// Give word-timed captions first priority. If the track request stalls,
// YouTube's own transcript can still supply future cues for pretranslation.
export function watchTranscript(videoId, { current, duration, accept }) {
  const deadline = Date.now() + 9000;
  let opened = false;
  let interacted = false;
  let timer;
  let watch;

  function onInteraction(event) {
    if (event.isTrusted && event.target.closest?.(panelSelector)) interacted = true;
  }

  function stop() {
    clearTimeout(timer);
    document.removeEventListener('pointerdown', onInteraction, true);
    document.removeEventListener('keydown', onInteraction, true);
    if (!opened || interacted || !watch?.isConnected || watch.getAttribute('video-id') !== videoId) return;
    opened = false;
    const panel = watch.querySelector(rowSelector)?.closest(panelSelector);
    if (panel?.getAttribute('visibility') === expanded) {
      panel.querySelector('ytd-engagement-panel-title-header-renderer #visibility-button button')?.click();
    }
  }

  function check() {
    if (!current() || Date.now() >= deadline) return stop();
    watch = document.querySelector('ytd-watch-flexy[video-id="' + CSS.escape(videoId) + '"]');
    const metadata = watch?.querySelector('ytd-watch-metadata[video-id="' + CSS.escape(videoId) + '"]');
    if (metadata && Number.isFinite(duration())) {
      const first = watch.querySelector(rowSelector);
      // A single-page navigation can leave the previous video's panel in
      // the DOM after the watch page itself has switched to the new id.
      if (first && !rowOwners.has(first)) rowOwners.set(first, videoId);
      const panel = first && rowOwners.get(first) === videoId ? first.closest(panelSelector) : null;
      if (panel && !panel.querySelector('textarea, input[type="search"]')?.value) {
        const rows = Array.from(panel.querySelectorAll(rowSelector), row => ({
          time: row.querySelector('.ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp')?.textContent,
          text: row.querySelector('span[role="text"], .segment-text')?.textContent
        }));
        const items = transcriptTimeline(rows, duration(), videoId);
        if (items.length) {
          stop();
          accept(items);
          return;
        }
      }
      // Never replace an open chapter, chat or transcript pane. Only the
      // description's own transcript button is eligible for automatic use.
      const button = metadata.querySelector('ytd-video-description-transcript-section-renderer #primary-button button');
      if (!opened && !panel && button && !button.disabled &&
          !watch.querySelector(panelSelector + '[visibility="' + expanded + '"]')) {
        opened = true;
        document.addEventListener('pointerdown', onInteraction, true);
        document.addEventListener('keydown', onInteraction, true);
        button.click();
      }
    }
    timer = setTimeout(check, opened ? 150 : 500);
  }

  timer = setTimeout(check, 1500);
  return stop;
}
