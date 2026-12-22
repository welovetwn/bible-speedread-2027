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
  onHighlight: null,      // (verseIndex|null) => void 高亮回呼
  INTRO_MS: 3000,         // 開頭朗讀書卷章數秒數（VerseTimingEstimator.DEFAULT_INTRO_MS）

  init() {
    if (AudioPlayer.el) return;
    const el = document.createElement('audio');
    el.preload = 'none';
    el.addEventListener('timeupdate', AudioPlayer.onProgress);
    el.addEventListener('durationchange', AudioPlayer.onProgress);
    el.addEventListener('ended', () => AudioPlayer.updateBar());
    el.addEventListener('pause', () => AudioPlayer.updateBar());
    el.addEventListener('play', () => AudioPlayer.updateBar());
    el.addEventListener('error', () => {
      const st = document.getElementById('playerStatus');
      if (st && AudioPlayer.chapterKey) st.textContent = '播放失敗，請稍後再試';
    });
    document.body.appendChild(el);
    AudioPlayer.el = el;
  },

  // 播放或切換暫停/繼續（對應 Android AudioPlayerController.play）
  async playChapter(ref, verseLengths, onHighlight) {
    AudioPlayer.init();
    const key = ref.bookCode + '-' + ref.chapter;
    if (AudioPlayer.chapterKey === key) {
      if (AudioPlayer.el.paused) AudioPlayer.el.play().catch(() => {});
      else AudioPlayer.el.pause();
      AudioPlayer.updateBar();
      return;
    }
    const map = await Data.loadMp3Map();
    const entry = (map.books[ref.bookCode] || [])[ref.chapter - 1];
    if (!entry || !entry.mp3) {
      toast('找不到本章音訊');
      return;
    }
    AudioPlayer.chapterKey = key;
    AudioPlayer.title = ref.bookName + ' 第' + ref.chapter + '章';
    AudioPlayer.verseLengths = verseLengths;
    AudioPlayer.onHighlight = onHighlight;
    AudioPlayer.el.src = entry.mp3;
    AudioPlayer.el.playbackRate = Store.getSettings().playbackSpeed || 1;
    AudioPlayer.el.play().catch(err => toast('播放失敗：' + err.message));
    AudioPlayer.updateBar(true);
  },

  pause() { if (AudioPlayer.el) AudioPlayer.el.pause(); },

  stop() {
    if (!AudioPlayer.el) return;
    AudioPlayer.el.pause();
    AudioPlayer.el.removeAttribute('src');
    AudioPlayer.el.load();
    AudioPlayer.chapterKey = null;
    AudioPlayer.title = null;
    AudioPlayer.verseLengths = [];
    if (AudioPlayer.onHighlight) AudioPlayer.onHighlight(null);
    AudioPlayer.onHighlight = null;
    AudioPlayer.updateBar();
    AudioPlayer.notify();
  },

  setSpeed(v) {
    Store.setSettings({ playbackSpeed: v });
    if (AudioPlayer.el) AudioPlayer.el.playbackRate = v;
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
      AudioPlayer.onHighlight(AudioPlayer.estimateVerseIndex(AudioPlayer.verseLengths, pos, dur));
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
    document.getElementById('playerLabel').textContent = AudioPlayer.title || '';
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
    document.getElementById('playerPause').textContent = el.paused ? '▶' : '⏸';
    AudioPlayer.notify();
  },
};

function fmtTime(sec) {
  sec = Math.floor(sec || 0);
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

// 播放器按鈕
document.getElementById('playerPause').addEventListener('click', () => {
  if (!AudioPlayer.el) return;
  if (AudioPlayer.el.paused) AudioPlayer.el.play().catch(() => {});
  else AudioPlayer.el.pause();
});
document.getElementById('playerStop').addEventListener('click', () => AudioPlayer.stop());
