/* 音訊播放：HTML5 <audio> 串流遠東福音會官方 MP3。
   - 只串流不下載；MP3 URL 由建置期 tools/resolve-audio.mjs 預解析
   - VerseTimingEstimator 移植：依各節字數比例估算目前播放經節並高亮
   注意：估算僅為近似，音訊無官方逐節時間軸 */
'use strict';

const AudioPlayer = {
  el: null,               // <audio> 元素
  chapterKey: null,       // 'GEN-1'
  title: null,
  verseLengths: [],       // 目前章節各節字數
  onHighlight: null,      // (chapterKey, verseIndex|null) => void 高亮回呼
  playlist: [],
  playlistKey: null,
  playlistIndex: -1,
  playToken: 0,
  INTRO_MS: 3000,         // 開頭朗讀書卷章數秒數（VerseTimingEstimator.DEFAULT_INTRO_MS）

  init() {
    if (AudioPlayer.el) return;
    const el = document.createElement('audio');
    el.preload = 'none';
    el.addEventListener('timeupdate', AudioPlayer.onProgress);
    el.addEventListener('durationchange', AudioPlayer.onProgress);
    el.addEventListener('ended', () => AudioPlayer.onEnded());
    el.addEventListener('pause', () => AudioPlayer.updateBar());
    el.addEventListener('play', () => AudioPlayer.updateBar());
    el.addEventListener('error', () => {
      const st = document.getElementById('playerStatus');
      if (st && AudioPlayer.chapterKey) st.textContent = '播放失敗，請稍後再試';
    });
    document.body.appendChild(el);
    AudioPlayer.el = el;
  },

  isPlaylist(keys) {
    return !!AudioPlayer.playlistKey && AudioPlayer.playlistKey === keys.join('|');
  },

  toggle() {
    if (!AudioPlayer.el) return;
    if (AudioPlayer.el.paused) AudioPlayer.el.play().catch(() => {});
    else AudioPlayer.el.pause();
    AudioPlayer.updateBar();
  },

  // 播放或切換暫停/繼續（對應 Android AudioPlayerController.play）
  async playChapter(ref, verseLengths, onHighlight) {
    const callback = onHighlight ? (chapterKey, verseIdx) => onHighlight(verseIdx) : null;
    return AudioPlayer.playPlaylist([{ ref, verseLengths }], 0, callback);
  },

  async playPlaylist(items, startIndex, onHighlight) {
    AudioPlayer.init();
    const playlist = items.map(item => ({
      ref: item.ref,
      verseLengths: item.verseLengths || [],
      key: item.ref.bookCode + '-' + item.ref.chapter,
    }));
    if (!playlist.length || startIndex < 0 || startIndex >= playlist.length) return;
    const playlistKey = playlist.map(item => item.key).join('|');
    const selectedKey = playlist[startIndex].key;
    if (AudioPlayer.playlistKey === playlistKey && AudioPlayer.chapterKey === selectedKey) {
      AudioPlayer.toggle();
      return;
    }
    AudioPlayer.playlist = playlist;
    AudioPlayer.playlistKey = playlistKey;
    AudioPlayer.onHighlight = onHighlight || null;
    await AudioPlayer.playAt(startIndex);
  },

  async playAt(index) {
    const item = AudioPlayer.playlist[index];
    if (!item) {
      AudioPlayer.stop();
      return;
    }
    const token = ++AudioPlayer.playToken;
    let map;
    try {
      map = await Data.loadMp3Map();
    } catch (e) {
      if (token === AudioPlayer.playToken) toast('音訊對應表載入失敗');
      return;
    }
    if (token !== AudioPlayer.playToken) return;
    const entry = (map.books[item.ref.bookCode] || [])[item.ref.chapter - 1];
    if (!entry || !entry.mp3) {
      toast('找不到本章音訊');
      AudioPlayer.stop();
      return;
    }
    AudioPlayer.playlistIndex = index;
    AudioPlayer.chapterKey = item.key;
    AudioPlayer.title = item.ref.bookName + ' 第' + item.ref.chapter + '章';
    AudioPlayer.verseLengths = item.verseLengths;
    AudioPlayer.el.src = entry.mp3;
    AudioPlayer.el.playbackRate = Store.getSettings().playbackSpeed || 1;
    if (AudioPlayer.onHighlight) AudioPlayer.onHighlight(item.key, null);
    const playPromise = AudioPlayer.el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(err => {
        if (err && err.name === 'AbortError') return;
        toast('播放失敗：' + err.message);
      });
    }
    AudioPlayer.updateBar(true);
  },

  onEnded() {
    if (!AudioPlayer.chapterKey) return;
    if (AudioPlayer.playlistIndex >= 0 && AudioPlayer.playlistIndex < AudioPlayer.playlist.length - 1) {
      AudioPlayer.playAt(AudioPlayer.playlistIndex + 1);
      return;
    }
    AudioPlayer.updateBar();
  },

  pause() { if (AudioPlayer.el) AudioPlayer.el.pause(); },

  stop() {
    if (!AudioPlayer.el) return;
    AudioPlayer.playToken++;
    AudioPlayer.el.pause();
    AudioPlayer.el.removeAttribute('src');
    AudioPlayer.el.load();
    AudioPlayer.chapterKey = null;
    AudioPlayer.title = null;
    AudioPlayer.verseLengths = [];
    AudioPlayer.playlist = [];
    AudioPlayer.playlistKey = null;
    AudioPlayer.playlistIndex = -1;
    if (AudioPlayer.onHighlight) AudioPlayer.onHighlight(null, null);
    AudioPlayer.onHighlight = null;
    AudioPlayer.updateBar();
    AudioPlayer.notify();
  },

  setSpeed(v) {
    Store.setSettings({ playbackSpeed: v });
    if (AudioPlayer.el) AudioPlayer.el.playbackRate = v;
    AudioPlayer.updateBar();
  },

  SPEED_STEPS: [1, 1.25, 1.5, 2],
  cycleSpeed() {
    const cur = Store.getSettings().playbackSpeed || 1;
    const idx = AudioPlayer.SPEED_STEPS.indexOf(cur);
    AudioPlayer.setSpeed(AudioPlayer.SPEED_STEPS[(idx + 1) % AudioPlayer.SPEED_STEPS.length]);
  },

  // VerseTimingEstimator 移植
  estimateVerseIndex(lengths, positionMs, durationMs) {
    if (!lengths.length || durationMs <= 0 || positionMs < 0) return null;
    const totalChars = lengths.reduce((a, b) => a + b, 0);
    if (totalChars <= 0 || positionMs < AudioPlayer.INTRO_MS) return null;
    const effective = durationMs - AudioPlayer.INTRO_MS;
    if (effective <= 0) return null;
    const fraction = Math.min(1, Math.max(0, (positionMs - AudioPlayer.INTRO_MS) / effective));
    const target = fraction * totalChars;
    let cum = 0;
    for (let i = 0; i < lengths.length; i++) {
      cum += lengths[i];
      if (target < cum) return i;
    }
    return lengths.length - 1;
  },

  onProgress() {
    if (!AudioPlayer.el || !AudioPlayer.chapterKey) return;
    const pos = AudioPlayer.el.currentTime * 1000;
    const dur = AudioPlayer.el.duration ? AudioPlayer.el.duration * 1000 : 0;
    if (AudioPlayer.onHighlight && dur > 0) {
      AudioPlayer.onHighlight(AudioPlayer.chapterKey, AudioPlayer.estimateVerseIndex(AudioPlayer.verseLengths, pos, dur));
    }
    AudioPlayer.updateBar();
  },

  notify() { document.dispatchEvent(new Event('audiostate')); },

  updateBar(loading) {
    const bar = document.getElementById('player');
    if (!bar) return;
    if (!AudioPlayer.chapterKey) {
      bar.hidden = true;
      document.body.classList.remove('playing');
      return;
    }
    bar.hidden = false;
    document.body.classList.add('playing');
    const playlistPos = AudioPlayer.playlist.length > 1 && AudioPlayer.playlistIndex >= 0
      ? '（' + (AudioPlayer.playlistIndex + 1) + '/' + AudioPlayer.playlist.length + '）'
      : '';
    document.getElementById('playerLabel').textContent = (AudioPlayer.title || '') + playlistPos;
    const el = AudioPlayer.el;
    const st = document.getElementById('playerStatus');
    if (loading || (el.readyState < 2 && !el.paused)) {
      st.textContent = '載入中…';
    } else if (el.duration) {
      st.textContent = fmtTime(el.currentTime) + ' / ' + fmtTime(el.duration) +
        (el.playbackRate !== 1 ? '・' + el.playbackRate + 'x' : '');
    } else {
      st.textContent = el.paused ? '已暫停' : '';
    }
    const speedBtn = document.getElementById('playerSpeed');
    if (speedBtn) {
      const rate = Store.getSettings().playbackSpeed || 1;
      speedBtn.textContent = rate + 'x';
      speedBtn.setAttribute('aria-label', '播放速度 ' + rate + ' 倍，點按切換');
    }
    const pauseBtn = document.getElementById('playerPause');
    pauseBtn.textContent = el.paused ? '▶' : '⏸';
    pauseBtn.setAttribute('aria-label', el.paused ? '繼續播放' : '暫停');
    AudioPlayer.notify();
  },
};

function fmtTime(sec) {
  sec = Math.floor(sec || 0);
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

// 播放器按鈕
document.getElementById('playerPause').addEventListener('click', () => AudioPlayer.toggle());
document.getElementById('playerStop').addEventListener('click', () => AudioPlayer.stop());
document.getElementById('playerSpeed').addEventListener('click', () => AudioPlayer.cycleSpeed());
