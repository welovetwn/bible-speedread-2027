/* SyncRepository 移植：小組進度同步。
   流程（對應 Android syncNow）：
   1. 從雲端抓回自己的進度（myProgress）並合併回本機（cloud 較新勝）
   2. 上傳本機待同步紀錄（updatedAt > syncedAt）
   狀態碼轉換：本機 'done'/'not_completed' ↔ 雲端 'COMPLETED'/'NOT_COMPLETED' */
'use strict';

const Sync = {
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

  async syncNow() {
    const ctx = Sync.contextOrNull();
    const personal = Sync.personalOn() ? Store.ensureUserKey() : null;
    if (!ctx && !personal) return { skipped: true };

    // 1. 雲端 → 本機（個人備份與小組鏡像都是較新勝合併）
    let merged = 0;
    if (personal) {
      const mineP = await Gateway.myPersonalProgress(personal);
      for (const rec of mineP.records || []) {
        const r = Store.mergeCloudRecord(rec.planId, rec.planDate, rec.status, rec.updatedAt || 0);
        if (r === 'merged') merged++;
      }
    }
    if (ctx) {
      const mine = await Gateway.myProgress(ctx.groupId, ctx.userKey);
      for (const rec of mine.records || []) {
        const r = Store.mergeCloudRecord(rec.planId, rec.planDate, rec.status, rec.updatedAt || 0);
        if (r === 'merged') merged++;
      }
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
        const now = Date.now();
        const byPlan = {};
        pending.forEach(p => {
          if (!byPlan[p.planId]) byPlan[p.planId] = [];
          byPlan[p.planId].push(p.planDate);
        });
        for (const [planId, dates] of Object.entries(byPlan)) {
          Store.markSynced(planId, dates, now);
        }
        uploaded = pending.length;
      }
      if (firstError && succeeded === 0) throw firstError;
    }
    return { merged, uploaded };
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

  // 靜默同步：回報後背景執行，失敗不打扰使用者
  syncQuietly() {
    if (!Sync.contextOrNull() && !Sync.personalOn()) return;
    Sync.syncNow().catch(() => {});
  },
};
