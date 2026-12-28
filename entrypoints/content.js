import { formatTime } from '../../book-club/src/features/movie/subtitles.ts';
import { createPageTranslation } from '../lib/pageTranslation.js';
import { exclude, pageUI } from '../lib/pageBlocks.js';
import { createParagraphStars } from '../lib/paragraphStars.js';
import { createReadingTranslation, readingSelectionText, selectionKind } from '../lib/readingTranslation.js';
import { mountSubtitleDownload } from '../lib/subtitleDownload.js';
import { controlsHeight, createCaptionLayout } from '../lib/captionLayout.js';
import { createChineseCaptions } from '../lib/chineseCaptions.js';
import { createCaptionReader, sentenceTimeline, segmentOffsets } from '../lib/captionSentences.js';
import { createSubtitleQueue, cueAt } from '../lib/subtitleQueue.js';
import { watchTranscript } from '../lib/youtubeTranscript.js';
import { selectionContext, canLookupExpression, translationParts } from '../lib/selection.js';
import { createWordLookup, createSentenceLookup, mountLookup, renderDictionary, toggleEnglish, createPageLookups } from '../lib/wordLookup.js';
import '../lib/content.css';
import '../lib/wordLookup.css';
import '../lib/paragraphStars.css';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main: mountReader
});

function mountReader() {
const PANEL_ID = 'anki-example-panel';
const TOAST_ID = 'anki-example-toast';
const MEANING_PANEL_ID = 'deepseek-meaning-panel';
const MEANING_MAX_LEN = 64;
const AUDIO_WAVES_ICON = chrome.runtime.getURL('assets/audio-waves.png');
const YT_RT_PANEL_ID = 'yt-rt-translate-panel';
const YT_RT_OVERLAY_ID = 'yt-rt-translate-overlay';
const YT_RT_CONTROLS_ID = 'yt-rt-player-controls';
const YT_RT_PANEL_TOGGLE_ID = 'yt-rt-panel-toggle-btn';
const YT_RT_TOGGLE_ID = 'yt-rt-toggle-btn';
const YT_RT_WATCH_ACTIVE_CLASS = 'yt-rt-vertical-view-active';
const YT_RT_TARGET_FULL_CLASS = 'yt-rt-target-full-bleed';
const YT_RT_TARGET_PLAYER_FULL_CLASS = 'yt-rt-target-player-full-bleed';
const YT_RT_TARGET_PLAYER_CONTAINER_CLASS = 'yt-rt-target-player-container';
const YT_RT_TARGET_SECONDARY_CLASS = 'yt-rt-target-secondary';
const YT_RT_HIDE_NATIVE_CAPTIONS_CLASS = 'yt-rt-hide-native-captions';
const YT_CAPTION_TRACK_MESSAGE_TYPE = 'YT_CAPTION_TRACK';
const YT_CAPTION_TRACK_REQUEST_TYPE = 'YT_CAPTION_TRACK_REQUEST';
const YT_SUBTITLE_FETCH_REQUEST_TYPE = 'YT_SUBTITLE_FETCH_REQUEST';
const YT_SUBTITLE_FETCH_RESPONSE_TYPE = 'YT_SUBTITLE_FETCH_RESPONSE';
const YT_CAPTION_BRIDGE_SCRIPT_ID = 'yt-caption-bridge-script';
const YT_CAPTION_BRIDGE_TIMEOUT_MS = 2400;
const YT_CAPTION_BRIDGE_FETCH_TIMEOUT_MS = 4200;
const YT_PAGE_FETCH_BACKOFF_MS = [200, 500];
const YT_PERF_SCAN_DELAYS_MS = [150, 350, 700];
const YT_RT_OVERLAY_POS_KEY = 'yt-rt-overlay-pos-v2';
const YT_RT_ENABLED_STORAGE_KEY = 'yt-rt-enabled-v1';
const YT_RT_FULL_TRANSCRIPT_RETRY_MS = 5000;
const YT_RT_FULL_TRANSCRIPT_RETRY_HTML_MS = 12000;
const YT_RT_FULL_TRANSCRIPT_RETRY_NO_SUB_MS = 45000;
const YT_RT_FULL_TRANSCRIPT_RETRY_FAIL_MS = 10000;
const YT_RT_TRANSCRIPT_TIMEOUT_MS = 15000;
const YT_RT_FLAG_RIGHT_PANEL_SHOW_TRANSLATION_KEY = 'ytRtRightPanelShowTranslation';
/**
 * Message protocol:
 * `YT_SUBTITLE_FETCH_REQUEST`: content -> injected(main world)
 * `YT_SUBTITLE_FETCH_RESPONSE`: injected(main world) -> content
 * `yt-load-subtitles`: content -> background (includes `pageContext`)
 */
let preferredTtsAccent = 'us';
let pendingAutoPopup = 0;
let pendingPrefs;
let selectionMeaningEnabled;
let paragraphStarsEnabled = false;
const pageLookups = createPageLookups();
const translationTransport = {
  send: (requestId, parts, context) => safeSendMessageAsync({
    type: 'club-page', payload: { requestId, parts, context }
  }),
  cancel: requestId => safeSendMessage({ type: 'club-cancel', payload: { requestId } }),
  notify: showToast
};
const pageTranslation = createPageTranslation(translationTransport);
const reading = createReadingTranslation(translationTransport);
const stars = createParagraphStars(reading.translate, addSetupActions);
let ytRtObserver = null;
let ytRtRouteKey = '';
let ytRtDebounceTimer = 0;
let ytRtLayoutSyncTimer = 0;
let ytRtLayoutSyncRaf = 0;
let ytRtLayoutBurstTimers = [];
let ytRtLayoutEventsBound = false;
let ytRtWatchLayoutObserver = null;
let ytRtWatchLayoutObservedEl = null;
let ytRtEnabled = true;
let ytRtPanelCollapsed = false;
let ytRtLastCaption = '';
let ytRtItems = [];
// The live panel mounts the latest 200 rows. Keep earlier completed lines
// in memory for this video's download, including their eventual translations.
const liveArchive = [];
let subtitleDownload;
let captionLayout;
let chineseCaptions;
const translationItems = new WeakMap();
let ytRtStatusText = '等待字幕...';
let ytRtActiveItemId = '';
let ytRtActiveIndex = -1;
let ytRtPlaybackTimer = 0;
let ytRtTranscriptLoadedVideoKey = '';
let ytRtTranscriptLoadingVideoKey = '';
let ytRtHasFullTimeline = false;
let stopTranscript;
let captionMode = '';
let ytRtCanTranslate = null;
let translationUnavailable = '';
let ytRtRequestedVideoKey = '';
let ytRtLoadingPromise = null;
let ytRtAdDetectionStartedAt = 0;
let ytRtLastPlaybackSeconds = -1;
let ytRtLastVideoPausedState = null;
const ytRtPlayerResponseCache = new Map();
const ytRtCaptionTrackCache = new Map();
let pendingTranscript = null;
let subtitleLoadNotice = '';
const ytCaptionTrackWaiters = [];
const ytCaptionBridgeFetchWaiters = new Map();
let ytCaptionBridgeInitialized = false;
let ytCaptionBridgeInjecting = null;
let ytCaptionBridgeReady = false;
let ytCaptionLastTrack = null;
let ytCaptionBridgeFetchSeq = 0;
const ytRtHtmlRetryAtByVideo = new Map();
const ytRtSubtitleBlockedUntilByVideo = new Map();
const ytRtNextFullTranscriptTryAtByVideo = new Map();
let ytRtOverlayPos = null;

let meaningRequestId = 0;
let translationRequestId = 0;
let dictRequestId = 0;
let parseRequestId = 0;

let playbackRevision = 0;
let liveTimer = 0;
let liveReleaseTimer = 0;
const liveReader = createCaptionReader({ live: true });
let liveSequence = 0;
let translationNotice = '';
let lastSync = 0;
let lastRate = 0;
let observedVideo;
let readyPromise;
const cueTranslations = new Map();

function cueCacheKey(video, item) {
  return JSON.stringify([video, item.videoTimeSeconds, item.source]);
}

function reportSubtitleError(message) {
  if (message === translationNotice) return;
  translationNotice = message;
  updateSubtitleLoadUi();
  if (ytRtActiveIndex >= 0 && ytRtEnabled) renderRealtimeSubtitleOverlay(ytRtItems[ytRtActiveIndex]);
}

function updateSubtitleLoadUi() {
  const panel = document.getElementById(YT_RT_PANEL_ID);
  const button = panel?.querySelector('[data-yt-rt-load-cc]');
  if (!button) return;
  const label = pendingTranscript
    ? (ytRtItems.length ? '刷新中…' : '加载中…')
    : (ytRtItems.length ? '刷新字幕' : '加载字幕');
  if (button.textContent !== label) button.textContent = label;
  button.disabled = !!pendingTranscript;
  const status = panel.querySelector('[data-yt-status]');
  const message = [subtitleLoadNotice, translationNotice].filter(Boolean).join(' ');
  if (status.textContent !== message) status.textContent = message;
}

function finishTranscriptLoad(notice = '') {
  clearTimeout(pendingTranscript?.timer);
  pendingTranscript = null;
  subtitleLoadNotice = notice;
  updateSubtitleLoadUi();
}

const translations = createSubtitleQueue({
  async send(requestId, batch) {
    const response = await safeSendMessageAsync({ type: 'club-subtitles', payload: { requestId, batch } });
    if (!response?.success) throw Object.assign(new Error(response?.message || '字幕翻译失败'), {
      status: response?.status, retryMs: response?.retryMs, code: response?.code
    });
    return response.items;
  },
  cancel(requestId) {
    safeSendMessage({ type: 'club-cancel', payload: { requestId } });
  },
  changed(item) {
    if (!ytRtEnabled || ytRtTranscriptLoadedVideoKey !== getCurrentYouTubeVideoKey()) return;
    if (ytRtHasFullTimeline && item.translation) {
      cueTranslations.set(cueCacheKey(ytRtTranscriptLoadedVideoKey, item), item.translation);
      if (cueTranslations.size > 1500) cueTranslations.delete(cueTranslations.keys().next().value);
    }
    updateRealtimeItemTranslation(item);
    subtitleDownload?.refresh();
    if (ytRtItems[ytRtActiveIndex] === item) {
      renderRealtimeSubtitleOverlay(item);
      if (!ytRtHasFullTimeline) holdLiveSentence(item);
    }
  },
  report: reportSubtitleError
});

function resetTranslations() {
  stopTranscript?.();
  stopTranscript = null;
  subtitleDownload?.close();
  playbackRevision++;
  translations.reset();
  resetLiveCaptions();
  lastSync = 0;
  ytRtCanTranslate = null;
  translationUnavailable = '';
  readyPromise = null;
  ytRtLoadingPromise = null;
  finishTranscriptLoad();
  ytRtNextFullTranscriptTryAtByVideo.clear();
}

async function ensureRealtimeTranslationCapability() {
  if (ytRtCanTranslate !== null) return ytRtCanTranslate;
  if (readyPromise) return readyPromise;
  const revision = playbackRevision;
  readyPromise = safeSendMessageAsync({ type: 'club-ready' }).then(res => {
    if (revision !== playbackRevision) return false;
    ytRtCanTranslate = !!res?.ready;
    if (!ytRtCanTranslate) {
      translationUnavailable = res?.message || '请在插件设置中检查翻译服务';
      reportSubtitleError(translationUnavailable);
    }
    return ytRtCanTranslate;
  }).finally(() => { if (revision === playbackRevision) readyPromise = null; });
  return readyPromise;
}

function queueWindow(index, seek = false) {
  const video = getCurrentVideoElement();
  if (!video || !ytRtEnabled || !ytRtCanTranslate || ytRtTranscriptLoadedVideoKey !== getCurrentYouTubeVideoKey()) return;
  translations.update({
    items: ytRtItems, index, seconds: video.currentTime, rate: video.playbackRate,
    paused: video.paused, live: !ytRtHasFullTimeline, seek
  });
}

function syncRealtimeActiveItemByPlayback(shouldScroll = true, forceSeek = false) {
  if (!ytRtEnabled || !ytRtItems.length || !ytRtHasFullTimeline) return;
  const video = getCurrentVideoElement();
  if (!video || ytRtTranscriptLoadedVideoKey !== getCurrentYouTubeVideoKey()) return;
  if (video.seeking && !forceSeek) return;
  if (document.querySelector('.html5-video-player.ad-showing')) {
    if (ytRtActiveIndex >= 0) setPlaybackIndex(-1, false);
    return;
  }
  const seconds = video.currentTime;
  const jump = forceSeek || (ytRtLastPlaybackSeconds >= 0 && Math.abs(seconds - ytRtLastPlaybackSeconds) > 2);
  ytRtLastPlaybackSeconds = seconds;
  const index = cueAt(ytRtItems, seconds);
  const changed = index !== ytRtActiveIndex;
  if (changed) setPlaybackIndex(index, shouldScroll);
  const now = performance.now();
  if (jump || changed || lastRate !== video.playbackRate || ytRtLastVideoPausedState !== video.paused || now - lastSync > 500) {
    lastRate = video.playbackRate;
    ytRtLastVideoPausedState = video.paused;
    lastSync = now;
    // During silent gaps warm the next cue, without showing it prematurely.
    const next = index >= 0 ? index : ytRtItems.findIndex(item => item.videoTimeSeconds > seconds);
    queueWindow(next, jump);
  }
}

function setPlaybackIndex(index, scroll) {
  ytRtActiveIndex = index;
  const item = ytRtItems[index];
  ytRtActiveItemId = item?.id || '';
  renderRealtimeSubtitleOverlay(item);
  syncNativeCaptionVisibility();
  if (item && !document.querySelector('#' + YT_RT_PANEL_ID + ' [data-yt-rt-item-id="' + CSS.escape(item.id) + '"]')) {
    renderRealtimeSubtitleList();
  }
  updateRealtimeActiveRow(scroll);
}

function onPlaybackSeek() {
  if (!ytRtEnabled) return;
  if (!ytRtHasFullTimeline) {
    translations.reset();
    resetLiveCaptions();
    setPlaybackIndex(-1, false);
    scheduleRealtimeSubtitleCapture();
  } else {
    syncRealtimeActiveItemByPlayback(true, true);
  }
}

function startRealtimePlaybackSync() {
  if (ytRtPlaybackTimer) return;
  const tick = () => {
    if (!ytRtEnabled) return;
    if (ytRtRouteKey !== getCurrentYouTubeVideoKey()) {
      maybeSetupRealtimeSubtitleObserver();
      return;
    }
    const video = getCurrentVideoElement();
    if (observedVideo !== video) {
      observedVideo?.removeEventListener('seeked', onPlaybackSeek);
      observedVideo = video;
      video?.addEventListener('seeked', onPlaybackSeek);
    }
    syncRealtimeActiveItemByPlayback(true);
  };
  ytRtPlaybackTimer = window.setInterval(tick, 90);
  tick();
}

ytRtEnabled = loadRealtimeEnabledPreference();
loadExtensionPrefs().catch(() => {});

function getFlagRawValue(key) {
  try {
    return localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

function getFlagBool(key, defaultValue) {
  const raw = String(getFlagRawValue(key) ?? '').trim().toLowerCase();
  if (!raw) return Boolean(defaultValue);
  if (raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes') return true;
  if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no') return false;
  return Boolean(defaultValue);
}

function loadRealtimeEnabledPreference() {
  try {
    const raw = localStorage.getItem(YT_RT_ENABLED_STORAGE_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch (_) {}
  return true;
}

function persistRealtimeEnabledPreference(enabled) {
  try {
    localStorage.setItem(YT_RT_ENABLED_STORAGE_KEY, enabled ? '1' : '0');
  } catch (_) {}
}

function syncStars() {
  stars.setEnabled(paragraphStarsEnabled && !pageTranslation.state().pageTranslated);
}

function addSetupActions(container, setup) {
  const choices = setup === 'account'
    ? [['account', '登录 Book Club']]
    : setup === 'usage' ? [['account', '查看账号'], ['personal', '会员个人 Key']]
    : [['personal', '修改配置']];
  for (const [section, label] of choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', event => {
      if (!event.isTrusted) return;
      event.stopPropagation();
      safeSendMessage({ type: 'club-open-settings', payload: { section } }, (res, err) => {
        if (err || !res?.success) showToast('无法打开设置，请从插件弹窗进入');
      });
    });
    container.append(button);
  }
}

function loadExtensionPrefs(payload) {
  if (!payload && pendingPrefs) return pendingPrefs;
  const request = safeSendMessageAsync({ type: 'club-prefs', payload }).then(prefs => {
    if (!prefs?.success) throw new Error('读取划译设置失败');
    // A settings broadcast or a later change takes precedence over a slow read.
    if (pendingPrefs === request) applyReadingPrefs(prefs);
    return { selectionMeaningEnabled, paragraphStarsEnabled };
  }).finally(() => {
    if (pendingPrefs === request) pendingPrefs = null;
  });
  pendingPrefs = request;
  return request;
}

function applyReadingPrefs(prefs) {
  pendingPrefs = null;
  selectionMeaningEnabled = prefs.selectionMeaningEnabled !== false;
  if (!selectionMeaningEnabled) cancelAutoPopup();
  paragraphStarsEnabled = prefs.paragraphStarsEnabled !== false;
  syncStars();
}

function clearReading() {
  cancelAutoPopup();
  removeMeaningPanel();
  stars.setEnabled(false);
  reading.clear();
}

window.addEventListener('pagehide', clearReading);
window.addEventListener('pageshow', event => { if (event.persisted) syncStars(); });

function getTtsAccentLabel() {
  return preferredTtsAccent === 'us' ? '口音：美式' : '口音：英式';
}

function updateTtsAccentButton(button) {
  if (!button) return;
  button.textContent = getTtsAccentLabel();
  button.dataset.originalText = button.textContent;
}

function findPreferredVoice(synth, accent) {
  const voices = synth.getVoices();
  if (!voices.length) return null;
  const targetLang = accent === 'us' ? 'en-us' : 'en-gb';
  const exact = voices.find((voice) => String(voice.lang || '').toLowerCase() === targetLang);
  if (exact) return exact;
  const startsWith = voices.find((voice) => String(voice.lang || '').toLowerCase().startsWith(targetLang));
  if (startsWith) return startsWith;
  const english = voices.find((voice) => String(voice.lang || '').toLowerCase().startsWith('en'));
  return english || null;
}

function speakText(text, triggerBtn, options = {}) {
  const content = String(text || '').replace(/\s+/g, ' ').trim();
  if (!content) {
    showToast('没有可朗读的内容');
    return;
  }
  if (typeof SpeechSynthesisUtterance === 'undefined' || !window.speechSynthesis) {
    showToast('当前浏览器不支持语音朗读');
    return;
  }

  setButtonLoading(triggerBtn, true, '朗读中...');
  window.speechSynthesis.cancel();

  const accent = options.accent || preferredTtsAccent;
  const utterance = new SpeechSynthesisUtterance(content);
  utterance.lang = accent === 'us' ? 'en-US' : 'en-GB';
  utterance.rate = options.rate ?? 1;
  const voice = findPreferredVoice(window.speechSynthesis, accent);
  if (voice) utterance.voice = voice;

  utterance.onend = () => {
    setButtonLoading(triggerBtn, false);
  };
  utterance.onerror = () => {
    setButtonLoading(triggerBtn, false);
    showToast('语音朗读失败');
  };
  window.speechSynthesis.speak(utterance);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'club-reading-prefs') {
    applyReadingPrefs(msg.prefs);
    return;
  }
  if (msg?.type === 'club-account-changed') {
    const pending = stars.pending();
    cueTranslations.clear();
    pageLookups.clear();
    clearReading();
    if (msg.keepPage) pageTranslation.settingsChanged();
    else pageTranslation.stop();
    syncStars();
    if (pending) {
      safeSendMessage({ type: 'club-ready' }, response => {
        if (response?.ready) stars.offerResume(pending);
      });
    }
    if (isYouTubeRuntimePage()) {
      resetTranslations();
      liveArchive.length = 0;
      if (ytRtHasFullTimeline) {
        ytRtItems.forEach(item => { item.translation = item.error = ''; });
      } else {
        // Don't send the previous account's live history for translation.
        ytRtItems = [];
        setPlaybackIndex(-1, false);
      }
      renderRealtimeSubtitleList();
      renderRealtimeSubtitleOverlay(ytRtItems[ytRtActiveIndex]);
      if (ytRtEnabled) loadRealtimeTranscript(false).then(() => queueWindow(ytRtActiveIndex)).catch(() => {});
    }
    return;
  }
  if (msg?.type === 'trigger-capture') {
    if (!document.hasFocus() && !msg.selectionText) return;
    startCapture(msg.selectionText);
  }

  if (msg?.type === 'trigger-meaning') {
    startMeaningCapture(msg.selectionText);
  }

  if (msg?.type === 'trigger-translate-sentence') {
    startSentenceTranslation(msg.selectionText);
  }

  if (msg?.type === 'trigger-parse-sentence') {
    startSentenceParse(msg.selectionText);
  }

  if (msg?.type === 'trigger-ecdict-lookup') {
    startEcdictLookup(msg.selectionText);
  }

  if (msg?.type === 'extension-get-state') {
    Promise.resolve(loadExtensionPrefs())
      .then((prefs) =>
        sendResponse({
          success: true,
          prefs,
          ...pageTranslation.state()
        })
      )
      .catch((err) => sendResponse({ success: false, message: normalizeExtensionError(err) }));
    return true;
  }

  if (msg?.type === 'extension-set-prefs') {
    Promise.resolve(loadExtensionPrefs(msg.payload || {}))
      .then((prefs) => sendResponse({ success: true, prefs }))
      .catch((err) => sendResponse({ success: false, message: normalizeExtensionError(err) }));
    return true;
  }

  if (msg?.type === 'extension-translate-page' || msg?.type === 'extension-retry-page') {
    safeSendMessageAsync({ type: 'club-ready' }).then(service => {
      if (!service?.ready) {
        sendResponse({ success: false, message: service?.message || '请先设置翻译服务' });
        return;
      }
      stars.setEnabled(false);
      try {
        const run = msg.type === 'extension-retry-page' ? pageTranslation.retry : pageTranslation.start;
        sendResponse({ success: true, ...run(service.direct) });
      } finally { syncStars(); }
    }).catch(err => sendResponse({ success: false, message: normalizeExtensionError(err) }));
    return true;
  }
  const pageActions = {
    'extension-restore-page': () => {
      const state = pageTranslation.stop();
      syncStars();
      return state;
    },
    'extension-page-progress': pageTranslation.state
  };
  if (Object.hasOwn(pageActions, msg?.type)) {
    try {
      sendResponse({ success: true, ...pageActions[msg.type]() });
    } catch (error) {
      sendResponse({ success: false, message: normalizeExtensionError(error) });
    }
  }
});

initAutoPopupOnSelection();
initRealtimeSubtitleTranslator();
initYouTubeCaptionBridge();

async function startCapture(prefilledSelection) {
  const selected = (prefilledSelection || getSelectionText()).trim();
  if (!selected) {
    showToast('请先选中一个单词');
    return;
  }

  removeMeaningPanel();
  const sentence = extractSentence(selected);
  const normalizedWord = await normalizeSelection(selected);
  const data = {
    word: normalizedWord,
    phraseKeyword: '',
    sentence,
    sourceUrl: location.href,
    sourceTitle: document.title
  };
  openPanel(data);
}

function startMeaningCapture(prefilledSelection) {
  const selected = (prefilledSelection || getSelectionText()).trim();
  if (!selected) {
    showToast('请先选中一个单词');
    return;
  }
  const hasSpaces = /\s/.test(selected);
  if (!hasSpaces && selected.length > MEANING_MAX_LEN) {
    showToast('选中文本过长');
    return;
  }

  const expression = hasSpaces && canLookupExpression(selected);
  const isSentenceSelection = hasSpaces && !expression;
  const word = selected;
  const { sentence, targetStart } = isSentenceSelection ? { sentence: word } : extractContext(word);
  const rect = getSelectionRect(window.getSelection());
  return openMeaningPanel(
    {
      word,
      sentence,
      targetStart, expression, parseAllowed: true,
      sourceUrl: location.href,
      sourceTitle: document.title
    },
    rect,
    {
      skipMeaning: isSentenceSelection,
      autoTranslate: isSentenceSelection,
      hideSendToAnki: hasSpaces,
      hideVocab: hasSpaces,
      hidePhrase: hasSpaces,
      hideTtsWord: hasSpaces,
      hideTtsSentence: !hasSpaces,
      showDictionaryResult: !hasSpaces,
      meaningPlaceholder: isSentenceSelection ? '' : '正在查询句中义…'
    }
  );
}

function initAutoPopupOnSelection() {
  // Observe the gesture before site handlers can stop propagation. A drag can
  // end on the paragraph star, while a click starting on the star belongs to it.
  let startedOnPage = false;
  window.addEventListener('mousedown', event => {
    if (!event.isTrusted) return;
    cancelAutoPopup();
    startedOnPage = event.button === 0 && !isEventInsideExtensionUi(event);
    const panel = document.getElementById(MEANING_PANEL_ID);
    if (panel && !panel.contains(event.target)) removeMeaningPanel();
  }, true);
  window.addEventListener('mouseup', event => {
    if (!event.isTrusted || event.button !== 0 || !startedOnPage) return;
    startedOnPage = false;
    if (isEventInsideExtensionUi(event) && !event.target.closest('.bc-paragraph-star')) return;
    scheduleAutoPopup(0);
  }, true);
  window.addEventListener('keydown', event => {
    if (event.isTrusted && event.key === 'Escape') cancelAutoPopup();
  }, true);
  window.addEventListener('keyup', event => {
    if (!event.isTrusted || isEventInsideExtensionUi(event)) return;
    if (event.key === 'Shift' || (event.shiftKey && event.key !== 'Escape')) scheduleAutoPopup(120);
  }, true);
}

function cancelAutoPopup() {
  clearTimeout(pendingAutoPopup);
  pendingAutoPopup = 0;
}

function isEventInsideExtensionUi(event) {
  const target = event?.target;
  if (!target || typeof target.closest !== 'function') return false;
  const selector = [
    `#${PANEL_ID}`,
    `#${MEANING_PANEL_ID}`,
    `#${YT_RT_PANEL_ID}`,
    `#${YT_RT_OVERLAY_ID}`,
    `#${YT_RT_CONTROLS_ID}`,
    pageUI
  ].join(',');
  return Boolean(target.closest(selector));
}

function readAutoSelection(selection) {
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const element = node => node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const start = element(range.startContainer);
  const end = element(range.endContainer);
  if (!start || !end || start.closest(exclude) || end.closest(exclude) ||
      start.isContentEditable || end.isContentEditable) return;

  const selected = readingSelectionText(selection.toString());
  if (!selected) return;
  if (start !== end || range.commonAncestorContainer.nodeType !== Node.TEXT_NODE) {
    const fragment = range.cloneContents();
    fragment.querySelectorAll('.bc-paragraph-star').forEach(node => node.remove());
    if (fragment.querySelector(exclude)) return;
  }
  const line = canLookupExpression(selected) && start.closest('p,li,blockquote,div,dd,figcaption,[role="paragraph"]');
  const wholeLine = line && line.contains(end) && line.innerText?.replace(/\s+/g, ' ').trim() === selected;
  const kind = selectionKind(selected, wholeLine);
  if (kind) return { selected, kind };
}

function scheduleAutoPopup(delay) {
  cancelAutoPopup();
  if (selectionMeaningEnabled === false) return;
  const selection = window.getSelection();
  const choice = readAutoSelection(selection);
  if (!choice) return;
  const { selected, kind } = choice;

  // Selection and Range are live. Recheck the endpoints and privacy filters
  // after the delay, even if the page still shows exactly the same text.
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const isCurrent = () => selection.anchorNode === anchorNode && selection.anchorOffset === anchorOffset &&
    selection.focusNode === focusNode && selection.focusOffset === focusOffset &&
    readAutoSelection(selection)?.selected === selected;
  const timer = setTimeout(async () => {
    if (selectionMeaningEnabled === undefined) {
      try { await loadExtensionPrefs(); }
      catch (error) {
        if (pendingAutoPopup === timer && isCurrent()) showToast(normalizeExtensionError(error));
        return;
      }
    }
    if (pendingAutoPopup !== timer) return;
    pendingAutoPopup = 0;
    if (!selectionMeaningEnabled || !isCurrent()) return;
    const current = document.getElementById(MEANING_PANEL_ID);
    if (current && (!current._isCurrentSelection || current._isCurrentSelection() || current.matches(':modal'))) return;
    const panel = kind === 'sentence' ? startSentenceTranslation(selected) : startMeaningCapture(selected);
    if (panel) panel._isCurrentSelection = isCurrent;
  }, delay);
  pendingAutoPopup = timer;
}

function startSentenceTranslation(prefilledSelection) {
  const selected = (prefilledSelection || getSelectionText()).trim();
  if (!selected) {
    showToast('请先选中一个单词或句子');
    return;
  }

  const sentence = /\s/.test(selected) ? selected : extractSentence(selected);
  const rect = getSelectionRect(window.getSelection());
  return openMeaningPanel(
    {
      word: selected,
      sentence,
      parseAllowed: true,
      sourceUrl: location.href,
      sourceTitle: document.title
    },
    rect,
    {
      autoTranslate: true,
      skipMeaning: true,
      hideSendToAnki: true,
      hideVocab: true,
      hidePhrase: true,
      hideTtsWord: true,
      meaningPlaceholder: ''
    }
  );
}

function startSentenceParse(prefilledSelection) {
  const selected = (prefilledSelection || getSelectionText()).trim();
  if (!selected) {
    showToast('请先选中一个单词或句子');
    return;
  }

  if (!isSentenceFragmentSelection(selected)) {
    showToast('请选中要解析的句子片段');
    return;
  }
  const rect = getSelectionRect(window.getSelection());
  openMeaningPanel(
    {
      word: selected,
      sentence: selected,
      parseAllowed: true,
      sourceUrl: location.href,
      sourceTitle: document.title
    },
    rect,
    {
      autoParse: true,
      skipMeaning: true,
      hideSendToAnki: true,
      hideVocab: true,
      hidePhrase: true,
      hideTtsWord: true,
      hideTranslation: true,
      title: '句子解析',
      meaningPlaceholder: ''
    }
  );
}

async function startEcdictLookup(prefilledSelection, anchorRect = null, options = {}) {
  const selected = (prefilledSelection || getSelectionText()).trim();
  if (!selected || /\s/.test(selected)) {
    showToast('请先选中一个单词');
    return;
  }
  if (selected.length > MEANING_MAX_LEN) {
    showToast('选中文本过长');
    return;
  }

  const rect = anchorRect || getSelectionRect(window.getSelection());
  const context = options.item ? selectionContext(options.item.source, selected, options.offset) : extractContext(selected);
  const data = {
    word: selected, ...context, parseAllowed: true,
    sourceUrl: location.href,
    sourceTitle: document.title,
    skipTranslation: false,
    skipMeaning: false
  };
  return openMeaningPanel(
    data,
    rect,
    {
      showDictionaryResult: true,
      anchorElement: options.anchorElement
    }
  );
}

function getSelectionText() {
  const selection = window.getSelection();
  return selection ? selection.toString() : '';
}

async function normalizeSelection(selected) {
  if (!selected) return selected;
  const trimmed = selected.trim();
  if (/\s/.test(trimmed)) return trimmed;
  const cleaned = trimmed.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
  if (!cleaned || /\s/.test(cleaned)) return trimmed;
  return new Promise((resolve) => {
    safeSendMessage(
      { type: 'normalize-lemma', payload: { word: cleaned } },
      (res, err) => {
        if (err || !res?.success || !res?.lemma) {
          resolve(trimmed);
          return;
        }
        resolve(res.lemma);
      }
    );
  });
}

function extractSentence(selected) {
  return extractContext(selected).sentence;
}

function sourceText(fragment) {
  if (!fragment?.querySelector?.(pageUI)) return fragment?.textContent;
  const source = fragment.cloneNode(true);
  source.querySelectorAll(pageUI).forEach(node => node.remove());
  return source.textContent;
}

function extractContext(selected) {
  selected = selected.trim().replace(/\s+/g, ' ');
  const selection = window.getSelection();
  const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
  const container = range
    ? range.commonAncestorContainer.nodeType === Node.TEXT_NODE
      ? range.commonAncestorContainer.parentElement
      : range.commonAncestorContainer
    : null;

  const block =
    container?.closest?.('p,li,article,section,div,h1,h2,h3,h4,h5,h6,td,th,dd,dt,blockquote') ||
    container ||
    document.body;
  const text = (sourceText(block) || selected).replace(
    /\s+/g,
    ' '
  );

  const lowerSelected = selected.trim().replace(/\s+/g, ' ').toLowerCase();
  const lowerText = text.toLowerCase();
  const occurrences = [];
  let searchFrom = 0;
  while (lowerSelected && searchFrom <= lowerText.length) {
    const foundAt = lowerText.indexOf(lowerSelected, searchFrom);
    if (foundAt === -1) break;
    occurrences.push(foundAt);
    searchFrom = foundAt + 1;
  }
  if (!occurrences.length) return { sentence: selected, targetStart: 0 };

  let idx = occurrences[0];
  if (range) {
    try {
      const prefixRange = document.createRange();
      prefixRange.setStart(block, 0);
      prefixRange.setEnd(range.startContainer, range.startOffset);
      const anchorText = sourceText(prefixRange.cloneContents()).replace(/\s+/g, ' ');
      const anchorIndex = anchorText.length;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const pos of occurrences) {
        let distance = Math.abs(pos - anchorIndex);
        if (anchorIndex >= pos && anchorIndex <= pos + lowerSelected.length) distance = 0;
        if (distance < bestDistance) {
          bestDistance = distance;
          idx = pos;
        }
      }
      if (typeof prefixRange.detach === 'function') prefixRange.detach();
    } catch (_) {
      idx = occurrences[0];
    }
  }

  return selectionContext(text, selected, idx);
}

function isSentenceFragmentSelection(selected) {
  const cleaned = String(selected || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return false;
  const wordMatches = cleaned.match(/[A-Za-z]+/g) || [];
  const hasSentencePunct = /[。？！?!\.]/.test(cleaned);
  return wordMatches.length >= 4 || hasSentencePunct;
}

function openPanel(data) {
  removePanel();

  const panel = document.createElement('div');
  panel.id = PANEL_ID;
  panel.innerHTML = `
    <div class="anki-panel">
      <div class="anki-panel__header">
        <div class="anki-panel__title">发送短句到 Anki</div>
        <button class="anki-btn anki-btn--ghost" data-close>✕</button>
      </div>
      <label class="anki-field">
        <span>目标单词</span>
        <input
          id="anki-word"
          type="text"
          value="${escapeHtml(data.word)}"
          placeholder="输入目标单词"
        />
      </label>
      <label class="anki-field">
        <span>短语关键词</span>
        <input
          id="anki-phrase"
          type="text"
          value="${escapeHtml(data.phraseKeyword || '')}"
          placeholder="检测后自动填入"
          readonly
        />
      </label>
      <div class="anki-phrase-status" data-phrase-status>请先检测短语</div>
      <label class="anki-field">
        <span>Sentence</span>
        <textarea id="anki-sentence">${escapeHtml(data.sentence)}</textarea>
      </label>
      <label class="anki-field">
        <span>Source</span>
        <input id="anki-source" type="text" value="${escapeHtml(
          data.sourceTitle
        )}" />
      </label>
      <div class="anki-actions">
        <button class="anki-btn" data-detect>检测</button>
        <button class="anki-btn anki-btn--ghost" data-close>取消</button>
        <button class="anki-btn anki-btn--primary" data-submit disabled>发送</button>
      </div>
      <div class="anki-hint">Ctrl+Shift+L 也可快速触发，或右键选中“发送短句到 Anki”。</div>
    </div>
  `;

  panel.addEventListener('click', (e) => {
    if (e.target.dataset.close !== undefined || e.target === panel) {
      removePanel();
    }
  });

  const wordInput = panel.querySelector('#anki-word');
  const phraseInput = panel.querySelector('#anki-phrase');
  const sentenceInput = panel.querySelector('#anki-sentence');
  const submitBtn = panel.querySelector('[data-submit]');
  const detectBtn = panel.querySelector('[data-detect]');
  const statusEl = panel.querySelector('[data-phrase-status]');

  setPhraseDetectionState(panel, statusEl, submitBtn, {
    detected: false,
    message: '请先检测短语'
  });

  wordInput.addEventListener('input', () => {
    phraseInput.value = '';
    setPhraseDetectionState(panel, statusEl, submitBtn, {
      detected: false,
      message: '请先检测短语'
    });
  });
  phraseInput.addEventListener('input', () =>
    setPhraseDetectionState(panel, statusEl, submitBtn, {
      detected: false,
      message: '短语已修改，请重新检测'
    })
  );
  sentenceInput.addEventListener('input', () => {
    phraseInput.value = '';
    setPhraseDetectionState(panel, statusEl, submitBtn, {
      detected: false,
      message: '句子已修改，请重新检测'
    });
  });

  const runPhraseDetect = () => {
    const word = wordInput.value.trim();
    const sentence = sentenceInput.value.trim();
    if (!word || !sentence) return;

    detectBtn.disabled = true;
    const originalDetectText = detectBtn.textContent;
    detectBtn.textContent = '检测中...';
    statusEl.textContent = '正在检测短语...';
    statusEl.classList.remove('is-error');

    safeSendMessage(
      {
        type: 'deepseek-detect-phrase',
        payload: { keyword: word, sentence }
      },
      (res, err) => {
        detectBtn.disabled = false;
        detectBtn.textContent = originalDetectText;
        if (err) {
          setPhraseDetectionState(panel, statusEl, submitBtn, {
            detected: false,
            message: normalizeExtensionError(err),
            isError: true
          });
          return;
        }
        if (!res?.success) {
          setPhraseDetectionState(panel, statusEl, submitBtn, {
            detected: false,
            message: res?.message || '检测失败',
            isError: true
          });
          return;
        }
        if (!res.message?.isPhrase) {
          setPhraseDetectionState(panel, statusEl, submitBtn, {
            detected: false,
            message: '未检测到短语',
            isError: true
          });
          return;
        }
        if (!res.message?.meaning) {
          setPhraseDetectionState(panel, statusEl, submitBtn, {
            detected: false,
            message: '未返回短语释义',
            isError: true
          });
          return;
        }

        phraseInput.value = res.message.phrase || '';
        setPhraseDetectionState(panel, statusEl, submitBtn, {
          detected: true,
          phrase: res.message.phrase || '',
          meaning: res.message.meaning || '',
          message: `短语释义：${res.message.meaning}`
        });
      }
    );
  };

  detectBtn.addEventListener('click', () => {
    const word = wordInput.value.trim();
    const sentence = sentenceInput.value.trim();
    if (!word) {
      showToast('请输入目标单词');
      return;
    }
    if (!sentence) {
      showToast('句子不能为空');
      return;
    }

    runPhraseDetect();
  });

  if (wordInput.value.trim() && sentenceInput.value.trim()) {
    runPhraseDetect();
  }

  submitBtn.addEventListener('click', async () => {
    const originalText = submitBtn.textContent;
    const word = panel.querySelector('#anki-word').value.trim();
    const keyword = word;
    const sentence = panel.querySelector('#anki-sentence').value.trim();
    const sourceTitle = panel.querySelector('#anki-source').value.trim() || data.sourceTitle;

    if (!panel.dataset.phraseDetected || panel.dataset.phraseDetected !== 'true') {
      showToast('请先检测短语');
      return;
    }
    if (!keyword || !sentence) {
      showToast('短语或句子不能为空');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '处理中...';

    safeSendMessage(
      {
        type: 'append-phrase-example',
        payload: {
          keyword,
          sentence,
          phrase: panel.dataset.phraseValue || phraseInput.value.trim(),
          meaning: panel.dataset.phraseMeaning || '',
          sourceUrl: data.sourceUrl,
          sourceTitle
        }
      },
      (res, err) => {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
        if (err) {
          showToast(normalizeExtensionError(err));
          return;
        }
        if (res?.success) {
          showToast('已追加到短语卡片');
          removePanel();
        } else {
          showToast(res?.message || '发送失败');
        }
      }
    );
  });

  document.body.appendChild(panel);
}

function removePanel() {
  document.getElementById(PANEL_ID)?.remove();
}

function setPhraseDetectionState(panel, statusEl, submitBtn, state) {
  panel.dataset.phraseDetected = state.detected ? 'true' : 'false';
  panel.dataset.phraseMeaning = state.meaning || '';
  panel.dataset.phraseValue = state.phrase || '';
  submitBtn.disabled = !state.detected;
  if (statusEl) {
    statusEl.textContent = state.message || '';
    statusEl.classList.toggle('is-error', Boolean(state.isError));
  }
}

function createTextLookup(data, options, shouldHideParse) {
  const { hideSendToAnki, hideTranslation, hideVocab, hidePhrase, hideTtsWord, hideTtsSentence,
    title = 'Book Club · 句中义', meaningPlaceholder = '正在查询句中义…' } = options;
  const panel = document.createElement('div');
  const sendButtonHtml = hideSendToAnki
    ? ''
    : '<button class="deepseek-action-btn" data-send-anki>追加主卡例句</button>';
  const vocabButtonHtml = hideVocab
    ? ''
    : '<button class="deepseek-action-btn deepseek-action-btn--secondary" data-add-vocab>添加到生词本</button>';
  const phraseButtonHtml = hidePhrase
    ? ''
    : '<button class="deepseek-action-btn deepseek-action-btn--warning" data-phrase>检测短语</button>';
  const ttsAccentButtonHtml =
    '<button class="deepseek-action-btn deepseek-action-btn--secondary" data-tts-accent>口音：美式</button>';
  const ttsWordButtonHtml = hideTtsWord
    ? ''
    : `
      <button class="deepseek-action-btn deepseek-action-btn--secondary deepseek-action-btn--audio" data-tts-word>
        <img class="deepseek-action-btn__icon" src="${escapeAttr(AUDIO_WAVES_ICON)}" alt="" />
        <span>读单词</span>
      </button>
    `;
  const ttsSentenceButtonHtml = hideTtsSentence
    ? ''
    : `
      <button class="deepseek-action-btn deepseek-action-btn--secondary deepseek-action-btn--audio" data-tts-sentence>
        <img class="deepseek-action-btn__icon" src="${escapeAttr(AUDIO_WAVES_ICON)}" alt="" />
        <span>读句子</span>
      </button>
    `;
  const translateButtonHtml = hideTranslation
    ? ''
    : `
      <button class="deepseek-action-btn deepseek-action-btn--secondary" data-translate>
        翻译整句
      </button>
    `;
  const parseButtonHtml = shouldHideParse
    ? ''
    : `
      <button class="deepseek-action-btn deepseek-action-btn--secondary" data-parse>
        句子解析
      </button>
    `;
  const translationResultHtml = hideTranslation
    ? ''
    : '<div class="deepseek-panel__result is-muted" data-translation>点击“翻译整句”</div>';
  const parseResultHtml = shouldHideParse
    ? ''
    : '<div class="deepseek-panel__result is-muted" data-parse-result></div>';
  panel.innerHTML = `
    <div class="deepseek-panel__header">
      <div class="deepseek-panel__title">${escapeHtml(title)}</div>
      <button class="deepseek-btn" data-close>×</button>
    </div>
    <div class="deepseek-panel__word">${escapeHtml(data.word)}</div>
    <div class="deepseek-panel__phonetic is-empty" data-phonetic></div>
    <div class="deepseek-panel__sentence">${escapeHtml(data.sentence)}</div>
    <div class="deepseek-panel__result deepseek-panel__result--meaning" data-meaning>${escapeHtml(meaningPlaceholder)}</div>
    <div class="club-notice" data-notice></div>
    ${translationResultHtml}
    ${parseResultHtml}
    <div class="deepseek-panel__actions">
      <div class="deepseek-panel__action-row">
        ${ttsAccentButtonHtml}
        ${ttsWordButtonHtml}
        ${ttsSentenceButtonHtml}
      </div>
      <div class="deepseek-panel__action-row">
        ${translateButtonHtml}
        ${parseButtonHtml}
      </div>
      <div class="deepseek-panel__action-row">
        ${phraseButtonHtml}
        ${vocabButtonHtml}
        ${sendButtonHtml}
      </div>
    </div>
  `;

  return panel;
}

function openMeaningPanel(data, rect, options = {}) {
  const { autoTranslate, autoParse, skipMeaning, hideTranslation, showDictionaryResult, meaningPlaceholder } = options;
  const shouldHideParse = options.hideParse || !data.parseAllowed;
  removeMeaningPanel();
  const panel = showDictionaryResult ? createWordLookup(data)
    : autoTranslate ? createSentenceLookup(data.sentence) : createTextLookup(data, options, shouldHideParse);
  panel.id = MEANING_PANEL_ID;
  panel.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) {
      removeMeaningPanel();
    }
  });

  if (!showDictionaryResult && !autoTranslate) enablePanelDrag(panel);

  const sendBtn = panel.querySelector('[data-send-anki]');
  if (sendBtn) {
    sendBtn.addEventListener('click', event => { if (event.isTrusted) sendMeaningToAnki(data, sendBtn); });
  }
  const vocabBtn = panel.querySelector('[data-add-vocab]');
  if (vocabBtn) {
    vocabBtn.addEventListener('click', event => { if (event.isTrusted) sendVocabToAnki(data, vocabBtn); });
  }
  const phraseBtn = panel.querySelector('[data-phrase]');
  if (phraseBtn) {
    phraseBtn.addEventListener('click', () => {
      removeMeaningPanel();
      openPanel(data);
    });
  }
  const ttsAccentBtn = panel.querySelector('[data-tts-accent]');
  if (ttsAccentBtn) {
    updateTtsAccentButton(ttsAccentBtn);
    ttsAccentBtn.addEventListener('click', () => {
      preferredTtsAccent = preferredTtsAccent === 'us' ? 'uk' : 'us';
      updateTtsAccentButton(ttsAccentBtn);
    });
  }
  const ttsWordBtn = panel.querySelector('[data-tts-word]');
  if (ttsWordBtn) {
    ttsWordBtn.addEventListener('click', () => {
      speakText(data.word, ttsWordBtn, { accent: preferredTtsAccent, rate: 0.98 });
    });
  }
  const ttsSentenceBtn = panel.querySelector('[data-tts-sentence]');
  if (ttsSentenceBtn) {
    ttsSentenceBtn.addEventListener('click', () => {
      speakText(data.sentence, ttsSentenceBtn, { accent: preferredTtsAccent, rate: 0.95 });
    });
  }
  panel.querySelector('[data-precise]')?.addEventListener('click', () => requestMeaning(panel, data, true));
  panel.querySelector('[data-full]')?.addEventListener('click', event => {
    if (panel._fullEntry) toggleEnglish(panel, event.currentTarget.getAttribute('aria-expanded') !== 'true');
    else requestEcdictMeaning(panel, data, true);
  });
  const translateBtn = panel.querySelector('[data-translate]');
  if (translateBtn) {
    translateBtn.addEventListener('click', () => {
      if (autoTranslate) translateSelection(panel, data.sentence, true);
      else requestSentenceTranslation(panel, data, translateBtn);
    });
  }
  const parseBtn = panel.querySelector('[data-parse]');
  if (parseBtn) {
    parseBtn.addEventListener('click', () => requestSentenceParse(panel, data, parseBtn));
  }

  document.body.appendChild(panel);
  if (showDictionaryResult || autoTranslate) mountLookup(panel, rect, options.anchorElement, removeMeaningPanel);
  else positionMeaningPanel(panel, rect);
  updatePanelPhonetic(panel, data?.phonetic || '');
  if (skipMeaning) {
    const meaningEl = panel.querySelector('[data-meaning]');
    if (meaningEl) {
      meaningEl.textContent = meaningPlaceholder;
      meaningEl.classList.add('is-muted');
    }
  } else {
    requestMeaning(panel, data);
  }
  if (autoTranslate && !hideTranslation) translateSelection(panel, data.sentence);
  if (showDictionaryResult) {
    panel._dictionaryReady = requestEcdictMeaning(panel, data);
    safeSendMessage({ type: 'club-history', payload: { word: data.word, sentence: data.sentence, title: document.title } },
      (res, err) => {
        if (err || !res?.success) showToast('查词历史同步失败');
        else if (res.recorded && panel.isConnected) pageLookups.recorded(panel, data);
      });
  }
  if (autoParse && !shouldHideParse) {
    requestSentenceParse(panel, data, parseBtn);
  }
  return panel;
}

async function requestMeaning(panel, data, precise = false) {
  const resultEl = panel.querySelector('[data-meaning]');
  const button = panel.querySelector('[data-precise]');
  const notice = panel.querySelector('[data-notice]');
  const requestId = ++meaningRequestId;
  if (button) button.disabled = true;
  notice.textContent = precise ? '正在深入判断…' : '';
  try {
    // The first lookup is immediate. Only the optional comparison needs the candidate senses.
    if (precise) {
      await panel._dictionaryReady;
      if (!panel.isConnected || requestId !== meaningRequestId) return;
    }
    const response = await safeSendMessageAsync({
      type: 'club-context',
      payload: { word: data.word, sentence: data.sentence, targetStart: data.targetStart,
        expression: data.expression, precise, dictionary: panel._ecdictEntry?.translation || '' }
    });
    if (!panel.isConnected || requestId !== meaningRequestId) return;
    if (!response?.success) {
      if (response?.setup) {
        const actions = panel.querySelector('[data-setup]');
        if (actions) {
          actions.replaceChildren();
          addSetupActions(actions, response.setup);
        }
      }
      throw new Error(response?.message || '句中义查询失败');
    }
    panel.querySelector('[data-setup]')?.replaceChildren();
    const result = response.result;
    const [meaning, evidence] = normalizeMeaningDisplay(result?.context_meaning).split(/\s*\n依据[：:]\s*/, 2);
    resultEl.textContent = meaning || '暂未判断出句中义';
    resultEl.classList.remove('is-error', 'is-muted');
    notice.textContent = evidence ? '判断依据 · ' + evidence
      : result.needs_review || result.confidence === 'low' ? '句中义仅供参考，可深入判断。' : '';
    const translated = panel.querySelector('[data-translation]');
    if (result.sentence_translation && translated) {
      translated.replaceChildren(...translationParts(result).map(part => {
        if (!part.highlight) return document.createTextNode(part.text);
        const mark = document.createElement('mark');
        mark.textContent = part.text;
        return mark;
      }));
      translated.classList.remove('is-error', 'is-muted');
    }
  } catch (error) {
    if (precise) notice.textContent = error.message;
    else setPanelError(resultEl, error.message);
  } finally {
    if (button) button.disabled = false;
  }
}

function normalizeMeaningDisplay(raw) {
  const text = String(raw || '').trim();
  if (!text) return text;
  return text.replace(/^释义\s*[:：]?\s*/i, '');
}

function normalizePhoneticDisplay(raw) {
  const text = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (
    (text.startsWith('/') && text.endsWith('/')) ||
    (text.startsWith('[') && text.endsWith(']'))
  ) {
    return text;
  }
  return `/${text}/`;
}

function updatePanelPhonetic(panel, rawPhonetic) {
  const phoneticEl = panel?.querySelector?.('[data-phonetic]');
  if (!phoneticEl) return;
  const display = normalizePhoneticDisplay(rawPhonetic);
  if (!display) {
    phoneticEl.textContent = '';
    phoneticEl.classList.add('is-empty');
    return;
  }
  phoneticEl.textContent = display;
  phoneticEl.classList.remove('is-empty');
}

async function requestEcdictMeaning(panel, data, full = false) {
  const resultEl = panel.querySelector('[data-dictionary]');
  if (!resultEl) return;
  const button = panel.querySelector('[data-full]');
  const requestId = ++dictRequestId;
  if (button) button.disabled = true;
  try {
    const res = await safeSendMessageAsync({ type: 'club-lookup', payload: { word: data.word, full } });
    if (!panel.isConnected || requestId !== dictRequestId) return;
    if (!res.success || !res.entry) throw new Error(res.message || '词典暂无释义');
    const entry = res.entry;
    panel._ecdictEntry = entry;
    if (full) panel._fullEntry = entry;
    updatePanelPhonetic(panel, entry.phonetic || '');
    const tags = [
      res.offline && '离线词典', entry.vocabulary_key && entry.vocabulary_key !== data.word && '学习词 ' + entry.vocabulary_key,
      entry.coca_rank && 'COCA ' + entry.coca_rank, entry.exam_level || entry.tag, entry.is_target_word && '目标词'
    ].filter(Boolean);
    renderDictionary(panel, entry, tags, full);
    resultEl.classList.remove('is-error', 'is-muted');
  } catch (error) {
    if (!panel.isConnected || requestId !== dictRequestId) return;
    if (full) showToast(error.message);
    else {
      setPanelError(resultEl, error.message);
      setPanelError(panel.querySelector('[data-brief]'), error.message);
    }
  } finally {
    if (button) button.disabled = false;
  }
}

async function translateSelection(panel, sentence, refresh = false) {
  const result = panel.querySelector('[data-translation]');
  const button = panel.querySelector('[data-translate]');
  panel._translation?.abort();
  panel._translation = new AbortController();
  const { signal } = panel._translation;
  button.disabled = true;
  result.classList.remove('is-error');
  result.textContent = '正在翻译…';
  try {
    const value = await reading.translate(sentence, signal, refresh);
    if (signal.aborted || !panel.isConnected) return;
    result.textContent = value;
    button.textContent = '重新翻译';
  } catch (error) {
    if (signal.aborted || !panel.isConnected) return;
    setPanelError(result, normalizeExtensionError(error));
    if (error.setup) addSetupActions(result, error.setup);
    button.textContent = '重试';
  } finally {
    if (!signal.aborted) button.disabled = false;
  }
}

function requestSentenceTranslation(panel, data, triggerBtn) {
  const resultEl = panel.querySelector('[data-translation]');
  if (!resultEl) return;
  if (triggerBtn && triggerBtn.disabled) return;
  setButtonLoading(triggerBtn, true, '翻译中...');
  resultEl.textContent = '正在翻译整句...';
  resultEl.classList.remove('is-error', 'is-muted');

  const requestId = ++translationRequestId;
  const meaning = getPanelMeaning(panel);
  safeSendMessage(
    {
      type: 'deepseek-translate-sentence',
      payload: { sentence: data.sentence, word: data.word, meaning }
    },
    (res, err) => {
      if (requestId !== translationRequestId) return;
      if (err) {
        setPanelError(resultEl, normalizeExtensionError(err));
        setButtonLoading(triggerBtn, false);
        return;
      }
      if (res?.success) {
        resultEl.textContent = res.message;
        resultEl.classList.remove('is-error');
      } else {
        setPanelError(resultEl, res?.message || '查询失败');
      }
      setButtonLoading(triggerBtn, false);
    }
  );
}

function requestSentenceParse(panel, data, triggerBtn) {
  const resultEl = panel.querySelector('[data-parse-result]');
  if (!resultEl) return;
  if (triggerBtn && triggerBtn.disabled) return;
  if (!data.parseAllowed || !isSentenceFragmentSelection(data.sentence)) {
    showToast('请选中要解析的句子');
    return;
  }
  setButtonLoading(triggerBtn, true, '解析中...');
  resultEl.textContent = '正在解析句子...';
  resultEl.classList.remove('is-error', 'is-muted');

  const requestId = ++parseRequestId;
  safeSendMessage(
    {
      type: 'deepseek-parse-sentence',
      payload: { sentence: data.sentence, word: data.word }
    },
    (res, err) => {
      if (requestId !== parseRequestId) return;
      if (err) {
        setPanelError(resultEl, normalizeExtensionError(err));
        setButtonLoading(triggerBtn, false);
        return;
      }
      if (res?.success) {
        const parsed = normalizeParseResult(res.message);
        if (parsed) {
          renderParseResult(resultEl, parsed);
          resultEl.classList.remove('is-error', 'is-muted');
        } else {
          resultEl.textContent =
            typeof res.message === 'string' ? res.message : '解析结果解析失败';
          resultEl.classList.remove('is-error');
        }
      } else {
        setPanelError(resultEl, res?.message || '查询失败');
      }
      setButtonLoading(triggerBtn, false);
    }
  );
}

function setPanelError(el, message) {
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-error');
}

function removeMeaningPanel() {
  const panel = document.getElementById(MEANING_PANEL_ID);
  if (!panel) return;
  panel._dispose?.();
  panel.remove();
}

function getSelectionRect(selection) {
  if (!selection || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const rects = range.getClientRects();
  if (rects.length) return rects[0];
  const rect = range.getBoundingClientRect();
  if (rect && (rect.width || rect.height)) return rect;
  return null;
}

function positionMeaningPanel(panel, rect) {
  const margin = 8;
  if (!rect) {
    panel.style.top = `${margin}px`;
    panel.style.left = `${margin}px`;
    return;
  }

  const panelRect = panel.getBoundingClientRect();
  let left = rect.left;
  let top = rect.bottom + margin;

  if (left + panelRect.width > window.innerWidth - margin) {
    left = window.innerWidth - panelRect.width - margin;
  }
  if (left < margin) left = margin;

  if (top + panelRect.height > window.innerHeight - margin) {
    top = rect.top - panelRect.height - margin;
  }
  if (top < margin) top = margin;

  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

function getPanelMeaning(panel) {
  if (panel?.querySelector('[data-meaning].is-error')) return '';
  const raw = panel?.querySelector('[data-meaning]')?.textContent?.trim() || '';
  if (!raw) return '';
  if (raw.includes('正在查询') || raw.includes('查询失败')) return '';
  if (raw.includes('仅翻译整句')) return '';
  if (raw.includes('暂未判断出句中义')) return '';
  return raw;
}

function getPanelTranslation(panel) {
  if (panel?.querySelector('[data-translation].is-error')) return '';
  const raw = panel?.querySelector('[data-translation]')?.textContent?.trim() || '';
  if (!raw) return '';
  if (raw.includes('点击“翻译整句”')) return '';
  if (raw.includes('正在翻译')) return '';
  if (raw.includes('查询失败')) return '';
  return raw;
}

function sendMeaningToAnki(data, triggerBtn) {
  if (triggerBtn?.disabled) return;
  const word = data.word?.trim();
  const sentence = data.sentence?.trim();
  if (!word || !sentence) return showToast('单词或句子不能为空');
  const panel = triggerBtn.closest('#' + MEANING_PANEL_ID);
  sendAnkiRequest(panel, triggerBtn, 'append-example', {
    word, sentence, meaning: getPanelMeaning(panel), translation: getPanelTranslation(panel),
    skipTranslation: Boolean(data.skipTranslation), skipMeaning: Boolean(data.skipMeaning),
    sourceUrl: data.sourceUrl, sourceTitle: data.sourceTitle
  });
}

async function sendVocabToAnki(data, triggerBtn) {
  if (triggerBtn?.disabled) return;
  const rawWord = data.word?.trim();
  if (!rawWord) return showToast('单词不能为空');
  const panel = triggerBtn.closest('#' + MEANING_PANEL_ID);
  setButtonLoading(triggerBtn, true, '查询中…');
  const entry = panel?._fullEntry || await fetchEcdictEntry(rawWord);
  setButtonLoading(triggerBtn, false);
  if (!entry) return showToast('未找到词典释义');
  sendAnkiRequest(panel, triggerBtn, 'add-vocab-note', {
    word: entry.vocabulary_key || entry.word || rawWord, entry,
    sentence: data.sentence?.trim() || '', translation: getPanelTranslation(panel),
    meaning: data.skipMeaning ? '' : getPanelMeaning(panel), sourceUrl: data.sourceUrl
  });
}

async function sendAnkiRequest(panel, button, type, payload) {
  const picker = panel?.querySelector('[data-anki-target]');
  const main = type === 'append-example';
  // A fast retry can cross from the popover into the details dialog.
  // Remove both previous messages before reporting the next result.
  const feedback = panel?.querySelector('[data-feedback]');
  if (feedback) feedback.textContent = '';
  document.getElementById(TOAST_ID)?.classList.remove('active');
  if (picker) {
    picker.hidden = true;
    picker.replaceChildren();
  }
  setButtonLoading(button, true, '发送中…');
  try {
    const result = await safeSendMessageAsync({ type, payload });
    if (!result?.success) return showToast(result?.message || '发送失败');
    if (result.choices) {
      if (!picker?.isConnected) return showToast('找到多条笔记，未修改。请重新查词并选择笔记。');
      const title = document.createElement('div');
      title.textContent = `${main ? '主卡' : '生词本'}找到多条同词笔记，请选择一条追加例句`;
      picker.append(title);
      for (const id of [...result.choices, null]) {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.textContent = id === null ? '取消' : '笔记 #' + id;
        choice.addEventListener('click', event => {
          if (!event.isTrusted || !picker.contains(choice)) return;
          picker.hidden = true;
          picker.replaceChildren();
          if (id === null) button.focus();
          else sendAnkiRequest(panel, button, type, { ...payload, selectedId: id });
        });
        picker.append(choice);
      }
      picker.hidden = false;
      picker.querySelector('button').focus();
      return;
    }
    if (main && panel?.isConnected) removeMeaningPanel();
    showToast(result.message);
  } catch (error) {
    showToast(normalizeExtensionError(error));
  } finally {
    setButtonLoading(button, false);
  }
}

function fetchEcdictEntry(word) {
  return new Promise((resolve) => {
    safeSendMessage(
      { type: 'club-lookup', payload: { word, full: true } },
      (res, err) => {
        if (err) {
          resolve(null);
          return;
        }
        if (res?.success && res.entry) {
          resolve(res.entry);
        } else {
          resolve(null);
        }
      }
    );
  });
}

function normalizeParseResult(message) {
  const parsed = typeof message === 'string' ? parseJsonFromText(message) : message;
  if (!parsed || typeof parsed !== 'object') return null;
  const segments = Array.isArray(parsed.segments) ? parsed.segments : [];
  const notes = Array.isArray(parsed.notes) ? parsed.notes : [];
  const translation = String(
    parsed.translation || parsed.cn || parsed.chinese || parsed.zh || ''
  ).trim();
  const raw = typeof message === 'string' ? message : '';
  return { segments, notes, translation, raw };
}

function parseJsonFromText(text) {
  if (!text) return null;
  const match = String(text).match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch (err) {
    return null;
  }
}

function renderParseResult(resultEl, parsed) {
  const segments = Array.isArray(parsed.segments) ? parsed.segments : [];
  const notes = Array.isArray(parsed.notes) ? parsed.notes : [];
  const translation = String(parsed.translation || '').trim();

  const sentenceHtml = segments
    .map((seg) => {
      const text = String(seg?.text ?? '');
      const role = String(seg?.role ?? '');
      const roleClass = roleToClass(role);
      return `<span class="parse-token ${roleClass}">${escapeHtml(text)}</span>`;
    })
    .join('');

  const notesHtml = notes
    .map((note) => `<li>${escapeHtml(String(note || '').trim())}</li>`)
    .filter((item) => item !== '<li></li>')
    .join('');

  const translationHtml = translation
    ? `
      <div class="parse-translation">
        <div class="parse-label">中文释义</div>
        <div class="parse-text">${escapeHtml(translation)}</div>
      </div>
    `
    : '';

  const fallbackText =
    !sentenceHtml && parsed.raw && !String(parsed.raw).trim().startsWith('{')
      ? escapeHtml(String(parsed.raw))
      : '';

  resultEl.innerHTML = `
    <div class="parse-block">
      <div class="parse-sentence">${sentenceHtml || fallbackText}</div>
      ${notesHtml ? `<ul class="parse-notes">${notesHtml}</ul>` : ''}
      ${translationHtml}
    </div>
  `;
}

function roleToClass(role) {
  const text = String(role || '').trim();
  if (text.includes('主语')) return 'parse-role-subject';
  if (text.includes('谓语')) return 'parse-role-verb';
  if (text.includes('宾语')) return 'parse-role-object';
  if (text.includes('补语')) return 'parse-role-complement';
  if (text.includes('定语')) return 'parse-role-attrib';
  if (text.includes('状语')) return 'parse-role-adverbial';
  if (text.includes('从句')) return 'parse-role-clause';
  if (text.includes('连词')) return 'parse-role-conj';
  return 'parse-role-other';
}

function setButtonLoading(button, loading, text) {
  if (!button) return;
  if (!button.dataset.originalText) {
    button.dataset.originalText = (button.textContent || '').trim();
  }
  if (!button.dataset.originalHtml) {
    button.dataset.originalHtml = button.innerHTML;
  }
  if (loading) {
    button.disabled = true;
    button.textContent = text || '处理中...';
    return;
  }
  button.disabled = false;
  if (button.dataset.originalHtml) {
    button.innerHTML = button.dataset.originalHtml;
  } else {
    button.textContent = button.dataset.originalText;
  }
}

function safeSendMessage(message, callback) {
  let runtime = null;
  try {
    runtime = chrome.runtime;
  } catch (err) {
    callback?.(null, err);
    return;
  }
  if (!runtime?.id) {
    callback?.(null, new Error('扩展上下文已失效，请刷新页面'));
    return;
  }
  try {
    runtime.sendMessage(message, (res) => {
      const lastError = runtime.lastError;
      if (lastError) {
        callback?.(res, new Error(lastError.message || '扩展通信失败'));
        return;
      }
      callback?.(res, null);
    });
  } catch (err) {
    callback?.(null, err);
  }
}

function normalizeExtensionError(err) {
  let raw = '';
  if (typeof err === 'string') {
    raw = err;
  } else if (err?.message) {
    raw = String(err.message || '');
  } else if (err && typeof err === 'object') {
    try {
      raw = JSON.stringify(err);
    } catch (_) {
      raw = String(err);
    }
  } else {
    raw = String(err || '');
  }
  if (raw.toLowerCase().includes('extension context invalidated')) {
    return '扩展已更新，请刷新页面';
  }
  return raw || '无法连接扩展后台';
}

function showToast(message) {
  const feedback = document.querySelector('#deepseek-meaning-panel:modal [data-feedback]');
  if (feedback) {
    document.getElementById(TOAST_ID)?.classList.remove('active');
    feedback.textContent = message;
    clearTimeout(feedback._timer);
    feedback._timer = setTimeout(() => { feedback.textContent = ''; }, 3000);
    return;
  }
  let toast = document.getElementById(TOAST_ID);
  if (!toast) {
    toast = document.createElement('div');
    toast.id = TOAST_ID;
    toast.className = 'anki-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('active');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('active'), 2400);
}

function safeSendMessageAsync(message) {
  return new Promise((resolve, reject) => {
    safeSendMessage(message, (res, err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(res);
    });
  });
}

function isLikelyHtmlResponse(contentType, rawText) {
  const ct = String(contentType || '').toLowerCase();
  const head = String(rawText || '')
    .slice(0, 2000)
    .toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  return (
    head.includes('<!doctype html') ||
    head.includes('<html') ||
    head.includes('consent.youtube.com') ||
    head.includes('consent.googleusercontent.com') ||
    head.includes('www.youtube.com/error') ||
    head.includes('servicelogin') ||
    head.includes('our systems have detected unusual traffic') ||
    head.includes('pardon the interruption') ||
    head.includes('google.com/sorry') ||
    head.includes('/sorry/index') ||
    head.includes('/sorry/') ||
    head.includes('captcha') ||
    head.includes('sign in')
  );
}

function classifyHtmlReason(contentType, rawText) {
  if (!isLikelyHtmlResponse(contentType, rawText)) return '';
  const text = String(rawText || '').toLowerCase();
  if (
    text.includes('consent.youtube.com') ||
    text.includes('before you continue') ||
    text.includes('consent.google.com') ||
    text.includes('consent.googleusercontent.com')
  ) {
    return 'CONSENT_REQUIRED';
  }
  if (
    text.includes('/sorry/') ||
    text.includes('google.com/sorry') ||
    text.includes('/sorry/index') ||
    text.includes('captcha') ||
    text.includes('unusual traffic') ||
    text.includes('recaptcha') ||
    text.includes('our systems have detected unusual traffic') ||
    text.includes('pardon the interruption')
  ) {
    return 'CAPTCHA_DETECTED';
  }
  if (
    text.includes('sign in') ||
    text.includes('accounts.google.com') ||
    text.includes('servicelogin')
  ) {
    return 'LOGIN_REQUIRED';
  }
  if (text.includes('www.youtube.com/error') || text.includes('youtube.com/error')) {
    return 'UNKNOWN_HTML';
  }
  return 'UNKNOWN_HTML';
}

function getTimedtextUrlSummary(rawUrl) {
  try {
    const url = new URL(String(rawUrl || ''), location.origin);
    if (!url.pathname.includes('/api/timedtext')) return null;
    const pick = (name) => String(url.searchParams.get(name) || '');
    const expireRaw = pick('expire');
    const expireSec = expireRaw ? Number(expireRaw) : NaN;
    const nowSec = Date.now() / 1000;
    return {
      v: pick('v'),
      lang: pick('lang'),
      tlang: pick('tlang'),
      fmt: pick('fmt'),
      c: pick('c'),
      hasExpire: Boolean(expireRaw),
      expireAtSec: Number.isFinite(expireSec) ? expireSec : 0,
      isExpired: Number.isFinite(expireSec) ? expireSec <= nowSec : false,
      isNearExpiry: Number.isFinite(expireSec) ? expireSec - nowSec <= 45 : false,
      hasSignature: Boolean(pick('signature') || pick('sig') || pick('lsig')),
      hasPot: Boolean(pick('pot')),
      hasSparams: Boolean(pick('sparams'))
    };
  } catch (_) {
    return null;
  }
}

function getTimedtextExpireState(rawUrl) {
  const summary = getTimedtextUrlSummary(rawUrl);
  if (!summary) {
    return {
      hasExpire: false,
      isExpired: false,
      isNearExpiry: false,
      expireAtSec: 0
    };
  }
  return {
    hasExpire: Boolean(summary.hasExpire),
    isExpired: Boolean(summary.isExpired),
    isNearExpiry: Boolean(summary.isNearExpiry),
    expireAtSec: Number(summary.expireAtSec || 0)
  };
}

function shouldTryPageFetch(rawUrl) {
  try {
    const url = new URL(String(rawUrl || ''), location.origin);
    const targetHost = String(url.hostname || '').toLowerCase();
    const currentHost = String(location.hostname || '').toLowerCase();
    if (!targetHost || !currentHost) return false;
    if (targetHost !== currentHost) return false;
    return (
      targetHost === 'youtube.com' ||
      targetHost.endsWith('.youtube.com') ||
      targetHost === 'youtube-nocookie.com' ||
      targetHost.endsWith('.youtube-nocookie.com')
    );
  } catch (_) {
    return false;
  }
}

async function fetchTextViaPage(url, options = {}) {
  const allowHtml = options?.allowHtml === true;
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8'
    }
  });
  const raw = await res.text();
  const contentType = String(res.headers.get('content-type') || '');
  console.log('[yt-cc] fetch', {
    source: 'page',
    url,
    status: Number(res.status || 0),
    ct: contentType,
    head: raw.slice(0, 200)
  });
  if (!res.ok) {
    throw new Error(`页面请求失败（${Number(res.status || 0)}）`);
  }
  if (!allowHtml && isLikelyHtmlResponse(contentType, raw)) {
    throw new Error('页面请求拿到的是 HTML 页面（同意页/登录页/验证码页）');
  }
  return raw;
}

async function fetchTextViaBackground(url, options = {}) {
  const allowHtml = options?.allowHtml === true;
  const timedtextSummary = getTimedtextUrlSummary(url);
  if (timedtextSummary) {
    console.log('[yt-cc] timedtext params', timedtextSummary);
  }

  let pageError = null;
  if (shouldTryPageFetch(url)) {
    try {
      return await fetchTextViaPage(url, { allowHtml });
    } catch (err) {
      pageError = err;
      console.warn('[yt-cc] page fetch failed', {
        url,
        message: String(err?.message || err || 'unknown')
      });
    }
  }

  const response = await safeSendMessageAsync({
    type: 'yt-fetch-text',
    payload: { url }
  });
  if (!response?.success) {
    throw new Error(String(response?.message || '后台请求失败'));
  }
  const raw = String(response.text || '');
  console.log('[yt-cc] fetch', {
    source: String(response.source || 'background'),
    url,
    status: Number(response.status || 0),
    ct: String(response.contentType || ''),
    head: raw.slice(0, 200)
  });
  if (!response.ok) {
    throw new Error(`字幕加载失败（${Number(response.status || 0)}）`);
  }
  if (!allowHtml && isLikelyHtmlResponse(response.contentType, raw)) {
    if (pageError) {
      throw new Error(
        `拿到的是 HTML 页面（同意页/登录页/验证码页），不是字幕数据；同源请求失败：${normalizeExtensionError(pageError)}`
      );
    }
    throw new Error('拿到的是 HTML 页面（同意页/登录页/验证码页），不是字幕数据');
  }
  return raw;
}

function initRealtimeSubtitleTranslator() {
  if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname)) return;
  captionLayout = createCaptionLayout();
  chineseCaptions = createChineseCaptions(getFlagBool(YT_RT_FLAG_RIGHT_PANEL_SHOW_TRANSLATION_KEY, true));
  bindRealtimeLayoutEvents();
  window.addEventListener('yt-navigate-finish', maybeSetupRealtimeSubtitleObserver);
  setInterval(maybeSetupRealtimeSubtitleObserver, 1000);
  maybeSetupRealtimeSubtitleObserver();
}

function scheduleRealtimePanelLayoutSync(delayMs = 0) {
  clearTimeout(ytRtLayoutSyncTimer);
  if (ytRtLayoutSyncRaf) {
    cancelAnimationFrame(ytRtLayoutSyncRaf);
    ytRtLayoutSyncRaf = 0;
  }
  ytRtLayoutSyncTimer = window.setTimeout(() => {
    ytRtLayoutSyncTimer = 0;
    if (!isYouTubeRuntimePage()) return;
    syncRealtimePanelLayout();
    ytRtLayoutSyncRaf = requestAnimationFrame(() => {
      ytRtLayoutSyncRaf = 0;
      if (!isYouTubeRuntimePage()) return;
      syncRealtimePanelLayout();
    });
  }, Math.max(0, Number(delayMs) || 0));
}

function triggerYouTubeLayoutReflow() {
  const watchFlexy = document.querySelector('ytd-watch-flexy');
  try {
    watchFlexy?.dispatchEvent?.(new Event('iron-resize', { bubbles: true, composed: true }));
  } catch (_) {}
  try {
    window.dispatchEvent(new Event('resize'));
  } catch (_) {}
}

function forceRealtimePanelDockedLayout() {
  triggerYouTubeLayoutReflow();
  syncRealtimePanelLayout();
  scheduleRealtimePanelLayoutSyncBurst([0, 80, 180, 320, 520, 900]);
  window.setTimeout(() => triggerYouTubeLayoutReflow(), 120);
  window.setTimeout(() => triggerYouTubeLayoutReflow(), 420);
}

function setRealtimeDock(watch, target) {
  // The layout observer also watches the class attribute. Only write changes.
  if (!watch) return;
  watch.classList.toggle(YT_RT_WATCH_ACTIVE_CLASS, !!target);
  for (const name of [YT_RT_TARGET_FULL_CLASS, YT_RT_TARGET_PLAYER_FULL_CLASS,
    YT_RT_TARGET_PLAYER_CONTAINER_CLASS, YT_RT_TARGET_SECONDARY_CLASS]) {
    watch.classList.toggle(name, name === target);
  }
}

function scheduleRealtimePanelLayoutSyncBurst(delays = [0, 120, 320, 720]) {
  for (const timer of ytRtLayoutBurstTimers) {
    clearTimeout(timer);
  }
  ytRtLayoutBurstTimers = [];
  for (const delay of delays) {
    const timer = window.setTimeout(() => {
      scheduleRealtimePanelLayoutSync(0);
    }, Math.max(0, Number(delay) || 0));
    ytRtLayoutBurstTimers.push(timer);
  }
}

function bindRealtimeLayoutEvents() {
  if (ytRtLayoutEventsBound) return;
  ytRtLayoutEventsBound = true;
  const onViewportChange = () => scheduleRealtimePanelLayoutSyncBurst();
  window.addEventListener('fullscreenchange', onViewportChange);
  window.addEventListener('webkitfullscreenchange', onViewportChange);
  window.addEventListener('resize', () => scheduleRealtimePanelLayoutSync(80));
  window.addEventListener('yt-navigate-finish', () => scheduleRealtimePanelLayoutSync(120), true);
  document.addEventListener(
    'click',
    (event) => {
      const triggerButton = event?.target?.closest?.('.ytp-fullscreen-button, .ytp-size-button');
      if (!triggerButton) return;
      scheduleRealtimePanelLayoutSyncBurst();
    },
    true
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!event || event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const key = String(event.key || '').toLowerCase();
      if (key !== 'f' && key !== 't') return;
      scheduleRealtimePanelLayoutSyncBurst([60, 180, 420, 900]);
    },
    true
  );
}

function ensureWatchFlexyLayoutObserver() {
  const watchFlexy = document.querySelector('ytd-watch-flexy');
  if (ytRtWatchLayoutObservedEl === watchFlexy && ytRtWatchLayoutObserver) {
    return;
  }
  if (ytRtWatchLayoutObserver) {
    ytRtWatchLayoutObserver.disconnect();
    ytRtWatchLayoutObserver = null;
  }
  ytRtWatchLayoutObservedEl = watchFlexy || null;
  if (!watchFlexy) return;
  ytRtWatchLayoutObserver = new MutationObserver(() => {
    scheduleRealtimePanelLayoutSyncBurst([0, 100, 260, 520]);
  });
  ytRtWatchLayoutObserver.observe(watchFlexy, {
    attributes: true,
    attributeFilter: [
      'class',
      'theater',
      'theater-requested_',
      'full-bleed-player',
      'fullscreen',
      'is-fullscreen_'
    ]
  });
}

function hasWatchFlexyMode(watchFlexy, token) {
  if (!watchFlexy || !token) return false;
  return Boolean(watchFlexy.hasAttribute?.(token) || watchFlexy.classList?.contains?.(token));
}

function isYouTubeFullBleedMode(watchFlexy) {
  return Boolean(
    hasWatchFlexyMode(watchFlexy, 'full-bleed-player') ||
      hasWatchFlexyMode(watchFlexy, 'theater') ||
      hasWatchFlexyMode(watchFlexy, 'theater-requested_')
  );
}

function isYouTubeFullscreenMode(watchFlexy) {
  const moviePlayer = document.getElementById('movie_player');
  const html5Player =
    moviePlayer?.querySelector?.('.html5-video-player') || document.querySelector('.html5-video-player');
  return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      hasWatchFlexyMode(watchFlexy, 'fullscreen') ||
      hasWatchFlexyMode(watchFlexy, 'is-fullscreen_') ||
      moviePlayer?.classList?.contains?.('ytp-fullscreen') ||
      html5Player?.classList?.contains?.('ytp-fullscreen') ||
      document.documentElement?.classList?.contains?.('ytp-fullscreen')
  );
}

function maybeSetupRealtimeSubtitleObserver() {
  if (!isYouTubeRuntimePage()) {
    if (ytRtObserver || ytRtRouteKey) teardownRealtimeSubtitleObserver();
    return;
  }
  ensureRealtimeSubtitleUi();
  ensureWatchFlexyLayoutObserver();
  syncRealtimePanelLayout();

  const routeKey = getCurrentYouTubeVideoKey();
  if (routeKey !== ytRtRouteKey) {
    ytRtRouteKey = routeKey;
    setCaptionMode('');
    liveArchive.length = 0;
    ytRtLastCaption = '';
    ytRtActiveItemId = '';
    ytRtActiveIndex = -1;
    ytRtItems = [];
    ytRtStatusText = '加载字幕中...';
    ytRtTranscriptLoadedVideoKey = '';
    ytRtTranscriptLoadingVideoKey = '';
    ytRtHasFullTimeline = false;
    ytRtRequestedVideoKey = '';
    ytCaptionLastTrack = null;
    ytRtLoadingPromise = null;
    ytRtLastPlaybackSeconds = -1;
    ytRtLastVideoPausedState = null;
    ytRtHtmlRetryAtByVideo.clear();
    ytRtSubtitleBlockedUntilByVideo.clear();
    ytRtNextFullTranscriptTryAtByVideo.clear();
    ytRtPlayerResponseCache.clear();
    ytRtCaptionTrackCache.clear();
    resetTranslations();
    initYouTubeCaptionBridge();
    renderRealtimeSubtitleList();
    renderRealtimeSubtitleOverlay(null);
  }

  if (!ytRtObserver) {
    ytRtObserver = new MutationObserver(records => {
      if (ytRtHasFullTimeline || !ytRtEnabled) return;
      if (records.some(change => {
        const target = change.target.nodeType === Node.ELEMENT_NODE ? change.target : change.target.parentElement;
        return target?.closest?.('.ytp-caption-window-container, .caption-window, .ytp-caption-segment, .ytp-subtitles-button');
      })) {
        scheduleRealtimeSubtitleCapture();
      }
    });
    ytRtObserver.observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-pressed']
    });
  }
  startRealtimePlaybackSync();
  if (!ytRtHasFullTimeline) scheduleRealtimeSubtitleCapture();
  else if (ytRtItems.length && !document.querySelector('#' + YT_RT_PANEL_ID + ' [data-yt-rt-item-id]')) renderRealtimeSubtitleList();
}

function syncRealtimePanelLayout() {
  const panel = document.getElementById(YT_RT_PANEL_ID);
  const watchFlexy = document.querySelector('ytd-watch-flexy');
  if (!panel) {
    setRealtimeDock(watchFlexy, null);
    return;
  }
  syncRealtimeToggleLayout();
  if (panel.classList.contains('is-hidden')) {
    setRealtimeDock(watchFlexy, null);
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
    syncNativeCaptionVisibility();
    syncRealtimeOverlayLayout();
    return;
  }
  const fullBleedContainer = document.getElementById('full-bleed-container');
  const playerFullBleedContainer = document.getElementById('player-full-bleed-container');
  const secondaryContainer = document.getElementById('secondary');
  const playerContainer =
    document.getElementById('player-container-outer') ||
    document.getElementById('player-container-inner') ||
    document.getElementById('player');
  const isVisibleContainer = (el) => {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const isFullscreenMode = isYouTubeFullscreenMode(watchFlexy);
  const isFullBleedMode = isYouTubeFullBleedMode(watchFlexy);
  const fullscreen = document.fullscreenElement || document.webkitFullscreenElement;
  // Some players fullscreen only #movie_player. Its siblings are then invisible.
  const insidePlayer = fullscreen && !fullscreen.contains(fullBleedContainer);
  panel.classList.toggle('is-fullscreen', isFullscreenMode);
  panel.classList.toggle('is-over-player', Boolean(insidePlayer));
  let targetContainer = null;
  if (insidePlayer) {
    targetContainer = fullscreen;
  } else if (isFullscreenMode && fullBleedContainer) {
    targetContainer = fullBleedContainer;
  } else if (isFullBleedMode && isVisibleContainer(fullBleedContainer)) {
    targetContainer = fullBleedContainer;
  } else if (!isFullscreenMode && isVisibleContainer(secondaryContainer)) {
    targetContainer = secondaryContainer;
  } else if (isVisibleContainer(fullBleedContainer)) {
    targetContainer = fullBleedContainer;
  } else if (isVisibleContainer(playerFullBleedContainer)) {
    targetContainer = playerFullBleedContainer;
  } else if (isVisibleContainer(playerContainer)) {
    targetContainer = playerContainer;
  }

  if (targetContainer) {
    const shouldInsertFirstInSecondary = targetContainer === secondaryContainer;
    if (shouldInsertFirstInSecondary) {
      const height = document.getElementById('movie_player')?.clientHeight || getCurrentVideoElement()?.clientHeight;
      const measure = height ? height + 'px' : '58vh';
      if (panel.style.getPropertyValue('--yt-rt-player-height') !== measure) {
        panel.style.setProperty('--yt-rt-player-height', measure);
      }
    }
    if (panel.parentElement !== targetContainer) {
      if (shouldInsertFirstInSecondary && targetContainer.firstElementChild) {
        targetContainer.insertBefore(panel, targetContainer.firstElementChild);
      } else {
        targetContainer.appendChild(panel);
      }
    } else if (shouldInsertFirstInSecondary && targetContainer.firstElementChild !== panel) {
      targetContainer.insertBefore(panel, targetContainer.firstElementChild);
    }
    setRealtimeDock(watchFlexy, insidePlayer ? null
      : targetContainer === secondaryContainer ? YT_RT_TARGET_SECONDARY_CLASS
      : targetContainer === fullBleedContainer ? YT_RT_TARGET_FULL_CLASS
      : targetContainer === playerFullBleedContainer ? YT_RT_TARGET_PLAYER_FULL_CLASS
      : YT_RT_TARGET_PLAYER_CONTAINER_CLASS);
  } else {
    setRealtimeDock(watchFlexy, null);
    if (panel.parentElement !== document.body) document.body.appendChild(panel);
  }
  syncNativeCaptionVisibility();
  syncRealtimeOverlayLayout();
}

function teardownRealtimeSubtitleObserver() {
  if (ytRtObserver) {
    ytRtObserver.disconnect();
    ytRtObserver = null;
  }
  if (ytRtWatchLayoutObserver) {
    ytRtWatchLayoutObserver.disconnect();
    ytRtWatchLayoutObserver = null;
  }
  ytRtWatchLayoutObservedEl = null;
  clearTimeout(ytRtDebounceTimer);
  ytRtDebounceTimer = 0;
  clearTimeout(ytRtLayoutSyncTimer);
  ytRtLayoutSyncTimer = 0;
  if (ytRtLayoutSyncRaf) {
    cancelAnimationFrame(ytRtLayoutSyncRaf);
    ytRtLayoutSyncRaf = 0;
  }
  for (const timer of ytRtLayoutBurstTimers) {
    clearTimeout(timer);
  }
  ytRtLayoutBurstTimers = [];
  clearInterval(ytRtPlaybackTimer);
  ytRtPlaybackTimer = 0;
  observedVideo?.removeEventListener('seeked', onPlaybackSeek);
  observedVideo = null;
  resetTranslations();
  subtitleDownload = null;
  captionLayout.reset();
  liveArchive.length = 0;
  ytRtRouteKey = '';
  ytRtActiveIndex = -1;
  ytRtItems = [];
  ytRtHasFullTimeline = false;
  ytRtRequestedVideoKey = '';
  for (const id of [YT_RT_PANEL_ID, YT_RT_OVERLAY_ID, YT_RT_CONTROLS_ID]) {
    document.getElementById(id)?.remove();
  }
  document
    .querySelector('ytd-watch-flexy')
    ?.classList?.remove(
      YT_RT_WATCH_ACTIVE_CLASS,
      YT_RT_TARGET_FULL_CLASS,
      YT_RT_TARGET_PLAYER_FULL_CLASS,
      YT_RT_TARGET_PLAYER_CONTAINER_CLASS,
      YT_RT_TARGET_SECONDARY_CLASS,
      YT_RT_HIDE_NATIVE_CAPTIONS_CLASS
    );
}

function syncNativeCaptionVisibility() {
  const watchFlexy = document.querySelector('ytd-watch-flexy');
  // The video overlay remains active even when the transcript is collapsed.
  const shouldHideNative = ytRtEnabled && ytRtActiveIndex >= 0 &&
    !!document.getElementById(YT_RT_OVERLAY_ID)?.classList.contains('is-active');
  watchFlexy?.classList?.toggle(YT_RT_HIDE_NATIVE_CAPTIONS_CLASS, shouldHideNative);
}

function isVisibleRealtimeOverlayContainer(el) {
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getRealtimeOverlayAnchorContainer() {
  const video = getCurrentVideoElement();
  const candidates = [
    video?.closest?.('.html5-video-container'),
    video?.parentElement,
    video?.closest?.('.html5-video-player'),
    document.querySelector('.html5-video-container'),
    document.querySelector('.html5-video-player'),
    document.getElementById('movie_player'),
    document.getElementById('player-full-bleed-container'),
    document.getElementById('full-bleed-container'),
    document.getElementById('player-container-outer'),
    document.getElementById('player')
  ];
  return candidates.find((candidate) => isVisibleRealtimeOverlayContainer(candidate)) || null;
}

function getRealtimeOverlayPos() {
  if (ytRtOverlayPos) return ytRtOverlayPos;
  try {
    const raw = localStorage.getItem(YT_RT_OVERLAY_POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const x = Number(parsed?.xPct);
      const y = Number(parsed?.yPct);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        ytRtOverlayPos = {
          xPct: Math.min(95, Math.max(5, x)),
          yPct: Math.min(95, Math.max(5, y))
        };
        return ytRtOverlayPos;
      }
    }
  } catch (_) {}
  ytRtOverlayPos = { xPct: 50, yPct: 84 };
  return ytRtOverlayPos;
}

function setRealtimeOverlayPos(nextPos, persist = true) {
  const x = Number(nextPos?.xPct);
  const y = Number(nextPos?.yPct);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  ytRtOverlayPos = {
    xPct: Math.min(95, Math.max(5, x)),
    yPct: Math.min(95, Math.max(5, y))
  };
  if (persist) {
    try {
      localStorage.setItem(YT_RT_OVERLAY_POS_KEY, JSON.stringify(ytRtOverlayPos));
    } catch (_) {}
  }
}

// In player-only fullscreen the transcript covers the right of the picture.
// Use the same visible area for measuring and saving drag positions.
function realtimePanelOverlap() {
  const panel = document.getElementById(YT_RT_PANEL_ID);
  return panel?.classList.contains('is-over-player') ? panel.offsetWidth : 0;
}

function applyRealtimeOverlayPos() {
  const overlay = document.getElementById(YT_RT_OVERLAY_ID);
  if (!overlay || overlay.classList.contains('is-below') || overlay.classList.contains('is-list-only')) return;
  const pos = getRealtimeOverlayPos();
  const parent = overlay.offsetParent;
  if (!parent) return;
  const clamp = (percent, size, full, start = 0, end = 0) => {
    if (!size || !full) return percent;
    const margin = size / 2 + 6;
    if (margin * 2 + end + start > full) return 50;
    return Math.min(100 - (margin + end) * 100 / full, Math.max((margin + start) * 100 / full, percent));
  };
  const controls = controlsHeight(overlay.closest('#movie_player'), parent.clientWidth);
  const overlap = realtimePanelOverlap();
  const width = parent.clientWidth - overlap;
  if (width <= 0) return;
  const maxWidth = overlap ? Math.floor(width * 0.94) + 'px' : '';
  if (overlay.style.maxWidth !== maxWidth) overlay.style.maxWidth = maxWidth;
  overlay.style.left = `${clamp(pos.xPct, overlay.offsetWidth, width) * width / parent.clientWidth}%`;
  overlay.style.top = `${clamp(pos.yPct, overlay.offsetHeight, parent.clientHeight, 24, controls)}%`;
}

function syncRealtimeOverlayLayout() {
  const overlay = document.getElementById(YT_RT_OVERLAY_ID);
  if (!overlay) return;
  if (captionLayout.place(overlay, getCurrentVideoElement(), {
    ready: ytRtEnabled && ytRtItems.length > 0,
    sidebar: ytRtEnabled && !ytRtPanelCollapsed,
    fullscreen: isYouTubeFullscreenMode(document.querySelector('ytd-watch-flexy'))
  })) return;
  const container = getRealtimeOverlayAnchorContainer();
  if (container && overlay.parentElement !== container) {
    if (window.getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
    overlay.remove();
    container.appendChild(overlay);
  } else if (!container && overlay.parentElement !== document.body) {
    overlay.remove();
    document.body.appendChild(overlay);
  }
  applyRealtimeOverlayPos();
}

function syncRealtimeToggleLayout() {
  const controls = document.getElementById(YT_RT_CONTROLS_ID);
  if (!controls) return;
  const player = getCurrentVideoElement()?.closest('.html5-video-player, #movie_player')
    || document.getElementById('movie_player');
  // Follow the native controls when they fade. Do not move the buttons back
  // into the picture each time YouTube hides its control strip.
  const bar = player?.querySelector('.ytp-left-controls') || player?.querySelector('.ytp-right-controls');
  const container = bar || player || getRealtimeOverlayAnchorContainer();
  controls.hidden = !container;
  if (!container) return;
  if (controls.parentElement !== container) container.appendChild(controls);
  controls.classList.toggle('is-floating', !bar);
  controls.classList.toggle('is-compact', (player || container).clientWidth < 840);
}

function needsSubtitleLoad() {
  return !ytRtEnabled || (!ytRtItems.length && !ytRtHasFullTimeline &&
    ytRtRequestedVideoKey !== getCurrentYouTubeVideoKey() && !isYouTubeCcEnabled());
}

function updateRealtimeToggleUi() {
  const toggle = document.getElementById(YT_RT_TOGGLE_ID);
  const sidebar = document.getElementById(YT_RT_PANEL_TOGGLE_ID);
  if (!toggle || !sidebar) return;
  toggle.setAttribute('aria-pressed', String(ytRtEnabled));
  toggle.title = ytRtEnabled ? '关闭实时翻译' : '开启实时翻译';
  const visible = ytRtEnabled && !ytRtPanelCollapsed;
  const load = needsSubtitleLoad();
  const action = load ? '加载字幕' : visible ? '收起字幕栏' : '显示字幕栏';
  const label = sidebar.querySelector('span');
  if (label.textContent !== action) label.textContent = action;
  sidebar.title = load ? '开启翻译并加载字幕栏' : action;
  sidebar.setAttribute('aria-label', sidebar.title);
  sidebar.setAttribute('aria-expanded', String(visible));
  sidebar.classList.toggle('is-loading-needed', load);
}

function syncRealtimePanelVisibility() {
  const panel = document.getElementById(YT_RT_PANEL_ID);
  const hidden = !ytRtEnabled || ytRtPanelCollapsed;
  panel?.classList.toggle('is-hidden', hidden);
  updateRealtimeToggleUi();
}

function setRealtimePanelCollapsed(collapsed) {
  ytRtPanelCollapsed = collapsed;
  if (collapsed) subtitleDownload?.close();
  syncRealtimePanelVisibility();
  forceRealtimePanelDockedLayout();
  if (!collapsed) updateRealtimeActiveRow(true, true);
}

function toggleRealtimePanel() {
  const load = needsSubtitleLoad();
  if (!load && ytRtEnabled && !ytRtPanelCollapsed) {
    setRealtimePanelCollapsed(true);
    return;
  }
  if (load && !ytRtItems.length) {
    ytRtRequestedVideoKey = getCurrentYouTubeVideoKey();
    ensureYouTubeCcEnabled();
  }
  if (!ytRtEnabled) {
    ytRtPanelCollapsed = false;
    setRealtimeEnabled(true);
    return;
  }
  setRealtimePanelCollapsed(false);
  // Opening an existing transcript must not clear its timeline or force a
  // reload. A first request can also use the transcript when CC is missing.
  if (load) loadRealtimeTranscript(false).catch(error => showToast(normalizeExtensionError(error)));
}

function setRealtimeEnabled(enabled) {
  ytRtEnabled = enabled;
  persistRealtimeEnabledPreference(enabled);
  syncRealtimePanelVisibility();
  if (!enabled) {
    resetTranslations();
    renderRealtimeSubtitleOverlay(null);
  } else {
    ytRtRequestedVideoKey = getCurrentYouTubeVideoKey();
    loadRealtimeTranscript(false).then(() => queueWindow(ytRtActiveIndex)).catch(() => {});
    if (ytRtItems.length) {
      renderRealtimeSubtitleList();
      syncRealtimeActiveItemByPlayback(true);
      renderRealtimeSubtitleOverlay(ytRtItems[ytRtActiveIndex] || null);
    }
  }
  forceRealtimePanelDockedLayout();
  if (enabled && !ytRtPanelCollapsed) updateRealtimeActiveRow(true, true);
}

function enableRealtimeOverlayDrag(overlay) {
  const handle = overlay.querySelector('[data-yt-rt-overlay-drag]');
  if (!handle) return;

  let dragging = false;
  let boundRect = null;
  const onPointerMove = (event) => {
    if (!dragging || !boundRect) return;
    const xPct = ((event.clientX - boundRect.left) / Math.max(1, boundRect.width)) * 100;
    const yPct = ((event.clientY - boundRect.top) / Math.max(1, boundRect.height)) * 100;
    setRealtimeOverlayPos({ xPct, yPct }, false);
    applyRealtimeOverlayPos();
  };
  const onPointerUp = () => {
    if (!dragging) return;
    dragging = false;
    overlay.classList.remove('is-dragging');
    setRealtimeOverlayPos(getRealtimeOverlayPos(), true);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
  };

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const container = overlay.parentElement;
    if (!container) return;
    event.preventDefault();
    boundRect = container.getBoundingClientRect();
    boundRect.width -= realtimePanelOverlap();
    dragging = true;
    overlay.classList.add('is-dragging');
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
  });

}

function isYouTubeRuntimePage() {
  if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname)) {
    return false;
  }
  const path = String(location.pathname || '');
  return path.startsWith('/watch') || path.startsWith('/shorts') || path.startsWith('/embed/');
}

function getCurrentYouTubeVideoKey() {
  const url = new URL(location.href);
  if (url.pathname.startsWith('/watch')) {
    return String(url.searchParams.get('v') || '').trim();
  }
  if (url.pathname.startsWith('/shorts/')) {
    return String(url.pathname.split('/')[2] || '').trim();
  }
  if (url.pathname.startsWith('/embed/')) {
    return String(url.pathname.split('/')[2] || '').trim();
  }
  return '';
}

function isYouTubeAdPlaying() {
  const now = Date.now();
  const isVisible = (el) => {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  let strongSignal = false;
  let weakSignal = false;

  try {
    const html5Player = document.querySelector('.html5-video-player');
    if (html5Player?.classList?.contains('ad-showing')) {
      strongSignal = true;
    }
  } catch (_) {}
  try {
    const moviePlayer = document.getElementById('movie_player');
    if (moviePlayer?.classList?.contains?.('ad-showing')) {
      strongSignal = true;
    }
    if (typeof moviePlayer?.getAdState === 'function') {
      const adState = moviePlayer.getAdState();
      if (adState === 1 || adState === true) {
        strongSignal = true;
      }
    }
  } catch (_) {}
  const adOverlay = document.querySelector('.ytp-ad-player-overlay, .video-ads.ytp-ad-module');
  const adSkip = document.querySelector('.ytp-ad-skip-button, .ytp-ad-skip-button-modern');
  if (isVisible(adOverlay) || isVisible(adSkip)) {
    weakSignal = true;
  }

  if (strongSignal || weakSignal) {
    if (!ytRtAdDetectionStartedAt) {
      ytRtAdDetectionStartedAt = now;
    }
    const adDurationMs = now - ytRtAdDetectionStartedAt;
    if (!strongSignal && adDurationMs > 12000) {
      // Weak ad markers can remain in DOM; avoid sticky "ad playing" false positives.
      ytRtAdDetectionStartedAt = 0;
      return false;
    }
    return true;
  }

  ytRtAdDetectionStartedAt = 0;
  return false;
}

function initYouTubeCaptionBridge() {
  if (!isYouTubeRuntimePage()) return;
  if (ytCaptionBridgeInitialized) return;
  ytCaptionBridgeInitialized = true;
  window.addEventListener('message', handleYouTubeCaptionBridgeMessage, false);
  ensureYouTubeCaptionBridgeScript().catch(() => {});
}

function normalizeBridgeTrackPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const videoId = String(payload.videoId || '').trim();
  if (!videoId) return null;
  const baseUrl = String(payload.baseUrl || '').trim();
  return {
    videoId,
    baseUrl,
    languageCode: String(payload.languageCode || '').trim(),
    isAsr: Boolean(payload.isAsr),
    status: String(payload.status || '').trim()
  };
}

function handleYouTubeCaptionBridgeMessage(event) {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === YT_CAPTION_TRACK_MESSAGE_TYPE) {
    const payload = normalizeBridgeTrackPayload(data.payload);
    if (!payload || payload.videoId !== getCurrentYouTubeVideoKey()) return;

    if (payload.baseUrl) {
      if (!ytRtHasFullTimeline && ytRtRequestedVideoKey === payload.videoId && !pendingTranscript) {
        ytRtNextFullTranscriptTryAtByVideo.delete(payload.videoId);
        scheduleRealtimeSubtitleCapture();
      }
      ytCaptionLastTrack = payload;
      ytRtCaptionTrackCache.set(payload.videoId, payload);
      if (ytRtCaptionTrackCache.size > 8) {
        const firstKey = ytRtCaptionTrackCache.keys().next().value;
        if (firstKey) ytRtCaptionTrackCache.delete(firstKey);
      }
    }

    for (let i = ytCaptionTrackWaiters.length - 1; i >= 0; i -= 1) {
      const waiter = ytCaptionTrackWaiters[i];
      if (!waiter) continue;
      if (waiter.videoId && waiter.videoId !== payload.videoId) continue;
      ytCaptionTrackWaiters.splice(i, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(payload);
    }
    return;
  }

  if (data.type !== YT_SUBTITLE_FETCH_RESPONSE_TYPE) return;
  const requestId = String(data?.payload?.requestId || '').trim();
  if (!requestId) return;
  const waiter = ytCaptionBridgeFetchWaiters.get(requestId);
  if (!waiter) return;
  ytCaptionBridgeFetchWaiters.delete(requestId);
  clearTimeout(waiter.timer);
  waiter.resolve({
    requestId,
    ok: Boolean(data?.payload?.ok),
    status: Number(data?.payload?.status || 0),
    contentType: String(data?.payload?.contentType || ''),
    text: String(data?.payload?.text || ''),
    error: String(data?.payload?.error || ''),
    source: String(data?.payload?.source || 'INJECTED_FETCH'),
    elapsedMs: Number(data?.payload?.elapsedMs || 0),
    isHtml: Boolean(data?.payload?.isHtml),
    reason: String(data?.payload?.reason || ''),
    htmlSnippet: String(data?.payload?.htmlSnippet || '')
  });
}

function ensureYouTubeCaptionBridgeScript() {
  if (ytCaptionBridgeReady) return Promise.resolve();
  if (ytCaptionBridgeInjecting) return ytCaptionBridgeInjecting;
  ytCaptionBridgeInjecting = new Promise((resolve, reject) => {
    const existing = document.getElementById(YT_CAPTION_BRIDGE_SCRIPT_ID);
    if (existing) {
      ytCaptionBridgeReady = true;
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.id = YT_CAPTION_BRIDGE_SCRIPT_ID;
    script.src = chrome.runtime.getURL('injected.js');
    script.async = false;
    script.onload = () => {
      ytCaptionBridgeReady = true;
      script.remove();
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('主世界桥接脚本注入失败'));
    };
    const parent = document.documentElement || document.head || document.body;
    if (!parent) {
      reject(new Error('页面节点不可用，无法注入桥接脚本'));
      return;
    }
    parent.appendChild(script);
  }).finally(() => {
    ytCaptionBridgeInjecting = null;
  });
  return ytCaptionBridgeInjecting;
}

async function requestCaptionTrackFromBridge(videoId) {
  const key = String(videoId || '').trim();
  if (!key) return null;

  const cached = ytRtCaptionTrackCache.get(key);
  if (cached?.baseUrl) return cached;
  if (ytCaptionLastTrack?.videoId === key && ytCaptionLastTrack?.baseUrl) {
    return ytCaptionLastTrack;
  }

  try {
    await ensureYouTubeCaptionBridgeScript();
  } catch (_) {
    return null;
  }

  const payload = await new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      const idx = ytCaptionTrackWaiters.findIndex((item) => item && item.resolve === resolve);
      if (idx >= 0) ytCaptionTrackWaiters.splice(idx, 1);
      resolve(null);
    }, YT_CAPTION_BRIDGE_TIMEOUT_MS);

    ytCaptionTrackWaiters.push({
      videoId: key,
      resolve,
      timer
    });
    window.postMessage(
      {
        type: YT_CAPTION_TRACK_REQUEST_TYPE,
        payload: { videoId: key }
      },
      '*'
    );
  });

  const normalized = normalizeBridgeTrackPayload(payload);
  if (!normalized?.baseUrl) return normalized?.status === 'LOGIN_REQUIRED' ? normalized : null;
  ytRtCaptionTrackCache.set(key, normalized);
  return normalized;
}

async function requestSubtitleTextViaBridge(rawUrl) {
  const requestUrl = String(rawUrl || '').trim();
  if (!requestUrl) return null;
  try {
    await ensureYouTubeCaptionBridgeScript();
  } catch (_) {
    return null;
  }

  const requestId = `${Date.now()}-${(ytCaptionBridgeFetchSeq += 1)}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      ytCaptionBridgeFetchWaiters.delete(requestId);
      resolve(null);
    }, YT_CAPTION_BRIDGE_FETCH_TIMEOUT_MS);

    ytCaptionBridgeFetchWaiters.set(requestId, {
      resolve,
      timer
    });

    window.postMessage(
      {
        type: YT_SUBTITLE_FETCH_REQUEST_TYPE,
        payload: {
          requestId,
          url: requestUrl
        }
      },
      '*'
    );
  });
}

function findTimedtextUrlFromPerformance(videoId, nativeTrack = null) {
  const key = String(videoId || '').trim();
  const entries = performance.getEntriesByType('resource');
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const name = String(entries[i]?.name || '');
    if (!name.includes('/api/timedtext')) continue;
    try {
      const url = new URL(name, location.origin);
      if (url.origin !== location.origin || url.pathname !== '/api/timedtext' ||
          url.searchParams.get('v') !== key || url.searchParams.has('tlang')) continue;
      if (nativeTrack) {
        const lang = url.searchParams.get('lang');
        if (!entries[i].decodedBodySize || getTimedtextExpireState(name).isExpired ||
            !['json3', 'vtt'].includes(url.searchParams.get('fmt')) ||
            (nativeTrack.languageCode && nativeTrack.languageCode !== lang) ||
            (nativeTrack.baseUrl && nativeTrack.isAsr !== (url.searchParams.get('kind') === 'asr'))) continue;
      }
      return url.toString();
    } catch (_) {
      // ignore malformed entry
    }
  }
  return '';
}

async function findTimedtextUrlFromPerformanceWithRetry(videoId) {
  const immediate = findTimedtextUrlFromPerformance(videoId);
  if (immediate) return immediate;
  for (const waitMs of YT_PERF_SCAN_DELAYS_MS) {
    await sleep(waitMs);
    const next = findTimedtextUrlFromPerformance(videoId);
    if (next) return next;
  }
  return '';
}

function sleep(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function withJitter(ms) {
  const jitter = Math.floor(Math.random() * 160);
  return ms + jitter;
}

function buildBridgeAttemptRecord({
  format,
  attempt,
  status,
  contentType,
  isHtml,
  reason,
  elapsedMs
}) {
  return {
    format: String(format || ''),
    attempt: Number(attempt || 0),
    status: Number(status || 0),
    contentType: String(contentType || ''),
    isHtml: Boolean(isHtml),
    reason: String(reason || ''),
    elapsedMs: Number(elapsedMs || 0)
  };
}

async function fetchSubtitleWithBridgeRetry(requestUrl, format, attempts, stale = () => false) {
  let htmlAttempts = 0;
  for (let index = 0; index < YT_PAGE_FETCH_BACKOFF_MS.length; index += 1) {
    if (stale()) break;
    const attempt = index + 1;
    const response = await requestSubtitleTextViaBridge(requestUrl);
    const status = Number(response?.status || 0);
    const contentType = String(response?.contentType || '');
    const body = String(response?.text || '');
    const isHtml = Boolean(response?.isHtml) || isLikelyHtmlResponse(contentType, body);
    const htmlReason = isHtml
      ? String(response?.reason || classifyHtmlReason(contentType, body) || 'UNKNOWN_HTML')
      : '';
    const elapsedMs = Number(response?.elapsedMs || 0);

    if (response) {
      attempts.push(
        buildBridgeAttemptRecord({
          format,
          attempt,
          status,
          contentType,
          isHtml,
          reason: htmlReason,
          elapsedMs
        })
      );
    } else {
      attempts.push(
        buildBridgeAttemptRecord({
          format,
          attempt,
          status: 0,
          contentType: '',
          isHtml: false,
          reason: 'NETWORK_ERROR',
          elapsedMs: 0
        })
      );
    }

    if (response && status === 200 && !isHtml && body) {
      return {
        ok: true,
        status,
        contentType,
        body,
        htmlReason: '',
        source: String(response?.source || 'INJECTED_FETCH')
      };
    }

    if (isHtml) {
      htmlAttempts += 1;
      if (htmlAttempts > 1) {
        return {
          ok: false,
          error: 'HTML_RESPONSE',
          htmlReason: htmlReason || 'UNKNOWN_HTML',
          source: String(response?.source || 'INJECTED_FETCH')
        };
      }
      await sleep(withJitter(YT_PAGE_FETCH_BACKOFF_MS[Math.min(index, 1)]));
      continue;
    }

    if (attempt < YT_PAGE_FETCH_BACKOFF_MS.length) {
      await sleep(withJitter(YT_PAGE_FETCH_BACKOFF_MS[index]));
    }
  }
  return {
    ok: false,
    error: 'NETWORK_ERROR',
    htmlReason: '',
    source: 'INJECTED_FETCH'
  };
}

async function buildPageContextPayload(videoId, track, fallbackUrl, stale) {
  const payload = {
    source: 'INJECTED_FETCH',
    htmlReason: '',
    attempts: [],
    candidates: [],
    responses: [],
    timings: {
      pageFetchMs: 0
    },
    adSignals: {
      adPlayingAtStart: isYouTubeAdPlaying(),
      adPlayingAtEnd: false
    }
  };
  const startAt = Date.now();
  // The player may already have successfully loaded its own formatted URL.
  // Try that exact URL before rebuilding parameters or retrying empty responses.
  const nativeUrl = findTimedtextUrlFromPerformance(videoId, track || {});
  if (nativeUrl) {
    const response = await requestSubtitleTextViaBridge(nativeUrl);
    if (stale()) return payload;
    const params = new URL(nativeUrl).searchParams;
    const format = params.get('fmt');
    const body = response?.text?.trim();
    if (response?.ok && !response.isHtml && body &&
        (format === 'json3' ? body.includes('"events"') : body.startsWith('WEBVTT'))) {
      payload.responses.push({
        source: 'PLAYER_CC', format, body, contentType: response.contentType,
        languageCode: params.get('lang'), isAsr: params.get('kind') === 'asr'
      });
      payload.timings.pageFetchMs = Date.now() - startAt;
      return payload;
    }
  }
  const seen = new Set();
  const candidates = [];
  const skippedCandidates = [];
  const pushCandidate = (baseUrl, source, languageCode, isAsr) => {
    const key = String(baseUrl || '').trim();
    if (!key || seen.has(key)) return;
    const expire = getTimedtextExpireState(key);
    const isPerfSource = String(source || '').toUpperCase().startsWith('PERF_ENTRY');
    if (isPerfSource && expire.isExpired) {
      skippedCandidates.push({
        source,
        reason: 'PERF_ENTRY_EXPIRED',
        timedtext: getTimedtextUrlSummary(key)
      });
      return;
    }
    seen.add(key);
    const priority = source === 'PLAYER_RESPONSE' ? 0 : expire.isNearExpiry ? 2 : 1;
    candidates.push({
      baseUrl: key,
      source,
      languageCode: String(languageCode || '').trim(),
      isAsr: Boolean(isAsr) || /[?&](?:kind|caps)=asr(?:&|$)/i.test(key),
      expire,
      priority
    });
  };

  if (track?.baseUrl) {
    pushCandidate(track.baseUrl, 'PLAYER_RESPONSE', track.languageCode, track.isAsr);
  }
  if (fallbackUrl) {
    pushCandidate(fallbackUrl, 'PERF_ENTRY', '', false);
  }
  const perfUrl = findTimedtextUrlFromPerformance(videoId);
  if (perfUrl) {
    pushCandidate(perfUrl, 'PERF_ENTRY_SCAN', '', false);
  }

  candidates.sort((a, b) => a.priority - b.priority);

  payload.candidates = candidates.map((item, index) => ({
    index,
    source: item.source,
    languageCode: item.languageCode,
    isAsr: item.isAsr,
    priority: item.priority,
    expire: item.expire,
    timedtext: getTimedtextUrlSummary(item.baseUrl)
  }));
  if (skippedCandidates.length) {
    payload.skippedCandidates = skippedCandidates.slice(0, 8);
  }

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    // ASR's JSON3 includes per-word offsets and avoids most roll-up duplicates.
    const formats = candidate.isAsr ? ['json3', 'vtt'] : ['vtt', 'json3'];
    for (const format of formats) {
      const url = format === 'json3' ? buildCaptionJsonUrl(candidate.baseUrl) : buildCaptionVttUrl(candidate.baseUrl);
      if (stale()) return payload;
      const result = await fetchSubtitleWithBridgeRetry(url, format, payload.attempts, stale);
      if (result.ok) {
        payload.source = String(result.source || 'INJECTED_FETCH');
        payload.responses.push({
          candidateIndex: i, source: candidate.source, format, contentType: result.contentType,
          body: result.body, languageCode: candidate.languageCode, isAsr: candidate.isAsr
        });
        break;
      }
      if (result.error === 'HTML_RESPONSE') payload.htmlReason = result.htmlReason || payload.htmlReason;
    }
    if (payload.responses.length) break;
  }
  payload.timings.pageFetchMs = Date.now() - startAt;
  payload.adSignals.adPlayingAtEnd = isYouTubeAdPlaying();
  return payload;
}

async function requestSubtitleBundle(videoId, track, fallbackUrl, pageContext, refresh) {
  const response = await safeSendMessageAsync({
    type: 'yt-load-subtitles',
    payload: {
      videoId,
      refresh,
      track: track || null,
      fallbackUrl: String(fallbackUrl || '').trim(),
      pageContext: pageContext || null
    }
  });
  if (!response?.success) {
    throw new Error(String(response?.message || '字幕后台请求失败'));
  }
  return response?.result || null;
}

function summarizeBridgeTrackForLog(track) {
  if (!track || typeof track !== 'object') return null;
  return {
    videoId: String(track.videoId || '').trim(),
    languageCode: String(track.languageCode || '').trim(),
    isAsr: Boolean(track.isAsr),
    status: String(track.status || '').trim(),
    timedtext: getTimedtextUrlSummary(track.baseUrl || '')
  };
}

function isSubtitleBundleHtmlFailure(bundle) {
  const attempts = Array.isArray(bundle?.debug?.attempts) ? bundle.debug.attempts : [];
  if (!attempts.length) return false;
  let hasHtml = false;
  for (const attempt of attempts) {
    const contentType = String(attempt?.contentType || '').toLowerCase();
    const reason = String(attempt?.reason || '').toUpperCase();
    const isHtml =
      Boolean(attempt?.isHtml) ||
      reason === 'CONSENT_REQUIRED' ||
      reason === 'CAPTCHA_DETECTED' ||
      reason === 'LOGIN_REQUIRED' ||
      reason === 'UNKNOWN_HTML' ||
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml+xml');
    if (!isHtml) return false;
    hasHtml = true;
  }
  return hasHtml;
}

function collectSubtitleBaseUrlCandidates(track, fallbackUrl) {
  const urls = [];
  const seen = new Set();
  const candidates = [
    { url: String(track?.baseUrl || '').trim(), source: 'PLAYER_RESPONSE' },
    { url: String(fallbackUrl || '').trim(), source: 'PERF_ENTRY' }
  ];
  candidates.forEach((candidate) => {
    const raw = String(candidate?.url || '').trim();
    if (!raw || seen.has(raw)) return;
    const expire = getTimedtextExpireState(raw);
    if (candidate?.source === 'PERF_ENTRY' && expire.isExpired) return;
    seen.add(raw);
    urls.push(raw);
  });
  return urls;
}

async function tryLoadSubtitlesViaBridgeFallback(videoKey, track, fallbackUrl, stale) {
  const baseUrls = collectSubtitleBaseUrlCandidates(track, fallbackUrl);
  if (!baseUrls.length) return [];

  for (const baseUrl of baseUrls) {
    const candidates = [buildCaptionVttUrl(baseUrl), buildCaptionJsonUrl(baseUrl)];
    for (const requestUrl of candidates) {
      if (stale()) return [];
      const attempts = [];
      const format = requestUrl.includes('fmt=vtt') ? 'vtt' : 'json3';
      const result = await fetchSubtitleWithBridgeRetry(requestUrl, format, attempts, stale);
      const lastAttempt = attempts[attempts.length - 1] || null;
      console.info('[yt-cc] bridge fallback fetch', {
        videoKey,
        format,
        ok: Boolean(result?.ok),
        status: Number(lastAttempt?.status || 0),
        ct: String(lastAttempt?.contentType || ''),
        reason: String(lastAttempt?.reason || ''),
        timedtext: getTimedtextUrlSummary(requestUrl)
      });
      if (!result?.ok || !result?.body) continue;
      const events = parseCaptionEventsFromText(result.body);
      const items = buildRealtimeItemsFromCaptionEvents(events, videoKey);
      if (items.length) {
        return items;
      }
    }
  }

  return [];
}

function mapSubtitleBundleToRealtimeItems(bundle, videoKey) {
  const rawItems = Array.isArray(bundle?.items) ? bundle.items : [];
  const items = [];
  rawItems.forEach(item => {
    const text = normalizeCaptionText(item?.text || '');
    if (!text) return;
    const start = Number(item?.startTimeSeconds);
    const end = Number(item?.endTimeSeconds);
    if (!Number.isFinite(start) || start < 0) return;
    const safeEnd = Number.isFinite(end) && end > start ? end : start + 2.2;
    items.push({
      source: text, videoTimeSeconds: start, endTimeSeconds: safeEnd, offsets: item.offsets
    });
  });
  return sentenceTimeline(items, videoKey);
}

function setCaptionMode(mode) {
  captionMode = mode;
  const title = document.querySelector('#' + YT_RT_PANEL_ID + ' .yt-rt-panel__title');
  if (title) title.textContent = mode || '实时翻译';
}

function applyLoadedRealtimeItems(videoKey, items, mode = '字幕轨预译') {
  stopTranscript?.();
  stopTranscript = null;
  ytRtNextFullTranscriptTryAtByVideo.delete(videoKey);
  setCaptionMode(mode);
  resetLiveCaptions();
  translations.reset();
  // A long video can have more translated lines than the bounded seek cache.
  // Reuse exact matches from the current timeline, including completed live CC.
  const previous = new Map();
  if (videoKey === ytRtTranscriptLoadedVideoKey) {
    for (const item of ytRtHasFullTimeline ? ytRtItems : liveArchive) {
      if (item.translation) previous.set(cueCacheKey(videoKey, item), item.translation);
    }
  }
  liveArchive.length = 0;
  ytRtItems = items;
  if (previous.size || (ytRtCanTranslate && cueTranslations.size)) {
    for (const item of items) {
      const key = cueCacheKey(videoKey, item);
      item.translation = previous.get(key) || (ytRtCanTranslate && cueTranslations.get(key)) || '';
    }
  }
  finishTranscriptLoad();
  ytRtHasFullTimeline = true;
  ytRtTranscriptLoadedVideoKey = videoKey;
  ytRtStatusText = '';
  ytRtActiveItemId = '';
  ytRtActiveIndex = -1;
  ytRtLastPlaybackSeconds = -1;
  if (!ytRtCanTranslate) reportSubtitleError(translationUnavailable);
  renderRealtimeSubtitleOverlay(null);
  // A replacement track can reuse row IDs even when the text has changed.
  renderRealtimeSubtitleList();
  syncRealtimeActiveItemByPlayback(true, true);
}

function getYouTubePlayerResponse() {
  try {
    const moviePlayer = document.getElementById('movie_player');
    const direct = moviePlayer?.getPlayerResponse?.();
    if (direct) return direct;
  } catch (_) {}

  try {
    const watchFlexy = document.querySelector('ytd-watch-flexy');
    const fromFlexy = watchFlexy?.playerData?.playerResponse || watchFlexy?.playerResponse;
    if (fromFlexy) return fromFlexy;
  } catch (_) {}

  try {
    const fromGlobal =
      window.ytInitialPlayerResponse ||
      window?.ytcfg?.get?.('PLAYER_RESPONSE') ||
      window?.ytcfg?.data_?.PLAYER_RESPONSE;
    if (fromGlobal) return fromGlobal;
  } catch (_) {}
  return null;
}

async function getYouTubePlayerResponseWithFallback(videoKey) {
  const direct = getYouTubePlayerResponse();
  if (direct) return direct;
  const inline = extractPlayerResponseFromInlineScripts();
  if (inline) return inline;
  if (!videoKey) return null;

  if (ytRtPlayerResponseCache.has(videoKey)) {
    return ytRtPlayerResponseCache.get(videoKey) || null;
  }

  const fetched = await fetchYouTubePlayerResponseFromHtml(videoKey);
  ytRtPlayerResponseCache.set(videoKey, fetched || null);
  if (ytRtPlayerResponseCache.size > 6) {
    const firstKey = ytRtPlayerResponseCache.keys().next().value;
    if (firstKey) ytRtPlayerResponseCache.delete(firstKey);
  }
  return fetched;
}

async function fetchCaptionTracksViaBackground(videoKey) {
  const key = String(videoKey || '').trim();
  if (!key) return [];
  if (ytRtCaptionTrackCache.has(key)) {
    return ytRtCaptionTrackCache.get(key) || [];
  }
  try {
    const response = await safeSendMessageAsync({
      type: 'yt-get-caption-tracks',
      payload: { videoId: key }
    });
    if (!response?.success) {
      console.warn('[yt-cc] tracks(background) failed', {
        videoKey: key,
        message: String(response?.message || 'unknown')
      });
      ytRtCaptionTrackCache.set(key, []);
      return [];
    }
    const tracks = Array.isArray(response?.tracks) ? response.tracks : [];
    console.log('[yt-cc] tracks(background)', {
      videoKey: key,
      source: String(response?.source || 'youtubei'),
      count: tracks.length
    });
    ytRtCaptionTrackCache.set(key, tracks);
    if (ytRtCaptionTrackCache.size > 6) {
      const firstKey = ytRtCaptionTrackCache.keys().next().value;
      if (firstKey) ytRtCaptionTrackCache.delete(firstKey);
    }
    return tracks;
  } catch (err) {
    console.warn('[yt-cc] tracks(background) exception', {
      videoKey: key,
      message: normalizeExtensionError(err)
    });
    ytRtCaptionTrackCache.set(key, []);
    return [];
  }
}

function extractPlayerResponseFromInlineScripts() {
  try {
    const scripts = Array.from(document.querySelectorAll('script'));
    for (const script of scripts) {
      const raw = String(script.textContent || '');
      if (!raw || !raw.includes('ytInitialPlayerResponse')) continue;
      const jsonText = extractJsonObjectByMarker(raw, 'ytInitialPlayerResponse =');
      if (!jsonText) continue;
      try {
        return JSON.parse(jsonText);
      } catch (_) {}
    }
  } catch (_) {}
  return null;
}

async function fetchYouTubePlayerResponseFromHtml(videoKey) {
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoKey)}&hl=en`;
    const html = await fetchTextWithDebug(watchUrl, { allowHtml: true });
    const jsonText = extractJsonObjectByMarker(html, 'ytInitialPlayerResponse =');
    if (!jsonText) return null;
    return JSON.parse(jsonText);
  } catch (_) {
    return null;
  }
}

function extractJsonObjectByMarker(raw, marker) {
  const text = String(raw || '');
  const markerIndex = text.indexOf(marker);
  if (markerIndex < 0) return '';
  const startIndex = text.indexOf('{', markerIndex);
  if (startIndex < 0) return '';

  let depth = 0;
  let quoteChar = '';
  let escaped = false;
  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quoteChar) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === quoteChar) {
        quoteChar = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      continue;
    }
    if (ch === '{') {
      depth += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIndex, i + 1);
      }
    }
  }
  return '';
}

function extractYouTubeCaptionTracks(playerResponse) {
  const tracks =
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  return Array.isArray(tracks) ? tracks : [];
}

function getCaptionTracksFromPlayerApi() {
  try {
    const moviePlayer = document.getElementById('movie_player');
    if (!moviePlayer?.getOption) return [];
    const tracklist = moviePlayer.getOption('captions', 'tracklist');
    const tracks = tracklist?.captionTracks;
    return Array.isArray(tracks) ? tracks : [];
  } catch (_) {
    return [];
  }
}

function normalizeCaptionTrack(track) {
  if (!track || typeof track !== 'object') return null;
  const baseUrl = String(track.baseUrl || '').trim();
  if (!baseUrl) return null;
  return {
    ...track,
    baseUrl
  };
}

function mergeCaptionTracks(primary = [], secondary = []) {
  const all = [...primary, ...secondary]
    .map((track) => normalizeCaptionTrack(track))
    .filter(Boolean);
  if (!all.length) return [];
  const seen = new Set();
  const result = [];
  all.forEach((track) => {
    const key = `${track.baseUrl}|${String(track.languageCode || '')}|${String(track.vssId || '')}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push(track);
  });
  return result;
}

function pickPreferredCaptionTrack(tracks = []) {
  if (!tracks.length) return null;
  const normalized = tracks.filter((track) => track?.baseUrl);
  if (!normalized.length) return null;

  const english = normalized.filter((track) => {
    const lang = String(track?.languageCode || '').toLowerCase();
    const vssId = String(track?.vssId || '').toLowerCase();
    return lang.startsWith('en') || /(^|[.])en([.-]|$)/.test(vssId);
  });
  const englishManual = english.find((track) => String(track?.kind || '') !== 'asr');
  if (englishManual) return englishManual;
  if (english.length) return english[0];

  const manual = normalized.find((track) => String(track?.kind || '') !== 'asr');
  return manual || normalized[0];
}

function getTimedtextSignedParamSet(searchParams) {
  const raw = String(searchParams?.get?.('sparams') || '')
    .split(',')
    .map((item) => String(item || '').trim())
    .filter(Boolean);
  return new Set(raw);
}

function setTimedtextDefaultParam(url, signedParams, key, value) {
  if (!url || !key) return;
  if (url.searchParams.has(key)) return;
  if (signedParams?.has?.(key)) return;
  const safeValue = String(value || '').trim();
  if (!safeValue) return;
  url.searchParams.set(key, safeValue);
}

function buildTimedtextRequestUrl(baseUrl, { format = '', language = 'en', preferAsr = true } = {}) {
  try {
    const url = new URL(baseUrl, location.origin);
    const signedParams = getTimedtextSignedParamSet(url.searchParams);
    const targetLang = String(language || url.searchParams.get('lang') || 'en').trim() || 'en';

    const cleanFormat = String(format || '').trim().toLowerCase();
    if (cleanFormat) {
      if (!signedParams.has('fmt') || !url.searchParams.get('fmt')) {
        url.searchParams.set('fmt', cleanFormat);
      }
    }

    setTimedtextDefaultParam(url, signedParams, 'hl', targetLang);
    setTimedtextDefaultParam(url, signedParams, 'lang', targetLang);
    if (preferAsr) {
      setTimedtextDefaultParam(url, signedParams, 'caps', 'asr');
    }
    setTimedtextDefaultParam(url, signedParams, 'exp', 'xpe');
    setTimedtextDefaultParam(url, signedParams, 'xoaf', '5');
    setTimedtextDefaultParam(url, signedParams, 'xowf', '1');
    setTimedtextDefaultParam(url, signedParams, 'xospf', '1');
    setTimedtextDefaultParam(url, signedParams, 'ip', '0.0.0.0');
    setTimedtextDefaultParam(url, signedParams, 'ipbits', '0');
    setTimedtextDefaultParam(url, signedParams, 'key', 'yt8');
    return url.toString();
  } catch (_) {
    return String(baseUrl || '').trim();
  }
}

function buildCaptionJsonUrl(baseUrl) {
  return buildTimedtextRequestUrl(baseUrl, { format: 'json3', language: 'en', preferAsr: true });
}

function buildCaptionVttUrl(baseUrl) {
  return buildTimedtextRequestUrl(baseUrl, { format: 'vtt', language: 'en', preferAsr: true });
}

async function fetchCaptionEvents(track) {
  const baseUrl = String(track?.baseUrl || '').trim();
  if (!baseUrl) {
    throw new Error('字幕轨道地址为空');
  }
  const candidates = [baseUrl];
  const json3Url = buildCaptionJsonUrl(baseUrl);
  if (json3Url && json3Url !== baseUrl) {
    candidates.push(json3Url);
  }
  const vttUrl = buildCaptionVttUrl(baseUrl);
  if (vttUrl && vttUrl !== baseUrl) {
    candidates.push(vttUrl);
  }

  let lastError = null;
  for (const url of candidates) {
    try {
      const raw = await fetchTextWithDebug(url);
      const parsed = parseCaptionEventsFromText(raw);
      if (parsed.length) return parsed;
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return [];
}

async function fetchTextWithDebug(url, options = {}) {
  return fetchTextViaBackground(url, options);
}

function parseCaptionEventsFromText(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];

  const normalizedJsonText = text.replace(/^\)\]\}'\s*/, '');
  try {
    const payload = JSON.parse(normalizedJsonText);
    const events = Array.isArray(payload?.events) ? payload.events : [];
    if (events.length) return events;
  } catch (_) {}

  const vttEvents = parseCaptionEventsFromVtt(text);
  if (vttEvents.length) return vttEvents;

  return parseCaptionEventsFromXml(text);
}

function parseCaptionEventsFromVtt(vttText) {
  const source = String(vttText || '').replace(/\r/g, '').trim();
  if (!source || !source.includes('-->')) return [];
  const blocks = source.split(/\n{2,}/);
  const events = [];

  blocks.forEach((block) => {
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (!lines.length) return;
    if (String(lines[0] || '').toUpperCase() === 'WEBVTT') return;

    const timelineIndex = lines.findIndex((line) => line.includes('-->'));
    if (timelineIndex < 0) return;
    const timeline = lines[timelineIndex];
    const [startRaw, endRawWithMeta] = timeline.split('-->');
    const endRaw = String(endRawWithMeta || '').trim().split(/\s+/)[0];
    const startMs = parseVttTimestampToMs(startRaw);
    const endMs = parseVttTimestampToMs(endRaw);
    if (!Number.isFinite(startMs) || startMs < 0) return;
    const durationMs =
      Number.isFinite(endMs) && endMs > startMs ? endMs - startMs : 2200;
    const textLines = lines.slice(timelineIndex + 1);
    const textValue = textLines.join(' ').trim();
    if (!textValue) return;
    events.push({
      tStartMs: startMs,
      dDurationMs: durationMs,
      segs: [{ utf8: textValue }]
    });
  });

  return events;
}

function parseVttTimestampToMs(raw) {
  const input = String(raw || '').trim().replace(',', '.');
  if (!input) return NaN;
  const parts = input.split(':');
  if (parts.length < 2 || parts.length > 3) return NaN;
  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (parts.length === 3) {
    hours = Number(parts[0]);
    minutes = Number(parts[1]);
    seconds = Number(parts[2]);
  } else {
    minutes = Number(parts[0]);
    seconds = Number(parts[1]);
  }
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return NaN;
  }
  return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
}

function parseCaptionEventsFromXml(xmlText) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');
    const parseError = doc.querySelector('parsererror');
    if (parseError) return [];

    const textNodes = Array.from(doc.querySelectorAll('text'));
    if (!textNodes.length) return [];
    return textNodes.map((node) => {
      const start = Number(node.getAttribute('start') || '0');
      const dur = Number(node.getAttribute('dur') || '0');
      return {
        tStartMs: Number.isFinite(start) ? start * 1000 : 0,
        dDurationMs: Number.isFinite(dur) && dur > 0 ? dur * 1000 : 2200,
        segs: [{ utf8: node.textContent || '' }]
      };
    });
  } catch (_) {
    return [];
  }
}

function normalizeCaptionText(text) {
  const decoded = decodeHtmlEntities(String(text || ''));
  return decoded
    .replace(/\u200b/g, '')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(text) {
  const textarea = document.createElement('textarea');
  textarea.innerHTML = String(text || '');
  return textarea.value || '';
}

function buildRealtimeItemsFromCaptionEvents(events, videoKey) {
  const items = [];
  const seen = new Set();
  events.forEach((event) => {
    const segs = Array.isArray(event?.segs) ? event.segs : [];
    if (!segs.length) return;
    const source = normalizeCaptionText(segs.map((seg) => seg?.utf8 || '').join(''));
    if (!source) return;
    const startMs = Number(event?.tStartMs);
    const durationMs = Number(event?.dDurationMs);
    if (!Number.isFinite(startMs) || startMs < 0) return;
    const start = startMs / 1000;
    const duration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 2.2;
    const dedupeKey = `${Math.round(start * 10)}|${source}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    items.push({
      source, videoTimeSeconds: start, endTimeSeconds: start + duration, offsets: segmentOffsets(event)
    });
  });
  return sentenceTimeline(items, videoKey);
}

function setRealtimeActiveById(itemId, shouldScroll = true) {
  const index = ytRtItems.findIndex(item => item.id === itemId);
  if (index >= 0) setPlaybackIndex(index, shouldScroll);
}

function updateRealtimeActiveRow(shouldScroll = false, instant = false) {
  const listEl = document.querySelector(`#${YT_RT_PANEL_ID} [data-yt-rt-list]`);
  if (!listEl) return;
  const current = listEl.querySelector('.yt-rt-item.is-active');
  if (current && current.dataset.ytRtItemId !== ytRtActiveItemId) {
    current.classList.remove('is-active');
    current.removeAttribute('aria-current');
  }
  if (!ytRtActiveItemId) return;
  const selector = `[data-yt-rt-item-id="${escapeAttr(ytRtActiveItemId)}"]`;
  const target = listEl.querySelector(selector);
  if (!target) return;
  target.classList.add('is-active');
  target.setAttribute('aria-current', 'time');
  if (current && current !== target) {
    const previous = current.querySelector('.yt-rt-item__translation.is-empty');
    if (previous) { previous.textContent = ''; previous.classList.remove('is-pending-active'); }
  }
  const pending = target.querySelector('.yt-rt-item__translation.is-empty');
  if (pending && !pending.hidden) {
    pending.textContent = translationNotice || '正在翻译该句';
    pending.classList.add('is-pending-active');
  }
  if (shouldScroll && !ytRtPanelCollapsed) {
    scrollActiveRowInList(listEl, target, instant);
  }
}

function scrollActiveRowInList(listEl, rowEl, instant) {
  if (!listEl || !rowEl) return;
  const viewTop = listEl.scrollTop;
  const viewBottom = viewTop + listEl.clientHeight;
  const rowTop = rowEl.offsetTop;
  const rowBottom = rowTop + rowEl.offsetHeight;
  const safePadding = Math.max(18, Math.round(listEl.clientHeight * 0.12));
  const isAbove = rowTop < viewTop + safePadding;
  const isBelow = rowBottom > viewBottom - safePadding;
  if (!isAbove && !isBelow) return;

  // Align the first visible timestamp without pushing the active cue out of view.
  const spare = Math.max(0, listEl.clientHeight - rowEl.offsetHeight);
  const centeredTop = Math.max(0, rowTop - spare / 2);
  let first = rowEl;
  while (first.previousElementSibling && first.offsetTop > centeredTop) {
    const previous = first.previousElementSibling;
    if (previous.offsetTop < rowTop - spare ||
        Math.abs(previous.offsetTop - centeredTop) > first.offsetTop - centeredTop) break;
    first = previous;
  }
  listEl.scrollTo({
    top: Math.abs(first.offsetTop - centeredTop) <= spare / 4 ? first.offsetTop : centeredTop,
    behavior: instant || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  });
}

function updateRealtimeItemTranslation(item) {
  const listEl = document.querySelector(`#${YT_RT_PANEL_ID} [data-yt-rt-list]`);
  if (!listEl) return;
  const selector = `[data-yt-rt-item-id="${escapeAttr(item.id)}"] .yt-rt-item__translation`;
  const rowTranslation = listEl.querySelector(selector);
  if (rowTranslation) renderRowTranslation(rowTranslation, item);
}

function renderRowTranslation(line, item) {
  translationItems.set(line, item);
  const pending = !item.translation && !item.error;
  const active = item.id === ytRtActiveItemId;
  line.classList.toggle('is-empty', pending);
  line.classList.toggle('is-pending-active', pending && active);
  chineseCaptions.render(line, item, item.error || (active ? translationNotice || '正在翻译该句' : ''));
}

function refreshChineseCaptions() {
  // Keep the mounted page, English word anchors and translation queue intact.
  const lines = document.querySelectorAll(`#${YT_RT_PANEL_ID} .yt-rt-item__translation`);
  for (const line of lines) {
    const item = translationItems.get(line);
    if (item) renderRowTranslation(line, item);
  }
  renderRealtimeSubtitleOverlay(ytRtItems[ytRtActiveIndex]);
  updateRealtimeActiveRow(true, true);
}

function loadRealtimeTranscript(forceReload = false) {
  const isForceReload = Boolean(forceReload);
  const videoKey = getCurrentYouTubeVideoKey();
  if (
    !isForceReload &&
    ytRtLoadingPromise &&
    videoKey &&
    videoKey === ytRtTranscriptLoadingVideoKey
  ) {
    return ytRtLoadingPromise;
  }

  ytRtTranscriptLoadingVideoKey = videoKey;
  const task = ensureRealtimeTranscriptLoaded(isForceReload).finally(() => {
    if (task === ytRtLoadingPromise) {
      ytRtTranscriptLoadingVideoKey = '';
      ytRtLoadingPromise = null;
    }
  });
  ytRtLoadingPromise = task;
  return task;
}

function resolveFullTranscriptRetryMs(status) {
  const normalized = String(status || '').toUpperCase();
  if (['NO_SUBTITLES', 'UNSUPPORTED', 'LOGIN_REQUIRED'].includes(normalized)) {
    return YT_RT_FULL_TRANSCRIPT_RETRY_NO_SUB_MS;
  }
  if (normalized === 'HTML_RESPONSE') {
    return YT_RT_FULL_TRANSCRIPT_RETRY_HTML_MS;
  }
  if (normalized === 'NETWORK_ERROR' || normalized === 'PARSE_ERROR') {
    return YT_RT_FULL_TRANSCRIPT_RETRY_FAIL_MS;
  }
  return YT_RT_FULL_TRANSCRIPT_RETRY_MS;
}

function kickoffFullTranscriptLoad(key, refresh) {
  if (pendingTranscript) return;
  const now = Date.now();
  if (!refresh && now < (ytRtNextFullTranscriptTryAtByVideo.get(key) || 0)) return;

  // Fetch a replacement independently of playback, live capture and downloads.
  // Only accepting a complete, current track may retire the previous timeline.
  if (refresh) {
    stopTranscript?.();
    stopTranscript = null;
    ytRtCaptionTrackCache.delete(key);
    ytCaptionLastTrack = null;
    subtitleLoadNotice = '';
  }
  const revision = playbackRevision;
  const request = {};
  pendingTranscript = request;
  const current = () => revision === playbackRevision && ytRtEnabled && key === getCurrentYouTubeVideoKey();
  const stale = () => pendingTranscript !== request || !current();
  updateSubtitleLoadUi();
  if (!ytRtItems.length && !liveReader.hasDraft) {
    ytRtStatusText = '正在读取字幕，若无字幕请开启 CC';
    renderRealtimeSubtitleList();
  }

  if (!stopTranscript && location.pathname === '/watch' && (!ytRtHasFullTimeline || captionMode === '文字稿预译')) {
    stopTranscript = watchTranscript(key, {
      current: () => current() && !document.querySelector('.html5-video-player.ad-showing'),
      duration: () => getCurrentVideoElement()?.duration,
      accept: items => applyLoadedRealtimeItems(key, items, '文字稿预译')
    });
  }

  function failed(status) {
    if (stale()) return;
    const login = status === 'LOGIN_REQUIRED';
    if (login) stopTranscript?.();
    if (refresh && ytRtCanTranslate && !ytRtHasFullTimeline) translations.retryLiveCue(ytRtItems[ytRtActiveIndex]);
    ytRtNextFullTranscriptTryAtByVideo.set(key, Date.now() + resolveFullTranscriptRetryMs(status));
    const message = login ? '请登录 YouTube 后重试。' : '请稍后重试。';
    finishTranscriptLoad(refresh && ytRtItems.length ? '刷新失败，已保留现有字幕。' + message : subtitleLoadNotice);
    if (!ytRtItems.length && !liveReader.hasDraft) {
      ytRtStatusText = login
        ? '此视频需要登录 YouTube。登录后请点击「加载字幕」。'
        : status === 'NO_SUBTITLES'
          ? '未找到完整字幕，开启 CC 后可翻译实时字幕。'
          : '未能读取完整字幕，请点击「加载字幕」重试，或开启 CC。';
      renderRealtimeSubtitleList();
    }
  }

  request.timer = setTimeout(() => failed('TIMEOUT'), YT_RT_TRANSCRIPT_TIMEOUT_MS);
  tryLoadFullTranscriptOnce(key, refresh, stale).then(({ items, status }) => {
    if (stale()) return;
    if (items?.length) applyLoadedRealtimeItems(key, items);
    else failed(status);
  }, () => failed('NETWORK_ERROR'));
}

async function ensureRealtimeTranscriptLoaded(forceReload = false) {
  const videoKey = getCurrentYouTubeVideoKey();
  if (!videoKey || videoKey !== ytRtRouteKey || !ytRtEnabled) return;
  const revision = playbackRevision;
  if (document.querySelector('.html5-video-player.ad-showing')) {
    setPlaybackIndex(-1, false);
    if (forceReload) showToast('广告结束后请重试');
    return;
  }
  if (!forceReload && !ytRtHasFullTimeline && ytRtRequestedVideoKey !== videoKey && !isYouTubeCcEnabled() && !getCurrentYoutubeSubtitleText()) {
    if (ytRtStatusText !== '开启 YouTube 字幕或点击「加载字幕」开始翻译') {
      ytRtStatusText = '开启 YouTube 字幕或点击「加载字幕」开始翻译';
      renderRealtimeSubtitleList();
    }
    return;
  }
  ytRtRequestedVideoKey = videoKey;
  ytRtTranscriptLoadedVideoKey = videoKey;
  await ensureRealtimeTranslationCapability();
  if (revision !== playbackRevision || videoKey !== getCurrentYouTubeVideoKey() || !ytRtEnabled) return;
  if (forceReload || !ytRtHasFullTimeline) kickoffFullTranscriptLoad(videoKey, forceReload);
  if (ytRtHasFullTimeline) {
    syncRealtimeActiveItemByPlayback();
    return;
  }
  // Continue translating live CC while the full track is still loading.
  const subtitleText = getCurrentYoutubeSubtitleText();
  if (!subtitleText) {
    if (ytRtLastCaption) {
      ytRtLastCaption = '';
      // YouTube briefly clears the DOM as it scrolls a line. Allow the
      // replacement to arrive before treating a blank as a real pause.
      if (liveReader.hasDraft) scheduleLiveFlush(650);
    }
    return;
  }
  if (subtitleText === ytRtLastCaption) return;
  ytRtLastCaption = subtitleText;
  acceptLiveCaption(subtitleText, getCurrentVideoTimeSeconds());
}

function scheduleRealtimeSubtitleCapture() {
  if (ytRtDebounceTimer || !ytRtEnabled || ytRtHasFullTimeline) return;
  ytRtDebounceTimer = window.setTimeout(() => {
    ytRtDebounceTimer = 0;
    captureRealtimeSubtitleText();
  }, 60);
}

function captureRealtimeSubtitleText() {
  if (!ytRtEnabled) return;
  loadRealtimeTranscript(false)
    .then(() => {
      syncRealtimeActiveItemByPlayback(false);
    })
    .catch(() => {});
}

function getCurrentYoutubeSubtitleText() {
  const player = getCurrentVideoElement()?.closest('.html5-video-player');
  const captionRoots = (player || document).querySelectorAll('.ytp-caption-segment');
  if (!captionRoots.length) return '';
  const parts = [];
  captionRoots.forEach((node) => {
    if (!node || !node.textContent) return;
    const value = String(node.textContent).replace(/\s+/g, ' ').trim();
    if (value) parts.push(value);
  });
  if (!parts.length) return '';
  const merged = parts.join(' ');
  return merged.replace(/\s+/g, ' ').trim();
}

function getCurrentVideoElement() {
  return document.querySelector('ytd-reel-video-renderer[is-active] video, #movie_player video.html5-main-video') ||
    document.querySelector('video');
}

function getCurrentVideoTimeSeconds() {
  const video = getCurrentVideoElement();
  if (!video) return -1;
  const currentTime = Number(video.currentTime);
  return Number.isFinite(currentTime) ? currentTime : -1;
}

function isYouTubeCcEnabled() {
  const ccBtn = document.querySelector('.ytp-subtitles-button');
  if (!ccBtn) return false;
  const pressed = String(ccBtn.getAttribute('aria-pressed') || '').toLowerCase();
  return pressed === 'true';
}

function ensureYouTubeCcEnabled() {
  const ccBtn = document.querySelector('.ytp-subtitles-button');
  if (ccBtn) {
    const pressed = String(ccBtn.getAttribute('aria-pressed') || '').toLowerCase();
    if (pressed !== 'true') {
      ccBtn.click();
    }
    return true;
  }
  try {
    const moviePlayer = document.getElementById('movie_player');
    if (moviePlayer?.toggleSubtitles) {
      moviePlayer.toggleSubtitles();
      return true;
    }
  } catch (_) {}
  return false;
}

async function tryLoadFullTranscriptOnce(key, refresh, stale) {
  const track = await requestCaptionTrackFromBridge(key);
  if (stale()) return {};
  if (track?.status === 'LOGIN_REQUIRED') return { status: track.status };
  const fallbackUrl = track?.baseUrl ? '' : await findTimedtextUrlFromPerformanceWithRetry(key);
  if (!track?.baseUrl && !fallbackUrl) return { status: 'NO_SUBTITLES' };

  if (stale()) return {};
  const pageContext = await buildPageContextPayload(key, track, fallbackUrl, stale);
  if (stale()) return {};
  const bundle = await requestSubtitleBundle(key, track, fallbackUrl, pageContext, refresh);
  if (stale()) return {};
  const status = String(bundle?.status || '').toUpperCase();
  if (status === 'OK') {
    const items = mapSubtitleBundleToRealtimeItems(bundle, key);
    return items.length ? { items } : { status: 'PARSE_ERROR' };
  }
  if (refresh && (status === 'HTML_RESPONSE' || status === 'NO_SUBTITLES')) {
    return { items: await tryLoadSubtitlesViaBridgeFallback(key, track, fallbackUrl, stale), status };
  }
  return { status };
}

function seekVideoToItem(item) {
  const video = getCurrentVideoElement();
  if (!video) return;
  const seconds = Number(item?.videoTimeSeconds);
  if (!Number.isFinite(seconds) || seconds < 0) return;
  const clamped = Math.max(0, seconds);
  try {
    video.currentTime = clamped;
    const playPromise = video.play?.();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  } catch (_) {
    // ignore
  }
}

function readSubtitleDownload() {
  const videoId = getCurrentYouTubeVideoKey();
  const current = ytRtEnabled && videoId && videoId === ytRtTranscriptLoadedVideoKey;
  return {
    items: current ? (ytRtHasFullTimeline ? ytRtItems : liveArchive) : [],
    videoId, live: !ytRtHasFullTimeline, canTranslate: ytRtCanTranslate,
    title: document.querySelector('ytd-watch-metadata h1')?.textContent?.trim() || document.title || videoId
  };
}

function ensureRealtimeSubtitleUi() {
  let panel = document.getElementById(YT_RT_PANEL_ID);
  if (!panel) {
    panel = document.createElement('aside');
    panel.id = YT_RT_PANEL_ID;
    panel.setAttribute('aria-label', '字幕列表');
    panel.addEventListener('click', event => event.stopPropagation());
    panel.translate = false;
    document.body.appendChild(panel);
  }

  const hasPanelScaffold =
    Boolean(panel.querySelector('[data-yt-rt-list]')) &&
    Boolean(panel.querySelector('[data-yt-rt-load-cc]')) &&
    Boolean(panel.querySelector('[data-yt-rt-hide]')) &&
    Boolean(panel.querySelector('#yt-rt-download'));
  if (!hasPanelScaffold) {
    panel.innerHTML = `
      <div class="yt-rt-panel__header">
        <strong>字幕列表</strong>
        <div class="yt-rt-panel__actions">
          <button type="button" class="yt-rt-btn yt-rt-btn--ghost" data-yt-rt-load-cc>加载字幕</button>
          <button type="button" class="yt-rt-btn" data-yt-download aria-expanded="false" aria-controls="yt-rt-download">下载字幕</button>
          <button type="button" class="yt-rt-btn" data-yt-rt-hide title="收起字幕栏" aria-label="收起字幕栏">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>
          </button>
        </div>
        <div class="yt-rt-panel__meta">
          <span class="yt-rt-panel__title">实时翻译</span>
          <div class="yt-rt-position" role="group" aria-label="字幕位置">
            <button type="button" data-caption-position="below" title="在视频下方显示双语字幕">画面下方</button>
            <button type="button" data-caption-position="float" title="在画面上显示可拖动的字幕">悬浮</button>
            <button type="button" data-caption-position="sidebar" title="仅在右侧显示，收起侧栏时临时显示悬浮字幕">仅侧栏</button>
          </div>
        </div>
      </div>
      <div id="yt-rt-download" hidden></div>
      <div data-yt-status role="status"></div>
      <div class="yt-rt-panel__list" data-yt-rt-list></div>
    `;
    subtitleDownload?.close();
    subtitleDownload = mountSubtitleDownload(panel, readSubtitleDownload, translations, showToast);
    captionLayout.bind(panel, syncRealtimeOverlayLayout);
    setCaptionMode(captionMode);
    updateSubtitleLoadUi();
    if (ytRtItems.length) renderRealtimeSubtitleList();
  }

  const loadCcBtn = panel.querySelector('[data-yt-rt-load-cc]');
  const hideBtn = panel.querySelector('[data-yt-rt-hide]');
  if (loadCcBtn && loadCcBtn.dataset.ytRtBound !== '1') {
    loadCcBtn.dataset.ytRtBound = '1';
    loadCcBtn.addEventListener('click', async () => {
      if (loadCcBtn.disabled || pendingTranscript || !ytRtEnabled) return;
      loadCcBtn.disabled = true;
      try {
        ensureYouTubeCcEnabled();
        await loadRealtimeTranscript(true);
      } catch (error) {
        showToast(normalizeExtensionError(error));
      } finally {
        updateSubtitleLoadUi();
      }
    });
  }
  if (hideBtn && hideBtn.dataset.ytRtBound !== '1') {
    hideBtn.dataset.ytRtBound = '1';
    hideBtn.addEventListener('click', event => {
      event.stopPropagation();
      setRealtimePanelCollapsed(true);
      document.getElementById(YT_RT_PANEL_TOGGLE_ID)?.focus({ preventScroll: true });
    });
  }

  if (!document.getElementById(YT_RT_CONTROLS_ID)) {
    const controls = document.createElement('div');
    controls.id = YT_RT_CONTROLS_ID;
    controls.translate = false;
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', 'Book Club 字幕控制');
    controls.innerHTML = `
      <button id="${YT_RT_TOGGLE_ID}" type="button" aria-label="实时翻译">
        <span class="yt-rt-control-label">实时翻译</span>
        <span class="yt-rt-switch" aria-hidden="true"></span>
      </button>
      <button id="yt-rt-chinese-btn" type="button">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M1 10Q10 -3 19 10Q10 23 1 10Z"/>
          <circle cx="10" cy="10" r="2.8"/>
          <path class="yt-rt-eye-slash" d="M3 3l14 14"/>
          <path class="yt-rt-eye-mask" d="M7 10h6" stroke-width="3.5"/>
        </svg>
        <span class="yt-rt-control-label"></span>
      </button>
      <button id="${YT_RT_PANEL_TOGGLE_ID}" type="button" aria-controls="${YT_RT_PANEL_ID}">
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M11.5 3v14M14 7h1.5M14 10h1.5"/>
        </svg>
        <span class="yt-rt-control-label"></span>
      </button>`;
    chineseCaptions.bind(controls.querySelector('#yt-rt-chinese-btn'), refreshChineseCaptions);
    controls.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const id = event.target.closest('button')?.id;
      if (id === YT_RT_TOGGLE_ID) setRealtimeEnabled(!ytRtEnabled);
      if (id === YT_RT_PANEL_TOGGLE_ID) toggleRealtimePanel();
    });
    controls.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
    document.body.appendChild(controls);
  }
  syncRealtimePanelVisibility();

  let overlay = document.getElementById(YT_RT_OVERLAY_ID);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = YT_RT_OVERLAY_ID;
    overlay.translate = false;
    overlay.innerHTML = `
      <button type="button" class="yt-rt-overlay__drag-handle" data-yt-rt-overlay-drag title="拖动字幕位置" aria-label="拖动字幕位置"></button>
      <div class="yt-rt-overlay__lines">
        <div class="yt-rt-overlay__source" data-yt-rt-source></div>
        <div class="yt-rt-overlay__translation" data-yt-rt-translation></div>
      </div>
    `;
    document.body.appendChild(overlay);
    enableRealtimeOverlayDrag(overlay);
    renderRealtimeSubtitleOverlay(ytRtItems[ytRtActiveIndex]);
    const overlaySource = overlay.querySelector('[data-yt-rt-source]');
    overlaySource?.addEventListener('click', (event) => {
      const target = event.target;
      const word = target?.dataset?.ytWord || '';
      if (!word) return;
      event.preventDefault();
      event.stopPropagation();
      const video = getCurrentVideoElement();
      if (video && !video.paused) video.pause();
      const anchorRect =
        target instanceof HTMLElement ? target.getBoundingClientRect() : null;
      startEcdictLookup(word, anchorRect, { anchorElement: target, item: ytRtItems[ytRtActiveIndex], offset: Number(target.dataset.offset) });
    });
  }
}

function resetLiveCaptions() {
  clearTimeout(liveTimer);
  clearTimeout(liveReleaseTimer);
  liveReader.reset();
  ytRtLastCaption = '';
}

function holdLiveSentence(item) {
  clearTimeout(liveReleaseTimer);
  const duration = Math.max(3200, Math.min(8500, item.source.length * 55));
  liveReleaseTimer = setTimeout(() => {
    if (!ytRtHasFullTimeline && ytRtItems[ytRtActiveIndex] === item) setPlaybackIndex(-1, false);
  }, duration);
}

function publishLiveSentences(sentences) {
  if (!sentences.length || !ytRtEnabled || ytRtHasFullTimeline ||
      ytRtTranscriptLoadedVideoKey !== getCurrentYouTubeVideoKey()) return;
  for (const sentence of sentences) {
    sentence.id = 'live-' + (++liveSequence);
    liveArchive.push(sentence);
    ytRtItems.push(sentence);
  }
  if (ytRtItems.length > 200) ytRtItems.splice(0, ytRtItems.length - 200);
  renderRealtimeSubtitleList(undefined, true);
  setPlaybackIndex(ytRtItems.length - 1, true);
  holdLiveSentence(ytRtItems.at(-1));
  queueWindow(ytRtActiveIndex);
}

function scheduleLiveFlush(delay) {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => publishLiveSentences(liveReader.flush()), delay);
}

function acceptLiveCaption(source, seconds) {
  const text = normalizeCaptionText(source);
  if (!text || seconds < 0) return;
  if (!captionMode) setCaptionMode('实时 CC');
  clearTimeout(liveTimer);
  const finished = liveReader.push({ source: text, videoTimeSeconds: seconds });
  publishLiveSentences(finished);
  if (liveReader.hasDraft) {
    if (!ytRtItems.length && ytRtStatusText !== '正在整理第一句字幕…') {
      ytRtStatusText = '正在整理第一句字幕…';
      renderRealtimeSubtitleList();
    }
    const rate = getCurrentVideoElement()?.playbackRate || 1;
    scheduleLiveFlush(Math.max(2200, 4200 / rate));
  }
}

function renderRealtimeSubtitleOverlay(item) {
  const overlay = document.getElementById(YT_RT_OVERLAY_ID);
  if (!overlay) return;
  const sourceEl = overlay.querySelector('[data-yt-rt-source]');
  const translationEl = overlay.querySelector('[data-yt-rt-translation]');
  if (!ytRtEnabled || !item) {
    sourceEl.textContent = '';
    translationEl.textContent = '';
    overlay.classList.remove('is-active');
    syncRealtimeOverlayLayout();
    return;
  }

  const source = String(item.source || '').trim();
  if (sourceEl.textContent !== source) sourceEl.innerHTML = buildRealtimeSourceHtml(source);
  const available = ytRtCanTranslate !== false;
  translationEl.classList.toggle('is-loading', available && !item.translation);
  chineseCaptions.render(translationEl, available ? item : null,
    available ? item.error || translationNotice || '翻译中' : '');
  overlay.classList.add('is-active');
  syncRealtimeOverlayLayout();
}

function renderRealtimeSubtitleList(pageStart, appendLive = false) {
  subtitleDownload?.refresh();
  updateSubtitleLoadUi();
  updateRealtimeToggleUi();
  const listEl = document.querySelector(`#${YT_RT_PANEL_ID} [data-yt-rt-list]`);
  if (!listEl) return;
  // Keep completed live rows in place so selection and scroll don't jump.
  const rendered = new Set();
  if (appendLive) {
    const keep = new Set(ytRtItems.map(item => item.id));
    for (const row of Array.from(listEl.children)) {
      if (keep.has(row.dataset.ytRtItemId)) rendered.add(row.dataset.ytRtItemId);
      else row.remove();
    }
  } else {
    listEl.replaceChildren();
  }
  if (!ytRtItems.length) {
    const empty = document.createElement('div');
    empty.className = 'yt-rt-empty';
    empty.textContent = ytRtStatusText || '等待字幕...';
    listEl.appendChild(empty);
    return;
  }
  // Limit mounted rows on multi-hour videos. The full timeline stays seekable.
  const start = Math.max(0, Math.min(ytRtItems.length - 240, pageStart ?? (ytRtActiveIndex - 80)));
  const items = ytRtItems.slice(start, start + 240);
  function pageButton(text, offset) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'yt-rt-btn';
    button.textContent = text;
    button.addEventListener('click', () => {
      renderRealtimeSubtitleList(offset);
      listEl.scrollTop = offset < start ? listEl.scrollHeight : 0;
    });
    listEl.appendChild(button);
  }
  if (start > 0) pageButton('前面的字幕', start - 240);
  items.forEach((item) => {
    if (rendered.has(item.id)) return;
    const row = document.createElement('article');
    row.className = 'yt-rt-item';
    row.dataset.ytRtItemId = item.id || '';
    if (item.id && item.id === ytRtActiveItemId) {
      row.classList.add('is-active');
    }

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'yt-rt-item__play';
    const time = formatTime(item.videoTimeSeconds * 1000);
    playBtn.title = '跳转并播放';
    playBtn.setAttribute('aria-label', '从 ' + time + ' 播放');
    playBtn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 2.5 13 8 4 13.5z"/></svg>';
    playBtn.append(time);
    playBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      setRealtimeActiveById(item.id, true);
      seekVideoToItem(item);
    });

    const source = document.createElement('div');
    source.className = 'yt-rt-item__source';
    source.innerHTML = buildRealtimeSourceHtml(item.source);
    source.addEventListener('click', (event) => {
      const target = event.target;
      const word = target?.dataset?.ytWord || '';
      if (!word) return;
      event.preventDefault();
      event.stopPropagation();
      const video = getCurrentVideoElement();
      if (video && !video.paused) video.pause();
      const anchorRect =
        target instanceof HTMLElement ? target.getBoundingClientRect() : null;
      startEcdictLookup(word, anchorRect, { anchorElement: target, item, offset: Number(target.dataset.offset) });
    });

    row.addEventListener('click', (event) => {
      if (event.target?.closest?.('.yt-rt-item__play')) return;
      setRealtimeActiveById(item.id, false);
    });

    row.appendChild(playBtn);
    row.appendChild(source);
    const translation = document.createElement('div');
    translation.className = 'yt-rt-item__translation';
    renderRowTranslation(translation, item);
    row.appendChild(translation);
    listEl.appendChild(row);
  });
  if (start + 240 < ytRtItems.length) pageButton('后面的字幕', start + 240);
}

function buildRealtimeSourceHtml(text) {
  const raw = String(text || '');
  if (!raw) return '';
  let cursor = 0, html = '';
  for (const match of raw.matchAll(/[A-Za-z]+(?:['’‘-][A-Za-z]+)*/g)) {
    const word = match[0];
    html += escapeHtml(raw.slice(cursor, match.index));
    html += `<span class="yt-rt-source-word" data-offset="${match.index}" data-yt-word="${escapeAttr(word)}">${escapeHtml(word)}</span>`;
    cursor = match.index + word.length;
  }
  return html + escapeHtml(raw.slice(cursor));
}

function escapeHtml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str = '') {
  return String(str).replace(/"/g, '&quot;');
}

function enablePanelDrag(panel) {
  const header = panel.querySelector('.deepseek-panel__header');
  if (!header) return;

  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;
  const margin = 8;

  const onMouseMove = (event) => {
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const width = panel.offsetWidth || 0;
    const height = panel.offsetHeight || 0;
    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const maxTop = Math.max(margin, window.innerHeight - height - margin);
    const left = Math.min(Math.max(margin, startLeft + dx), maxLeft);
    const top = Math.min(Math.max(margin, startTop + dy), maxTop);
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  };

  const onMouseUp = () => {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
  };

  header.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('[data-close]')) return;
    event.preventDefault();
    const rect = panel.getBoundingClientRect();
    startX = event.clientX;
    startY = event.clientY;
    startLeft = rect.left;
    startTop = rect.top;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.left = `${startLeft}px`;
    panel.style.top = `${startTop}px`;
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  });
}

}
