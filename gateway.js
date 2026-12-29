/* SheetGateway：Apps Script 後端存取。
   POC 驗證結論：simple request（text/plain）可跨域讀寫，不觸發 preflight。 */
'use strict';

const Gateway = {
  DEFAULT_ENDPOINT: 'https://script.google.com/macros/s/AKfycbxIShYt8RsG3fhwwaXGwsDzDTSzZP77jDrabbIlyIMkNWTOAztPE0EFCls06dSo2bd5Fw/exec',
  TIMEOUT_MS: 30000, // Apps Script 冷啟動可能 10–20 秒

  endpoint() {
    return Store.getSettings().endpoint || Gateway.DEFAULT_ENDPOINT;
  },

  async call(action, params) {
    const payload = Object.assign({ action }, params || {});
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Gateway.TIMEOUT_MS);
    let res;
    try {
      res = await fetch(Gateway.endpoint(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? '連線逾時，請稍後再試' : '網路連線失敗');
    } finally {
      clearTimeout(timer);
    }
    let json;
    try {
      json = await res.json();
    } catch (e) {
      throw new Error('後端回應格式錯誤（HTTP ' + res.status + '）');
    }
    if (!json.ok) {
      const errMsg = String(json.error || '後端錯誤');
      if (Gateway.handleMembershipError(errMsg)) {
        throw new Error('已不是小組成員');
      }
      throw new Error(errMsg);
    }
    return json;
  },

  // 背景預熱：app 啟動時 fire-and-forget 呼叫輕量 ping，
  // 讓 Apps Script 冷啟動與使用者瀏覽時間重疊；後端 ping 在 lock/setup 前短路，成本近零。
  warmup() {
    Gateway.call('ping').catch(() => {});
  },

  // 成員資格已不存在（例如在另一台裝置退出了小組）：
  // 這不是錯誤狀態，而是身份事實——自動清除本機小組狀態，
  // 之後所有小組操作自然停止，不再反覆跳出錯誤訊息。
  // syncBundle 的巢狀 group.error 也會重用此處理。
  handleMembershipError(errMsg) {
    if (!/member not found|group not found/i.test(String(errMsg || ''))) return false;
    const id = Store.getIdentity();
    if (id && id.groupId) {
      const name = id.groupName || id.groupId;
      Store.patchIdentity({ groupId: null, groupName: null });
      if (typeof toast === 'function') toast('您已退出「' + name + '」小組，個人進度仍完整保留');
      if (typeof location !== 'undefined' && location.hash.indexOf('group') >= 0) location.hash = '#/settings';
    }
    return true;
  },

  // 對應 Android SheetGateway 的 API 面
  createGroup(groupName, userKey, displayName) {
    return Gateway.call('createGroup', { groupName, userKey, displayName });
  },
  joinGroup(groupId, userKey, displayName, loginId) {
    const params = { groupId, userKey, displayName };
    if (loginId) params.loginId = loginId;
    return Gateway.call('joinGroup', params);
  },
  setPassword(userKey, displayName, password, oldPassword, loginId) {
    const params = { userKey, displayName, password, oldPassword };
    if (loginId) params.loginId = loginId;
    return Gateway.call('setPassword', params);
  },
  claimIdentity(loginId, password) {
    // 同時帶 displayName=loginId：新後端優先用 loginId；舊後端只認 displayName，
    // 過渡期 loginId 多為 displayName 推導值，可維持可用
    return Gateway.call('claimIdentity', { loginId, displayName: loginId, password });
  },
  leaveGroup(groupId, userKey) {
    return Gateway.call('leaveGroup', { groupId, userKey });
  },
  setShare(groupId, userKey, share) {
    return Gateway.call('setShare', { groupId, userKey, shareReadingProgress: share });
  },
  // records: [{ planId, planDate, status: 'COMPLETED'|'NOT_COMPLETED', updatedAt }]
  syncProgress(groupId, userKey, displayName, records) {
    return Gateway.call('syncProgress', { groupId, userKey, displayName, records });
  },
  myProgress(groupId, userKey) {
    return Gateway.call('myProgress', { groupId, userKey });
  },
  groupInfo(groupId, userKey) {
    return Gateway.call('groupInfo', { groupId, userKey });
  },
  groupStats(groupId, userKey, planId, planDate) {
    return Gateway.call('groupStats', { groupId, userKey, planId, planDate });
  },
  groupProgress(groupId, userKey, planId) {
    return Gateway.call('groupProgress', { groupId, userKey, planId });
  },
  groupDashboard(groupId, userKey, planId, planDate) {
    return Gateway.call('groupDashboard', { groupId, userKey, planId, planDate });
  },
  syncBundle(payload) {
    return Gateway.call('syncBundle', payload);
  },
  postMessage(groupId, userKey, displayName, body) {
    return Gateway.call('postMessage', { groupId, userKey, displayName, body });
  },
  editMessage(groupId, userKey, messageId, body) {
    return Gateway.call('editMessage', { groupId, userKey, messageId, body });
  },
  deleteMessage(groupId, userKey, messageId) {
    return Gateway.call('deleteMessage', { groupId, userKey, messageId });
  },
  listMessages(groupId, userKey) {
    return Gateway.call('listMessages', { groupId, userKey });
  },

  // ---- 個人帳號 ----
  registerAccount(userKey, loginId, displayName, password) {
    return Gateway.call('registerAccount', { userKey, loginId, displayName, password });
  },
  syncPersonalProgress(userKey, records) {
    return Gateway.call('syncPersonalProgress', { userKey, records });
  },
  myPersonalProgress(userKey) {
    return Gateway.call('myPersonalProgress', { userKey });
  },

  // ---- 管理者 ----
  adminOverview(userKey) {
    return Gateway.call('adminOverview', { userKey });
  },
  adminResetPassword(userKey, loginId, displayName, newPassword) {
    const params = { userKey, loginId, newPassword };
    if (displayName) params.displayName = displayName;
    return Gateway.call('adminResetPassword', params);
  },
  adminCreateGroup(userKey, groupName) {
    return Gateway.call('adminCreateGroup', { userKey, groupName });
  },
};
