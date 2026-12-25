/* SyncRepository 移植：小組進度同步。
   流程（對應 Android syncNow）：
   1. 從雲端抓回自己的進度並合併回本機（cloud 較新勝）
   2. 上傳本機待同步紀錄（updatedAt > syncedAt）
   P1-4 起優先使用 syncBundle 聚合 API；舊後端回 unknown action 時自動改用 legacy 多請求流程。
   狀態碼轉換：本機 'done'/'not_completed' ↔ 雲端 'COMPLETED'/'NOT_COMPLETED' */
'use strict';

const Sync = {
  // null=尚未探測、true=可用、false=舊後端不支援；只存在目前頁面生命周期，不持久化
  apiCaps: { syncBundle: null, groupDashboard: null },

  // 序列化與重試狀態（僅本頁面生命周期）
  _chain: Promise.resolve(),
  _debounceTimer: null,
  _retryTimer: null,
  _retryCount: 0,
  // 最近一次成功 pull 的雲端紀錄鍵（planId|planDate），供稽核與進度頁對帳
  lastCloudKeys: null,
  lastError: null,

  toCloudStatus(s) { return s === 'done' ? 'COMPLETED' : 'NOT_COMPLETED'; },
  toLocalStatus(s) { return s === 'COMPLETED' ? 'done' : 'not_completed'; },

  contextOrNull() {
    const id = Store.getIdentity();
    if (!id || !id.groupId) return null;
    return {
      groupId: id.groupId,
      userKey: Store.ensureUserKey(),
      displayName: (id.displayName || '').trim() || '未命名成員',
    };
  },

  // 全部計劃的待上傳紀錄
  pendingRecords() {
    const settings = Store.getSettings();
    const planIds = [settings.planId].filter(Boolean);
    const out = [];
    for (const planId of planIds) {
      const records = Store.getProgressRecords(planId);
      for (const [planDate, rec] of Object.entries(records)) {
        if ((rec.updatedAt || 0) > (rec.syncedAt || 0)) {
          out.push({ planId, planDate, status: Sync.toCloudStatus(rec.status), updatedAt: rec.updatedAt });
        }
      }
    }
    return out;
  },

  // 個人雲端備份是否可用（已登入帳號＝hasPairPassword）
  personalOn() {
    const id = Store.getIdentity();
    return !!(id && id.hasPairPassword && id.userKey);
  },

  isUnknownAction(e, action) {
    return !!(e && typeof e.message === 'string' && e.message.indexOf('unknown action: ' + action) !== -1);
  },

  mergeCloudRecords(records) {
    let merged = 0;
    for (const rec of records || []) {
      const r = Store.mergeCloudRecord(rec.planId, rec.planDate, rec.status, rec.updatedAt || 0);
      if (r === 'merged') merged++;
    }
    return merged;
  },

  markPendingSynced(pending) {
    const now = Date.now();
    const byPlan = {};
    pending.forEach(p => {
      if (!byPlan[p.planId]) byPlan[p.planId] = [];
      byPlan[p.planId].push(p.planDate);
    });
    for (const [planId, dates] of Object.entries(byPlan)) {
      Store.markSynced(planId, dates, now);
    }
  },

  // 所有同步經過同一條 promise 鏈序列化：任何時候只有一個 sync 在飛，
  // 連續觸發只會排隊合併，不會併發互鎖後端 script lock
  syncNow(options) {
    const run = Sync._chain.then(() => Sync._syncNowImpl(options));
    Sync._chain = run.catch(() => {});
    return run;
  },

  async _syncNowImpl(options) {
    const opts = options || {};
    const ctx = Sync.contextOrNull();
    const personal = Sync.personalOn() ? Store.ensureUserKey() : null;
    if (!ctx && !personal) return { skipped: true };

    let result;
    if (Sync.apiCaps.syncBundle !== false) {
      try {
        result = await Sync.syncNowBundle(ctx, personal, opts);
        Sync.apiCaps.syncBundle = true;
      } catch (e) {
        if (!Sync.isUnknownAction(e, 'syncBundle')) throw e;
        Sync.apiCaps.syncBundle = false;
      }
    }
    if (!result) {
      result = await Sync.syncNowLegacy(ctx, personal);
      result.aggregate = false;
    }

    // 稽核自愈：本機認為已同步的紀錄若不在雲端（上傳當初其實失敗、或試算表被手刪），
    // 清除 syncedAt 讓下一輪自動補傳。雲端鍵集已在本次同步上傳成功後補入剛上傳的鍵，
    // 故無需排除本輪上傳的紀錄。
    if (result._ckPersonal || result._ckGroup) {
      Sync.lastCloudKeys = { personal: result._ckPersonal || null, group: result._ckGroup || null, at: Date.now() };
      const reset = Sync.auditCloud(result._ckPersonal, result._ckGroup);
      delete result._ckPersonal;
      delete result._ckGroup;
      if (reset > 0) {
        result.auditReset = reset;
        Sync.schedule();
      }
    }
    Sync.lastError = null;
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('sync-done'));
    }
    return result;
  },

  // 逐筆稽核：已同步（syncedAt 涵蓋 updatedAt）的紀錄必須出現在每個已啟用目的地的雲端鍵集；
  // 任一缺失即清除 syncedAt。回傳重置筆數。
  auditCloud(personalSet, groupSet) {
    const sets = [];
    if (personalSet) sets.push(personalSet);
    if (groupSet) sets.push(groupSet);
    if (!sets.length) return 0;
    const settings = Store.getSettings();
    const planId = settings.planId;
    if (!planId) return 0;
    const records = Store.getProgressRecords(planId);
    const toReset = [];
    for (const [planDate, rec] of Object.entries(records)) {
      if (!(rec.syncedAt > 0) || (rec.updatedAt || 0) > rec.syncedAt) continue;
      const key = planId + '|' + planDate;
      if (sets.some(set => !set.has(key))) toReset.push(planDate);
    }
    if (toReset.length) Store.clearSynced(planId, toReset);
    return toReset.length;
  },

  // 重試退避曲線：10s/20s/40s/60s/60s（測試可覆寫）
  _retryDelay(count) {
    return Math.min(60000, 10000 * Math.pow(2, count));
  },

  // debounce 排程同步：連續觸發（如鍵盤批次回報）只會合併成一次；
  // 失敗時指數退避自動重試（10s/20s/40s/60s 封顶，最多 5 次）
  schedule() {
    if (!Sync.contextOrNull() && !Sync.personalOn()) return;
    clearTimeout(Sync._debounceTimer);
    Sync._debounceTimer = setTimeout(() => Sync._runScheduled(), 1500);
  },

  async _runScheduled() {
    if (!Sync.contextOrNull() && !Sync.personalOn()) return;
    try {
      await Sync.syncNow();
      Sync._retryCount = 0;
    } catch (e) {
      Sync.lastError = { message: String((e && e.message) || e), at: Date.now() };
      if (Sync._retryCount < 5) {
        const delay = Sync._retryDelay(Sync._retryCount);
        Sync._retryCount++;
        clearTimeout(Sync._retryTimer);
        Sync._retryTimer = setTimeout(() => Sync._runScheduled(), delay);
      }
    }
  },

  // 指定月份中「本機已回報但雲端缺」的日期（依最近一次 pull 的雲端鍵集）
  missingInCloud(planId, yearMonth) {
    const ck = Sync.lastCloudKeys;
    if (!ck) return [];
    const sets = [];
    if (ck.personal) sets.push(ck.personal);
    if (ck.group) sets.push(ck.group);
    if (!sets.length) return [];
    const records = Store.getProgressRecords(planId);
    const out = [];
    for (const [planDate, rec] of Object.entries(records)) {
      if (!planDate.startsWith(yearMonth)) continue;
      const key = planId + '|' + planDate;
      if (sets.some(set => !set.has(key))) out.push(planDate);
    }
    return out.sort();
  },

  // 手動修復指定月份：清除缺失筆的 syncedAt 後立即同步（走序列化佇列）
  async repairMonth(planId, yearMonth) {
    const missing = Sync.missingInCloud(planId, yearMonth);
    if (!missing.length) return 0;
    Store.clearSynced(planId, missing);
    await Sync.syncNow();
    return missing.length;
  },

  async syncNowBundle(ctx, personal, opts) {
    const id = Store.getIdentity() || {};
    const pending = Sync.pendingRecords();
    const payload = {
      userKey: Store.ensureUserKey(),
      displayName: ctx ? ctx.displayName : ((id.displayName || '').trim() || '未命名成員'),
      personal: { enabled: !!personal },
      group: { enabled: !!ctx },
      records: pending,
    };
    if (ctx) {
      payload.group.groupId = ctx.groupId;
      if (opts.dashboard) {
        payload.group.includeDashboard = true;
        payload.group.planId = opts.dashboard.planId;
        payload.group.planDate = opts.dashboard.planDate;
      }
    }

    const bundle = await Gateway.syncBundle(payload);
    let merged = 0;
    let destinations = 0;
    let succeeded = 0;
    let firstError = null;
    let membershipError = null;
    const partialErrors = [];
    let ckPersonal = null;
    let ckGroup = null;

    function keySet(records) {
      const set = new Set();
      for (const r of records || []) {
        if (r && r.planId && r.planDate) set.add(r.planId + '|' + r.planDate);
      }
      return set;
    }

    function processPart(part, required, isGroup) {
      if (!required) return;
      destinations++;
      if (part && part.ok === true) {
        merged += Sync.mergeCloudRecords(part.records);
        if (isGroup) ckGroup = keySet(part.records); else ckPersonal = keySet(part.records);
        succeeded++;
        return;
      }
      const message = part && part.error ? String(part.error) : '聚合同步回應格式錯誤';
      const err = new Error(message);
      partialErrors.push(err);
      if (!firstError) firstError = err;
      if (isGroup && /member not found|group not found/i.test(message) && typeof Gateway.handleMembershipError === 'function') {
        if (Gateway.handleMembershipError(message)) membershipError = new Error('已不是小組成員');
      }
    }

    processPart(bundle.personal, !!personal, false);
    processPart(bundle.group, !!ctx, true);

    let uploaded = 0;
    if (pending.length > 0 && succeeded === destinations) {
      Sync.markPendingSynced(pending);
      const uploadedCounts = [];
      if (personal && bundle.personal && typeof bundle.personal.uploaded === 'number') uploadedCounts.push(bundle.personal.uploaded);
      if (ctx && bundle.group && typeof bundle.group.uploaded === 'number') uploadedCounts.push(bundle.group.uploaded);
      uploaded = uploadedCounts.length ? Math.max.apply(null, uploadedCounts) : pending.length;
      for (const rec of pending) {
        const key = rec.planId + '|' + rec.planDate;
        if (ckPersonal) ckPersonal.add(key);
        if (ckGroup) ckGroup.add(key);
      }
    }
    if (membershipError) throw membershipError;
    if (firstError && succeeded === 0) throw firstError;

    const result = { merged, uploaded, aggregate: true, _ckPersonal: ckPersonal, _ckGroup: ckGroup };
    if (partialErrors.length) result.partialErrors = partialErrors.map(e => e.message);
    if (ctx && bundle.group && bundle.group.dashboard) result.dashboard = bundle.group.dashboard;
    return result;
  },

  // 舊後端 fallback：保留原 myProgress/syncProgress 多請求流程
  async syncNowLegacy(ctx, personal) {
    // 1. 雲端 → 本機（個人備份與小組鏡像都是較新勝合併）
    let merged = 0;
    let ckPersonal = null;
    let ckGroup = null;
    function keySet(records) {
      const set = new Set();
      for (const r of records || []) {
        if (r && r.planId && r.planDate) set.add(r.planId + '|' + r.planDate);
      }
      return set;
    }
    if (personal) {
      const mineP = await Gateway.myPersonalProgress(personal);
      merged += Sync.mergeCloudRecords(mineP.records);
      ckPersonal = keySet(mineP.records);
    }
    if (ctx) {
      const mine = await Gateway.myProgress(ctx.groupId, ctx.userKey);
      merged += Sync.mergeCloudRecords(mine.records);
      ckGroup = keySet(mine.records);
    }

    // 2. 本機 → 雲端：所有適用目的地都上傳；upsert 冪等，
    //    任一失敗則不標記 syncedAt，下次同步自然重試到齊
    const pending = Sync.pendingRecords();
    let uploaded = 0;
    if (pending.length > 0) {
      let firstError = null;
      let destinations = 0, succeeded = 0;
      if (personal) {
        destinations++;
        try {
          await Gateway.syncPersonalProgress(personal, pending);
          succeeded++;
        } catch (e) { if (!firstError) firstError = e; }
      }
      if (ctx) {
        destinations++;
        try {
          await Gateway.syncProgress(ctx.groupId, ctx.userKey, ctx.displayName, pending);
          succeeded++;
        } catch (e) { if (!firstError) firstError = e; }
      }
      if (succeeded === destinations) {
        Sync.markPendingSynced(pending);
        uploaded = pending.length;
        for (const rec of pending) {
          const key = rec.planId + '|' + rec.planDate;
          if (ckPersonal) ckPersonal.add(key);
          if (ckGroup) ckGroup.add(key);
        }
      }
      if (firstError && succeeded === 0) throw firstError;
    }
    return { merged, uploaded, _ckPersonal: ckPersonal, _ckGroup: ckGroup };
  },

  async fetchGroupDashboard(groupId, userKey, planId, planDate) {
    if (Sync.apiCaps.groupDashboard !== false) {
      try {
        const dashboard = await Gateway.groupDashboard(groupId, userKey, planId, planDate);
        Sync.apiCaps.groupDashboard = true;
        return {
          progress: dashboard.progress,
          stats: dashboard.stats,
          groupName: dashboard.groupName,
          aggregate: true,
        };
      } catch (e) {
        if (!Sync.isUnknownAction(e, 'groupDashboard')) throw e;
        Sync.apiCaps.groupDashboard = false;
      }
    }
    const [gp, gs] = await Promise.all([
      Gateway.groupProgress(groupId, userKey, planId),
      Gateway.groupStats(groupId, userKey, planId, planDate),
    ]);
    return { progress: gp, stats: gs, aggregate: false };
  },

  // 按月補同步（對應 Android syncMonth）：不管 syncedAt，整月重新上傳
  async syncMonth(planId, yearMonth) {
    const ctx = Sync.contextOrNull();
    if (!ctx) throw new Error('尚未加入小組，無法同步');
    const records = Store.getProgressRecords(planId);
    const items = Object.entries(records)
      .filter(([d]) => d.startsWith(yearMonth))
      .map(([planDate, rec]) => ({
        planId, planDate, status: Sync.toCloudStatus(rec.status), updatedAt: rec.updatedAt || Date.now(),
      }));
    if (items.length === 0) return 0;
    await Gateway.syncProgress(ctx.groupId, ctx.userKey, ctx.displayName, items);
    Store.markSynced(planId, items.map(i => i.planDate), Date.now());
    return items.length;
  },

  // 靜默同步：回報後背景排程執行（debounce 合併＋失敗自動重試），不打扰使用者
  syncQuietly() {
    Sync.schedule();
  },
};

// 網路恢復／回前景時，若仍有未同步紀錄則補觸發（重試迴圈以外的保險）
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => {
    if (Sync.pendingRecords().length) Sync.schedule();
  });
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Sync.pendingRecords().length) Sync.schedule();
  });
}
