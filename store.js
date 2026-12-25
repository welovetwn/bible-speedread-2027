/* 本機狀態儲存：localStorage 包裝。對應 Android 的 Room Entities（進度、設定、小組身份）。
   進度格式：{ [planId]: { [planDate]: { status, updatedAt, syncedAt } } }
   - status: 'done' | 'not_completed'
   - updatedAt: 本機最後異動時間（毫秒），同步衝突時以時間戳決定勝方
   - syncedAt: 已上傳雲端的時間；updatedAt > syncedAt 即為待上傳 */
'use strict';

// crypto.randomUUID 需要安全上下文（HTTPS/localhost）；
// 區網純 HTTP 測試時降級用 getRandomValues（非安全上下文仍可用）
function uuid() {
  if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  if (window.crypto && crypto.getRandomValues) {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  return 'xxxxxxxxyxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const Store = {
  KEY_SETTINGS: 'brp.settings',
  KEY_PROGRESS_LEGACY: 'brp.progress',
  KEY_PROGRESS_PREFIX: 'brp.progress.',
  KEY_IDENTITY: 'brp.identity',   // { userKey, displayName, groupId, groupName, shareReadingProgress, hasPairPassword }

  // 進度按 userKey 命名空間隔離（多人共用瀏覽器）；
  // 首次存取時把登入制之前的單份舊資料遷移到目前身份的命名空間
  progressKey() {
    const key = Store.KEY_PROGRESS_PREFIX + Store.ensureUserKey();
    const legacy = localStorage.getItem(Store.KEY_PROGRESS_LEGACY);
    if (legacy !== null) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, legacy);
      localStorage.removeItem(Store.KEY_PROGRESS_LEGACY);
    }
    return key;
  },

  // 登入時使用：把指定舊身份的進度合併進目前身份（逐日較新勝），不刪除原命名空間
  absorbProgressFrom(oldUserKey) {
    if (!oldUserKey) return 0;
    const oldAll = Store.read(Store.KEY_PROGRESS_PREFIX + oldUserKey, null);
    if (!oldAll) return 0;
    const curKey = Store.progressKey();
    const curAll = Store.read(curKey, {});
    let absorbed = 0;
    for (const planId of Object.keys(oldAll)) {
      if (!curAll[planId]) curAll[planId] = {};
      for (const [date, v] of Object.entries(oldAll[planId] || {})) {
        const rec = Store.migrateRecord(v);
        if (!rec) continue;
        const existing = Store.migrateRecord(curAll[planId][date]);
        if (!existing || (rec.updatedAt || 0) >= (existing.updatedAt || 0)) {
          curAll[planId][date] = { status: rec.status, updatedAt: rec.updatedAt || Date.now(), syncedAt: 0 };
          if (!existing) absorbed++;
        }
      }
    }
    Store.write(curKey, curAll);
    return absorbed;
  },

  read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  },
  write(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  },

  // ---- 設定 ----
  getSettings() {
    return Object.assign({
      planId: null,
      theme: null,
      playbackSpeed: 1.0,
      bibleFontSize: 19,
      endpoint: null,
      onboardingDone: false,
    }, Store.read(Store.KEY_SETTINGS, {}));
  },
  setSettings(patch) {
    Store.write(Store.KEY_SETTINGS, Object.assign(Store.getSettings(), patch));
  },

  // ---- 小組身份 ----
  getIdentity() {
    return Store.read(Store.KEY_IDENTITY, null);
  },
  setIdentity(identity) {
    Store.write(Store.KEY_IDENTITY, identity);
  },
  patchIdentity(patch) {
    Store.write(Store.KEY_IDENTITY, Object.assign(Store.getIdentity() || {}, patch));
  },
  ensureUserKey() {
    let id = Store.getIdentity() || {};
    if (!id.userKey) {
      id.userKey = 'web-' + uuid();
      Store.setIdentity(id);
    }
    return id.userKey;
  },

  // ---- 個人進度 ----
  // 相容舊格式（'done' 字串）並升級為帶時間戳的 record
  migrateRecord(v) {
    if (v && typeof v === 'object') return v;
    if (v === 'done' || v === 'not_completed') {
      return { status: v, updatedAt: Date.now(), syncedAt: 0 };
    }
    return null;
  },

  getProgress(planId) {
    // 回傳簡化格式 { planDate: 'done'|'not_completed' }，供統計/月曆使用
    const all = Store.read(Store.progressKey(), {});
    const planData = all[planId] || {};
    const out = {};
    for (const [date, v] of Object.entries(planData)) {
      const rec = Store.migrateRecord(v);
      if (rec) out[date] = rec.status;
    }
    return out;
  },

  getProgressRecords(planId) {
    // 完整格式 { planDate: { status, updatedAt, syncedAt } }，供同步使用
    const all = Store.read(Store.progressKey(), {});
    const planData = all[planId] || {};
    const out = {};
    for (const [date, v] of Object.entries(planData)) {
      const rec = Store.migrateRecord(v);
      if (rec) out[date] = rec;
    }
    return out;
  },

  writeProgressRecords(planId, records) {
    const all = Store.read(Store.progressKey(), {});
    all[planId] = records;
    Store.write(Store.progressKey(), all);
  },

  setDayStatus(planId, planDate, status) {
    const all = Store.read(Store.progressKey(), {});
    if (!all[planId]) all[planId] = {};
    if (status === 'done' || status === 'not_completed') {
      all[planId][planDate] = { status, updatedAt: Date.now(), syncedAt: 0 };
    } else {
      delete all[planId][planDate];
    }
    Store.write(Store.progressKey(), all);
  },

  mergeCloudRecord(planId, planDate, status, updatedAt) {
    // 雲端合併：cloud 較新或相等時覆寫本機，並標記為已同步
    const all = Store.read(Store.progressKey(), {});
    if (!all[planId]) all[planId] = {};
    const existing = Store.migrateRecord(all[planId][planDate]);
    if (!existing || updatedAt >= existing.updatedAt) {
      all[planId][planDate] = {
        status: status === 'COMPLETED' ? 'done' : 'not_completed',
        updatedAt,
        syncedAt: updatedAt,
      };
      Store.write(Store.progressKey(), all);
      return 'merged';
    }
    return 'local-newer';
  },

  // 加入新小組時呼叫：清除所有 syncedAt，讓累積至今的全部記錄重新上傳到新小組
  resetSynced() {
    const all = Store.read(Store.progressKey(), {});
    for (const planId of Object.keys(all)) {
      for (const d of Object.keys(all[planId] || {})) {
        const rec = Store.migrateRecord(all[planId][d]);
        if (rec) { rec.syncedAt = 0; all[planId][d] = rec; }
      }
    }
    Store.write(Store.progressKey(), all);
  },

  clearSynced(planId, planDates) {
    const all = Store.read(Store.progressKey(), {});
    if (!all[planId]) return;
    for (const d of planDates) {
      const rec = Store.migrateRecord(all[planId][d]);
      if (rec) { rec.syncedAt = 0; all[planId][d] = rec; }
    }
    Store.write(Store.progressKey(), all);
  },

  markSynced(planId, planDates, syncedAt) {
    const all = Store.read(Store.progressKey(), {});
    if (!all[planId]) return;
    for (const d of planDates) {
      const rec = Store.migrateRecord(all[planId][d]);
      if (rec) {
        rec.syncedAt = Math.max(rec.syncedAt || 0, syncedAt);
        all[planId][d] = rec;
      }
    }
    Store.write(Store.progressKey(), all);
  },
};
