/* App 主程式：hash routing、視圖渲染、主題、安裝提示、toast。
   步驟 3：今日讀經（含經文、回報、統計）、月曆、補打卡已接上真實資料。 */
'use strict';

const view = document.getElementById('view');

// ---------- 小工具 ----------
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// loginId 格式驗證：與後端 normalizeLoginId_ / requireLoginId_ 規則一致
// （trim → NFKC → 小寫；3–32 字；開頭中英文或數字，之後可用 . _ -）
// 回傳錯誤訊息字串；合法回傳 ''
function validateLoginIdFormat(value) {
  const normalized = String(value == null ? '' : value).trim().normalize('NFKC').toLowerCase();
  const len = Array.from(normalized).length;
  if (!len) return '請填寫帳號 ID';
  if (len < 3) return '帳號 ID 至少 3 字；中文姓名若只有 2 字，請加數字或英文（例如 小明01）';
  if (len > 32) return '帳號 ID 最多 32 字';
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(normalized)) return '開頭須為中文、英文或數字，之後只能含中英文、數字與 . _ -（不可空白或特殊符號）';
  return '';
}

// 成員顯示名：已綁定帳號的成員加註 @loginId 消歧義（guest 無 loginId）
function memberLabel(m) {
  const name = m.displayName || '';
  return m.loginId ? name + ' (@' + m.loginId + ')' : name;
}

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function placeholder(icon, title, note) {
  return '<div class="placeholder"><div class="pi">' + icon + '</div>' +
    '<h1>' + title + '</h1><p>' + note + '</p></div>';
}

// ---------- 日期工具 ----------
function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function fmtDate(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function addDays(dateStr, days) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() + days);
  return fmtDate(d);
}
// 2026-12-22 → 2026-12-22(二)
function dateWithWeekday(dateStr) {
  const w = '日一二三四五六'[parseDate(dateStr).getDay()];
  return dateStr + '(' + w + ')';
}

// ---------- 頁面狀態 ----------
const state = {
  todayDate: Data.todayStr(),   // 今日頁目前檢視的日期
  calMonth: Data.todayStr().substring(0, 7),  // 月曆目前月份 yyyy-MM
  calSelected: Data.todayStr(), // 月曆選取日期
  groupDate: Data.todayStr(),   // 小組每日狀態檢視日期
};

function statusText(s) {
  return s === 'done' ? '已完成' : s === 'not_completed' ? '尚未完成' : '尚未回報';
}

const BIBLE_FONT_SIZES = [19, 22, 25, 28];
function bibleFontSize() {
  const size = Number(Store.getSettings().bibleFontSize);
  return BIBLE_FONT_SIZES.includes(size) ? size : 19;
}
function applyBibleFontSize() {
  document.documentElement.style.setProperty('--fs', bibleFontSize() + 'px');
}

// 回報／清除（補打卡共用）
function reportDay(planId, planDate, status) {
  const cur = Store.getProgress(planId)[planDate];
  if (cur === status) {
    Store.setDayStatus(planId, planDate, 'none');
    toast('已清除回報');
  } else {
    Store.setDayStatus(planId, planDate, status);
    toast(status === 'done' ? '已標記完成' : '已尚未完成');
  }
  Sync.syncQuietly(); // 已加入小組時背景同步
}

// 共用經文渲染：今日頁與月曆明細共用。每章附音訊播放鈕與官方頁面連結，
// 播放中依 VerseTimingEstimator 估算高亮目前經節。
async function renderChaptersInto(entry, container) {
  container.innerHTML = '<div class="box muted">經文載入中…</div>';
  try {
    const chapters = await Data.chaptersFor(entry.readingText);
    if (!container.isConnected) return;
    const items = chapters.map(ch => ({ ref: ch.ref, verseLengths: ch.verses.map(v => v.text.length) }));
    const keys = items.map(item => item.ref.bookCode + '-' + item.ref.chapter);
    const highlightCallback = (chapterKey, verseIdx) => highlightVerse(container, chapterKey, verseIdx);
    if (AudioPlayer.isPlaylist(keys)) AudioPlayer.onHighlight = highlightCallback;
    // 連續播放全部：今日頁改放讀經內容卡的 playAllSlot；無 slot 的頁面（月曆明細）沿用獨立控制盒
    const playAllSlot = document.getElementById('playAllSlot');
    const useSlot = !!(playAllSlot && chapters.length > 1);
    if (useSlot) {
      playAllSlot.innerHTML = '<button type="button" class="btn playlist-all" aria-label="從第 1 章開始連續播放全部">▶ 連續播放全部</button>';
    }
    const playlistHeader = !useSlot && chapters.length > 1
      ? '<div class="box playlist-controls"><div class="playlist-copy"><strong>有聲聖經連續播放</strong>' +
        '<div class="muted">共 ' + chapters.length + ' 章；從任一章開始會自動接續播完今日範圍。</div></div>' +
        '<button type="button" class="btn playlist-all" aria-label="從第 1 章開始連續播放全部">▶ 連續播放全部</button></div>'
      : '';
    container.innerHTML = playlistHeader + chapters.map((ch, ci) =>
      '<div class="box" data-chapter-idx="' + ci + '"><div class="row" style="justify-content:space-between;flex-wrap:nowrap">' +
      '<h2 style="color:var(--fg);font-size:17px;margin:0">' +
      esc(ch.ref.bookName) + ' 第' + ch.ref.chapter + '章</h2>' +
      '<span style="display:flex;gap:6px;align-items:center;flex-shrink:0">' +
      '<button type="button" class="btn ghost play-btn" data-ci="' + ci + '" data-key="' + ch.ref.bookCode + '-' + ch.ref.chapter + '" title="從本章開始連續播放" aria-label="從' + esc(ch.ref.bookName) + '第' + ch.ref.chapter + '章開始連續播放" style="padding:8px 10px;font-size:15px;min-height:40px">▶ 播放</button>' +
      '</span></div>' +
      '<ul class="verses">' + ch.verses.map((v, vi) =>
        '<li class="verse" data-vi="' + vi + '"><span class="vnum">' + v.verse + '</span><span class="vtext">' + esc(v.text) + '</span></li>'
      ).join('') + '</ul></div>'
    ).join('');

    async function startPlaylist(index) {
      await AudioPlayer.playPlaylist(items, index, highlightCallback);
    }

    const playAllBtn = container.querySelector('.playlist-all') ||
      (playAllSlot && playAllSlot.querySelector('.playlist-all'));
    if (playAllBtn) {
      playAllBtn.addEventListener('click', async () => {
        if (AudioPlayer.isPlaylist(keys) && AudioPlayer.chapterKey && !(AudioPlayer.el && AudioPlayer.el.ended)) {
          AudioPlayer.toggle();
          return;
        }
        playAllBtn.textContent = '載入中…';
        try {
          await startPlaylist(0);
        } catch (e) {
          toast('播放失敗：' + e.message);
        } finally {
          refreshPlayButtons(container);
        }
      });
    }

    // 播放按鈕
    container.querySelectorAll('.play-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.textContent = '載入中…';
        try {
          await startPlaylist(+btn.dataset.ci);
        } catch (e) {
          toast('播放失敗：' + e.message);
        } finally {
          refreshPlayButtons(container);
        }
      });
    });
    refreshPlayButtons(container);
  } catch (e) {
    if (container.isConnected) {
      container.innerHTML = '<div class="box"><p class="err">經文載入失敗：' + esc(e.message) + '</p></div>';
    }
  }
}

// 播放中高亮目前估算經節（同時只會有一章在播）
function highlightVerse(container, chapterKey, verseIdx) {
  container.querySelectorAll('.verse.hl').forEach(el => el.classList.remove('hl'));
  if (verseIdx === null || verseIdx === undefined) return;
  if (AudioPlayer.chapterKey !== chapterKey) return;
  const btn = container.querySelector('.play-btn[data-key="' + chapterKey + '"]');
  const box = btn && btn.closest('[data-chapter-idx]');
  if (!box) return;
  const verse = box.querySelector('.verse[data-vi="' + verseIdx + '"]');
  if (verse) {
    verse.classList.add('hl');
    verse.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

// 依播放狀態更新按鈕文字與章節標記
function refreshPlayButtons(container) {
  if (!container || !container.isConnected) return;
  const keys = [...container.querySelectorAll('.play-btn')].map(btn => btn.dataset.key);
  const inPlaylist = AudioPlayer.isPlaylist(keys);
  const playAllBtn = container.querySelector('.playlist-all') ||
    (document.getElementById('playAllSlot') && document.getElementById('playAllSlot').querySelector('.playlist-all'));
  if (playAllBtn) {
    let text = '▶ 連續播放全部';
    if (inPlaylist && AudioPlayer.chapterKey) {
      if (AudioPlayer.el && AudioPlayer.el.ended) text = '▶ 重新連續播放';
      else text = AudioPlayer.el && !AudioPlayer.el.paused ? '⏸ 暫停連播' : '▶ 繼續連播';
    }
    playAllBtn.textContent = text;
    playAllBtn.classList.toggle('active', inPlaylist && !!AudioPlayer.chapterKey);
  }
  container.querySelectorAll('.play-btn').forEach(btn => {
    const active = inPlaylist && AudioPlayer.chapterKey === btn.dataset.key;
    btn.textContent = active ? (AudioPlayer.el && !AudioPlayer.el.paused ? '⏸ 暫停' : '▶ 繼續') : '▶ 播放';
    const box = btn.closest('[data-chapter-idx]');
    if (box) box.classList.toggle('playing', active);
  });
}

// 音訊狀態變化時刷新所有可見播放按鈕
document.addEventListener('audiostate', () => {
  document.querySelectorAll('.play-btn').forEach(btn => {
    const container = btn.closest('#chapters, #calChapters');
    if (container) refreshPlayButtons(container);
  });
});

// ---------- 視圖 ----------
// 渲染序號：async 視圖在 await 期間可能被更新的渲染取代，
// 提交 DOM 前必須確認自己仍是最新一次，否則舊渲染會覆蓋新狀態（競態條件）
let renderSeq = 0;

// 登入成功後的身份接管：切換 userKey、選擇性帶入裝置上現有記錄、
// 恢復小組成員 context、雙向同步（雲端還原＋本機上傳）
async function adoptLogin(claimed) {
  const id = Store.getIdentity() || {};
  const oldKey = id.userKey;
  const switching = oldKey && oldKey !== claimed.userKey;
  let oldCount = 0;
  if (switching) {
    const oldAll = Store.read(Store.KEY_PROGRESS_PREFIX + oldKey, {});
    for (const planId of Object.keys(oldAll)) oldCount += Object.keys(oldAll[planId] || {}).length;
  }
  const wasInGroup = id.groupId;
  Store.patchIdentity({
    userKey: claimed.userKey,
    loginId: claimed.loginId || null,
    displayName: claimed.displayName,
    hasPairPassword: true,
    keyAdopted: !!switching,
    isAdmin: claimed.role === 'SuperAdmin',
  });
  if (switching && oldCount > 0) {
    if (confirm('這台裝置上有 ' + oldCount + ' 筆未登入時的記錄，要帶入「' + claimed.displayName + '」的帳號嗎？')) {
      Store.absorbProgressFrom(oldKey);
    }
  }
  // 恢復小組 context：成員資格是雲端事實，登入後自動接上（若目前無小組）
  if (!wasInGroup && Array.isArray(claimed.memberships) && claimed.memberships.length > 0) {
    const m = claimed.memberships[0];
    Store.patchIdentity({ groupId: m.groupId, groupName: m.groupName });
    toast('已恢復「' + m.groupName + '」小組成員身份');
  }
  Store.resetSynced();
  await Sync.syncNow().catch(() => {});
}

const Views = {

  async today() {
    const seq = ++renderSeq;
    const settings = Store.getSettings();
    if (!settings.planId) {
      location.hash = '#/onboarding';
      return;
    }
    const plan = await Data.loadPlan(settings.planId);
    if (seq !== renderSeq) return;
    const dateStr = state.todayDate;
    const entry = Data.entryForDate(plan, dateStr);
    const progress = Store.getProgress(plan.planId);
    const stats = Stats.calc(plan, progress, Data.todayStr());

    let html = '<h1>' + esc(plan.name) + '</h1>';
    html += '<div class="row" style="margin-bottom:10px">' +
      '<button class="btn ghost" id="prevDay">前一天</button>' +
      '<button class="btn ghost" id="goToday">今天</button>' +
      '<button class="btn ghost" id="nextDay">後一天</button></div>';
    html += '<h2 style="color:var(--fg);font-size:19px;margin:0 0 10px">' +
      dateStr.replace(/^(\d+)-(\d+)-(\d+)$/, '$1 年 $2 月 $3 日').replace(/ 0/g, ' ') + '</h2>';

    // 讀經內容卡
    html += '<div class="box">';
    if (!entry) {
      html += '<p style="margin:0">這一天沒有安排讀經內容</p>' +
        '<p class="muted" style="font-size:13px;margin:6px 0 0">計劃期間 ' + plan.startDate + '～' + plan.endDate + '</p>';
    } else {
      html += '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">' +
        '<div style="flex:1;min-width:150px">' +
        '<div class="muted" style="font-size:13px">第 ' + entry.dayNumber + ' 天／共 ' + plan.totalDays + ' 天</div>' +
        '<div style="font-size:22px;font-weight:700;margin:4px 0">' + esc(entry.readingText) + '</div>' +
        (entry.chapterCount ? '<div class="muted" style="font-size:13px">章數：' + entry.chapterCount + '</div>' : '') +
        (entry.note ? '<div class="muted" style="font-size:13px">備註：' + esc(entry.note) + '</div>' : '') +
        '</div>' +
        '<div id="playAllSlot" style="flex-shrink:0;margin-left:auto"></div></div>';
    }
    html += '</div>';

    // 經文（lazy 載入，先渲染骨架再填入）
    if (entry) {
      html += '<div id="chapters"><div class="box muted">經文載入中…</div></div>';
    }

    // 回報卡
    if (entry) {
      const st = progress[entry.planDate];
      html += '<div class="box"><strong>今日回報狀態：' + statusText(st) + '</strong>' +
        '<div class="row" style="margin-top:8px">' +
        '<button class="btn" id="reportDone">速讀已完成</button>' +
        '<button class="btn ghost" id="reportNotDone">尚未完成</button></div>' +
        (st ? '<p class="muted" style="font-size:12px;margin:6px 0 0">再點一次相同按鈕可清除回報</p>' : '') +
        '</div>';
    }

    // 統計卡
    html += '<div class="box"><strong>個人進度摘要</strong>' +
      '<div class="progress"><div style="width:' + Math.round(stats.completionRate * 100) + '%"></div></div>' +
      '<div class="muted" style="font-size:14px;margin-top:6px">' +
      '已完成 ' + stats.completedDays + ' 天／共 ' + stats.totalDays + ' 天（' + Stats.percent(stats.completionRate) + '）<br>' +
      '連續完成 ' + stats.currentStreak + ' 天；截至今天應完成 ' + Stats.percent(stats.expectedRate) +
      (stats.unreportedDueDays ? '<br>逾期未回報 ' + stats.unreportedDueDays + ' 天' : '') +
      '</div>' +
      '<div class="row" style="margin-top:10px"><button class="btn ghost" id="syncMonthBtn">回報進度</button>' +
      '<span class="muted" style="font-size:12px">將本月讀紀錄上傳至小組</span></div>' +
      '<div id="syncMonthMsg" class="muted" style="font-size:13px;margin-top:4px"></div></div>';

    view.innerHTML = html;

    // 事件
    document.getElementById('prevDay').addEventListener('click', () => { state.todayDate = addDays(dateStr, -1); Views.today(); });
    document.getElementById('nextDay').addEventListener('click', () => { state.todayDate = addDays(dateStr, 1); Views.today(); });
    document.getElementById('goToday').addEventListener('click', () => { state.todayDate = Data.todayStr(); Views.today(); });
    const rd = document.getElementById('reportDone');
    if (rd) rd.addEventListener('click', () => { reportDay(plan.planId, entry.planDate, 'done'); Views.today(); });
    const rn = document.getElementById('reportNotDone');
    if (rn) rn.addEventListener('click', () => { reportDay(plan.planId, entry.planDate, 'not_completed'); Views.today(); });

    // 回報進度（對應 Android 月曆「更新進度」→ syncMonth）：上傳目前檢視月份的已回報紀錄
    document.getElementById('syncMonthBtn').addEventListener('click', async () => {
      const msgEl = document.getElementById('syncMonthMsg');
      const btn = document.getElementById('syncMonthBtn');
      const month = dateStr.substring(0, 7);
      const [yy, mm] = month.split('-').map(Number);
      btn.disabled = true;
      msgEl.textContent = '上傳中…（Apps Script 冷啟動可能需 10–20 秒）';
      try {
        const count = await Sync.syncMonth(plan.planId, month);
        msgEl.textContent = count === 0
          ? yy + ' 年 ' + mm + ' 月沒有已回報紀錄'
          : '已回報 ' + yy + ' 年 ' + mm + ' 月進度（' + count + ' 筆）';
      } catch (e) {
        msgEl.textContent = '回報進度失敗：' + e.message;
      }
      btn.disabled = false;
    });

    // 非同步載入經文
    if (entry) {
      renderChaptersInto(entry, document.getElementById('chapters'));
    }
  },

  async calendar() {
    const seq = ++renderSeq;
    const settings = Store.getSettings();
    if (!settings.planId) {
      location.hash = '#/onboarding';
      return;
    }
    const plan = await Data.loadPlan(settings.planId);
    if (seq !== renderSeq) return;
    const [cy, cm] = state.calMonth.split('-').map(Number);
    const progress = Store.getProgress(plan.planId);
    const scheduleDates = {};
    plan.entries.forEach(e => { scheduleDates[e.planDate] = e; });

    let html = '<h1>月曆</h1>';
    html += '<div class="row" style="justify-content:space-between;margin-bottom:10px">' +
      '<button class="btn ghost" id="calPrev" aria-label="上一月">上一月</button>' +
      '<strong style="font-size:18px">' + cy + ' 年 ' + cm + ' 月</strong>' +
      '<button class="btn ghost" id="calNext" aria-label="下一月">下一月</button></div>';
    html += '<div class="row" style="margin-bottom:10px"><button class="btn ghost" id="calToday" aria-label="回到今天">回到今天</button></div>';

    // 月曆格：日期使用真正 button，原生支援 Tab / Enter / Space；方向鍵可在日期間移動焦點
    html += '<div class="cal-grid" role="group" aria-label="' + cy + ' 年 ' + cm + ' 月日期選擇">' +
      ['日', '一', '二', '三', '四', '五', '六'].map(w => '<div class="cal-w">' + w + '</div>').join('');
    const first = new Date(cy, cm - 1, 1);
    const offset = first.getDay();
    const daysInMonth = new Date(cy, cm, 0).getDate();
    for (let i = 0; i < offset; i++) html += '<div class="cal-cell empty" aria-hidden="true"></div>';
    const todayStr = Data.todayStr();
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = state.calMonth + '-' + String(d).padStart(2, '0');
      const st = progress[ds];
      const has = !!scheduleDates[ds];
      const cls = ['cal-cell'];
      if (st === 'done') cls.push('st-done');
      else if (st === 'not_completed') cls.push('st-notdone');
      else if (has) cls.push('st-has');
      if (ds === state.calSelected) cls.push('sel');
      if (ds === todayStr) cls.push('today');
      const aria = ds + '，' + (has ? scheduleDates[ds].readingText : '無讀經安排') + '，' + statusText(st) +
        (ds === todayStr ? '，今天' : '') + (ds === state.calSelected ? '，目前選取' : '');
      const stateIcon = st === 'done' ? '✓' : st === 'not_completed' ? '!' : '';
      html += '<button type="button" class="' + cls.join(' ') + '" data-date="' + ds + '" aria-label="' + esc(aria) + '"' +
        (ds === todayStr ? ' aria-current="date"' : '') +
        '>' +
        '<span class="cal-d">' + d + '</span>' +
        (has ? '<span class="cal-s">' +
          (stateIcon ? '<span class="cal-icon" aria-hidden="true">' + stateIcon + '</span> ' : '') +
          (st === 'done' ? '完成' : st === 'not_completed' ? '未完' : '讀經') + '</span>' : '') +
        '</button>';
    }
    html += '</div>';

    // 選取日期明細
    const sel = state.calSelected;
    const selEntry = scheduleDates[sel];
    const selStatus = progress[sel];
    html += '<div class="box" style="margin-top:12px">';
    if (!selEntry) {
      html += '<strong>' + sel + '</strong>' +
        '<p class="muted" style="margin:6px 0 0">這一天沒有安排讀經內容</p>';
    } else {
      html += '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">' +
        '<strong>' + sel + '</strong>' +
        '<span class="row" style="margin:0;flex-shrink:0;margin-left:auto">' +
        '<button class="btn" id="calReportDone">速讀已完成</button>' +
        '<button class="btn ghost" id="calReportNotDone">尚未完成</button>' +
        '<button class="btn ghost" id="calOpenToday">現在來讀經</button></span></div>' +
        '<div style="font-size:20px;font-weight:700;margin:6px 0">' + esc(selEntry.readingText) + '</div>' +
        '<div class="muted" style="font-size:13px">第 ' + selEntry.dayNumber + ' 天' +
        (selEntry.chapterCount ? '・章數：' + selEntry.chapterCount : '') + '・狀態：' + statusText(selStatus) + '</div>';
    }
    html += '</div>';
    html += '<div class="status-legend" aria-label="月曆狀態圖例">' +
      '<span class="legend-chip legend-done"><span aria-hidden="true">✓</span> 已完成</span>' +
      '<span class="legend-chip legend-notdone"><span aria-hidden="true">!</span> 明確回報未完成</span>' +
      '<span class="legend-chip legend-has"><span aria-hidden="true">讀</span> 還沒讀</span>' +
      '</div>' +
      '<p class="muted" style="font-size:13px">鍵盤操作：方向鍵-移動日期，Enter/空白鍵-選取；D-完成、N-未完成(自動前進次日，可連續回報)；PageUp/PageDown-切換月份。</p>';

    view.innerHTML = html;

    document.getElementById('calPrev').addEventListener('click', () => {
      state.calMonth = fmtDate(new Date(cy, cm - 2, 1)).substring(0, 7);
      Views.calendar();
    });
    document.getElementById('calNext').addEventListener('click', () => {
      state.calMonth = fmtDate(new Date(cy, cm, 1)).substring(0, 7);
      Views.calendar();
    });
    document.getElementById('calToday').addEventListener('click', async () => {
      state.calMonth = Data.todayStr().substring(0, 7);
      state.calSelected = Data.todayStr();
      await Views.calendar();
      const todayCell = view.querySelector('.cal-cell.today');
      if (todayCell) todayCell.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    view.querySelectorAll('.cal-cell[data-date]').forEach(cell => {
      const date = cell.dataset.date;
      async function selectDate() {
        state.calSelected = date;
        await Views.calendar();
        const selected = view.querySelector('.cal-cell[data-date="' + date + '"]');
        if (selected) selected.focus();
      }
      cell.addEventListener('click', selectDate);
      // 回報後選取與焦點一起前進次日，連按即可批量回報
      async function reportAndAdvance(d, status) {
        // 冪等寫入（不用 reportDay 的切換語意）：批次回報按到已完成日期不得誤刪紀錄
        if (Store.getProgress(plan.planId)[d] !== status) {
          Store.setDayStatus(plan.planId, d, status);
          toast(status === 'done' ? '已標記完成' : '已尚未完成');
          Sync.syncQuietly();
        }
        const next = addDays(d, 1);
        state.calSelected = next;
        if (next.substring(0, 7) !== state.calMonth) state.calMonth = next.substring(0, 7);
        await Views.calendar();
        const target = view.querySelector('.cal-cell[data-date="' + next + '"]');
        if (target) target.focus();
      }
      cell.addEventListener('keydown', e => {
        const deltas = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        if (deltas[e.key]) {
          e.preventDefault();
          const target = view.querySelector('.cal-cell[data-date="' + addDays(date, deltas[e.key]) + '"]');
          if (target) target.focus();
          return;
        }
        // 快速連續回報：D=完成、N=未完成，回報後自動前進次日（跨月自動切月）
        if ((e.key === 'd' || e.key === 'D' || e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.altKey && !e.metaKey) {
          e.preventDefault();
          const status = (e.key === 'd' || e.key === 'D') ? 'done' : 'not_completed';
          reportAndAdvance(date, status);
          return;
        }
        if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          const cells = [...view.querySelectorAll('.cal-cell[data-date]')];
          const target = e.key === 'Home' ? cells[0] : cells[cells.length - 1];
          if (target) target.focus();
          return;
        }
        if (e.key === 'PageUp' || e.key === 'PageDown') {
          e.preventDefault();
          const nav = document.getElementById(e.key === 'PageUp' ? 'calPrev' : 'calNext');
          if (nav) nav.click();
        }
      });
    });
    const crd = document.getElementById('calReportDone');
    if (crd) crd.addEventListener('click', () => { reportDay(plan.planId, sel, 'done'); Views.calendar(); });
    const crn = document.getElementById('calReportNotDone');
    if (crn) crn.addEventListener('click', () => { reportDay(plan.planId, sel, 'not_completed'); Views.calendar(); });
    const cot = document.getElementById('calOpenToday');
    if (cot) cot.addEventListener('click', () => {
      state.todayDate = sel;
      location.hash = '#/today';
    });
  },

  async progress() {
    const seq = ++renderSeq;
    const settings = Store.getSettings();
    if (!settings.planId) {
      location.hash = '#/onboarding';
      return;
    }
    const plan = await Data.loadPlan(settings.planId);
    if (seq !== renderSeq) return;
    const progress = Store.getProgress(plan.planId);
    const stats = Stats.calc(plan, progress, Data.todayStr());

    // 以下比照 Android ProgressScreen：圓環、年度對比、連續徽章、狀態堆疊、每月長條
    const G = '#66BB6A', LG = '#A5D6A7', RD = '#EF9A9A', GY = '#E0E0E0', BL = '#90CAF9';
    const pct = v => Math.round(v * 100) + '%';
    const bar = (fraction, color, h) =>
      '<div class="progress" style="height:' + (h || 10) + 'px"><div style="width:' + Math.round(fraction * 100) + '%;background:' + color + '"></div></div>';

    // A. 完成率圓環（SVG）
    const R = 60, CIRC = 2 * Math.PI * R;
    const frac = Math.min(1, stats.completionRate);
    const donut =
      '<svg width="150" height="150" viewBox="0 0 150 150" style="flex-shrink:0">' +
      '<circle cx="75" cy="75" r="' + R + '" fill="none" stroke="' + GY + '" stroke-width="16"/>' +
      '<circle cx="75" cy="75" r="' + R + '" fill="none" stroke="' + G + '" stroke-width="16" stroke-linecap="round"' +
      ' stroke-dasharray="' + (CIRC * frac) + ' ' + CIRC + '" transform="rotate(-90 75 75)" class="donut-anim"/>' +
      '<text x="75" y="70" text-anchor="middle" font-size="26" font-weight="700" fill="' + G + '">' + pct(stats.completionRate) + '</text>' +
      '<text x="75" y="92" text-anchor="middle" font-size="13" fill="var(--muted)">完成</text></svg>';

    // pace 訊息（比照 Android paceMessage）
    const diff = stats.completedDays - stats.dueDays;
    const pace = diff > 0 ? '你很棒，超前進度 ' + diff + ' 天！'
      : diff === 0 ? '完全跟上進度，繼續保持！'
      : '再 ' + (-diff) + ' 天就追上進度了！';

    let html = '<h1>個人進度</h1><div class="muted" style="margin-bottom:10px">' + esc(plan.name) + '</div>';

    // A. 圓環卡
    html += '<div class="box"><div class="row" style="flex-wrap:nowrap;gap:16px">' + donut +
      '<div><div style="font-weight:700;font-size:17px;line-height:1.5">' +
      (stats.completedDays > 0
        ? '你已經完成<br>' + stats.completedDays + ' 天的旅程！'
        : '踏出第一步，<br>今天開始讀經吧！') +
      '</div><div class="muted" style="font-size:13px;margin-top:4px">全計劃共 ' + stats.totalDays + ' 天</div></div>' +
      '</div></div>';

    // B. 年度進度對比
    html += '<div class="box"><strong>年度進度對比</strong>' +
      '<div class="row" style="justify-content:space-between;margin-top:8px"><span>時間進度</span><span class="muted" style="font-size:13px">' + stats.dueDays + '/' + stats.totalDays + ' 天</span></div>' +
      bar(stats.expectedRate, BL) +
      '<div class="row" style="justify-content:space-between;margin-top:8px"><span>我的完成</span><span class="muted" style="font-size:13px">' + stats.completedDays + '/' + stats.totalDays + ' 天</span></div>' +
      bar(stats.completionRate, G) +
      '<div style="color:var(--accent);font-weight:700;margin-top:8px">' + pace + '</div></div>';

    // C. 連續完成徽章
    html += '<div class="box"><div class="row" style="flex-wrap:nowrap;gap:10px">' +
      '<span style="font-size:16px">連續完成</span>' +
      '<span style="font-size:38px;font-weight:700;color:' + G + ';line-height:1">' + stats.currentStreak + '</span>' +
      '<span style="font-size:16px">天</span>' +
      (stats.currentStreak >= 7 ? '<span style="color:var(--accent)">持續得力！</span>' : '') +
      '</div></div>';

    // D. 狀態分布堆疊長條
    const total3 = stats.completedDays + stats.notCompletedDays + stats.unreportedDueDays;
    const seg = (n, color) => n > 0 ? '<div style="flex:' + n + ';background:' + color + '"></div>' : '';
    html += '<div class="box"><strong>到今天為止的讀經情況</strong>' +
      '<div style="display:flex;height:16px;border-radius:8px;overflow:hidden;margin:10px 0">' +
      (total3 === 0 ? '<div style="flex:1;background:' + GY + '"></div>'
        : seg(stats.completedDays, LG) + seg(stats.notCompletedDays, RD) + seg(stats.unreportedDueDays, GY)) +
      '</div>' +
      '<div class="row" style="font-size:13px;gap:12px">' +
      '<span><i class="dot" style="background:' + LG + '"></i>完成 ' + stats.completedDays + '</span>' +
      '<span><i class="dot" style="background:' + RD + '"></i>未完成 ' + stats.notCompletedDays + '</span>' +
      '<span><i class="dot" style="background:' + GY + '"></i>未回報 ' + stats.unreportedDueDays + '</span>' +
      '</div></div>';

    // E. 每月完成概況（僅已開始月份，比照 Android）
    const currentMonth = Data.todayStr().substring(0, 7);
    const started = stats.monthlyOverview.filter(m => m.yearMonth <= currentMonth);
    if (started.length) {
      html += '<div class="box"><strong>每月完成概況</strong>' + started.map(m => {
        const mf = m.totalDays ? m.completedDays / m.totalDays : 0;
        return '<div class="row" style="justify-content:space-between;margin-top:8px"><span>' + m.yearMonth + '</span>' +
          '<span class="muted" style="font-size:13px">' + m.completedDays + '/' + m.totalDays + '</span></div>' +
          bar(mf, LG, 10);
      }).join('') + '</div>';
    }

    // F. 雲端同步對帳（有同步目的地才顯示）：比對本機已回報與雲端實際存在的筆數
    const iden = Store.getIdentity();
    const syncable = !!(iden && iden.groupId) || Sync.personalOn();
    if (syncable) {
      html += '<div class="box"><strong>雲端同步對帳</strong>' +
        '<div id="reconcileBody" class="muted" style="font-size:13px;margin-top:6px">正在與雲端比對…</div></div>';
    }

    view.innerHTML = html;

    if (syncable) {
      (async () => {
        const body = document.getElementById('reconcileBody');
        const renderReconcile = () => {
          const el = document.getElementById('reconcileBody');
          if (!el) return;
          const ck = Sync.lastCloudKeys;
          if (!ck) { el.textContent = '尚無雲端資料可比對'; return; }
          // 與稽核同語意：紀錄須存在於每個已啟用目的地才算雲端一致
          const sets = [];
          if (ck.group) sets.push(ck.group);
          if (ck.personal) sets.push(ck.personal);
          if (!sets.length) { el.textContent = '尚無雲端資料可比對'; return; }
          const records = Store.getProgressRecords(plan.planId);
          // 逐月統計：本機回報數 vs 雲端實際存在數（以小組雲端為主，無小組時用個人備份）
          const rows = [];
          const months = {};
          for (const planDate of Object.keys(records)) {
            const ym = planDate.substring(0, 7);
            if (!months[ym]) months[ym] = { local: 0, cloud: 0 };
            months[ym].local++;
            const key = plan.planId + '|' + planDate;
            if (sets.every(set => set.has(key))) months[ym].cloud++;
          }
          let deficit = 0;
          for (const ym of Object.keys(months).sort()) {
            const m = months[ym];
            const miss = m.local - m.cloud;
            if (miss > 0) deficit += miss;
            rows.push('<div class="row" style="justify-content:space-between;margin-top:6px;align-items:center">' +
              '<span>' + ym + '</span>' +
              (miss > 0
                ? '<span style="font-size:13px;color:#c62828">⚠ 雲端缺 ' + miss + ' 筆</span>' +
                  '<button type="button" class="btn ghost reconcile-fix" data-ym="' + ym + '" style="padding:4px 12px;font-size:13px">立即修復</button>'
                : '<span class="muted" style="font-size:13px">本機 ' + m.local + ' 天 ✓ 雲端一致</span>') +
              '</div>');
          }
          const pending = Sync.pendingRecords().length;
          let head = '<div class="row" style="justify-content:space-between;align-items:center;margin-top:4px">' +
            '<span class="muted" style="font-size:12px">對帳時間 ' + new Date(ck.at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) + '</span>' +
            '<button type="button" class="btn ghost" id="reconcileRefresh" style="padding:4px 12px;font-size:13px">重新對帳</button></div>';
          if (pending > 0) head += '<div style="font-size:13px;color:#c62828;margin-top:4px">有 ' + pending + ' 筆未同步，將自動重試</div>';
          else if (deficit === 0) head += '<div class="muted" style="font-size:13px;margin-top:4px">本機與雲端一致</div>';
          el.innerHTML = head + rows.join('');
          const refreshBtn = document.getElementById('reconcileRefresh');
          if (refreshBtn) {
            refreshBtn.addEventListener('click', async () => {
              if (refreshBtn.disabled) return;
              refreshBtn.disabled = true;
              refreshBtn.textContent = '對帳中…';
              try {
                await Sync.syncNow();
              } catch (e) {
                toast('對帳失敗：' + (e && e.message ? e.message : '請稍後再試'));
              }
              renderReconcile();
            });
          }
          el.querySelectorAll('.reconcile-fix').forEach(btn => {
            btn.addEventListener('click', async () => {
              if (btn.disabled) return;
              btn.disabled = true;
              btn.textContent = '修復中…';
              try {
                const n = await Sync.repairMonth(plan.planId, btn.dataset.ym);
                toast(n > 0 ? '已重新上傳 ' + n + ' 筆' : '該月無缺失');
              } catch (e) {
                toast('修復失敗：' + (e && e.message ? e.message : '請稍後再試'));
              }
              renderReconcile();
            });
          });
        };
        // 背景同步（含稽核自愈補傳）完成時自動刷新對帳結果；離開進度頁後自動退訂
        const onSyncDone = () => {
          if (!document.getElementById('reconcileBody')) {
            window.removeEventListener('sync-done', onSyncDone);
            return;
          }
          renderReconcile();
        };
        window.addEventListener('sync-done', onSyncDone);
        try {
          // 雲端鍵集不存在或超過 30 秒就先同步再比對（節流只防快速翻頁連發；
          // 不得再拉長——對帳拿陳舊快照卻顯示「一致」曾造成刪列偵測失明）
          if (!Sync.lastCloudKeys || Date.now() - Sync.lastCloudKeys.at > 30 * 1000) {
            await Sync.syncNow();
          }
          renderReconcile();
        } catch (e) {
          if (document.getElementById('reconcileBody')) {
            body.textContent = '暫時無法連線對帳：' + (e && e.message ? e.message : '網路錯誤');
            body.classList.add('muted');
          }
        }
      })();
    }
  },

  async group() {
    ++renderSeq;
    const settings = Store.getSettings();
    const id = Store.getIdentity();
    const inGroup = id && id.groupId;

    let html = '<h1>小組</h1>';

    if (!inGroup) {
      // 建立／加入小組
      html += '<div class="box"><h2>顯示名稱</h2>' +
        '<input type="text" id="displayNameInput" aria-label="顯示名稱" style="width:100%" placeholder="小組成員看到的名字" value="' + esc((id && id.displayName) || '') + '">' +
        '<p class="muted" style="font-size:13px">重新安裝或換裝置時，用相同且唯一的顯示名稱重新加入，可還原雲端進度</p></div>' +
        '<div class="box"><h2>加入小組</h2>' +
        '<input type="text" id="inviteInput" aria-label="邀請碼" style="width:100%" placeholder="邀請碼" maxlength="8" value="' + esc(Store.getSettings().inviteCode || '') + '">' +
        '<div id="pwClaimBox" style="display:none;margin-top:8px;padding:10px;border:1px solid var(--accent,#7a3b1e);border-radius:8px">' +
        '<p style="margin:0 0 6px;font-size:14px"><strong>此名稱對應的帳號已設定密碼</strong><br><span class="muted" style="font-size:13px">若您在其他裝置使用過同一帳號，請輸入當初設定的密碼，即可還原雲端進度並在多裝置共用</span></p>' +
        '<input type="password" id="claimPwInput" aria-label="登入密碼" style="width:100%" placeholder="登入密碼（至少 6 個字）">' +
        '</div>' +
        '<div class="row" style="margin-top:8px"><button class="btn" id="joinGroupBtn">加入小組</button></div>' +
        ((id && id.loginId) ? '<p class="muted" style="font-size:13px">目前以帳號 <strong>' + esc(id.loginId) + '</strong> 加入（' + esc(id.displayName || '') + '）</p>' :
        '<p class="muted" style="font-size:13px"><strong>手機和電腦都要用？</strong>先到「設定 → 帳號」登入或建立帳號，再加入小組；之後新裝置用帳號 ID＋密碼即可還原。未登入加入為訪客模式，換裝置需以相同顯示名稱加入才能還原進度。</p>') + '</div>';
      view.innerHTML = html;

      document.getElementById('joinGroupBtn').addEventListener('click', () => {
        const joinBtn = document.getElementById('joinGroupBtn');
        if (joinBtn.disabled) return;
        joinBtn.disabled = true;
        groupAction(async () => {
        const name = document.getElementById('displayNameInput').value.trim();
        const code = document.getElementById('inviteInput').value.trim().toUpperCase();
        if (!name) throw new Error('請先填寫顯示名稱');
        if (!code) throw new Error('請填寫邀請碼');
        const pwBox = document.getElementById('pwClaimBox');
        const pw = document.getElementById('claimPwInput').value.trim();
        // 已要求密碼且已填寫：先驗證密碼取回原始 userKey，再以原始身份加入
        let loginId = (id && id.loginId) || '';
        if (pwBox.style.display !== 'none' && pw) {
          let claimed;
          try {
            claimed = await Gateway.claimIdentity(name, pw);
          } catch (e) {
            if (/尚未註冊/.test(e.message)) {
              claimed = await Gateway.call('claimIdentity', { displayName: name, password: pw });
            } else { throw e; }
          }
          await adoptLogin(claimed);
          loginId = claimed.loginId || loginId;
        }
        const userKey = Store.ensureUserKey();
        const r = await Gateway.joinGroup(code, userKey, name, loginId);
        if (r.requirePassword) {
          pwBox.style.display = '';
          document.getElementById('claimPwInput').focus();
          throw new Error('此帳號已被註冊，請先到「設定 → 帳號」登入正確的帳號後再加入');
        }
        const info = await Gateway.groupInfo(code, userKey).catch(() => null);
        Store.patchIdentity({ displayName: name, groupId: code, groupName: (info && info.groupName) || code, shareReadingProgress: true });
        await Gateway.setShare(code, userKey, true).catch(() => {});
        Store.resetSynced(); // 讓累積至今的記錄全部帶進新小組
        await Sync.syncNow().catch(() => {});
        toast(r.relinked ? '已加入，並還原先前的雲端進度' : '已加入小組');
        }).finally(() => { joinBtn.disabled = false; });
      });
      return;
    }

    // 已加入小組
    const userKey = Store.ensureUserKey();
    const shareOn = id.shareReadingProgress !== false;
    html += '<div class="box"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px">' +
      '<div style="flex:1;min-width:150px"><strong style="font-size:17px">' + esc((id.displayName || '未命名成員') + '@' + (id.groupName || '我的小組')) + '</strong>' +
      '<div class="muted" style="font-size:13px">邀請碼：' + esc(id.groupId) + '（分享給組員即可加入）</div></div>' +
      '<button class="btn" id="groupRefresh" style="flex-shrink:0;margin-left:auto">重新整理</button></div>' +
      (!(id.hasPairPassword) ? '<div class="muted" style="font-size:13px;margin-top:4px">您尚未註冊帳號——換裝置需以相同顯示名稱加入才能還原進度；建議到「設定 → 帳號」建立帳號。</div>' : '') +
      '<div class="row" style="margin-top:8px"><label style="display:flex;align-items:center;gap:6px;cursor:pointer">' +
      '<input type="checkbox" id="shareToggle"' + (shareOn ? ' checked' : '') + '>小組看得到我的讀經進度</label></div>' +
      '<div id="groupSyncStatus" class="muted" style="font-size:13px;margin-top:4px"></div></div>';

    html += '<div id="groupData"><div class="box muted">按「重新整理」載入小組進度，或稍候自動載入…</div></div>';
    view.innerHTML = html;

    document.getElementById('shareToggle').addEventListener('change', async e => {
      const on = e.target.checked;
      Store.patchIdentity({ shareReadingProgress: on });
      try {
        await Gateway.setShare(id.groupId, userKey, on);
        toast(on ? '已開啟分享' : '已關閉分享');
      } catch (err) {
        toast('設定失敗：' + err.message);
      }
    });
    document.getElementById('groupRefresh').addEventListener('click', () => {
      const btn = document.getElementById('groupRefresh');
      if (btn.disabled) return;
      btn.disabled = true;
      loadGroupData(true).finally(() => { btn.disabled = false; });
    });

    // 進入頁面自動載入
    loadGroupData(false);

    async function loadGroupData(manual) {
      const container = document.getElementById('groupData');
      const statusEl = document.getElementById('groupSyncStatus');
      if (!container) return;
      if (manual) container.innerHTML = '<div class="box muted">同步中…（Apps Script 冷啟動可能需 10–20 秒）</div>';
      try {
        const plan = await Data.loadPlan(settings.planId || 'annual_2027');
        const syncResult = await Sync.syncNow({
          dashboard: { planId: plan.planId, planDate: state.groupDate },
        });
        if (statusEl && !syncResult.skipped) {
          statusEl.textContent = '已同步：上傳 ' + (syncResult.uploaded || 0) + ' 筆、還原 ' + (syncResult.merged || 0) + ' 筆（' + new Date().toLocaleTimeString() + '）';
        }
        let gp, gs;
        if (syncResult.dashboard && syncResult.dashboard.progress && syncResult.dashboard.stats) {
          gp = syncResult.dashboard.progress;
          gs = syncResult.dashboard.stats;
        } else {
          const dashboard = await Sync.fetchGroupDashboard(id.groupId, userKey, plan.planId, state.groupDate);
          gp = dashboard.progress;
          gs = dashboard.stats;
        }
        if (!document.getElementById('groupData')) return;
        container.innerHTML = renderGroupData(gp, gs, plan);
        bindGroupDataEvents(plan);
      } catch (e) {
        if (document.getElementById('groupData')) {
          container.innerHTML = '<div class="box"><p class="err">載入失敗：' + esc(e.message) + '</p></div>';
        }
      }
    }

    function renderGroupData(gp, gs, plan) {
      const monthKey = state.groupDate.substring(0, 7);
      const monthTotal = plan.entries.filter(e => e.planDate.startsWith(monthKey)).length;
      const sharing = gp.members.filter(m => m.sharing);
      const avg = f => sharing.length === 0 ? 0 : sharing.reduce((s, m) => s + f(m), 0) / sharing.length;
      const avgYear = plan.totalDays ? avg(m => m.totalCompleted / plan.totalDays) : 0;
      const avgMonth = monthTotal ? avg(m => (m.monthlyCompleted[monthKey] || 0) / monthTotal) : 0;
      const pct = v => (v * 100).toFixed(1) + '%';

      let out = '<div class="box"><strong>小組整體進度</strong>' +
        '<div class="row" style="justify-content:space-between;margin-top:6px"><span>年度平均</span><strong>' + pct(avgYear) + '</strong></div>' +
        '<div class="progress"><div style="width:' + Math.round(avgYear * 100) + '%"></div></div>' +
        '<div class="row" style="justify-content:space-between;margin-top:6px"><span>本月平均（' + monthKey + '）</span><strong>' + pct(avgMonth) + '</strong></div>' +
        '<div class="progress"><div style="width:' + Math.round(avgMonth * 100) + '%;background:#81c784"></div></div>' +
        '<div class="muted" style="font-size:13px;margin-top:6px">已開啟分享 ' + gp.sharingMembers + ' 人；未分享 ' + gp.notShared + ' 人不計入平均</div></div>';

      // 成員進度
      const sorted = gp.members.slice().sort((a, b) =>
        (b.sharing ? b.totalCompleted : -1) - (a.sharing ? a.totalCompleted : -1));
      out += '<div class="box"><strong>成員進度</strong>' + sorted.map(m => {
        if (!m.sharing) {
          return '<div class="member-row"><span>' + esc(memberLabel(m)) + '</span><span class="muted" style="font-size:13px">🔒 未分享進度</span></div>';
        }
        const yf = plan.totalDays ? m.totalCompleted / plan.totalDays : 0;
        const mc = m.monthlyCompleted[monthKey] || 0;
        const mf = monthTotal ? mc / monthTotal : 0;
        return '<div class="member-row" style="flex-direction:column;align-items:stretch;gap:4px">' +
          '<strong>' + esc(memberLabel(m)) + '</strong>' +
          '<div class="row" style="justify-content:space-between;font-size:13px"><span class="muted">年度</span><span>' + m.totalCompleted + '/' + plan.totalDays + ' 天・' + pct(yf) + '</span></div>' +
          '<div class="progress"><div style="width:' + Math.round(yf * 100) + '%"></div></div>' +
          '<div class="row" style="justify-content:space-between;font-size:13px"><span class="muted">本月</span><span>' + mc + '/' + monthTotal + ' 天・' + pct(mf) + '</span></div>' +
          '<div class="progress"><div style="width:' + Math.round(mf * 100) + '%;background:#81c784"></div></div></div>';
      }).join('') + '</div>';

      // 每日狀態
      const icon = s => s === 'SHARED_COMPLETED' ? '✅' : s === 'NOT_SHARED' ? '🔒' : '🔶';
      out += '<div class="box"><strong>每日狀態</strong>' +
        '<div class="row" style="justify-content:space-between;margin:8px 0">' +
        '<button class="btn ghost" id="gsPrev">前一天</button><strong>' + dateWithWeekday(state.groupDate) + '</strong>' +
        '<button class="btn ghost" id="gsToday">今天</button>' +
        '<button class="btn ghost" id="gsNext">後一天</button></div>' +
        gs.members.map(m =>
          '<div class="member-row"><span>' + icon(m.status) + '</span><span style="flex:1">' + esc(memberLabel(m)) + '</span></div>'
        ).join('') +
        '<div class="muted" style="font-size:12px;margin-top:6px">✅ 完成　🔶 努力中　🔒 未分享</div></div>';
      return out;
    }

    function bindGroupDataEvents(plan) {
      const shift = days => {
        state.groupDate = addDays(state.groupDate, days);
        refreshDayStatus(plan);
      };
      document.getElementById('gsPrev').addEventListener('click', () => shift(-1));
      document.getElementById('gsNext').addEventListener('click', () => shift(1));
      document.getElementById('gsToday').addEventListener('click', () => {
        state.groupDate = Data.todayStr();
        refreshDayStatus(plan);
      });
    }

    async function refreshDayStatus(plan) {
      try {
        const dashboard = await Sync.fetchGroupDashboard(id.groupId, userKey, plan.planId, state.groupDate);
        const container = document.getElementById('groupData');
        if (container) {
          container.innerHTML = renderGroupData(dashboard.progress, dashboard.stats, plan);
          bindGroupDataEvents(plan);
        }
      } catch (e) {
        toast('載入失敗：' + e.message);
      }
    }

    async function groupAction(fn) {
      try {
        await fn();
        Views.group();
      } catch (e) {
        toast(e.message);
      }
    }
  },

  async messages() {
    ++renderSeq;
    const id = Store.getIdentity();
    if (!id || !id.groupId) {
      view.innerHTML = '<h1>心得共筆</h1><div class="box"><strong>尚未加入小組</strong>' +
        '<p class="muted">請先到「小組」頁輸入邀請碼加入小組。</p></div>';
      return;
    }
    view.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px">' +
      '<h1 style="margin:0">心得共筆</h1>' +
      '<button class="btn ghost" id="msgRefresh" style="flex-shrink:0;margin-left:auto">重新整理</button></div>' +
      '<p class="muted" style="font-size:13px">' + esc(id.groupName || '我的小組') +
      '・顯示最新 100 則。留言儲存在教會 Google 試算表，小組成員與試算表管理員可看見；請勿輸入私密敏感資料。</p>' +
      '<div id="msgList"><div class="box muted">載入中…</div></div>' +
      '<div class="box msg-composer">' +
      '<div class="msg-toolbar" id="msgToolbar" role="toolbar" aria-label="留言格式工具" hidden>' +
      '<button type="button" data-md="bold" title="粗體" aria-label="粗體"><strong>B</strong></button>' +
      '<button type="button" data-md="italic" title="斜體" aria-label="斜體"><em>I</em></button>' +
      '<button type="button" data-md="strike" title="刪除線" aria-label="刪除線"><s>S</s></button>' +
      '<button type="button" data-md="code" title="行內程式碼" aria-label="行內程式碼">&lt;/&gt;</button>' +
      '<button type="button" data-md="link" title="連結" aria-label="連結">連結</button>' +
      '<button type="button" data-md="list" title="項目清單" aria-label="項目清單">清單</button>' +
      '<button type="button" data-md="quote" title="引用" aria-label="引用">引用</button>' +
      '</div>' +
      '<div id="msgPreview" class="msg-preview msg-body" hidden></div>' +
      '<div class="row" style="align-items:center;gap:8px">' +
      '<button type="button" id="msgToggleTools" class="ghost" style="font-size:13px;padding:6px 10px;flex-shrink:0" title="顯示格式工具">格式</button>' +
      '<textarea id="msgInput" class="msg-input" rows="1" aria-label="寫給小組的訊息" placeholder="寫給小組的訊息…"></textarea>' +
      '<span class="row" style="gap:8px;align-items:center;flex-shrink:0">' +
      '<span class="msg-mode seg" style="display:none"><button type="button" id="msgEditMode" class="on">編輯</button><button type="button" id="msgPreviewMode">預覽</button></span>' +
      '<span class="muted" id="msgCount" style="font-size:12px">0/500</span><button class="btn" id="msgSend">送出</button>' +
      '</span>' +
      '</div>' +
      '<div class="muted msg-help" style="display:none">支援 **粗體**、*斜體*、~~刪除線~~、`程式碼`、連結、清單、引用；Ctrl/Cmd+Enter 送出。</div>' +
      '</div>';

    const userKey = Store.ensureUserKey();

    // 原始留言內容（含 Markdown 語法），編輯時以此為初始值，避免從渲染後的 HTML 反推而遺失格式
    let messageBodies = {};

    async function loadMessages() {
      const list = document.getElementById('msgList');
      try {
        const r = await Gateway.listMessages(id.groupId, userKey);
        if (!document.getElementById('msgList')) return;
        if (!r.messages || r.messages.length === 0) {
          messageBodies = {};
          list.innerHTML = '<div class="box muted" style="text-align:center">還沒有留言。寫一句鼓勵，開始今天的彼此陪伴。</div>';
          return;
        }
        // 後端為新→舊；聊天版面改為舊→新（最新訊息在底部）
        messageBodies = {};
        r.messages.forEach(m => { messageBodies[m.messageId] = m.body; });
        list.innerHTML = r.messages.slice().reverse().map(m => {
          const time = new Date(m.createdAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          const edited = Number(m.updatedAt) > Number(m.createdAt) ? ' <span class="msg-edited">（已編輯）</span>' : '';
          const bodyHtml = typeof MarkdownMini !== 'undefined' ? MarkdownMini.render(m.body) : esc(m.body);
          const controls = m.mine
            ? '<button type="button" class="msg-edit" data-msg-id="' + esc(m.messageId) + '" aria-label="編輯留言">編輯</button>' +
              '<button type="button" class="msg-delete" data-msg-id="' + esc(m.messageId) + '" aria-label="刪除留言">刪除</button>'
            : '';
          return '<div class="msg' + (m.mine ? ' mine' : '') + '">' +
            '<div class="msg-col">' +
            (m.mine ? '' : '<div class="msg-name">' + esc(m.displayName) + '</div>') +
            '<div class="msg-bubble"><div class="msg-body">' + bodyHtml + '</div>' +
            '<div class="msg-time">' + time + edited + (controls ? ' ' + controls : '') + '</div></div>' +
            '</div></div>' +
            '</div></div>';
        }).join('');
        // 新訊息在底部：載入後捲到最新（通訊軟體慣例）
        window.scrollTo({ top: document.body.scrollHeight });
      } catch (e) {
        if (document.getElementById('msgList')) {
          list.innerHTML = '<div class="box"><p class="err">載入失敗：' + esc(e.message) + '</p></div>';
        }
      }
    }

    // 實測編輯器高度寫入 --composer-h，讓 body 留白精準（高度隨預覽/工具列切換改變）
    const composerBox = view.querySelector('.msg-composer');
    if (composerBox) {
      const setComposerH = () => document.documentElement.style.setProperty('--composer-h', composerBox.offsetHeight + 'px');
      setComposerH();
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(setComposerH).observe(composerBox);
    }

    const input = document.getElementById('msgInput');
    const counter = document.getElementById('msgCount');
    const toolbar = document.getElementById('msgToolbar');
    const preview = document.getElementById('msgPreview');
    const editMode = document.getElementById('msgEditMode');
    const previewMode = document.getElementById('msgPreviewMode');
    const sendBtn = document.getElementById('msgSend');

    function updateCounter() {
      const len = input.value.trim().length;
      counter.textContent = len + '/500';
      counter.style.color = len > 500 ? '#c0392b' : '';
    }

    function renderPreview() {
      const body = input.value.trim();
      preview.innerHTML = body
        ? (typeof MarkdownMini !== 'undefined' ? MarkdownMini.render(body) : '<p>' + esc(body) + '</p>')
        : '<div class="muted">尚未輸入內容</div>';
    }

    function refreshComposer() {
      updateCounter();
      if (!preview.hidden) renderPreview();
    }

    function setMode(mode) {
      const editing = mode === 'edit';
      input.hidden = !editing;
      toolbar.hidden = !editing;
      preview.hidden = editing;
      editMode.classList.toggle('on', editing);
      previewMode.classList.toggle('on', !editing);
      if (editing) input.focus();
      else renderPreview();
    }

    function wrapSelection(before, after, placeholder) {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const hadSelection = start !== end;
      const selected = input.value.slice(start, end) || placeholder;
      input.setRangeText(before + selected + after, start, end, 'end');
      if (!hadSelection) input.setSelectionRange(start + before.length, start + before.length + selected.length);
      input.focus();
      refreshComposer();
    }

    function insertLink() {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const label = input.value.slice(start, end) || '連結文字';
      input.setRangeText('[' + label + '](https://)', start, end, 'end');
      const urlStart = start + label.length + 3;
      input.setSelectionRange(urlStart, urlStart + 8);
      input.focus();
      refreshComposer();
    }

    function prefixLines(prefix) {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const lineStart = input.value.slice(0, start).lastIndexOf('\n') + 1;
      let lineEnd = input.value.indexOf('\n', end);
      if (lineEnd === -1) lineEnd = input.value.length;
      const replacement = input.value.slice(lineStart, lineEnd).split('\n').map(line => prefix + line).join('\n');
      input.setRangeText(replacement, lineStart, lineEnd, 'end');
      input.focus();
      refreshComposer();
    }

    function applyMarkdown(type) {
      if (type === 'bold') wrapSelection('**', '**', '粗體文字');
      else if (type === 'italic') wrapSelection('*', '*', '斜體文字');
      else if (type === 'strike') wrapSelection('~~', '~~', '刪除文字');
      else if (type === 'code') wrapSelection('`', '`', '程式碼');
      else if (type === 'link') insertLink();
      else if (type === 'list') prefixLines('- ');
      else if (type === 'quote') prefixLines('> ');
    }

    input.addEventListener('input', refreshComposer);
    // 自動高度：依內容動態調整 textarea 高度（最小 40px，最大 120px）
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(Math.max(input.scrollHeight, 40), 120) + 'px';
    });
    toolbar.querySelectorAll('[data-md]').forEach(btn => {
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', () => applyMarkdown(btn.dataset.md));
    });
    editMode.addEventListener('click', () => setMode('edit'));
    previewMode.addEventListener('click', () => setMode('preview'));
    // 格式工具列切換
    const toggleToolsBtn = document.getElementById('msgToggleTools');
    const modeSeg = document.querySelector('.msg-mode');
    const helpText = document.querySelector('.msg-help');
    toggleToolsBtn.addEventListener('click', () => {
      const wasHidden = toolbar.hidden;
      toolbar.hidden = !wasHidden;
      modeSeg.style.display = wasHidden ? 'inline-flex' : 'none';
      helpText.style.display = wasHidden ? 'block' : 'none';
      toggleToolsBtn.textContent = wasHidden ? '隱藏格式' : '格式';
      if (wasHidden) setMode('edit');
    });
    input.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        sendBtn.click();
      }
    });

    document.getElementById('msgRefresh').addEventListener('click', () => {
      const btn = document.getElementById('msgRefresh');
      if (btn.disabled) return;
      btn.disabled = true;
      Promise.resolve(loadMessages()).finally(() => { btn.disabled = false; });
    });

    // 留言編輯／刪除（事件委派在 #msgList 上，重新載入後仍有效）
    const msgList = document.getElementById('msgList');
    msgList.addEventListener('click', async (e) => {
      const target = e.target.closest('.msg-edit, .msg-delete');
      if (!target || target.disabled) return;
      e.preventDefault();
      const messageId = target.dataset.msgId;
      if (!messageId) return;
      target.disabled = true;
      try {
        if (target.classList.contains('msg-edit')) {
          // 頁內編輯框：支援多行換行，避免 prompt() 單行限制
          const bubble = target.closest('.msg-bubble');
          const bodyEl = bubble && bubble.querySelector('.msg-body');
          if (!bodyEl || bodyEl.querySelector('.msg-edit-box')) { target.disabled = false; return; }
          const originalText = messageBodies[messageId] || '';
          bodyEl.innerHTML = '';
          const ta = document.createElement('textarea');
          ta.className = 'msg-edit-box';
          ta.value = originalText;
          ta.setAttribute('aria-label', '編輯留言內容');
          const actions = document.createElement('div');
          actions.className = 'msg-edit-actions';
          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'msg-edit-save';
          saveBtn.textContent = '儲存';
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'msg-edit-cancel';
          cancelBtn.textContent = '取消';
          actions.appendChild(saveBtn);
          actions.appendChild(cancelBtn);
          bodyEl.appendChild(ta);
          bodyEl.appendChild(actions);
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
          const finish = async (save) => {
            const trimmed = ta.value.trim();
            if (!save) { await loadMessages(); return; }
            if (!trimmed) { toast('留言內容不能空白'); return; }
            if (trimmed.length > 500) { toast('留言最多 500 字'); return; }
            saveBtn.disabled = true;
            cancelBtn.disabled = true;
            try {
              await Gateway.editMessage(id.groupId, userKey, messageId, trimmed);
              toast('已修改');
              await loadMessages();
            } catch (err) {
              toast('修改失敗：' + err.message);
              saveBtn.disabled = false;
              cancelBtn.disabled = false;
            }
          };
          saveBtn.addEventListener('click', () => finish(true));
          cancelBtn.addEventListener('click', () => finish(false));
          ta.addEventListener('keydown', ev => {
            if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); finish(true); }
            if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
          });
          target.disabled = false;
          return;
        } else {
          if (!confirm('確定刪除這則留言？')) return;
          await Gateway.deleteMessage(id.groupId, userKey, messageId);
          toast('已刪除');
        }
        await loadMessages();
      } catch (err) {
        toast((target.classList.contains('msg-edit') ? '修改' : '刪除') + '失敗：' + err.message);
      } finally {
        target.disabled = false;
      }
    });

    sendBtn.addEventListener('click', async () => {
      const body = input.value.trim();
      if (!body) { toast('留言內容不能空白'); return; }
      if (body.length > 500) { toast('留言最多 500 字'); return; }
      sendBtn.disabled = true;
      try {
        await Gateway.postMessage(id.groupId, userKey, id.displayName || '未命名成員', body);
        input.value = '';
        setMode('edit');
        refreshComposer();
        toast('已送出');
        loadMessages();
      } catch (e) {
        toast('送出失敗：' + e.message);
      } finally {
        sendBtn.disabled = false;
      }
    });
    refreshComposer();
    loadMessages();
  },

  // ---------- 登入 / 註冊 ----------
  login() {
    ++renderSeq;
    const id = Store.getIdentity() || {};
    const loggedIn = !!(id.hasPairPassword && id.userKey);
    let html = '<h1>帳號</h1>';
    if (loggedIn) {
      html += '<div class="box"><h2>已登入</h2>' +
        '<p style="font-size:17px;margin:4px 0"><strong>' + esc(id.displayName || '') + '</strong>' +
        (id.loginId ? ' <span class="muted" style="font-size:14px">(@' + esc(id.loginId) + ')</span>' : '') + '</p>' +
        '<p class="muted" style="font-size:13px">個人進度會自動備份到雲端，換裝置用帳號 ID＋密碼登入即可還原。</p>' +
        '<div class="row" style="margin-top:10px"><button class="btn" id="logoutBtn" style="background:#c62828">登出</button>' +
        '<button class="btn ghost" id="backBtn">返回</button></div></div>';
    } else {
      html += '<div class="box"><h2>登入帳號</h2>' +
        '<div class="row"><input type="text" id="loginIdInput" aria-label="帳號 ID" placeholder="帳號 ID" value="' + esc(id.loginId || '') + '" style="flex:1" autocomplete="username"></div>' +
        '<div class="row" style="margin-top:8px"><input id="loginPw" type="password" aria-label="密碼" placeholder="密碼" style="flex:1" autocomplete="current-password"></div>' +
        '<div class="row" style="margin-top:10px"><button class="btn" id="loginSubmit">登入</button></div>' +
        '<div id="loginMsg" class="muted" style="font-size:13px;margin-top:8px"></div>' +
        '<div class="row" style="margin-top:8px"><button class="btn ghost" id="showRegister">還沒有帳號？建立新帳號</button></div>' +
        '<p class="muted" style="font-size:13px;margin:8px 0 0">尚未登入時，進度只保存在這台裝置；註冊帳號或加入小組後才會雲端備份。忘記密碼請聯絡小組管理員重設。</p></div>' +
        '<div class="box" id="registerBox" style="display:none"><h2>建立新帳號</h2>' +
        '<div class="row"><input type="text" id="regLoginId" aria-label="帳號 ID" placeholder="帳號 ID（登入用，不可修改）" style="flex:1" autocomplete="off"></div>' +
        '<p class="muted" style="font-size:12px;margin:4px 0 0">3–32 字，可用中英文、數字、. _ -；與顯示名稱不同，別人可用相同顯示名稱</p>' +
        '<p id="regLoginIdErr" style="font-size:13px;margin:4px 0 0;color:#c62828;display:none"></p>' +
        '<div class="row" style="margin-top:8px"><input type="text" id="regDisplayName" aria-label="顯示名稱" placeholder="顯示名稱（小組成員看到的名字）" value="' + esc(id.displayName || '') + '" style="flex:1"></div>' +
        '<div class="row" style="margin-top:8px"><input id="regPw" type="password" aria-label="密碼" placeholder="密碼（至少 6 個字）" style="flex:1" autocomplete="new-password"></div>' +
        '<div class="row" style="margin-top:8px"><input id="regPw2" type="password" aria-label="確認密碼" placeholder="確認密碼" style="flex:1" autocomplete="new-password"></div>' +
        '<div class="row" style="margin-top:10px"><button class="btn" id="registerSubmit">建立帳號</button>' +
        '<button class="btn ghost" id="hideRegister">取消</button></div>' +
        '<div id="regMsg" role="alert" style="font-size:14px;margin-top:8px;color:#c62828"></div>' +
        '<p class="muted" style="font-size:13px;margin:8px 0 0">註冊後這台裝置的既有記錄會自動帶入帳號並雲端備份。</p></div>';
    }
    view.innerHTML = html;

    const backBtn = document.getElementById('backBtn');
    if (backBtn) backBtn.addEventListener('click', () => { location.hash = '#/settings'; });
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', () => {
      if (!confirm('登出後此裝置回到未登入狀態。您的記錄已保存在雲端，下次登入可還原。確定登出？')) return;
      Store.patchIdentity({
        userKey: 'web-' + uuid(),
        loginId: null, displayName: null, groupId: null, groupName: null,
        hasPairPassword: false, keyAdopted: false, shareReadingProgress: true, isAdmin: false,
      });
      toast('已登出');
      Views.login();
    });

    const msg = document.getElementById('loginMsg');
    const submit = document.getElementById('loginSubmit');

    async function doLogin(loginIdValue, pwValue, viaDisplayName) {
      submit.disabled = true;
      msg.textContent = '登入中…（Apps Script 冷啟動可能需 10–20 秒）';
      try {
        let claimed;
        try {
          claimed = await Gateway.claimIdentity(loginIdValue, pwValue);
        } catch (e) {
          // 過渡期相容：loginId 查無時，以輸入值當 displayName 再試一次（限單一匹配）
          if (!viaDisplayName && /尚未註冊/.test(e.message)) {
            claimed = await Gateway.call('claimIdentity', { displayName: loginIdValue, password: pwValue });
          } else {
            throw e;
          }
        }
        await adoptLogin(claimed);
        toast('已登入，雲端記錄已還原');
        location.hash = '#/today';
      } catch (e) {
        if (/尚未註冊/.test(e.message)) {
          msg.textContent = '';
          const box = document.getElementById('registerBox');
          if (box) box.style.display = '';
          const regId = document.getElementById('regLoginId');
          if (regId && !regId.value) regId.value = loginIdValue;
        } else {
          msg.textContent = e.message;
        }
      } finally {
        submit.disabled = false;
      }
    }

    if (submit) submit.addEventListener('click', () => {
      const loginIdValue = document.getElementById('loginIdInput').value.trim();
      const pw = document.getElementById('loginPw').value;
      if (!loginIdValue) { msg.textContent = '請填寫帳號 ID'; return; }
      if (!pw || pw.trim().length === 0) { msg.textContent = '請輸入密碼'; return; }
      doLogin(loginIdValue, pw, false);
    });

    const showReg = document.getElementById('showRegister');
    if (showReg) showReg.addEventListener('click', () => {
      const box = document.getElementById('registerBox');
      box.style.display = '';
      const regId = document.getElementById('regLoginId');
      const loginIdValue = document.getElementById('loginIdInput').value.trim();
      if (regId && !regId.value && loginIdValue) regId.value = loginIdValue;
      regId && regId.focus();
    });
    const hideReg = document.getElementById('hideRegister');
    if (hideReg) hideReg.addEventListener('click', () => {
      document.getElementById('registerBox').style.display = 'none';
    });
    // 帳號 ID 即時驗證：輸入時立刻顯示格式錯誤，不必等後端回應
    const regLoginIdEl = document.getElementById('regLoginId');
    const regLoginIdErr = document.getElementById('regLoginIdErr');
    if (regLoginIdEl && regLoginIdErr) {
      regLoginIdEl.addEventListener('input', () => {
        const err = regLoginIdEl.value.trim() ? validateLoginIdFormat(regLoginIdEl.value) : '';
        regLoginIdErr.textContent = err;
        regLoginIdErr.style.display = err ? '' : 'none';
      });
    }
    const regSubmit = document.getElementById('registerSubmit');
    if (regSubmit) regSubmit.addEventListener('click', async () => {
      const loginIdValue = document.getElementById('regLoginId').value.trim();
      const name = document.getElementById('regDisplayName').value.trim();
      const pw = document.getElementById('regPw').value;
      const pw2 = document.getElementById('regPw2').value;
      const regMsgEl = document.getElementById('regMsg');
      // 錯誤回饋顯示在註冊盒內（按鈕旁），而非上方登入盒——避免使用者看不到錯誤
      const showRegErr = (text) => { regMsgEl.style.color = '#c62828'; regMsgEl.textContent = text; };
      const showRegInfo = (text) => { regMsgEl.style.color = ''; regMsgEl.textContent = text; };
      const loginIdErr = validateLoginIdFormat(loginIdValue);
      if (loginIdErr) {
        showRegErr(loginIdErr);
        if (regLoginIdErr) { regLoginIdErr.textContent = loginIdErr; regLoginIdErr.style.display = ''; }
        return;
      }
      if (!name) { showRegErr('請填寫顯示名稱'); return; }
      if (Array.from(name).length > 20) { showRegErr('顯示名稱最多 20 字'); return; }
      if (pw.length < 6) { showRegErr('密碼至少 6 個字'); return; }
      if (pw !== pw2) { showRegErr('兩次密碼不一致'); return; }
      regSubmit.disabled = true;
      showRegInfo('建立帳號中…（Apps Script 冷啟動可能需 10–20 秒）');
      try {
        const userKey = Store.ensureUserKey(); // 綁定目前 key——本機進度命名空間不變，無縫銜接
        const reg = await Gateway.registerAccount(userKey, loginIdValue, name, pw);
        Store.patchIdentity({ loginId: reg.loginId || loginIdValue, displayName: reg.displayName || name, hasPairPassword: true });
        Store.resetSynced(); // 讓個人雲端備份取得全部累積記錄
        await Sync.syncNow().catch(() => {});
        toast('帳號已建立，記錄已備份');
        location.hash = '#/today';
      } catch (e) {
        showRegErr(e.message);
      } finally {
        regSubmit.disabled = false;
      }
    });
  },

  // ---------- 管理者專區 ----------
  async admin() {
    const seq = ++renderSeq;
    const id = Store.getIdentity() || {};
    if (!id.isAdmin) {
      view.innerHTML = '<h1>管理專區</h1><div class="box muted">此頁面僅限管理者帳號。請先以管理者身份登入。</div>';
      return;
    }
    view.innerHTML = '<h1>管理專區</h1><div class="box muted">載入中…（Apps Script 冷啟動可能需 10–20 秒）</div>';
    let data;
    try {
      data = await Gateway.adminOverview(id.userKey);
    } catch (e) {
      if (seq !== renderSeq) return;
      view.innerHTML = '<h1>管理專區</h1><div class="box"><p class="err">' + esc(e.message) + '</p></div>';
      return;
    }
    if (seq !== renderSeq) return;

    const users = (data.users || []).slice();
    const dailyAll = (data.daily || []).slice();
    const groups = (data.groups || []).slice();
    const groupStats = Array.isArray(data.groupStats) ? data.groupStats.slice() : null;
    const now = Date.now();
    const WEEK = 7 * 86400000;
    const maxTotal = Math.max(1, ...users.map(u => u.totalCompleted || 0));
    const currentMonth = Data.todayStr().substring(0, 7);
    const ctl = { q: '', sort: 'total', inactiveOnly: false };
    const groupCtl = { q: '', sort: 'month' };

    function inactiveUser(u) {
      return (u.totalCompleted || 0) === 0 || !u.lastActive || (now - u.lastActive) > WEEK;
    }
    function prevMonthKey(monthKey) {
      let y = Number(monthKey.substring(0, 4));
      let m = Number(monthKey.substring(5, 7)) - 1;
      if (m === 0) { y--; m = 12; }
      return y + '-' + String(m).padStart(2, '0');
    }
    function monthCount(u, monthKey) {
      return (u.monthlyCompleted && u.monthlyCompleted[monthKey]) || 0;
    }
    function monthEntries(u) {
      return Object.entries(u.monthlyCompleted || {}).sort((a, b) => b[0].localeCompare(a[0]));
    }
    function fmtLast(ts) {
      if (!ts) return '從無記錄';
      const d = new Date(ts);
      if (isNaN(d.getTime())) return '時間不明';
      const days = Math.floor((now - ts) / 86400000);
      const rel = days <= 0 ? '今天' : days === 1 ? '昨天' : days + ' 天前';
      return rel + '・' + d.toLocaleDateString('zh-TW');
    }
    function sortUsers(list) {
      const arr = list.slice();
      const previousMonth = prevMonthKey(currentMonth);
      if (ctl.sort === 'name') arr.sort((a, b) => String(a.displayName || '').localeCompare(String(b.displayName || ''), 'zh-Hant'));
      else if (ctl.sort === 'recent') arr.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
      else if (ctl.sort === 'month') arr.sort((a, b) => (monthCount(b, currentMonth) - monthCount(a, currentMonth)) || ((b.totalCompleted || 0) - (a.totalCompleted || 0)));
      else if (ctl.sort === 'prevMonth') arr.sort((a, b) => (monthCount(b, previousMonth) - monthCount(a, previousMonth)) || ((b.totalCompleted || 0) - (a.totalCompleted || 0)));
      else arr.sort((a, b) => (b.totalCompleted || 0) - (a.totalCompleted || 0));
      return arr;
    }
    function filteredUsers() {
      const q = ctl.q.trim().toLowerCase();
      return sortUsers(users).filter(u => {
        if (ctl.inactiveOnly && !inactiveUser(u)) return false;
        if (!q) return true;
        const hay = [u.displayName || '', u.loginId || ''].concat(u.groups || []).join(' ').toLowerCase();
        return hay.indexOf(q) >= 0;
      });
    }
    function csvCell(v) {
      const s = String(v == null ? '' : v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    function csvText(list) {
      const rows = [['顯示名稱', '總完成天數', '本月完成', '上月完成', '最近活躍', '小組']];
      const previousMonth = prevMonthKey(currentMonth);
      list.forEach(u => rows.push([
        u.displayName || '',
        u.totalCompleted || 0,
        monthCount(u, currentMonth),
        monthCount(u, previousMonth),
        fmtLast(u.lastActive),
        (u.groups || []).join('、'),
      ]));
      return '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\n');
    }


    function groupMonthCount(g, monthKey) {
      return (g.monthlyCompleted && g.monthlyCompleted[monthKey]) || 0;
    }
    function groupMonthEntries(g) {
      return Object.entries(g.monthlyCompleted || {}).sort((a, b) => b[0].localeCompare(a[0]));
    }
    function avgPerSharing(g, monthKey) {
      const sharing = g.sharingMembers || 0;
      if (!sharing) return '0';
      return (Math.round(groupMonthCount(g, monthKey) / sharing * 10) / 10).toString();
    }
    function dateKeyOffset(daysAgo) {
      const d = new Date();
      d.setDate(d.getDate() - daysAgo);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function groupWeekCompletions(g) {
      const start = dateKeyOffset(6), end = dateKeyOffset(0);
      return (g.daily || []).reduce((sum, d) => sum + (d.date >= start && d.date <= end ? (d.count || 0) : 0), 0);
    }
    function sortGroupStats(list) {
      const arr = list.slice();
      if (groupCtl.sort === 'name') arr.sort((a, b) => String(a.groupName || '').localeCompare(String(b.groupName || ''), 'zh-Hant'));
      else if (groupCtl.sort === 'members') arr.sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0));
      else if (groupCtl.sort === 'total') arr.sort((a, b) => (b.totalCompleted || 0) - (a.totalCompleted || 0));
      else if (groupCtl.sort === 'week') arr.sort((a, b) => groupWeekCompletions(b) - groupWeekCompletions(a) || (b.totalCompleted || 0) - (a.totalCompleted || 0));
      else if (groupCtl.sort === 'active') arr.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
      else if (groupCtl.sort === 'prevMonth') arr.sort((a, b) => (groupMonthCount(b, previousMonth) - groupMonthCount(a, previousMonth)) || ((b.totalCompleted || 0) - (a.totalCompleted || 0)));
      else arr.sort((a, b) => (groupMonthCount(b, currentMonth) - groupMonthCount(a, currentMonth)) || ((b.totalCompleted || 0) - (a.totalCompleted || 0)));
      return arr;
    }
    function filteredGroupStats() {
      const q = groupCtl.q.trim().toLowerCase();
      return sortGroupStats(groupStats || []).filter(g => {
        if (!q) return true;
        const names = (g.members || []).map(m => m.displayName || '').join(' ');
        return [g.groupName || '', g.groupId || '', names].join(' ').toLowerCase().indexOf(q) >= 0;
      });
    }

    function groupCsvText(list) {
      const rows = [['小組 ID', '小組名稱', '成員數', '分享中', '未分享', '累計完成人次', '本月完成人次', '本月分享者平均天數', '上月完成人次', '近 7 天完成人次', '近 7 天活躍成員', '最近活躍']];
      list.forEach(g => rows.push([
        g.groupId || '',
        g.groupName || '',
        g.memberCount || 0,
        g.sharingMembers || 0,
        g.notShared || 0,
        g.totalCompleted || 0,
        groupMonthCount(g, currentMonth),
        avgPerSharing(g, currentMonth),
        groupMonthCount(g, previousMonth),
        groupWeekCompletions(g),
        (g.activeMembers7d || 0) + '/' + (g.sharingMembers || 0),
        fmtLast(g.lastActive),
      ]));
      return '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\n');
    }
    function groupTrendSvg(g) {
      if (!g.daily || !g.daily.length) return '<p class="muted" style="font-size:12px;margin:6px 0 0">近 30 天尚無分享完成記錄</p>';
      const byDate = {};
      (g.daily || []).forEach(d => { byDate[d.date] = d.count || 0; });
      const days = [];
      for (let i = 29; i >= 0; i--) {
        const key = dateKeyOffset(i);
        days.push({ date: key, count: byDate[key] || 0 });
      }
      const maxCount = Math.max(1, ...days.map(d => d.count));
      const W = 620, H = 54, bw = W / days.length;
      let svg = '<svg viewBox="0 0 ' + W + ' ' + (H + 18) + '" role="img" aria-label="' + esc(g.groupName) + '近 30 天每日完成人次長條圖" style="width:100%;height:auto">';
      days.forEach((d, i) => {
        const h = d.count / maxCount * H;
        svg += '<rect x="' + (i * bw + 0.5) + '" y="' + (H - h) + '" width="' + Math.max(1, bw - 1) + '" height="' + h + '" fill="var(--accent)" rx="1"><title>' + esc(d.date) + '：' + d.count + ' 人次完成</title></rect>';
      });
      svg += '<text x="0" y="' + (H + 14) + '" font-size="10" fill="var(--muted)">' + esc(days[0].date.slice(5)) + '</text>' +
        '<text x="' + W + '" y="' + (H + 14) + '" font-size="10" text-anchor="end" fill="var(--muted)">' + esc(days[days.length - 1].date.slice(5)) + '</text></svg>';
      return svg;
    }

    const inactiveCount = users.filter(inactiveUser).length;
    const activeCount = users.length - inactiveCount;
    const totalCompletions = users.reduce((sum, u) => sum + (u.totalCompleted || 0), 0);
    const today = Data.todayStr();
    const todayCount = ((dailyAll.find(d => d.date === today) || {}).count) || 0;
    const weekCompletions = dailyAll.slice(-7).reduce((sum, d) => sum + (d.count || 0), 0);
    const previousMonth = prevMonthKey(currentMonth);

    function card(label, value, note) {
      return '<div class="admin-card"><span>' + label + '</span><strong>' + value + '</strong><small>' + note + '</small></div>';
    }

    // 管理專區分頁：總覽（摘要＋每日圖）／成員（全員進度＋重設密碼）／小組（統計＋邀請）
    let html = '<h1>管理專區</h1>';
    let tabOverview = '<div class="admin-summary">' +
      card('註冊使用者', users.length, activeCount + ' 位近 7 天活躍') +
      card('今日完成', todayCount + ' 人', today) +
      card('近 7 天完成', weekCompletions + ' 人次', '同一人每日最多計一次') +
      card('累計完成', totalCompletions + ' 天', '全員完成天數加總') +
      card('需要關心', inactiveCount + ' 人', '超過 7 天無新進度或無記錄') +
      '</div>';
    let tabGroups = '';
    let tabUsers = '<div class="box"><div class="admin-list-head"><h2>全員進度</h2><span class="muted">資料更新：' + esc(new Date().toLocaleString('zh-TW')) + '</span></div>' +
      '<div class="admin-toolbar">' +
      '<input type="search" id="adminSearch" aria-label="搜尋姓名或小組" placeholder="搜尋姓名或小組">' +
      '<select id="adminSort" aria-label="排序方式">' +
      '<option value="total">依累計完成</option>' +
      '<option value="month">依本月完成（' + esc(currentMonth) + '）</option>' +
      '<option value="prevMonth">依上月完成（' + esc(previousMonth) + '）</option>' +
      '<option value="recent">依最近活躍</option>' +
      '<option value="name">依姓名</option>' +
      '</select>' +
      '<label class="admin-check"><input type="checkbox" id="adminInactiveOnly"> 只看需關心</label>' +
      '<button class="btn ghost" id="copyAdminCsv">複製名單 CSV</button>' +
      '<button class="btn ghost" id="adminRefresh">重新整理</button>' +
      '</div><div id="adminUserList"></div>' +
      '<p class="muted" style="font-size:12px">⚠ 紅色：超過 7 天無新進度（或從無記錄）——可能需要關心；橫條長度以全員最高累計天數為 100%。</p></div>';

    // 2. 近 30 天每日完成人數 SVG 長條圖
    const daily = dailyAll.slice(-30);
    if (daily.length > 0) {
      const maxCount = Math.max(1, ...daily.map(d => d.count));
      const W = 700, H = 120, bw = W / daily.length;
      let svg = '<svg viewBox="0 0 ' + W + ' ' + (H + 20) + '" role="img" aria-label="近 30 天每日完成人數長條圖" style="width:100%;height:auto">';
      daily.forEach((d, i) => {
        const h = d.count / maxCount * H;
        svg += '<rect x="' + (i * bw + 1) + '" y="' + (H - h) + '" width="' + (bw - 2) + '" height="' + h + '" fill="var(--accent)" rx="2"><title>' + d.date + '：' + d.count + ' 人完成</title></rect>';
      });
      svg += '<text x="0" y="' + (H + 15) + '" font-size="11" fill="var(--muted)">' + esc(daily[0].date) + '</text>' +
        '<text x="' + W + '" y="' + (H + 15) + '" font-size="11" text-anchor="end" fill="var(--muted)">' + esc(daily[daily.length - 1].date) + '</text></svg>';
      tabOverview += '<div class="box"><h2>每日完成人數（近 30 天）</h2>' + svg +
        '<p class="muted" style="font-size:12px">每天有多少人標記速讀完成（全員加總，同一人同日計一次）</p></div>';
    }

    // 3. 小組統計分析
    const memberTotal = groups.reduce((sum, g) => sum + (g.memberCount || 0), 0);
    const maxMembers = Math.max(1, ...groups.map(g => g.memberCount || 0));
    if (groupStats) {
      const sharingTotal = groupStats.reduce((sum, g) => sum + (g.sharingMembers || 0), 0);
      tabGroups += '<div class="box"><div class="admin-list-head"><h2>小組統計分析（' + groupStats.length + ' 組・' + memberTotal + ' 位成員）</h2><span class="muted">分享中 ' + sharingTotal + ' 人</span></div>' +
        '<div class="admin-toolbar admin-group-toolbar">' +
        '<input type="search" id="adminGroupSearch" aria-label="搜尋小組或成員" placeholder="搜尋小組或成員">' +
        '<select id="adminGroupSort" aria-label="小組排序方式">' +
        '<option value="month">依本月完成（' + esc(currentMonth) + '）</option>' +
        '<option value="prevMonth">依上月完成（' + esc(previousMonth) + '）</option>' +
        '<option value="week">依近 7 天完成</option>' +
        '<option value="total">依累計完成</option>' +
        '<option value="active">依最近活躍</option>' +
        '<option value="members">依成員數</option>' +
        '<option value="name">依小組名稱</option>' +
        '</select>' +
        '<button class="btn ghost" id="copyAdminGroupCsv">複製小組 CSV</button>' +
        '</div><div id="adminGroupStatsList"></div>' +
        '<p class="muted" style="font-size:12px">統計尊重成員的分享開關：未分享者只計入人數，不納入完成人次或成員明細數字。</p></div>';
    } else {
      tabGroups += '<div class="box"><h2>小組統計分析</h2><p class="muted">目前後端尚未提供小組統計資料；請部署新版 Apps Script 後重新整理。以下為舊版小組人數總覽。</p>';
      if (groups.length === 0) tabGroups += '<p class="muted">尚無小組</p>';
      groups.forEach(g => {
        const width = Math.max(2, Math.round((g.memberCount || 0) / maxMembers * 100));
        tabGroups += '<div class="admin-group"><div class="admin-group-head"><span>' + esc(g.groupName) + ' <span class="muted">（' + esc(g.groupId) + '）</span></span><strong>' + (g.memberCount || 0) + ' 人</strong></div>' +
          '<div class="progress"><div style="width:' + width + '%"></div></div></div>';
      });
      tabGroups += '</div>';
    }

    // 3.5 小組邀請管理：檢視現有小組邀請碼/連結 + 新增小組（SuperAdmin 代建，管理員不成為成員）
    tabGroups += '<div class="box"><h2>小組邀請</h2>' +
      '<p class="muted" style="font-size:13px">選取現有小組可複製邀請碼或完整邀請連結；或在下方建立新小組。代建的小組你不會成為成員。</p>' +
      '<div class="row"><select id="inviteGroupSelect" aria-label="選擇小組" style="flex:1">' +
      groups.map(g => '<option value="' + esc(g.groupId) + '">' + esc(g.groupName) + '（' + esc(g.groupId) + '）</option>').join('') +
      '</select></div>' +
      '<div class="row" style="margin-top:8px">' +
      '<button class="btn ghost" id="copySelGroupCode">複製邀請碼</button>' +
      '<button class="btn ghost" id="copySelGroupLink">複製邀請連結</button></div>' +
      '<div id="selGroupLinkPreview" class="muted" style="font-size:12px;margin-top:6px;word-break:break-all"></div>' +
      '<hr style="border:none;border-top:1px solid var(--border,#ddd);margin:12px 0">' +
      '<div class="row"><input type="text" id="newGroupName" aria-label="新小組名稱" style="flex:1" maxlength="30" placeholder="新小組名稱（最多 30 字）">' +
      '<button class="btn" id="createGroupBtn">建立</button></div>' +
      '<div id="createGroupMsg" style="font-size:13px;margin-top:6px"></div></div>';

    // 4. 密碼重置工具
    tabUsers += '<div class="box"><h2>重設使用者密碼</h2>' +
      '<p class="muted" style="font-size:13px">使用者忘記密碼時，在此直接重設。建議使用系統產生的暫時密碼，轉告本人後提醒登入自行修改。</p>' +
      '<div class="row"><select id="resetTarget" aria-label="選擇要重設密碼的使用者" style="flex:1">' +
      sortUsers(users).map(u => {
        const label = u.displayName + (u.loginId ? ' (@' + u.loginId + ')' : '');
        return '<option value="' + esc(u.loginId || u.displayName) + '">' + esc(label) + '</option>';
      }).join('') +
      '</select></div>' +
      '<div class="row" style="margin-top:8px"><input type="password" id="resetNewPw" aria-label="新密碼" style="flex:1" autocomplete="new-password" placeholder="新密碼（至少 6 個字）">' +
      '<button class="btn ghost" id="toggleResetPw">顯示</button>' +
      '<button class="btn ghost" id="genResetPw">產生並複製</button>' +
      '<button class="btn" id="resetPwBtn">重設</button></div>' +
      '<div id="resetMsg" class="muted" style="font-size:13px;margin-top:6px"></div></div>';

    // 分頁組裝：總覽預設顯示；選擇記於 sessionStorage（重整不跳回）
    const savedTab = sessionStorage.getItem('adminTab') || 'overview';
    html += '<div class="admin-tabs" role="tablist" aria-label="管理專區分類">' +
      '<button type="button" role="tab" class="admin-tab" data-tab="overview" id="adminTabOverview">總覽</button>' +
      '<button type="button" role="tab" class="admin-tab" data-tab="users" id="adminTabUsers">成員</button>' +
      '<button type="button" role="tab" class="admin-tab" data-tab="groups" id="adminTabGroups">小組</button></div>' +
      '<div class="admin-panel" data-panel="overview" role="tabpanel">' + tabOverview + '</div>' +
      '<div class="admin-panel" data-panel="users" role="tabpanel" hidden>' + tabUsers + '</div>' +
      '<div class="admin-panel" data-panel="groups" role="tabpanel" hidden>' + tabGroups + '</div>';

    view.innerHTML = html;

    // 分頁切換
    view.querySelectorAll('.admin-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        sessionStorage.setItem('adminTab', btn.dataset.tab);
        view.querySelectorAll('.admin-tab').forEach(b => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        view.querySelectorAll('.admin-panel').forEach(panel => {
          panel.hidden = panel.dataset.panel !== btn.dataset.tab;
        });
      });
    });
    view.querySelectorAll('.admin-tab').forEach(b => {
      const on = b.dataset.tab === savedTab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    view.querySelectorAll('.admin-panel').forEach(panel => {
      panel.hidden = panel.dataset.panel !== savedTab;
    });

    function renderUserList() {
      const target = document.getElementById('adminUserList');
      if (!target) return;
      const list = filteredUsers();
      if (users.length === 0) {
        target.innerHTML = '<p class="muted">尚無註冊使用者</p>';
        return;
      }
      if (list.length === 0) {
        target.innerHTML = '<p class="muted">沒有符合條件的使用者</p>';
        return;
      }
      target.innerHTML = list.map(u => {
        const total = u.totalCompleted || 0;
        const pct = Math.round(total / maxTotal * 100);
        const inactive = inactiveUser(u);
        const entries = monthEntries(u);
        return '<div class="admin-user' + (inactive ? ' inactive' : '') + '">' +
          '<div class="admin-user-head">' +
          '<div class="admin-user-name"><strong>' + esc(u.displayName) + (u.loginId ? ' <span class="muted" style="font-size:12px">(@' + esc(u.loginId) + ')</span>' : '') + '</strong><span class="muted">' + esc((u.groups || []).join('、') || '未加入小組') + '</span></div>' +
          '<div class="admin-user-stats"><strong>' + total + ' 天</strong><span class="' + (inactive ? 'admin-warn' : 'muted') + '">' + esc(fmtLast(u.lastActive)) + (inactive ? ' ⚠' : '') + '</span></div>' +
          '</div>' +
          '<div class="progress admin-progress"><div style="width:' + Math.max(pct, total ? 2 : 0) + '%;' + (inactive ? 'background:#c62828' : '') + '"></div></div>' +
          '<div class="admin-user-meta"><span>本月 ' + monthCount(u, currentMonth) + ' 天</span><span>上月 ' + monthCount(u, previousMonth) + ' 天</span></div>' +
          (entries.length ? '<details class="admin-monthly"><summary>月度明細（' + entries.length + ' 個月）</summary><div class="month-grid">' +
            entries.map(([ym, count]) => '<span class="month-chip"><b>' + esc(ym) + '</b> ' + count + ' 天</span>').join('') +
            '</div></details>' : '') +
          '</div>';
      }).join('');
    }
    renderUserList();

    // 小組邀請：邀請連結產生器（endpoint 取自目前設定，格式同 handover 邀請連結）
    function inviteLinkFor(code) {
      return location.origin + location.pathname + '?endpoint=' + encodeURIComponent(Gateway.endpoint()) + '&group=' + encodeURIComponent(code);
    }
    const selGroup = document.getElementById('inviteGroupSelect');
    const selPreview = document.getElementById('selGroupLinkPreview');
    function refreshSelPreview() {
      if (!selGroup.value) { selPreview.textContent = ''; return; }
      selPreview.textContent = inviteLinkFor(selGroup.value);
    }
    if (selGroup) {
      selGroup.addEventListener('change', refreshSelPreview);
      refreshSelPreview();
      document.getElementById('copySelGroupCode').addEventListener('click', () => {
        if (!selGroup.value) { toast('尚無小組'); return; }
        navigator.clipboard.writeText(selGroup.value).then(() => toast('已複製邀請碼 ' + selGroup.value), () => toast('複製失敗'));
      });
      document.getElementById('copySelGroupLink').addEventListener('click', () => {
        if (!selGroup.value) { toast('尚無小組'); return; }
        navigator.clipboard.writeText(inviteLinkFor(selGroup.value)).then(() => toast('已複製邀請連結，直接發給組員即可'), () => toast('複製失敗，請確認瀏覽器剪貼簿權限'));
      });
    }

    // 新增小組
    document.getElementById('createGroupBtn').addEventListener('click', async () => {
      const nameInput = document.getElementById('newGroupName');
      const msg = document.getElementById('createGroupMsg');
      const name = nameInput.value.trim();
      if (!name) { msg.innerHTML = '<span class="err">請輸入小組名稱</span>'; return; }
      const btn = document.getElementById('createGroupBtn');
      btn.disabled = true;
      msg.innerHTML = '<span class="muted">建立中…</span>';
      try {
        const r = await Gateway.adminCreateGroup(id.userKey, name);
        const link = inviteLinkFor(r.groupId);
        msg.innerHTML = '<div style="margin-top:8px;padding:10px;border:1px solid var(--accent,#4a7);border-radius:8px">' +
          '<div><strong>' + esc(r.groupName) + '</strong> 已建立，邀請碼 <strong style="font-size:16px;letter-spacing:1px">' + esc(r.groupId) + '</strong>（已加入上方選擇器）</div>' +
          '<div style="margin-top:6px;font-size:12px;word-break:break-all" class="muted">' + esc(link) + '</div>' +
          '<button class="btn" id="copyGroupLink" style="margin-top:6px">複製完整邀請連結</button></div>';
        document.getElementById('copyGroupLink').addEventListener('click', () => {
          navigator.clipboard.writeText(link).then(() => toast('已複製邀請連結，直接發給組員即可'), () => toast('複製失敗，請確認瀏覽器剪貼簿權限'));
        });
        nameInput.value = '';
        // 即時插入本地統計資料與選擇器，免去整頁重載 round trip
        const zeroEntry = { groupId: r.groupId, groupName: r.groupName, memberCount: 0, sharingMembers: 0, notShared: 0, totalCompleted: 0, monthlyCompleted: {}, daily: [], activeMembers7d: 0, lastActive: 0, members: [] };
        if (groupStats) { groupStats.push(zeroEntry); renderGroupStatsList(); }
        groups.push({ groupId: r.groupId, groupName: r.groupName, memberCount: 0 });
        if (selGroup) {
          const opt = document.createElement('option');
          opt.value = r.groupId;
          opt.textContent = r.groupName + '（' + r.groupId + '）';
          selGroup.appendChild(opt);
          selGroup.value = r.groupId;
          refreshSelPreview();
        }
      } catch (e) {
        msg.innerHTML = '<span class="err">' + esc(e.message) + '</span>';
      } finally {
        btn.disabled = false;
      }
    });

    function renderGroupStatsList() {
      const target = document.getElementById('adminGroupStatsList');
      if (!target || !groupStats) return;
      const list = filteredGroupStats();
      if (groupStats.length === 0) {
        target.innerHTML = '<p class="muted">尚無小組</p>';
        return;
      }
      if (list.length === 0) {
        target.innerHTML = '<p class="muted">沒有符合條件的小組</p>';
        return;
      }
      target.innerHTML = list.map(g => {
        const sharePct = g.memberCount ? Math.round((g.sharingMembers || 0) / g.memberCount * 100) : 0;
        const entries = groupMonthEntries(g);
        const members = (g.members || []).slice();
        return '<div class="admin-group-stat">' +
          '<div class="admin-user-head">' +
          '<div class="admin-user-name"><strong>' + esc(g.groupName) + '</strong><span class="muted">' + esc(g.groupId) + '・' + (g.memberCount || 0) + ' 位成員</span></div>' +
          '<div class="admin-user-stats"><strong>' + (g.totalCompleted || 0) + ' 人次</strong><span class="muted">' + esc(fmtLast(g.lastActive)) + '</span></div>' +
          '</div>' +
          '<div class="admin-user-meta"><span>分享中 ' + (g.sharingMembers || 0) + ' 人</span><span>未分享 ' + (g.notShared || 0) + ' 人</span><span>分享率 ' + sharePct + '%</span><span>近 7 天活躍 ' + (g.activeMembers7d || 0) + '/' + (g.sharingMembers || 0) + ' 人</span></div>' +
          '<div class="progress admin-progress" aria-hidden="true"><div style="width:' + Math.max(sharePct, g.memberCount ? 2 : 0) + '%"></div></div>' +
          '<div class="admin-group-metrics">' +
          '<div><span>本月</span><strong>' + groupMonthCount(g, currentMonth) + '</strong><small>人次・分享者均 ' + avgPerSharing(g, currentMonth) + ' 天</small></div>' +
          '<div><span>上月</span><strong>' + groupMonthCount(g, previousMonth) + '</strong><small>人次</small></div>' +
          '<div><span>近 7 天</span><strong>' + groupWeekCompletions(g) + '</strong><small>完成人次</small></div>' +
          '<div><span>累計</span><strong>' + (g.totalCompleted || 0) + '</strong><small>完成人次</small></div>' +
          '</div>' +
          groupTrendSvg(g) +
          (entries.length ? '<details class="admin-monthly"><summary>月度明細（' + entries.length + ' 個月）</summary><div class="month-grid">' +
            entries.map(([ym, count]) => '<span class="month-chip"><b>' + esc(ym) + '</b> ' + count + ' 人次</span>').join('') +
            '</div></details>' : '') +
          '<details class="admin-monthly"><summary>成員明細（' + members.length + ' 人）</summary><div class="admin-member-list">' +
          members.map(m => {
            if (!m.sharing) return '<div class="admin-member-row"><span>' + esc(memberLabel(m)) + '</span><span class="muted">未分享進度</span></div>';
            const memberMonth = ((m.monthlyCompleted || {})[currentMonth]) || 0;
            const memberPrevMonth = ((m.monthlyCompleted || {})[previousMonth]) || 0;
            return '<div class="admin-member-row"><span>' + esc(memberLabel(m)) + '</span><span>本月 ' + memberMonth + ' 天・上月 ' + memberPrevMonth + ' 天・累計 ' + (m.totalCompleted || 0) + ' 天・' + esc(fmtLast(m.lastActive)) + '</span></div>';
          }).join('') +
          '</div></details>' +
          '</div>';
      }).join('');
    }
    if (groupStats) renderGroupStatsList();

    document.getElementById('adminSearch').addEventListener('input', e => {
      ctl.q = e.target.value;
      renderUserList();
    });
    document.getElementById('adminSort').addEventListener('change', e => {
      ctl.sort = e.target.value;
      renderUserList();
    });
    document.getElementById('adminInactiveOnly').addEventListener('change', e => {
      ctl.inactiveOnly = e.target.checked;
      renderUserList();
    });
    document.getElementById('adminRefresh').addEventListener('click', () => Views.admin());
    document.getElementById('copyAdminCsv').addEventListener('click', async () => {
      const list = filteredUsers();
      if (!list.length) { toast('目前名單沒有可複製的使用者'); return; }
      try {
        await navigator.clipboard.writeText(csvText(list));
        toast('已複製 ' + list.length + ' 位使用者 CSV');
      } catch (e) {
        toast('複製失敗，請確認瀏覽器剪貼簿權限');
      }
    });

    if (groupStats) {
      document.getElementById('adminGroupSearch').addEventListener('input', e => {
        groupCtl.q = e.target.value;
        renderGroupStatsList();
      });
      document.getElementById('adminGroupSort').addEventListener('change', e => {
        groupCtl.sort = e.target.value;
        renderGroupStatsList();
      });
      document.getElementById('copyAdminGroupCsv').addEventListener('click', async () => {
        const list = filteredGroupStats();
        if (!list.length) { toast('目前沒有可複製的小組統計'); return; }
        try {
          await navigator.clipboard.writeText(groupCsvText(list));
          toast('已複製 ' + list.length + ' 個小組統計 CSV');
        } catch (e) {
          toast('複製失敗，請確認瀏覽器剪貼簿權限');
        }
      });
    }

    document.getElementById('toggleResetPw').addEventListener('click', () => {
      const input = document.getElementById('resetNewPw');
      const btn = document.getElementById('toggleResetPw');
      input.type = input.type === 'password' ? 'text' : 'password';
      btn.textContent = input.type === 'password' ? '顯示' : '隱藏';
    });
    document.getElementById('genResetPw').addEventListener('click', async () => {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
      const input = document.getElementById('resetNewPw');
      let pw = '';
      if (window.crypto && window.crypto.getRandomValues) {
        const buf = new Uint32Array(12);
        window.crypto.getRandomValues(buf);
        for (let i = 0; i < buf.length; i++) pw += chars[buf[i] % chars.length];
      } else {
        for (let i = 0; i < 12; i++) pw += chars[Math.floor(Math.random() * chars.length)];
      }
      input.value = pw;
      try {
        await navigator.clipboard.writeText(pw);
        toast('暫時密碼已產生並複製');
      } catch (e) {
        input.type = 'text';
        document.getElementById('toggleResetPw').textContent = '隱藏';
        toast('已產生密碼；剪貼簿不可用，請手動複製');
      }
    });
    document.getElementById('resetPwBtn').addEventListener('click', async () => {
      const target = document.getElementById('resetTarget').value;
      const input = document.getElementById('resetNewPw');
      const pw = input.value.trim();
      const msg = document.getElementById('resetMsg');
      if (!target) { msg.textContent = '請先選擇使用者'; return; }
      if (pw.length < 6) { msg.textContent = '新密碼至少 6 個字'; return; }
      if (!confirm('確定重設「' + target + '」的密碼？請將新密碼轉告本人。')) return;
      msg.textContent = '重設中…';
      const targetUser = users.find(u => (u.loginId || u.displayName) === target);
      try {
        await Gateway.adminResetPassword(id.userKey, target, targetUser ? targetUser.displayName : '', pw);
        msg.textContent = '已重設「' + target + '」的密碼，請轉告本人並提醒登入後自行修改';
        input.value = '';
      } catch (e) {
        msg.textContent = '失敗：' + e.message;
      }
    });
  },

  async settings() {
    ++renderSeq;
    const s = Store.getSettings();
    const id = Store.getIdentity();
    const tab = state.settingsTab || 'general';
    let planName = '';
    if (s.planId) {
      try { planName = (await Data.loadPlan(s.planId)).name || s.planId; } catch (e) { planName = s.planId; }
    }

    let html = '<h1>設定</h1>' +
      '<div class="seg" id="settingsTabSeg" role="group" aria-label="設定分類" style="margin-bottom:12px">' +
      '<button data-stab="general" class="' + (tab === 'general' ? 'on' : '') + '">一般</button>' +
      '<button data-stab="admin" class="' + (tab === 'admin' ? 'on' : '') + '">管理</button></div>';

    if (tab === 'general') {
      const loggedIn = !!(id && id.hasPairPassword && id.userKey);
      html += '<div class="box"><h2>帳號</h2>' +
        (loggedIn
          ? '<div class="row" style="align-items:center;justify-content:space-between"><span>已登入：<strong>' + esc(id.displayName || '') + '</strong></span><button class="btn ghost" id="gotoLogin">帳號管理</button></div>'
          : '<div class="row" style="align-items:center;justify-content:space-between"><span class="muted">未登入——記錄僅保存在此裝置</span><button class="btn" id="gotoLogin">登入 / 建立帳號</button></div>') +
        '</div>' +
        '<div class="box"><h2>讀經計劃</h2><div class="row" style="align-items:center"><span id="curPlanName">' + esc(planName || '') + '</span><button class="btn ghost" id="changePlan">更換計劃</button></div></div>' +
        '<div class="box"><h2>外觀</h2><div class="seg" id="themeSeg" role="group" aria-label="外觀主題">' +
        ['light:淺色', 'dark:深色', 'purple:紫色', 'green:草綠', 'blue:水藍', ':跟隨系統'].map(x => {
          const [v, label] = x.split(':');
          return '<button data-t="' + v + '" class="' + ((s.theme || '') === v ? 'on' : '') + '">' + label + '</button>';
        }).join('') + '</div></div>' +
        '<div class="box"><h2>經文字級</h2><div class="seg" id="fontSizeSeg" role="group" aria-label="經文字級">' +
        [[19, '標準'], [22, '大字'], [25, '特大'], [28, '最大']].map(([v, label]) =>
          '<button type="button" data-fs="' + v + '" class="' + (bibleFontSize() === v ? 'on' : '') + '">' + label + ' ' + v + '</button>'
        ).join('') + '</div>' +
        '<p class="muted" style="font-size:13px;margin:8px 0 0">字級會立即套用到經文內文，方便年長使用者閱讀。</p></div>' +
        '<div class="box"><h2>有聲聖經播放速度</h2><div class="seg" id="speedSeg" role="group" aria-label="有聲聖經播放速度">' +
        [0.75, 1, 1.25, 1.5, 1.75, 2].map(v =>
          '<button data-s="' + v + '" class="' + ((s.playbackSpeed || 1) === v ? 'on' : '') + '">' + v + 'x</button>'
        ).join('') + '</div></div>';
      if (id && id.groupId) {
        html += '<div class="box"><h2>小組</h2>' +
          '<div style="font-size:17px;font-weight:600;margin-bottom:8px">' + esc(id.displayName || '未命名成員') + '@' + esc(id.groupName || '我的小組') + '</div>' +
          '<div class="row"><button class="btn ghost" id="leaveGroupBtn">退出' + esc(id.groupName || '小組') + '（' + esc(id.groupId) + '）</button></div>' +
          '<div id="leaveConfirmBox" style="display:none;margin-top:10px;padding:10px;border:1px solid #c62828;border-radius:8px">' +
          '<p style="margin:0 0 6px;font-size:14px"><strong>退出前，請先抄下您的顯示名稱：</strong></p>' +
          '<div style="font-size:20px;font-weight:700;text-align:center;padding:8px;background:var(--bg);border-radius:6px;user-select:all">' + esc(id.displayName || '') + '</div>' +
          '<p class="muted" style="font-size:13px;margin:8px 0">退出後您不再計入小組統計；<strong>個人累積進度完整保留</strong>（本機與雲端都不刪除），之後可帶著記錄重新加入本小組或加入其他小組。已登入帳號可直接還原；訪客重新加入時顯示名稱必須<strong>一模一樣</strong>（含空格、標點）' +
          ((id && id.hasPairPassword) ? '' : '，建議先到「設定 → 帳號」建立帳號') + '。若您在多台裝置使用同一帳號，所有裝置都會一併退出。</p>' +
          '<div class="row" style="margin-top:8px"><button class="btn" id="confirmLeaveBtn" style="background:#c62828">確定退出小組</button>' +
          '<button class="btn ghost" id="cancelLeaveBtn">取消</button></div></div></div>';
      }
      const devPocEnabled = location.hostname === 'localhost' || location.hostname === '127.0.0.1' ||
        new URLSearchParams(location.search).get('dev') === '1';
      html += '<div class="box"><h2>關於</h2><p class="muted" style="font-size:13px">' +
        'Web 版 v0.067（移植自 Android v1.10.0）<br>經文：1919 繁體和合本（public domain）<br>' +
        '音訊：遠東福音會官方串流' +
        (devPocEnabled ? '<br><a href="cors-poc.html">CORS POC 測試頁</a>' : '') +
        '</p></div>';
    } else {
      if (id && id.isAdmin) {
        html += '<div class="box" style="border:1px solid var(--accent)"><h2>管理專區</h2>' +
          '<p class="muted" style="font-size:13px">全員進度總覽、每日完成趨勢、密碼重置、小組總覽。</p>' +
          '<div class="row"><button class="btn" id="gotoAdmin">進入管理專區</button></div></div>';
      }
      html += '<div class="box"><h2>登入密碼</h2>' +
        '<p class="muted" style="font-size:13px;margin-top:0">同一人在多台裝置使用（手機＋電腦）時，設定一組只有自己知道的密碼。之後在新裝置用「帳號 ID＋密碼」登入，即可自動還原身份與雲端進度。設定後，別人無法再冒用您的帳號。</p>' +
        ((id && id.hasPairPassword) ? '<div class="row" style="margin-bottom:8px"><input type="password" id="pairPwOld" aria-label="目前密碼" style="flex:1" placeholder="目前密碼"></div>' : '') +
        '<div class="row"><input type="password" id="pairPwInput" aria-label="' + ((id && id.hasPairPassword) ? '新密碼' : '登入密碼') + '" style="flex:1" placeholder="' + ((id && id.hasPairPassword) ? '新密碼' : '登入密碼') + '（至少 6 個字）">' +
        '<button class="btn" id="setPairPw">' + ((id && id.hasPairPassword) ? '修改密碼' : '設定密碼') + '</button></div>' +
        ((id && id.hasPairPassword) ? '<p class="muted" style="font-size:13px">已設定登入密碼。請牢記；忘記密碼可請管理員在管理專區重設。</p>' : '<p class="muted" style="font-size:13px">尚未設定登入密碼。已註冊帳號可在此設定；未註冊請用「設定 → 帳號 → 登入 / 建立帳號」。</p>') +
        '</div>' +
        '<div class="box"><h2>後端 Endpoint</h2>' +
        '<input type="url" id="endpointInput" aria-label="後端 Endpoint" style="width:100%" placeholder="留空使用預設" value="' + esc(s.endpoint || '') + '">' +
        '<div class="row" style="margin-top:8px"><button class="btn" id="saveEndpoint">儲存</button></div>' +
        '<p class="muted" style="font-size:13px">其他教會可自訂 Apps Script endpoint 獨立部署</p></div>';
    }
    view.innerHTML = html;

    document.getElementById('settingsTabSeg').addEventListener('click', e => {
      const t = e.target.dataset && e.target.dataset.stab;
      if (!t) return;
      state.settingsTab = t;
      Views.settings();
    });

    // ---- 一般 tab 事件 ----
    const gotoLogin = document.getElementById('gotoLogin');
    if (gotoLogin) gotoLogin.addEventListener('click', () => { location.hash = '#/login'; });
    const gotoAdmin = document.getElementById('gotoAdmin');
    if (gotoAdmin) gotoAdmin.addEventListener('click', () => { location.hash = '#/admin'; });
    const changePlan = document.getElementById('changePlan');
    if (changePlan) changePlan.addEventListener('click', () => {
      location.hash = '#/onboarding';
    });
    const themeSeg = document.getElementById('themeSeg');
    if (themeSeg) themeSeg.addEventListener('click', e => {
      const t = e.target.dataset && e.target.dataset.t;
      if (t === undefined) return;
      Store.setSettings({ theme: t || null });
      applyTheme();
      Views.settings();
    });
    const fontSizeSeg = document.getElementById('fontSizeSeg');
    if (fontSizeSeg) fontSizeSeg.addEventListener('click', e => {
      const v = e.target.dataset && e.target.dataset.fs;
      if (!v) return;
      const size = parseInt(v, 10);
      if (!BIBLE_FONT_SIZES.includes(size)) return;
      Store.setSettings({ bibleFontSize: size });
      applyBibleFontSize();
      toast('經文字級已調整');
      Views.settings();
    });
    const speedSeg = document.getElementById('speedSeg');
    if (speedSeg) speedSeg.addEventListener('click', e => {
      const v = e.target.dataset && e.target.dataset.s;
      if (!v) return;
      AudioPlayer.setSpeed(parseFloat(v));
      toast('播放速度 ' + v + 'x');
      Views.settings();
    });
    const leaveBtn = document.getElementById('leaveGroupBtn');
    if (leaveBtn) leaveBtn.addEventListener('click', () => {
      document.getElementById('leaveConfirmBox').style.display = '';
      leaveBtn.style.display = 'none';
    });
    const cancelLeaveBtn = document.getElementById('cancelLeaveBtn');
    if (cancelLeaveBtn) cancelLeaveBtn.addEventListener('click', () => {
      document.getElementById('leaveConfirmBox').style.display = 'none';
      leaveBtn.style.display = '';
    });
    const confirmLeaveBtn = document.getElementById('confirmLeaveBtn');
    if (confirmLeaveBtn) confirmLeaveBtn.addEventListener('click', async () => {
      confirmLeaveBtn.disabled = true;
      try {
        await Gateway.leaveGroup(id.groupId, Store.ensureUserKey());
      } catch (e) { /* 網路失敗或成員已不存在仍清除本機 */ }
      Store.patchIdentity({ groupId: null, groupName: null });
      toast('已退出小組，個人進度完整保留');
      Views.settings();
    });

    // ---- 管理 tab 事件 ----
    const saveEndpoint = document.getElementById('saveEndpoint');
    if (saveEndpoint) saveEndpoint.addEventListener('click', () => {
      const v = document.getElementById('endpointInput').value.trim();
      if (v && !v.startsWith('https://')) { toast('Endpoint 必須是 https URL'); return; }
      Store.setSettings({ endpoint: v || null });
      toast('已儲存');
    });
    const setPairPw = document.getElementById('setPairPw');
    if (setPairPw) setPairPw.addEventListener('click', async () => {
      const pw = document.getElementById('pairPwInput').value.trim();
      if (pw.length < 6) { toast('登入密碼至少 6 個字'); return; }
      if (!id.groupId && !id.hasPairPassword) { toast('未加入小組或未註冊帳號，請改用「登入 / 建立帳號」頁面'); return; }
      if (!id.displayName) { toast('請先設定顯示名稱'); return; }
      const btn = document.getElementById('setPairPw');
      btn.disabled = true;
      try {
        const oldPwEl = document.getElementById('pairPwOld');
        await Gateway.setPassword(id.userKey, id.displayName, pw, oldPwEl ? oldPwEl.value.trim() : undefined, id.loginId);
        Store.patchIdentity({ hasPairPassword: true });
        document.getElementById('pairPwInput').value = '';
        toast('登入密碼已設定，新裝置用帳號 ID＋密碼即可還原');
        Views.settings();
      } catch (e) {
        toast('設定失敗：' + e.message);
      } finally {
        btn.disabled = false;
      }
    });
  },
  async onboarding() {
    const seq = ++renderSeq;
    view.innerHTML = '<h1>選擇讀經計劃</h1><div class="box"><p>載入計劃中…</p></div>';
    let plans;
    try {
      plans = await Data.loadAllPlans();
      if (seq !== renderSeq) return;
    } catch (e) {
      view.innerHTML = '<h1>選擇讀經計劃</h1><div class="box"><p class="err">' + esc(e.message) + '</p></div>';
      return;
    }
    // 2026 測試計劃排在最後
    plans.sort((a, b) => a.planId === Data.TEST_PLAN_ID ? 1 : b.planId === Data.TEST_PLAN_ID ? -1 : 0);
    view.innerHTML = '<h1>選擇讀經計劃</h1>' + plans.map(p =>
      '<div class="box"><h2 style="color:var(--fg);font-size:18px;margin:0 0 4px">' + esc(p.name) + '</h2>' +
      '<div class="muted" style="font-size:14px">' + p.startDate + '～' + p.endDate + '・共 ' + p.totalDays + ' 天</div>' +
      '<button class="btn wide" style="margin-top:10px" data-plan="' + p.planId + '">選擇此計劃</button></div>'
    ).join('');
    view.querySelectorAll('[data-plan]').forEach(btn => {
      btn.addEventListener('click', () => {
        Store.setSettings({ planId: btn.dataset.plan, onboardingDone: true });
        applyBrand();
        toast('已選擇計劃');
        location.hash = '#/today';
      });
    });
  },
};

// ---------- 路由 ----------
const ROUTES = {
  'today': Views.today, 'calendar': Views.calendar, 'progress': Views.progress,
  'group': Views.group, 'messages': Views.messages, 'settings': Views.settings,
  'onboarding': Views.onboarding, 'login': Views.login, 'admin': Views.admin,
};

async function route() {
  const hash = location.hash.replace(/^#\/?/, '') || 'today';
  const name = hash.split('/')[0];
  const fn = ROUTES[name] || Views.today;
  document.querySelectorAll('.tabbar a').forEach(a => {
    a.classList.toggle('on', a.dataset.tab === name);
  });
  // 固定式編輯器只存在於心得共筆頁；離開時必須清除 body 留白 class
  document.body.classList.toggle('composing', name === 'messages');
  try {
    await fn();
  } catch (e) {
    view.innerHTML = '<div class="box"><p class="err">' + esc(e.message || e) + '</p></div>';
  }
  view.focus({ preventScroll: true });
}

// ---------- 主題 ----------
function applyTheme() {
  const t = Store.getSettings().theme;
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

// ---------- PWA 安裝 ----------
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredPrompt = e;
  document.getElementById('installBtn').hidden = false;
});
document.getElementById('installBtn').addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  document.getElementById('installBtn').hidden = true;
});

// ---------- 啟動 ----------
// 邀請連結參數：?endpoint=<Apps Script URL>&group=<邀請碼>
// 接手單位組員掃 QR/點連結即完成後端與小組設定，零手動輸入。
// 安全：endpoint 只接受 https 的 script.google.com／script.googleusercontent.com，
// 避免惡意連結把進度資料導向攻擊者伺服器。
(function applyInviteParams() {
  const q = new URLSearchParams(location.search);
  let consumed = false;
  const ep = q.get('endpoint');
  if (ep) {
    try {
      const u = new URL(ep);
      if (u.protocol === 'https:' && (u.hostname === 'script.google.com' || u.hostname === 'script.googleusercontent.com')) {
        Store.setSettings({ endpoint: ep });
        consumed = true;
      }
    } catch (ignored) {}
  }
  const g = q.get('group');
  if (g && /^[A-Za-z0-9]{8}$/.test(g.trim())) {
    Store.setSettings({ inviteCode: g.trim().toUpperCase() });
    consumed = true;
  }
  if (consumed) {
    // 參數已寫入本機設定，從網址移除避免重複套用或外洩於分享截圖（保留 dev 等其他參數）
    q.delete('endpoint');
    q.delete('group');
    const rest = q.toString();
    history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }
})();
applyTheme();
applyBibleFontSize();
window.addEventListener('hashchange', route);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// ---------- 品牌標題依讀經計劃年度 ----------
// 計劃可為任何年度（2026/2027/2028…），標題不得寫死年份；以 plan.year + plan.name 為準
async function applyBrand() {
  const zhEl = document.querySelector('.brand-zh');
  if (!zhEl) return;
  const planId = Store.getSettings().planId;
  if (!planId) return; // 未選計劃前維持 index.html 預設
  try {
    const plan = await Data.loadPlan(planId);
    const year = plan.year || String(plan.startDate || '').substring(0, 4);
    const zh = (year ? year + ' ' : '') + plan.name;
    zhEl.textContent = zh;
    const enEl = document.querySelector('.brand-en');
    if (enEl && year) enEl.textContent = 'Bible Reading ' + year;
    document.title = zh;
  } catch (e) { /* 離線或載入失敗時維持預設標題 */ }
}

// 背景預熱後端：冷啟動與使用者瀏覽時間重疊，登入/同步時通常已熱
if (typeof Gateway !== 'undefined' && Gateway.warmup) Gateway.warmup();
applyBrand();
route();
