/* 資料載入層：讀經計劃 JSON、經文（lazy-load 按書卷）、音訊對應表。
   對應 Android 的 PlanJson / BibleTextRepository / FebcAudioRepository 資料面。 */
'use strict';

const Data = {
  _plans: {},       // planId -> plan json
  _catalog: null,   // 書卷目錄
  _books: {},       // code -> 書卷經文
  _audioMap: null,

  PLANS: [
    { planId: 'annual_2027', file: 'data/plans/annual_2027.json' },
    { planId: 'eight_month_2027', file: 'data/plans/eight_month_2027.json' },
  ],

  async loadPlan(planId) {
    if (Data._plans[planId]) return Data._plans[planId];
    if (planId === Data.TEST_PLAN_ID) return Data.buildTest2026Plan(await Data.loadPlan('annual_2027'));
    const meta = Data.PLANS.find(p => p.planId === planId);
    if (!meta) throw new Error('未知計劃：' + planId);
    const res = await fetch(meta.file);
    if (!res.ok) throw new Error('計劃資料載入失敗');
    const json = await res.json();
    Data._plans[planId] = json;
    return json;
  },

  async loadAllPlans() {
    const out = [];
    for (const meta of Data.PLANS) out.push(await Data.loadPlan(meta.planId));
    out.push(Data.buildTest2026Plan(out[0]));
    return out;
  },

  // Annual2026TestPlanFactory 移植：由一年計劃派生 2026 測試計劃（日期平移一年）
  TEST_PLAN_ID: 'test_annual_2026',
  buildTest2026Plan(annualPlan) {
    if (Data._plans[Data.TEST_PLAN_ID]) return Data._plans[Data.TEST_PLAN_ID];
    const entries = annualPlan.entries.slice()
      .sort((a, b) => a.planDate < b.planDate ? -1 : 1)
      .map((e, i) => Object.assign({}, e, {
        planId: Data.TEST_PLAN_ID,
        dayNumber: i + 1,
        planDate: shiftYear(e.planDate, -1),
      }));
    const plan = {
      planId: Data.TEST_PLAN_ID,
      name: '一年讀完聖經（2026年測試）',
      year: 2026,
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      totalDays: entries.length,
      sourceVersion: annualPlan.sourceVersion + '+annual2026-test',
      entries,
    };
    Data._plans[Data.TEST_PLAN_ID] = plan;
    return plan;
  },

  // 依 readingText 解析並載入全部章節經文（lazy-load 書卷）
  async chaptersFor(readingText) {
    const catalog = await Data.loadCatalog();
    const refs = ReadingParser.parse(readingText, catalog.books);
    const out = [];
    for (const ref of refs) {
      const book = await Data.loadBook(ref.bookCode);
      const verses = (book.chapters[ref.chapter - 1] || []).map(v => ({ verse: v.v, text: v.t }));
      out.push({ ref, verses });
    }
    return out;
  },

  async loadCatalog() {
    if (Data._catalog) return Data._catalog;
    const res = await fetch('data/bible/catalog.json');
    if (!res.ok) throw new Error('經文目錄載入失敗');
    Data._catalog = await res.json();
    return Data._catalog;
  },

  // 按書卷 lazy-load；Service Worker 會快取供離線使用
  async loadBook(code) {
    if (Data._books[code]) return Data._books[code];
    const res = await fetch('data/bible/' + code + '.json');
    if (!res.ok) throw new Error('經文載入失敗：' + code);
    const json = await res.json();
    Data._books[code] = json;
    return json;
  },

  async loadAudioMap() {
    if (Data._audioMap) return Data._audioMap;
    const res = await fetch('data/audio_fbc_map.json');
    if (!res.ok) throw new Error('音訊對應表載入失敗');
    Data._audioMap = await res.json();
    return Data._audioMap;
  },

  // 建置期預解析的 MP3 URL 對應表（data/audio_mp3_map.json）
  async loadMp3Map() {
    if (Data._mp3Map) return Data._mp3Map;
    const res = await fetch('data/audio_mp3_map.json');
    if (!res.ok) throw new Error('音訊 URL 對應表載入失敗');
    Data._mp3Map = await res.json();
    return Data._mp3Map;
  },

  // 依日期找計劃 entry
  entryForDate(plan, dateStr) {
    return plan.entries.find(e => e.planDate === dateStr) || null;
  },

  todayStr() {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + mm + '-' + dd;
  },
};

// 日期平移（yyyy-MM-dd，處理閏年：2/29 平移後落到 2/28）
function shiftYear(dateStr, years) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const ny = y + years;
  const maxDay = new Date(ny, m, 0).getDate();
  const dd = String(Math.min(d, maxDay)).padStart(2, '0');
  return ny + '-' + String(m).padStart(2, '0') + '-' + dd;
}
