// The lyrics window's page: RNPN's now-playing page, rebuilt to draw cheaply (LYRICS-WINDOW.md).
import { host, ncmFetch, request, on, send, log } from './bus.js';
import { setPosition, setPlaying } from './clock.js';
import { mountLyrics } from './lyrics.js';
import { parseLyrics } from './parse.js';
import { mountSide, layoutSide, applyVolume } from './side.js';
import { mountAppearance } from './appearance.js';
import { mountTools } from './tools.js';
import { state, set, watch } from './state.js';
import './settings.js';

const LYRIC_API = (id) => `https://music.163.com/api/song/lyric/v1?tv=0&lv=0&rv=0&kv=0&yv=0&ytv=0&yrv=0&cp=false&id=${encodeURIComponent(id)}`;

export function collapse() {
  host('close');
}

// --- page ------------------------------------------------------------------------------------
async function loadTemplate() {
  const html = await (await fetch('template.html')).text();
  document.body.insertAdjacentHTML('afterbegin', html);
  // the lyric column is built by lyrics.js
  for (const sel of ['.rnp-lyrics', '.rnp-lyrics-switch', '.rnp-lyrics-scrollbar']) document.querySelector(`#rnp-view .lyric > ${sel}`)?.remove();
}

// RNPN's body classes that the settings do not change (its stylesheet keys on them).
// mq-playing is NCM's class for its now-playing page being shown, not for music playing.
const BASE_CLASSES = ['refined-now-playing', 'no-material-you-theme', 'is-osx-tag', 'rnp-lyric-page-open', 'mq-playing', 'no-exclusive-mode',
  'rnp-current-lyric-alignment-50', 'rnp-song-alias-display-alias-first'];

// --- colour scheme, accent, text effect, background, window states: appearance.js ----------------------

// --- lyrics for the current track -----------------------------------------------------------------
const lyricCache = new Map();
let lyricFor = '';
function lyricKey(track) {
  const id = typeof track === 'string' ? track : (track?.id || '');
  if (!id || id === '0') return '';
  const kind = typeof track === 'object' && track
    ? (track.cloud ? 'cloud' : track.cloudSong ? 'cloud-match' : 'std')
    : 'std';
  return `${id}:${kind}`;
}
async function loadLyrics(track) {
  const id = typeof track === 'string' ? track : (track?.id || '');
  const cloud = !!(typeof track === 'object' && track?.cloud);
  const cloudSong = !!(typeof track === 'object' && track?.cloudSong);
  const key = lyricKey(track);
  if (key && key === lyricFor) return;
  // a track with no id (a local file) has no lyrics here: the column shows its empty state
  if (!key) { lyricFor = ''; set('lyrics', null); return; }
  lyricFor = key;
  if (lyricCache.has(key)) { set('lyrics', lyricCache.get(key)); return; }
  // the previous song's lyrics must not stay up (or be copied) while this one's are fetched
  if (state.lyrics) set('lyrics', null);
  try {
    let parsed = null;
    if (cloud) {
      const raw = await request('cloudLyric', { id });
      // a late reply for a track already skipped changes nothing
      if (lyricFor !== key) return;
      if (!raw || (raw.code != null && raw.code !== 200)) {
        if (lyricFor === key) lyricFor = '';
        set('lyrics', null);
        return;
      }
      if (raw?.data === -400) { set('lyrics', null); return; }
      parsed = parseLyrics(raw, id);
    } else {
      const raw = await ncmFetch(LYRIC_API(id));
      // a late reply for a track already skipped changes nothing
      if (lyricFor !== key) return;
      if (raw?.data !== -400) parsed = parseLyrics(raw, id);
      if (cloudSong && !parsed?.lyrics?.length) {
        const cloudRaw = await request('cloudLyric', { id }).catch(() => null);
        if (lyricFor !== key) return;
        if (cloudRaw && cloudRaw?.data !== -400 && (cloudRaw?.code == null || cloudRaw.code === 200)) {
          const cloudParsed = parseLyrics(cloudRaw, id);
          if (cloudParsed?.lyrics?.length) parsed = cloudParsed;
        }
      }
      if (!parsed) { set('lyrics', null); return; }
    }
    lyricCache.set(key, parsed);
    if (lyricCache.size > 20) lyricCache.delete(lyricCache.keys().next().value);
    set('lyrics', parsed);
  } catch (e) {
    // Only the current track's failure clears lyricFor, so retryLyrics fetches it again (a newer
    // track's request keeps its own).
    if (lyricFor === key) lyricFor = '';
    log('lyrics fetch failed:', id, String(e?.message || e));
  }
}

// A failed fetch is tried again when the window is shown or a snapshot arrives (loadLyrics does
// nothing for a track that is loaded or loading).
function retryLyrics() {
  if (state.track) loadLyrics(state.track);
}

// --- messages ---------------------------------------------------------------------------------------
function applySnapshot(m) {
  if (m.track) set('track', m.track);
  // rebased: the clock must not count the time the window was closed as played
  if (typeof m.playing === 'boolean') setPlaying(m.playing);
  if (typeof m.liked === 'boolean') set('liked', m.liked);
  if (m.mode) set('mode', m.mode);
  if (typeof m.volume === 'number') applyVolume(m.volume);
  set('roaming', !!m.roaming);
  if (m.dislikeIcon) set('dislikeIcon', m.dislikeIcon);
  retryLyrics();
}

on('snapshot', applySnapshot);
on('track', (m) => { const { t, ...track } = m; set('track', track); });
on('liked', (m) => set('liked', !!m.v));
on('mode', (m) => set('mode', m.v));
on('volume', (m) => applyVolume(Number(m.v)));
on('roaming', (m) => { set('roaming', !!m.v); if (m.icon) set('dislikeIcon', m.icon); });
on('hello', () => send('snapshot'));
// every open starts on the lyrics, whatever view the window was left in
on('open', (m) => { if (m.version) set('version', m.version); set('view', 'lyrics'); });
on('host.window', (m) => {
  const was = state.window.visible;
  set('window', { w: m.w, h: m.h, visible: !!m.visible, fullscreen: !!m.fullscreen });
  document.body.classList.toggle('bncm-fullscreen', !!m.fullscreen);
  if (m.visible && !was) { send('snapshot'); retryLyrics(); }
});
// Covered by another window, on another Space or behind the lock screen, WebKit stops drawing the
// shown window: the bridge holds progress until it is drawn again (state.window.visible, the
// relay's open and close, is left alone).
document.addEventListener('visibilitychange', () => {
  if (state.window.visible) send('drawn', { v: document.visibilityState === 'visible' });
});
on('host.cover', (m) => {
  // a failed download: no cover and no background, but the url is recorded so the same track does
  // not show the spinner again (a later resize or setting retries it)
  if (m.failed) set('cover', { url: m.url, failed: true, cover: null, bg: null });
  else set('cover', { url: m.url, cover: m.cover, bg: m.bg });
});

watch('track', (t, old) => {
  if (!t) return;
  if (!old || t.id !== old.id) { setPosition(0, 'jump'); loadLyrics(t); }
  else if (lyricKey(t) !== lyricKey(old)) loadLyrics(t);
});

// --- keyboard ---------------------------------------------------------------------------------------
document.addEventListener('keydown', (e) => {
  if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return;
  if (e.key === 'Escape') {
    if (document.dispatchEvent(new CustomEvent('bncm-escape', { cancelable: true }))) collapse();
    e.preventDefault();
  } else if (e.key === 'w' && e.metaKey) {
    collapse();
    e.preventDefault();
  } else if (e.code === 'KeyF' && e.metaKey && e.ctrlKey) {
    // ⌃⌘F, macOS's full screen: NCM's, which the window follows (the host)
    host('toggleFullscreen');
    e.preventDefault();
  } else if (e.key === ' ' && !e.metaKey && !e.ctrlKey) {
    send('toggle');
    e.preventDefault();
  }
});

// A link or file dropped on the window must not navigate the page away.
for (const type of ['dragover', 'drop']) document.addEventListener(type, (e) => e.preventDefault());

// --- start -----------------------------------------------------------------------------------------
async function start() {
  await loadTemplate();
  document.body.classList.add(...BASE_CLASSES);
  mountSide({ collapse });
  mountLyrics(document.querySelector('#rnp-view .lyric'));
  mountTools({ collapse });
  mountAppearance();
  document.querySelector('#rnp-view .rnp-control-thumb')?.addEventListener('click', collapse);
  // RNPN shows the bottom handle when the pointer is near the bottom edge
  document.addEventListener('mousemove', (e) => {
    document.querySelector('#rnp-view')?.classList.toggle('rnp-control-thumb-visible', innerHeight - e.clientY < 80);
  }, { passive: true });
  window.addEventListener('resize', () => layoutSide());
  host('ready');
  send('snapshot');
}

start().catch((e) => log('start failed:', String(e?.stack || e)));
