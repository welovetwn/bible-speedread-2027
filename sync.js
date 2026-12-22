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

  async syncNow(options) {
    const opts = options || {};
    const ctx = Sync.contextOrNull();
    const personal = Sync.personalOn() ? Store.ensureUserKey() : null;
    if (!ctx && !personal) return { skipped: true };

    if (Sync.apiCaps.syncBundle !== false) {
      try {
        const result = await Sync.syncNowBundle(ctx, personal, opts);
        Sync.apiCaps.syncBundle = true;
        return result;
      } catch (e) {
        if (!Sync.isUnknownAction(e, 'syncBundle')) throw e;
        Sync.apiCaps.syncBundle = false;
      }
    }
    const legacy = await Sync.syncNowLegacy(ctx, personal);
    legacy.aggregate = false;
    return legacy;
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

    function processPart(part, required, isGroup) {
      if (!required) return;
      destinations++;
      if (part && part.ok === true) {
        merged += Sync.mergeCloudRecords(part.records);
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
    }
    if (membershipError) throw membershipError;
    if (firstError && succeeded === 0) throw firstError;

    const result = { merged, uploaded, aggregate: true };
    if (partialErrors.length) result.partialErrors = partialErrors.map(e => e.message);
    if (ctx && bundle.group && bundle.group.dashboard) result.dashboard = bundle.group.dashboard;
    return result;
  },

  // 舊後端 fallback：保留原 myProgress/syncProgress 多請求流程
  async syncNowLegacy(ctx, personal) {
    // 1. 雲端 → 本機（個人備份與小組鏡像都是較新勝合併）
    let merged = 0;
    if (personal) {
      const mineP = await Gateway.myPersonalProgress(personal);
      merged += Sync.mergeCloudRecords(mineP.records);
    }
    if (ctx) {
      const mine = await Gateway.myProgress(ctx.groupId, ctx.userKey);
      merged += Sync.mergeCloudRecords(mine.records);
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
      }
      if (firstError && succeeded === 0) throw firstError;
    }
    return { merged, uploaded };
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

  // 靜默同步：回報後背景執行，失敗不打扰使用者
  syncQuietly() {
    if (!Sync.contextOrNull() && !Sync.personalOn()) return;
    Sync.syncNow().catch(() => {});
  },
};
