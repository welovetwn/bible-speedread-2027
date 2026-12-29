/**
 * 2027 全年聖經速讀：Google Apps Script + Spreadsheet 後端範本。
 * 請以「容器綁定指令碼」建立在專用 Google 試算表中，並先執行 setupSheets()。
 */
const SHEET_GROUPS = 'Groups';
const SHEET_MEMBERS = 'Members';
const SHEET_SHARED_PROGRESS = 'SharedProgress';
const SHEET_MESSAGES = 'Messages';
const SHEET_REGISTERED_USERS = 'RegisteredUsers';
const SHEET_PERSONAL_PROGRESS = 'PersonalProgress';
const MESSAGE_MAX_LENGTH = 500;
const MESSAGE_LIST_LIMIT = 100;
const MESSAGE_KEEP_PER_GROUP = 500;

const HEADERS = {
  Groups: ['groupId', 'groupName', 'ownerKey', 'createdAt'],
  Members: ['groupId', 'userKey', 'displayName', 'shareReadingProgress', 'joinedAt', 'shareUpdatedAt', 'loginId'],
  SharedProgress: ['groupId', 'userKey', 'displayName', 'planId', 'planDate', 'status', 'updatedAt'],
  Messages: ['groupId', 'messageId', 'userKey', 'displayName', 'body', 'createdAt', 'updatedAt'],
  RegisteredUsers: ['userKey', 'displayName', 'passwordHash', 'salt', 'createdAt', 'updatedAt', 'role', 'loginId'],
  PersonalProgress: ['userKey', 'planId', 'planDate', 'status', 'updatedAt'],
};

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, SHEET_GROUPS, HEADERS.Groups);
  ensureSheet_(ss, SHEET_MEMBERS, HEADERS.Members);
  ensureSheet_(ss, SHEET_SHARED_PROGRESS, HEADERS.SharedProgress);
  ensureSheet_(ss, SHEET_MESSAGES, HEADERS.Messages);
  ensureSheet_(ss, SHEET_REGISTERED_USERS, HEADERS.RegisteredUsers);
  // 遷移：既有 sheet 補上 role 欄標題（管理者在 G 欄手動標記 SuperAdmin）
  const registeredSheet = sheet_(SHEET_REGISTERED_USERS);
  if (!registeredSheet.getRange(1, 7).getValue()) {
    registeredSheet.getRange(1, 7).setValue('role');
  }
  // 遷移：RegisteredUsers 補 loginId 欄（H 欄）；Members 補 loginId 欄（G 欄）
  if (!registeredSheet.getRange(1, 8).getValue()) {
    registeredSheet.getRange(1, 8).setValue('loginId');
  }
  const membersSheet = sheet_(SHEET_MEMBERS);
  if (!membersSheet.getRange(1, 7).getValue()) {
    membersSheet.getRange(1, 7).setValue('loginId');
  }
  // 遷移：Messages 補 updatedAt 欄（G 欄）；createdAt 永不被編輯覆寫
  const messagesSheet = sheet_(SHEET_MESSAGES);
  if (!messagesSheet.getRange(1, 7).getValue()) {
    messagesSheet.getRange(1, 7).setValue('updatedAt');
  }
  ensureSheet_(ss, SHEET_PERSONAL_PROGRESS, HEADERS.PersonalProgress);
  const sharedProgress = sheet_(SHEET_SHARED_PROGRESS);
  sharedProgress.getRange(1, 5, sharedProgress.getMaxRows()).setNumberFormat('@');
  const messages = sheet_(SHEET_MESSAGES);
  messages.getRange(1, 5, messages.getMaxRows()).setNumberFormat('@');
  const personalProgress = sheet_(SHEET_PERSONAL_PROGRESS);
  personalProgress.getRange(1, 3, personalProgress.getMaxRows()).setNumberFormat('@');
}

// 一次性自動遷移：為既有 RegisteredUsers／Members 資料列回填 loginId。
// 部署新版後第一個 API 請求時自動執行（doPost 持有 script lock，無競態），
// 完成後以 Script Properties 旗標標記，後續請求只付出一次屬性讀取。
// 規則：RegisteredUsers 以正規化 displayName 推導 loginId；推導不合法或撞名時
// 保留空白（該帳號需手動補登或由使用者以 setPassword 流程補登 loginId）。
// Members 依 userKey 對照 RegisteredUsers 的有效 loginId 回填。
function migrateLoginIdsOnce_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('loginIdMigrationV1Done')) return;
  const now = Date.now();

  // RegisteredUsers 回填
  const registeredSheet = sheet_(SHEET_REGISTERED_USERS);
  const lastRow = registeredSheet.getLastRow();
  const usedIds = {};
  const skipped = [];
  if (lastRow > 1) {
    const range = registeredSheet.getRange(2, 1, lastRow - 1, 8);
    const rows = range.getValues();
    // 先登記已有明確 loginId 的列，避免回填撞名
    rows.forEach(function (row) {
      const explicit = String(row[7] == null ? '' : row[7]).trim();
      if (explicit) usedIds[explicit] = true;
    });
    let dirty = false;
    rows.forEach(function (row, index) {
      const explicit = String(row[7] == null ? '' : row[7]).trim();
      if (explicit) return;
      const derived = normalizeLoginId_(row[1]);
      if (!derived) {
        skipped.push('row ' + (index + 2) + ': displayName 無法推導合法 loginId');
        return;
      }
      if (usedIds[derived]) {
        skipped.push('row ' + (index + 2) + ': loginId ' + derived + ' 撞名');
        return;
      }
      usedIds[derived] = true;
      row[7] = derived;
      dirty = true;
    });
    if (dirty) range.setValues(rows);
  }

  // Members 回填：依 userKey 對照 RegisteredUsers 有效 loginId
  const loginIdByUserKey = {};
  if (lastRow > 1) {
    registeredSheet.getRange(2, 1, lastRow - 1, 8).getValues().forEach(function (row) {
      const userKey = String(row[0] == null ? '' : row[0]).trim();
      const effective = String(row[7] == null ? '' : row[7]).trim() || normalizeLoginId_(row[1]);
      if (userKey && effective) loginIdByUserKey[userKey] = effective;
    });
  }
  const membersSheet = sheet_(SHEET_MEMBERS);
  const membersLastRow = membersSheet.getLastRow();
  if (membersLastRow > 1) {
    const memberRange = membersSheet.getRange(2, 1, membersLastRow - 1, 7);
    const memberRows = memberRange.getValues();
    let memberDirty = false;
    memberRows.forEach(function (row) {
      const existing = String(row[6] == null ? '' : row[6]).trim();
      if (existing) return;
      const userKey = String(row[1] == null ? '' : row[1]).trim();
      const loginId = loginIdByUserKey[userKey];
      if (!loginId) return;
      row[6] = loginId;
      memberDirty = true;
    });
    if (memberDirty) memberRange.setValues(memberRows);
  }

  props.setProperty('loginIdMigrationV1Done', String(now));
  if (skipped.length) {
    console.warn('loginId 遷移略過 ' + skipped.length + ' 列：' + skipped.join('；'));
  }
}

// setupSheets 一次性化：整欄 setNumberFormat 與逐表檢查成本高昂，
// 每個請求重跑會多花數秒。首次執行後以旗標跳過；schema 再變更時升版旗標 key。
function setupSheetsOnce_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('setupSheetsV2Done')) return;
  setupSheets();
  props.setProperty('setupSheetsV2Done', String(Date.now()));
}

function doPost(e) {
  // 輕量 ping：預熱用，在 lock/setup 之前短路，成本接近零
  try {
    if (e && e.postData && e.postData.contents) {
      const peek = JSON.parse(e.postData.contents);
      if (peek && peek.action === 'ping') {
        return jsonResponse_({ ok: true, pong: Date.now() });
      }
    }
  } catch (ignored) {}
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    setupSheetsOnce_();
    migrateLoginIdsOnce_();
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('missing JSON body');
    }
    const payload = JSON.parse(e.postData.contents);
    const result = handleAction_(payload);
    return jsonResponse_(Object.assign({ ok: true }, result || {}));
  } catch (error) {
    return jsonResponse_({ ok: false, error: String(error && error.message ? error.message : error) });
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function handleAction_(payload) {
  switch (payload.action) {
    case 'createGroup':
      return createGroup_(payload);
    case 'joinGroup':
      return joinGroup_(payload);
    case 'leaveGroup':
      return leaveGroup_(payload);
    case 'setShare':
      return setShare_(payload);
    case 'syncProgress':
      return syncProgress_(payload);
    case 'groupInfo':
      return groupInfo_(payload);
    case 'myProgress':
      return myProgress_(payload);
    case 'postMessage':
      return postMessage_(payload);
    case 'editMessage':
      return editMessage_(payload);
    case 'deleteMessage':
      return deleteMessage_(payload);
    case 'listMessages':
      return listMessages_(payload);
    case 'groupStats':
      return groupStats_(payload);
    case 'setPassword':
      return setPassword_(payload);
    case 'registerAccount':
      return registerAccount_(payload);
    case 'syncPersonalProgress':
      return syncPersonalProgress_(payload);
    case 'myPersonalProgress':
      return myPersonalProgress_(payload);
    case 'adminOverview':
      return adminOverview_(payload);
    case 'adminResetPassword':
      return adminResetPassword_(payload);
    case 'adminCreateGroup':
      return adminCreateGroup_(payload);
    case 'claimIdentity':
      return claimIdentity_(payload);
    case 'groupProgress':
      return groupProgress_(payload);
    case 'groupDashboard':
      return groupDashboard_(payload);
    case 'syncBundle':
      return syncBundle_(payload);
    default:
      throw new Error('unknown action: ' + payload.action);
  }
}

function createGroup_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  const displayName = requireString_(payload.displayName, 'displayName');
  const groupName = requireString_(payload.groupName, 'groupName');
  const groupId = Utilities.getUuid().replace(/-/g, '').substring(0, 8).toUpperCase();
  const now = Date.now();
  const loginIdInput = typeof payload.loginId === 'string' ? payload.loginId.trim() : '';
  const loginId = loginIdInput ? requireLoginId_(loginIdInput) : '';

  sheet_(SHEET_GROUPS).appendRow([groupId, groupName, userKey, now]);
  sheet_(SHEET_MEMBERS).appendRow([groupId, userKey, displayName, false, now, now, loginId]);
  return { groupId: groupId, groupName: groupName };
}

function joinGroup_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const displayName = requireString_(payload.displayName, 'displayName');
  const loginIdInput = typeof payload.loginId === 'string' ? payload.loginId.trim() : '';
  const loginId = loginIdInput ? requireLoginId_(loginIdInput) : '';
  requireGroup_(groupId);

  // 密碼保護：帶 loginId 時以帳號 ID 判定；未帶時沿用 displayName 單一匹配的舊邏輯
  // （多個同名帳號時無法判定，略過閘門——同名歧義由 loginId 流程解決）
  if (loginId) {
    const registered = findRegisteredByLoginId_(loginId);
    if (registered && registered.passwordHash && registered.userKey !== userKey) {
      return { requirePassword: true, relinked: false, migratedProgress: 0 };
    }
  } else {
    const candidates = findRegisteredByDisplayNameAll_(displayName).filter(function (c) { return c.passwordHash; });
    if (candidates.length === 1 && candidates[0].userKey !== userKey) {
      return { requirePassword: true, relinked: false, migratedProgress: 0 };
    }
  }

  const existing = findRow_(SHEET_MEMBERS, function (row) {
    return row[0] === groupId && row[1] === userKey;
  });
  if (existing) {
    sheet_(SHEET_MEMBERS).getRange(existing.rowNumber, 3).setValue(displayName);
  }

  const reconciliation = reconcileSameDisplayName_(groupId, userKey, displayName, loginId);
  // 退出過小組者重新加入：成員列已刪無法搬移，但 SharedProgress 已保留，
  // 認領同名且無成員列的孤立進度列，讓「退出→重新加入→還原」成立
  if (!existing) {
    const adopted = adoptOrphanedProgress_(groupId, userKey, displayName);
    if (adopted > 0) {
      reconciliation.relinked = true;
      reconciliation.migratedProgress = (reconciliation.migratedProgress || 0) + adopted;
    }
  }
  // legacy 搬移會改寫舊成員列為新 key；孤兒認領則不會。
  // 無論走哪條路徑，最終若無此 userKey 的成員列就必須補建，否則成員資格缺失
  const memberNow = findRow_(SHEET_MEMBERS, function (row) {
    return row[0] === groupId && row[1] === userKey;
  });
  if (!memberNow) {
    const now = Date.now();
    sheet_(SHEET_MEMBERS).appendRow([groupId, userKey, displayName, false, now, now, loginId]);
  } else if (loginId) {
    // 已有成員列（含 legacy 搬移改寫者）補上 loginId 供成員列表消歧義
    sheet_(SHEET_MEMBERS).getRange(memberNow.rowNumber, 7).setValue(loginId);
  }
  return reconciliation;
}

function reconcileSameDisplayName_(groupId, userKey, displayName, loginId) {
  const normalizedDisplayName = normalizeDisplayName_(displayName);
  const sameNameMembers = rows_(SHEET_MEMBERS).filter(function (row) {
    return row[0] === groupId && row[1] !== userKey && normalizeDisplayName_(row[2]) === normalizedDisplayName;
  });
  const result = { relinked: false, migratedProgress: 0 };
  if (sameNameMembers.length === 1 && canRelinkDisplayName_(normalizedDisplayName)) {
    // loginId 消歧義：既有同名成員已綁定帳號 ID 時，不得被無 loginId 或不同 loginId 的加入者搬移
    const self = findRow_(SHEET_MEMBERS, function (row) { return row[0] === groupId && row[1] === userKey; });
    const selfLoginId = (loginId || (self ? String(self.row[6] == null ? '' : self.row[6]).trim() : '')).trim();
    const otherLoginId = String(sameNameMembers[0][6] == null ? '' : sameNameMembers[0][6]).trim();
    const blockedByLoginId = otherLoginId !== '' && otherLoginId !== selfLoginId;
    if (!blockedByLoginId) {
      result.migratedProgress = migrateMemberIdentity_(groupId, sameNameMembers[0][1], userKey, displayName);
      result.relinked = true;
    } else {
      result.relinkSkipped = 'loginId mismatch';
    }
  } else if (sameNameMembers.length > 0) {
    result.relinkSkipped = sameNameMembers.length > 1 ? 'multiple matching display names' : 'generic display name';
  }
  return result;
}

function migrateMemberIdentity_(groupId, oldUserKey, newUserKey, displayName) {
  const oldMember = requireMember_(groupId, oldUserKey);
  const group = requireGroup_(groupId);
  if (group.row[2] === oldUserKey) {
    sheet_(SHEET_GROUPS).getRange(group.rowNumber, 3).setValue(newUserKey);
  }
  const migratedProgress = migrateProgressIdentity_(groupId, oldUserKey, newUserKey, displayName);
  migrateMessagesIdentity_(groupId, oldUserKey, newUserKey, displayName);
  const currentMember = findRow_(SHEET_MEMBERS, function (row) {
    return row[0] === groupId && row[1] === newUserKey;
  });

  if (currentMember) {
    sheet_(SHEET_MEMBERS).getRange(currentMember.rowNumber, 3).setValue(displayName);
    sheet_(SHEET_MEMBERS).getRange(currentMember.rowNumber, 4).setValue(oldMember.row[3] === true);
    const joinedAtValues = [Number(oldMember.row[4]), Number(currentMember.row[4])].filter(function (value) { return value > 0; });
    if (joinedAtValues.length > 0) {
      sheet_(SHEET_MEMBERS).getRange(currentMember.rowNumber, 5).setValue(Math.min.apply(null, joinedAtValues));
    }
    sheet_(SHEET_MEMBERS).getRange(currentMember.rowNumber, 6).setValue(Number(oldMember.row[6]) || Number(currentMember.row[6]) || Date.now());
    deleteRows_(SHEET_MEMBERS, function (row) {
      return row[0] === groupId && row[1] === oldUserKey;
    });
  } else {
    sheet_(SHEET_MEMBERS).getRange(oldMember.rowNumber, 2).setValue(newUserKey);
    sheet_(SHEET_MEMBERS).getRange(oldMember.rowNumber, 3).setValue(displayName);
  }
  return migratedProgress;
}

function migrateProgressIdentity_(groupId, oldUserKey, newUserKey, displayName) {
  const width = sheet_(SHEET_SHARED_PROGRESS).getLastColumn();
  const rewrittenRows = [];
  const outputIndexByKey = {};
  let migratedProgress = 0;

  rows_(SHEET_SHARED_PROGRESS).forEach(function (row) {
    const nextRow = row.slice(0, width);
    while (nextRow.length < width) nextRow.push('');
    if (nextRow[0] === groupId && nextRow[1] === oldUserKey) {
      nextRow[1] = newUserKey;
      nextRow[2] = displayName;
      migratedProgress += 1;
    }

    if (nextRow[0] === groupId && nextRow[1] === newUserKey) {
      const progressKey = [nextRow[0], nextRow[1], nextRow[3], planDateKey_(nextRow[4])].join('\u0001');
      if (Object.prototype.hasOwnProperty.call(outputIndexByKey, progressKey)) {
        const existingIndex = outputIndexByKey[progressKey];
        if (Number(nextRow[6]) > Number(rewrittenRows[existingIndex][6])) {
          rewrittenRows[existingIndex] = nextRow;
        }
      } else {
        outputIndexByKey[progressKey] = rewrittenRows.length;
        rewrittenRows.push(nextRow);
      }
    } else {
      rewrittenRows.push(nextRow);
    }
  });

  replaceDataRows_(SHEET_SHARED_PROGRESS, rewrittenRows);
  return migratedProgress;
}

function migrateMessagesIdentity_(groupId, oldUserKey, newUserKey, displayName) {
  const sheet = sheet_(SHEET_MESSAGES);
  const width = sheet.getLastColumn();
  const lastRow = sheet.getLastRow();
  for (let rowNumber = 2; rowNumber <= lastRow; rowNumber += 1) {
    const row = sheet.getRange(rowNumber, 1, 1, width).getValues()[0];
    if (row[0] === groupId && row[2] === oldUserKey) {
      sheet.getRange(rowNumber, 3).setValue(newUserKey);
      sheet.getRange(rowNumber, 4).setValue(displayName);
    }
  }
}

function replaceDataRows_(sheetName, newRows) {
  const sheet = sheet_(sheetName);
  const width = sheet.getLastColumn();
  const currentCount = Math.max(sheet.getLastRow() - 1, 0);
  const requiredRows = newRows.length + 1;
  if (sheet.getMaxRows() < requiredRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), requiredRows - sheet.getMaxRows());
  }
  if (newRows.length > 0) {
    sheet.getRange(2, 1, newRows.length, width).setValues(newRows);
  }
  for (let rowNumber = currentCount + 1; rowNumber > newRows.length + 1; rowNumber--) {
    sheet.deleteRow(rowNumber);
  }
}

function normalizeDisplayName_(value) {
  return String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
}

function canRelinkDisplayName_(normalizedDisplayName) {
  return normalizedDisplayName !== '' && normalizedDisplayName !== '未命名成員';
}

/* ---------------- 帳號 ID（loginId） ----------------
   loginId 與 displayName 分離：loginId 全域唯一、註冊後不可改，作為唯一登入憑證；
   displayName 僅供群組顯示，可重複。RegisteredUsers loginId 存 H 欄（第 8 欄），
   遷移前舊列為空時以正規化 displayName 推導（見 effectiveLoginId_）。 */

var LOGIN_ID_MIN_LEN = 3;
var LOGIN_ID_MAX_LEN = 32;
var LOGIN_ID_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;

// 正規化 loginId：trim → NFKC → Latin 小寫；不合法回傳 ''
function normalizeLoginId_(value) {
  if (typeof value !== 'string') return '';
  const normalized = value.trim().normalize('NFKC').toLowerCase();
  const length = Array.from(normalized).length;
  if (length < LOGIN_ID_MIN_LEN || length > LOGIN_ID_MAX_LEN) return '';
  if (!LOGIN_ID_PATTERN.test(normalized)) return '';
  return normalized;
}

function requireLoginId_(value) {
  const loginId = normalizeLoginId_(value);
  if (!loginId) throw new Error('帳號 ID 需為 ' + LOGIN_ID_MIN_LEN + '–' + LOGIN_ID_MAX_LEN + ' 字，只能含中英文、數字、. _ -');
  return loginId;
}

function requireDisplayName_(value) {
  const displayName = normalizeDisplayName_(value);
  const length = Array.from(displayName).length;
  if (length < 1 || length > 20) throw new Error('顯示名稱需為 1–20 字');
  return displayName;
}

// RegisteredUsers 列 → 有效 loginId：H 欄優先；空白時以 displayName 推導（僅供遷移過渡期）
function effectiveLoginId_(row) {
  const explicit = String(row[7] == null ? '' : row[7]).trim();
  if (explicit) return explicit;
  return normalizeLoginId_(row[1]);
}

function findRegisteredByLoginId_(loginId) {
  const normalized = normalizeLoginId_(loginId);
  if (!normalized) return null;
  const found = findRow_(SHEET_REGISTERED_USERS, function (row) {
    return effectiveLoginId_(row) === normalized;
  });
  if (!found) return null;
  return {
    rowNumber: found.rowNumber,
    userKey: String(found.row[0]),
    displayName: String(found.row[1]),
    loginId: effectiveLoginId_(found.row),
    passwordHash: String(found.row[2] || ''),
    salt: String(found.row[3] || ''),
    role: String(found.row[6] || ''),
    hasExplicitLoginId: String(found.row[7] == null ? '' : found.row[7]).trim() !== '',
  };
}

function findRegisteredByDisplayNameAll_(displayName) {
  const normalized = normalizeDisplayName_(displayName);
  if (!normalized) return [];
  return rows_(SHEET_REGISTERED_USERS)
    .map(function (row, index) { return { row: row, rowNumber: index + 2 }; })
    .filter(function (entry) { return normalizeDisplayName_(entry.row[1]) === normalized; })
    .map(function (entry) {
      const row = entry.row;
      return {
        rowNumber: entry.rowNumber,
        userKey: String(row[0]),
        displayName: String(row[1]),
        loginId: effectiveLoginId_(row),
        passwordHash: String(row[2] || ''),
        salt: String(row[3] || ''),
        role: String(row[6] || ''),
        hasExplicitLoginId: String(row[7] == null ? '' : row[7]).trim() !== '',
      };
    });
}

function leaveGroup_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  requireMember_(groupId, userKey);
  deleteRows_(SHEET_MEMBERS, function (row) {
    return row[0] === groupId && row[1] === userKey;
  });
  // 不刪除 SharedProgress：保留雲端進度，重新加入（同名或登入密碼）才能還原，
  // 這是換機/多裝置還原機制的基礎。真要清除可由管理員手動處理。
  return {};
}

function setShare_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const enabled = payload.shareReadingProgress === true;
  const member = requireMember_(groupId, userKey);

  sheet_(SHEET_MEMBERS).getRange(member.rowNumber, 4).setValue(enabled);
  sheet_(SHEET_MEMBERS).getRange(member.rowNumber, 6).setValue(Date.now());
  return {};
}

function syncProgress_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const displayName = requireString_(payload.displayName, 'displayName');
  requireMember_(groupId, userKey);
  if (!Array.isArray(payload.records)) {
    throw new Error('records must be an array');
  }
  if (payload.records.length > 500) {
    throw new Error('records too many (max 500)');
  }

  reconcileSameDisplayName_(groupId, userKey, displayName);
  const member = requireMember_(groupId, userKey);
  sheet_(SHEET_MEMBERS).getRange(member.rowNumber, 3).setValue(displayName);
  payload.records.forEach(function (record) {
    const planId = requireString_(record.planId, 'record.planId');
    const planDate = requireString_(record.planDate, 'record.planDate');
    const status = requireString_(record.status, 'record.status');
    if (status !== 'COMPLETED' && status !== 'NOT_COMPLETED') {
      throw new Error('invalid status: ' + status);
    }
    const updatedAt = Number(record.updatedAt || Date.now());
    upsertProgress_(groupId, userKey, displayName, planId, planDate, status, updatedAt);
  });
  return { synced: payload.records.length };
}

function groupInfo_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const member = requireMember_(groupId, userKey);
  reconcileSameDisplayName_(groupId, userKey, member.row[2]);
  const group = requireGroup_(groupId);
  return { groupName: group.row[1], ownerKey: group.row[2] };
}

function myProgress_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const member = requireMember_(groupId, userKey);
  reconcileSameDisplayName_(groupId, userKey, member.row[2]);

  const latestByKey = {};
  rows_(SHEET_SHARED_PROGRESS).forEach(function (row) {
    if (row[0] !== groupId || row[1] !== userKey) return;
    const planId = String(row[3] == null ? '' : row[3]).trim();
    const planDate = planDateKey_(row[4]);
    const status = String(row[5] == null ? '' : row[5]).trim();
    const updatedAt = Number(row[6]) || 0;
    if (!planId || !planDate || (status !== 'COMPLETED' && status !== 'NOT_COMPLETED')) return;
    const key = [planId, planDate].join('\u0001');
    if (!latestByKey[key] || updatedAt >= latestByKey[key].updatedAt) {
      latestByKey[key] = {
        planId: planId,
        planDate: planDate,
        status: status,
        updatedAt: updatedAt,
      };
    }
  });
  const records = Object.keys(latestByKey).map(function (key) { return latestByKey[key]; })
    .sort(function (a, b) {
      if (a.planId !== b.planId) return a.planId < b.planId ? -1 : 1;
      return a.planDate < b.planDate ? -1 : a.planDate > b.planDate ? 1 : 0;
    });
  return { records: records };
}

function postMessage_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  let member = requireMember_(groupId, userKey);
  reconcileSameDisplayName_(groupId, userKey, member.row[2]);
  member = requireMember_(groupId, userKey);
  const body = normalizeMessageBody_(payload.body);
  const message = {
    messageId: Utilities.getUuid(),
    displayName: String(member.row[2]),
    body: body,
    createdAt: Date.now(),
  };
  sheet_(SHEET_MESSAGES).appendRow([groupId, message.messageId, userKey, message.displayName, body, message.createdAt]);
  pruneGroupMessages_(groupId, MESSAGE_KEEP_PER_GROUP);
  return { message: message };
}

function editMessage_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const messageId = requireString_(payload.messageId, 'messageId');
  const body = normalizeMessageBody_(payload.body);
  const found = findRow_(SHEET_MESSAGES, function (row) {
    return row[0] === groupId && row[1] === messageId && row[2] === userKey;
  });
  if (!found) throw new Error('找不到此留言或無權限修改');
  const sheet = sheet_(SHEET_MESSAGES);
  // createdAt（F 欄）保留原始發表時間；updatedAt 寫入 G 欄供「已編輯」標記
  // 同毫秒內連續編輯時仍須讓 updatedAt 遞增
  const base = Number(found.row[5]) || 0;
  const updatedAt = Date.now() > base ? Date.now() : base + 1;
  sheet.getRange(found.rowNumber, 5).setValue(body);
  sheet.getRange(found.rowNumber, 7).setValue(updatedAt);
  return { message: { messageId: messageId, body: body, updatedAt: updatedAt } };
}

function deleteMessage_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const messageId = requireString_(payload.messageId, 'messageId');
  const found = findRow_(SHEET_MESSAGES, function (row) {
    return row[0] === groupId && row[1] === messageId && row[2] === userKey;
  });
  if (!found) throw new Error('找不到此留言或無權限刪除');
  sheet_(SHEET_MESSAGES).deleteRow(found.rowNumber);
  return { deleted: true };
}

function listMessages_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const member = requireMember_(groupId, userKey);
  reconcileSameDisplayName_(groupId, userKey, member.row[2]);

  const messages = rows_(SHEET_MESSAGES).filter(function (row) {
    return row[0] === groupId;
  }).sort(function (a, b) {
    return Number(b[5]) - Number(a[5]);
  }).slice(0, MESSAGE_LIST_LIMIT).map(function (row) {
    return {
      messageId: String(row[1]),
      displayName: String(row[3]),
      body: String(row[4]),
      createdAt: Number(row[5]) || 0,
      // updatedAt（G 欄）不存在時視同未編輯，回退 createdAt
      updatedAt: Number(row[6]) || Number(row[5]) || 0,
      mine: row[2] === userKey,
    };
  });
  return { messages: messages };
}

function normalizeMessageBody_(value) {
  if (typeof value !== 'string') {
    throw new Error('message is required');
  }
  const body = value.trim();
  if (body === '') {
    throw new Error('message is required');
  }
  if (body.length > MESSAGE_MAX_LENGTH) {
    throw new Error('message too long');
  }
  return body;
}

function pruneGroupMessages_(groupId, keepCount) {
  const sheet = sheet_(SHEET_MESSAGES);
  const width = sheet.getLastColumn();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const values = sheet.getRange(2, 1, lastRow - 1, width).getValues();
  const groupRows = [];
  values.forEach(function (row, index) {
    if (row[0] === groupId) {
      groupRows.push({ rowNumber: index + 2, createdAt: Number(row[5]) || 0 });
    }
  });
  const deleteCount = groupRows.length - keepCount;
  if (deleteCount <= 0) return;
  groupRows.sort(function (a, b) {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.rowNumber - b.rowNumber;
  }).slice(0, deleteCount).sort(function (a, b) {
    return b.rowNumber - a.rowNumber;
  }).forEach(function (row) {
    sheet.deleteRow(row.rowNumber);
  });
}


function groupProgress_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const planId = requireString_(payload.planId, 'planId');
  requireMember_(groupId, userKey);

  const members = rows_(SHEET_MEMBERS).filter(function (row) {
    return row[0] === groupId;
  });
  const progressRows = rows_(SHEET_SHARED_PROGRESS).filter(function (row) {
    return row[0] === groupId && row[3] === planId && row[5] === 'COMPLETED';
  });

  const responseMembers = members.map(function (member, index) {
    const sharing = member[3] === true;
    const memberLoginId = String(member[6] == null ? '' : member[6]).trim();
    if (!sharing) {
      return { userKey: 'member-' + (index + 1), displayName: member[2], loginId: memberLoginId, sharing: false };
    }
    const seenDates = {};
    const monthlyCompleted = {};
    let totalCompleted = 0;
    progressRows.forEach(function (row) {
      if (row[1] !== member[1]) return;
      const dateKey = planDateKey_(row[4]);
      if (!dateKey || seenDates[dateKey]) return;
      seenDates[dateKey] = true;
      totalCompleted += 1;
      const monthKey = dateKey.substring(0, 7);
      monthlyCompleted[monthKey] = (monthlyCompleted[monthKey] || 0) + 1;
    });
    return {
      userKey: 'member-' + (index + 1),
      displayName: member[2],
      loginId: memberLoginId,
      sharing: true,
      totalCompleted: totalCompleted,
      monthlyCompleted: monthlyCompleted,
    };
  });

  return {
    members: responseMembers,
    sharingMembers: responseMembers.filter(function (m) { return m.sharing; }).length,
    notShared: responseMembers.filter(function (m) { return !m.sharing; }).length,
  };
}

function groupStats_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const planId = requireString_(payload.planId, 'planId');
  const planDate = requireString_(payload.planDate, 'planDate');
  requireMember_(groupId, userKey);

  const members = rows_(SHEET_MEMBERS).filter(function (row) {
    return row[0] === groupId;
  });
  const progressRows = rows_(SHEET_SHARED_PROGRESS).filter(function (row) {
    return row[0] === groupId && row[3] === planId && planDateKey_(row[4]) === planDate;
  });

  const responseMembers = members.map(function (member, index) {
    const sharing = member[3] === true;
    const progress = progressRows
      .filter(function (row) { return row[1] === member[1]; })
      .sort(function (a, b) { return Number(b[6]) - Number(a[6]); })[0];
    let status = 'NOT_SHARED';
    if (sharing && progress) {
      status = progress[5] === 'COMPLETED' ? 'SHARED_COMPLETED' : 'SHARED_NOT_COMPLETED';
    } else if (sharing) {
      status = 'SHARED_UNREPORTED';
    }
    return { userKey: 'member-' + (index + 1), displayName: member[2], loginId: String(member[6] == null ? '' : member[6]).trim(), status: status };
  });

  const stats = {
    completed: responseMembers.filter(function (m) { return m.status === 'SHARED_COMPLETED'; }).length,
    notCompleted: responseMembers.filter(function (m) { return m.status === 'SHARED_NOT_COMPLETED'; }).length,
    unreported: responseMembers.filter(function (m) { return m.status === 'SHARED_UNREPORTED'; }).length,
    notShared: responseMembers.filter(function (m) { return m.status === 'NOT_SHARED'; }).length,
  };
  return { stats: stats, members: responseMembers };
}

/* ---------------- 聚合 API：減少 Apps Script round trip ----------------
   syncBundle / groupDashboard 只新增 API 面，不改變既有 action 的資料模型。
   設計重點：同一請求內共用 sheet snapshot；批量 upsert 避免每筆 record 重複掃描。 */

function validateProgressRecords_(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error('records must be an array');
  }
  if (value.length > 500) {
    throw new Error('records too many (max 500)');
  }
  return value.map(function (record) {
    const planId = requireString_(record.planId, 'record.planId');
    const planDate = requireString_(record.planDate, 'record.planDate');
    const status = requireString_(record.status, 'record.status');
    if (status !== 'COMPLETED' && status !== 'NOT_COMPLETED') {
      throw new Error('invalid status: ' + status);
    }
    return {
      planId: planId,
      planDate: planDate,
      status: status,
      updatedAt: Number(record.updatedAt || Date.now()),
    };
  });
}

function copyRows_(rows, width) {
  return rows.map(function (row) {
    const copy = row.slice(0, width);
    while (copy.length < width) copy.push('');
    return copy;
  });
}

function firstRowIndexByKey_(rows, keyFn) {
  const indexByKey = {};
  rows.forEach(function (row, index) {
    const key = keyFn(row);
    if (!key) return;
    if (!Object.prototype.hasOwnProperty.call(indexByKey, key)) {
      indexByKey[key] = index;
    }
  });
  return indexByKey;
}

function latestSharedProgressFromRows_(rows, groupId, userKey) {
  const latestByKey = {};
  rows.forEach(function (row) {
    if (row[0] !== groupId || row[1] !== userKey) return;
    const planId = String(row[3] == null ? '' : row[3]).trim();
    const planDate = planDateKey_(row[4]);
    const status = String(row[5] == null ? '' : row[5]).trim();
    const updatedAt = Number(row[6]) || 0;
    if (!planId || !planDate || (status !== 'COMPLETED' && status !== 'NOT_COMPLETED')) return;
    const key = [planId, planDate].join('\u0001');
    if (!latestByKey[key] || updatedAt >= latestByKey[key].updatedAt) {
      latestByKey[key] = {
        planId: planId,
        planDate: planDate,
        status: status,
        updatedAt: updatedAt,
      };
    }
  });
  return Object.keys(latestByKey).map(function (key) { return latestByKey[key]; })
    .sort(function (a, b) {
      if (a.planId !== b.planId) return a.planId < b.planId ? -1 : 1;
      return a.planDate < b.planDate ? -1 : a.planDate > b.planDate ? 1 : 0;
    });
}

function latestPersonalProgressFromRows_(rows, userKey) {
  const latestByKey = {};
  rows.forEach(function (row) {
    if (row[0] !== userKey) return;
    const planId = String(row[1] == null ? '' : row[1]).trim();
    const planDate = planDateKey_(row[2]);
    const status = String(row[3] == null ? '' : row[3]).trim();
    const updatedAt = Number(row[4]) || 0;
    if (!planId || !planDate || (status !== 'COMPLETED' && status !== 'NOT_COMPLETED')) return;
    const key = planId + '\u0001' + planDate;
    if (!latestByKey[key] || updatedAt >= latestByKey[key].updatedAt) {
      latestByKey[key] = { planId: planId, planDate: planDate, status: status, updatedAt: updatedAt };
    }
  });
  return Object.keys(latestByKey).map(function (key) { return latestByKey[key]; });
}

function applySharedRecordsToRows_(rows, groupId, userKey, displayName, records) {
  const indexByKey = firstRowIndexByKey_(rows, function (row) {
    if (row[0] !== groupId || row[1] !== userKey) return '';
    return [row[0], row[1], row[3], planDateKey_(row[4])].join('\u0001');
  });
  records.forEach(function (record) {
    const values = [groupId, userKey, displayName, record.planId, record.planDate, record.status, record.updatedAt];
    const key = [groupId, userKey, record.planId, record.planDate].join('\u0001');
    if (Object.prototype.hasOwnProperty.call(indexByKey, key)) {
      rows[indexByKey[key]] = values;
    } else {
      indexByKey[key] = rows.length;
      rows.push(values);
    }
  });
}

function applyPersonalRecordsToRows_(rows, userKey, records) {
  const indexByKey = firstRowIndexByKey_(rows, function (row) {
    if (row[0] !== userKey) return '';
    return [row[0], row[1], planDateKey_(row[2])].join('\u0001');
  });
  records.forEach(function (record) {
    const values = [userKey, record.planId, record.planDate, record.status, record.updatedAt];
    const key = [userKey, record.planId, record.planDate].join('\u0001');
    if (Object.prototype.hasOwnProperty.call(indexByKey, key)) {
      const index = indexByKey[key];
      // 與 syncPersonalProgress_ 相同：僅較新記錄可覆寫，避免離線裝置舊狀態蓋掉新狀態
      if (record.updatedAt >= (Number(rows[index][4]) || 0)) {
        rows[index] = values;
      }
    } else {
      indexByKey[key] = rows.length;
      rows.push(values);
    }
  });
}

function buildGroupDashboardFromRows_(groupId, planId, planDate, memberRowsAll, sharedRowsAll) {
  const members = memberRowsAll.filter(function (row) {
    return row[0] === groupId;
  });
  const planRows = sharedRowsAll.filter(function (row) {
    return row[0] === groupId && row[3] === planId;
  });
  const completedRows = planRows.filter(function (row) {
    return row[5] === 'COMPLETED';
  });

  const progressMembers = members.map(function (member, index) {
    const sharing = member[3] === true;
    const memberLoginId = String(member[6] == null ? '' : member[6]).trim();
    if (!sharing) {
      return { userKey: 'member-' + (index + 1), displayName: member[2], loginId: memberLoginId, sharing: false };
    }
    const seenDates = {};
    const monthlyCompleted = {};
    let totalCompleted = 0;
    completedRows.forEach(function (row) {
      if (row[1] !== member[1]) return;
      const dateKey = planDateKey_(row[4]);
      if (!dateKey || seenDates[dateKey]) return;
      seenDates[dateKey] = true;
      totalCompleted += 1;
      const monthKey = dateKey.substring(0, 7);
      monthlyCompleted[monthKey] = (monthlyCompleted[monthKey] || 0) + 1;
    });
    return {
      userKey: 'member-' + (index + 1),
      displayName: member[2],
      loginId: memberLoginId,
      sharing: true,
      totalCompleted: totalCompleted,
      monthlyCompleted: monthlyCompleted,
    };
  });

  const dayRows = planRows.filter(function (row) {
    return planDateKey_(row[4]) === planDate;
  });
  const statMembers = members.map(function (member, index) {
    const sharing = member[3] === true;
    const progress = dayRows
      .filter(function (row) { return row[1] === member[1]; })
      .sort(function (a, b) { return Number(b[6]) - Number(a[6]); })[0];
    let status = 'NOT_SHARED';
    if (sharing && progress) {
      status = progress[5] === 'COMPLETED' ? 'SHARED_COMPLETED' : 'SHARED_NOT_COMPLETED';
    } else if (sharing) {
      status = 'SHARED_UNREPORTED';
    }
    return { userKey: 'member-' + (index + 1), displayName: member[2], loginId: String(member[6] == null ? '' : member[6]).trim(), status: status };
  });

  const stats = {
    completed: statMembers.filter(function (m) { return m.status === 'SHARED_COMPLETED'; }).length,
    notCompleted: statMembers.filter(function (m) { return m.status === 'SHARED_NOT_COMPLETED'; }).length,
    unreported: statMembers.filter(function (m) { return m.status === 'SHARED_UNREPORTED'; }).length,
    notShared: statMembers.filter(function (m) { return m.status === 'NOT_SHARED'; }).length,
  };

  const group = findRow_(SHEET_GROUPS, function (row) { return row[0] === groupId; });
  return {
    groupName: group ? String(group.row[1]) : groupId,
    progress: {
      members: progressMembers,
      sharingMembers: progressMembers.filter(function (m) { return m.sharing; }).length,
      notShared: progressMembers.filter(function (m) { return !m.sharing; }).length,
    },
    stats: {
      stats: stats,
      members: statMembers,
    },
  };
}

function groupDashboard_(payload) {
  const groupId = requireGroupId_(payload);
  const userKey = requireString_(payload.userKey, 'userKey');
  const planId = requireString_(payload.planId, 'planId');
  const planDate = requireString_(payload.planDate, 'planDate');
  const memberRows = rows_(SHEET_MEMBERS);
  const member = memberRows.filter(function (row) {
    return row[0] === groupId && row[1] === userKey;
  })[0];
  if (!member) throw new Error('member not found');
  const sharedRows = rows_(SHEET_SHARED_PROGRESS);
  return buildGroupDashboardFromRows_(groupId, planId, planDate, memberRows, sharedRows);
}

function bundleError_(error) {
  return String(error && error.message ? error.message : error);
}

function preparePersonalBundlePart_(userKey) {
  requireRegistered_(userKey);
  const width = sheet_(SHEET_PERSONAL_PROGRESS).getLastColumn();
  const workingRows = copyRows_(rows_(SHEET_PERSONAL_PROGRESS), width);
  const pulled = latestPersonalProgressFromRows_(workingRows, userKey);
  return {
    userKey: userKey,
    width: width,
    rows: workingRows,
    pulled: pulled,
    uploaded: 0,
  };
}

function writePersonalBundlePart_(part, records) {
  if (records.length === 0) return 0;
  applyPersonalRecordsToRows_(part.rows, part.userKey, records);
  replaceDataRows_(SHEET_PERSONAL_PROGRESS, copyRows_(part.rows, part.width));
  return records.length;
}

function prepareGroupBundlePart_(userKey, displayName, groupRequest) {
  const groupId = requireString_(groupRequest.groupId, 'groupId').toUpperCase();
  let dashboardPlanId = null;
  let dashboardPlanDate = null;
  if (groupRequest.includeDashboard === true) {
    // 在任何寫入前先完成 dashboard 參數驗證，避免已上傳卻回報整個 group part 失敗。
    dashboardPlanId = requireString_(groupRequest.planId, 'planId');
    dashboardPlanDate = requireString_(groupRequest.planDate, 'planDate');
  }

  // 與原本 myProgress 相同：pull 階段用雲端成員名執行同名 reconcile。
  const initialMember = requireMember_(groupId, userKey);
  reconcileSameDisplayName_(groupId, userKey, String(initialMember.row[2] || displayName));

  const sharedWidth = sheet_(SHEET_SHARED_PROGRESS).getLastColumn();
  const sharedRows = copyRows_(rows_(SHEET_SHARED_PROGRESS), sharedWidth);
  const pulled = latestSharedProgressFromRows_(sharedRows, groupId, userKey);
  return {
    groupId: groupId,
    sharedWidth: sharedWidth,
    sharedRows: sharedRows,
    pulled: pulled,
    includeDashboard: groupRequest.includeDashboard === true,
    dashboardPlanId: dashboardPlanId,
    dashboardPlanDate: dashboardPlanDate,
    uploaded: 0,
  };
}

function writeGroupBundlePart_(part, userKey, displayName, records) {
  if (records.length > 0) {
    if (!displayName) throw new Error('displayName is required');
    // 與原本 syncProgress 相同：實際上傳時使用本機 displayName reconcile 並更新成員名。
    // reconcile 可能搬移進度列，因此之後必須重新讀取 SharedProgress snapshot。
    reconcileSameDisplayName_(part.groupId, userKey, displayName);
    const member = requireMember_(part.groupId, userKey);
    sheet_(SHEET_MEMBERS).getRange(member.rowNumber, 3).setValue(displayName);
    part.sharedRows = copyRows_(rows_(SHEET_SHARED_PROGRESS), part.sharedWidth);
    applySharedRecordsToRows_(part.sharedRows, part.groupId, userKey, displayName, records);
    replaceDataRows_(SHEET_SHARED_PROGRESS, copyRows_(part.sharedRows, part.sharedWidth));
    part.uploaded = records.length;
  }

  if (part.includeDashboard) {
    const memberWidth = sheet_(SHEET_MEMBERS).getLastColumn();
    const memberRows = copyRows_(rows_(SHEET_MEMBERS), memberWidth);
    // Dashboard 使用上傳後的 snapshot，因此剛同步的今日進度會立即反映。
    part.dashboard = buildGroupDashboardFromRows_(
      part.groupId,
      part.dashboardPlanId,
      part.dashboardPlanDate,
      memberRows,
      part.sharedRows
    );
  }
  return part.uploaded;
}

function progressRecordKey_(planId, planDate) {
  return planId + '\u0001' + planDateKey_(planDate);
}

// legacy syncNow 是先 pull 再計算 pending；因此若任一雲端目的地已有較新或同時間記錄，
// 本機這筆就不再算是待上傳。聚合 API 必須在伺服器端重現這個過濾，避免舊狀態覆寫雲端新狀態。
// 各目的地已上傳記錄的最新 updatedAt 總表（跨目的地取 max）
function latestTimestampsByKey_(pulledRecordLists) {
  const latestByKey = {};
  pulledRecordLists.forEach(function (list) {
    (list || []).forEach(function (record) {
      const key = progressRecordKey_(record.planId, record.planDate);
      const updatedAt = Number(record.updatedAt) || 0;
      if (!latestByKey[key] || updatedAt >= latestByKey[key]) latestByKey[key] = updatedAt;
    });
  });
  return latestByKey;
}

// 逐目的地過濾：
// 1. 任一目的地有「較新」記錄 → 本機這筆已過時，全域跳過（防舊覆寫新）
// 2. 此目的地自己有「同時間或較新」記錄 → 已被覆蓋，跳過（無謂重寫）
// 3. 其他目的地有同時間記錄不抑制——缺失目的地必須能補寫（試算表列被刪的修復）
function filterRecordsForDestination_(records, pulledForDestination, globalLatest) {
  const destLatest = latestTimestampsByKey_([pulledForDestination]);
  return records.filter(function (record) {
    const key = progressRecordKey_(record.planId, record.planDate);
    if (globalLatest[key] !== undefined && globalLatest[key] > record.updatedAt) return false;
    if (destLatest[key] !== undefined && destLatest[key] >= record.updatedAt) return false;
    return true;
  });
}

function filterRecordsNotCoveredByCloud_(records, pulledRecordLists) {
  const latestByKey = {};
  pulledRecordLists.forEach(function (list) {
    (list || []).forEach(function (record) {
      const key = progressRecordKey_(record.planId, record.planDate);
      const updatedAt = Number(record.updatedAt) || 0;
      if (!latestByKey[key] || updatedAt >= latestByKey[key]) latestByKey[key] = updatedAt;
    });
  });
  return records.filter(function (record) {
    const key = progressRecordKey_(record.planId, record.planDate);
    return !(latestByKey[key] !== undefined && latestByKey[key] >= record.updatedAt);
  });
}

function bundlePartFailure_(enabled, error, pulled) {
  return {
    enabled: enabled,
    ok: false,
    error: bundleError_(error),
    records: pulled || [],
    pulled: (pulled || []).length,
    uploaded: 0,
  };
}

function syncBundle_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  const displayName = typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
  const records = validateProgressRecords_(payload.records);
  const personalRequest = payload.personal || {};
  const groupRequest = payload.group || {};
  const personalEnabled = personalRequest.enabled === true;
  const groupEnabled = groupRequest.enabled === true;

  const result = {
    schemaVersion: 1,
    serverTime: Date.now(),
    personal: { enabled: personalEnabled },
    group: { enabled: groupEnabled },
  };

  if (!personalEnabled && !groupEnabled) {
    result.skipped = true;
    return result;
  }

  // 1. 先完成所有可用目的地的 pull；任一目的地失敗不阻斷另一目的地。
  let personalPart = null;
  let groupPart = null;
  if (personalEnabled) {
    try {
      personalPart = preparePersonalBundlePart_(userKey);
    } catch (error) {
      result.personal = bundlePartFailure_(true, error, []);
    }
  }
  if (groupEnabled) {
    try {
      groupPart = prepareGroupBundlePart_(userKey, displayName, groupRequest);
    } catch (error) {
      result.group = bundlePartFailure_(true, error, []);
    }
  }

  // 2. 重現 legacy「pull 後才決定 pending」語意，但必須逐目的地過濾：
  //    任一目的地有較新記錄時本機記錄已過時（全域抑制）；同目的地同時間/較新才算覆蓋。
  //    合併判斷會讓「PersonalProgress 有、SharedProgress 被刪」的記錄永遠無法補寫小組。
  const globalPulled = [];
  if (personalPart) globalPulled.push(personalPart.pulled);
  if (groupPart) globalPulled.push(groupPart.pulled);
  const globalLatest = latestTimestampsByKey_(globalPulled);
  const personalUploadRecords = personalPart
    ? filterRecordsForDestination_(records, personalPart.pulled, globalLatest)
    : [];
  const groupUploadRecords = groupPart
    ? filterRecordsForDestination_(records, groupPart.pulled, globalLatest)
    : [];

  // 3. 上傳仍維持原本順序：個人備份先、小組鏡像後；但 individual failure 只影響該目的地。
  if (personalPart) {
    try {
      const uploaded = writePersonalBundlePart_(personalPart, personalUploadRecords);
      result.personal = {
        enabled: true,
        ok: true,
        records: personalPart.pulled,
        pulled: personalPart.pulled.length,
        uploaded: uploaded,
      };
    } catch (error) {
      result.personal = bundlePartFailure_(true, error, personalPart.pulled);
    }
  }
  if (groupPart) {
    try {
      const uploaded = writeGroupBundlePart_(groupPart, userKey, displayName, groupUploadRecords);
      result.group = {
        enabled: true,
        ok: true,
        groupId: groupPart.groupId,
        records: groupPart.pulled,
        pulled: groupPart.pulled.length,
        uploaded: uploaded,
      };
      if (groupPart.dashboard) result.group.dashboard = groupPart.dashboard;
    } catch (error) {
      result.group = bundlePartFailure_(true, error, groupPart.pulled);
      result.group.groupId = groupPart.groupId;
    }
  }
  return result;
}

function upsertProgress_(groupId, userKey, displayName, planId, planDate, status, updatedAt) {
  const sheet = sheet_(SHEET_SHARED_PROGRESS);
  const existing = findRow_(SHEET_SHARED_PROGRESS, function (row) {
    return row[0] === groupId && row[1] === userKey && row[3] === planId && planDateKey_(row[4]) === planDate;
  });
  const values = [[groupId, userKey, displayName, planId, planDate, status, updatedAt]];
  if (existing) {
    sheet.getRange(existing.rowNumber, 1, 1, values[0].length).setValues(values);
  } else {
    sheet.appendRow(values[0]);
  }
}

function planDateKey_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    const timeZone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
    return Utilities.formatDate(value, timeZone, 'yyyy-MM-dd');
  }
  return String(value == null ? '' : value).trim();
}

function requireGroupId_(payload) {
  return requireString_(payload.groupId, 'groupId').toUpperCase();
}

function requireGroup_(groupId) {
  const group = findRow_(SHEET_GROUPS, function (row) { return row[0] === groupId; });
  if (!group) throw new Error('group not found');
  return group;
}

function requireMember_(groupId, userKey) {
  const member = findRow_(SHEET_MEMBERS, function (row) {
    return row[0] === groupId && row[1] === userKey;
  });
  if (!member) throw new Error('member not found');
  return member;
}

function requireString_(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(name + ' is required');
  }
  return value.trim();
}

function rows_(sheetName) {
  const sheet = sheet_(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
}

function findRow_(sheetName, predicate) {
  const sheet = sheet_(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  for (let index = 0; index < values.length; index++) {
    if (predicate(values[index])) {
      return { rowNumber: index + 2, row: values[index] };
    }
  }
  return null;
}

function deleteRows_(sheetName, predicate) {
  const sheet = sheet_(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  for (let index = values.length - 1; index >= 0; index--) {
    if (predicate(values[index])) {
      sheet.deleteRow(index + 2);
    }
  }
}

function sheet_(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
  }
  sheet.setFrozenRows(1);
}

function jsonResponse_(object) {
  return ContentService
    .createTextOutput(JSON.stringify(object))
    .setMimeType(ContentService.MimeType.JSON);
}


/* ---------------- 登入密碼（多裝置身份） ----------------
   RegisteredUsers sheet：userKey | displayName | passwordHash | salt | createdAt | updatedAt
   設計：密碼為唯一身份接管凭证；一旦設定，displayName 自動搬移對該身份失效。 */

// 驗證路徑用：只要求非空（相容遷移前的 4 字舊密碼登入）
function normalizePassword_(value) {
  if (typeof value !== 'string') throw new Error('password is required');
  const pw = value.trim();
  if (pw.length === 0) throw new Error('登入密碼不可為空');
  if (pw.length > 100) throw new Error('登入密碼最多 100 字');
  return pw;
}

// 設定新密碼用：提高最小長度
function requireNewPassword_(value) {
  const pw = normalizePassword_(value);
  if (pw.length < 6) throw new Error('登入密碼至少 6 個字');
  return pw;
}

var PASSWORD_HASH_ITERATIONS = 10000;

function sha256hex_(input) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    input,
    Utilities.Charset.UTF_8
  );
  return digest.map(function (b) {
    const v = b < 0 ? b + 256 : b;
    return (v < 16 ? '0' : '') + v.toString(16);
  }).join('');
}

// 窮人 KDF：迭代萬輪 SHA-256（GAS 無 bcrypt/PBKDF2）
function hashPassword_(password, salt) {
  let x = sha256hex_(salt + '::' + password);
  for (let i = 1; i < PASSWORD_HASH_ITERATIONS; i++) {
    x = sha256hex_(x);
  }
  return 'v2$' + PASSWORD_HASH_ITERATIONS + '$' + x;
}

// 相容驗證：v2 格式迭代比對；舊格式（單輪 64hex）直接比對
function verifyPassword_(password, salt, storedHash) {
  if (storedHash.indexOf('v2$') === 0) {
    return hashPassword_(password, salt) === storedHash;
  }
  return sha256hex_(salt + '::' + password) === storedHash;
}

function findRegisteredUser_(displayName) {
  const normalized = normalizeDisplayName_(displayName);
  if (!normalized) return null;
  const found = findRow_(SHEET_REGISTERED_USERS, function (row) {
    return normalizeDisplayName_(row[1]) === normalized;
  });
  if (!found) return null;
  return {
    rowNumber: found.rowNumber,
    userKey: String(found.row[0]),
    displayName: String(found.row[1]),
    passwordHash: String(found.row[2] || ''),
    salt: String(found.row[3] || ''),
    role: String(found.row[6] || ''),
  };
}

// 已加入小組的裝置設定/修改密碼（持有合法 userKey 即視為已驗證身份）
function setPassword_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  const displayName = requireDisplayName_(payload.displayName);
  const password = requireNewPassword_(payload.password);

  // 必須是至少一個小組的成員或已註冊使用者，避免任意人搶註冊
  const membership = findRow_(SHEET_MEMBERS, function (row) { return row[1] === userKey; });
  const alreadyRegistered = findRow_(SHEET_REGISTERED_USERS, function (row) { return row[0] === userKey; });
  if (!membership && !alreadyRegistered) throw new Error('請先加入小組，再設定登入密碼');

  // 已設過密碼者必須驗舊密碼——堵住 userKey 外洩時被改密碼鎖死的鏈路
  if (alreadyRegistered) {
    const storedHash = String(alreadyRegistered.row[2] || '');
    const storedSalt = String(alreadyRegistered.row[3] || '');
    if (storedHash) {
      if (!payload.oldPassword || !verifyPassword_(normalizePassword_(payload.oldPassword), storedSalt, storedHash)) {
        throw new Error('請輸入正確的目前密碼');
      }
    }
  }

  const salt = Utilities.getUuid();
  const hash = hashPassword_(password, salt);
  const now = Date.now();
  const existing = findRow_(SHEET_REGISTERED_USERS, function (row) { return row[0] === userKey; });
  if (existing) {
    const sheet = sheet_(SHEET_REGISTERED_USERS);
    // loginId：僅允許在尚未明確設定時補登；已設定者不可修改。
    // 必須在寫入前完成驗證，避免驗證失敗仍留下半套更新
    const currentLoginId = String(existing.row[7] == null ? '' : existing.row[7]).trim();
    let loginIdToWrite = '';
    if (payload.loginId != null && String(payload.loginId).trim() !== '') {
      const loginId = requireLoginId_(payload.loginId);
      if (currentLoginId && currentLoginId !== loginId) {
        throw new Error('帳號 ID 建立後不可修改');
      }
      if (!currentLoginId) {
        const taken = findRegisteredByLoginId_(loginId);
        if (taken && taken.rowNumber !== existing.rowNumber) {
          throw new Error('此帳號 ID 已被使用');
        }
        loginIdToWrite = loginId;
      }
    }
    sheet.getRange(existing.rowNumber, 2).setValue(displayName);
    sheet.getRange(existing.rowNumber, 3).setValue(hash);
    sheet.getRange(existing.rowNumber, 4).setValue(salt);
    sheet.getRange(existing.rowNumber, 6).setValue(now);
    if (loginIdToWrite) sheet.getRange(existing.rowNumber, 8).setValue(loginIdToWrite);
  } else {
    const loginId = payload.loginId != null && String(payload.loginId).trim() !== ''
      ? requireLoginId_(payload.loginId)
      : normalizeLoginId_(displayName);
    if (loginId) {
      const taken = findRegisteredByLoginId_(loginId);
      if (taken) throw new Error('此帳號 ID 已被使用');
    }
    sheet_(SHEET_REGISTERED_USERS).appendRow([userKey, displayName, hash, salt, now, now, '', loginId || '']);
  }
  return {};
}

// 新裝置驗證密碼取回原始 userKey；支援 loginId 或 displayName（過渡期，displayName 須無歧義）
function claimIdentity_(payload) {
  const password = normalizePassword_(payload.password);
  let registered = null;
  const loginIdInput = typeof payload.loginId === 'string' ? payload.loginId.trim() : '';
  if (loginIdInput) {
    registered = findRegisteredByLoginId_(loginIdInput);
    if (!registered) {
      throw new Error('此帳號尚未註冊，請先建立帳號');
    }
    if (!registered.passwordHash) {
      throw new Error('此帳號尚未註冊登入密碼');
    }
  } else {
    const displayName = requireString_(payload.displayName, 'displayName');
    const candidates = findRegisteredByDisplayNameAll_(displayName).filter(function (c) { return c.passwordHash; });
    if (candidates.length === 0) {
      throw new Error('此顯示名稱尚未註冊登入密碼');
    }
    if (candidates.length > 1) {
      throw new Error('此顯示名稱對應多個帳號，請使用帳號 ID 登入');
    }
    registered = candidates[0];
  }
  if (!verifyPassword_(password, registered.salt, registered.passwordHash)) {
    throw new Error('登入密碼錯誤');
  }
  // 透明升級：舊版單輪 hash 驗證成功後，立即換成迭代萬輪的新格式
  if (registered.passwordHash.indexOf('v2$') !== 0) {
    const newSalt = Utilities.getUuid();
    const sheet = sheet_(SHEET_REGISTERED_USERS);
    sheet.getRange(registered.rowNumber, 3).setValue(hashPassword_(password, newSalt));
    sheet.getRange(registered.rowNumber, 4).setValue(newSalt);
    sheet.getRange(registered.rowNumber, 6).setValue(Date.now());
  }
  const memberships = rows_(SHEET_MEMBERS).filter(function (row) {
    return row[1] === registered.userKey;
  }).map(function (row) {
    const group = findRow_(SHEET_GROUPS, function (g) { return g[0] === row[0]; });
    return { groupId: String(row[0]), groupName: group ? String(group.row[1]) : String(row[0]) };
  });
  return {
    userKey: registered.userKey,
    loginId: registered.loginId || '',
    displayName: registered.displayName,
    memberships: memberships,
    role: registered.role || '',
  };
}


// 認領同名孤兒進度列：僅限該 userKey 在小組中已無成員列者，避免誤取現任同名成員的進度
function adoptOrphanedProgress_(groupId, userKey, displayName) {
  const normalized = normalizeDisplayName_(displayName);
  if (!canRelinkDisplayName_(normalized)) return 0;
  const memberKeys = {};
  rows_(SHEET_MEMBERS).forEach(function (row) {
    if (row[0] === groupId) memberKeys[row[1]] = true;
  });
  const sheet = sheet_(SHEET_SHARED_PROGRESS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  let adopted = 0;
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (row[0] !== groupId) continue;
    if (row[1] === userKey) continue;
    if (normalizeDisplayName_(row[2]) !== normalized) continue;
    if (memberKeys[row[1]]) continue;
    sheet.getRange(i + 2, 2).setValue(userKey);
    sheet.getRange(i + 2, 3).setValue(displayName);
    adopted++;
  }
  return adopted;
}

/* ---------------- 個人帳號與個人雲端備份 ----------------
   PersonalProgress sheet：userKey | planId | planDate | status | updatedAt
   個人進度與小組無關；小組同步（SharedProgress）仍是分享鏡像。 */

// 註冊新帳號：綁定呼叫端目前的 userKey（本機進度命名空間不變，無縫銜接）
// loginId 全域唯一且為唯一登入憑證；displayName 可重複，僅供顯示。
// payload.loginId 缺省時以 displayName 推導（相容舊客戶端）；推導不出合法 ID 則要求明確提供。
function registerAccount_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  const displayName = requireDisplayName_(payload.displayName);
  const password = requireNewPassword_(payload.password);
  const loginIdInput = payload.loginId != null ? String(payload.loginId).trim() : '';
  const loginId = loginIdInput ? requireLoginId_(loginIdInput) : requireLoginId_(displayName);

  if (findRegisteredByLoginId_(loginId)) {
    throw new Error('此帳號 ID 已被使用，請直接登入或更換帳號 ID');
  }
  const existingKey = findRow_(SHEET_REGISTERED_USERS, function (row) { return row[0] === userKey; });
  if (existingKey) {
    throw new Error('此身份已註冊過帳號，請直接登入或修改密碼');
  }
  const salt = Utilities.getUuid();
  const hash = hashPassword_(password, salt);
  const now = Date.now();
  sheet_(SHEET_REGISTERED_USERS).appendRow([userKey, displayName, hash, salt, now, now, '', loginId]);
  return { userKey: userKey, loginId: loginId, displayName: displayName };
}

function requireRegistered_(userKey) {
  const registered = findRow_(SHEET_REGISTERED_USERS, function (row) { return row[0] === userKey; });
  if (!registered) throw new Error('此身份尚未註冊帳號');
  return registered;
}

function syncPersonalProgress_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  requireRegistered_(userKey);
  if (!Array.isArray(payload.records)) {
    throw new Error('records must be an array');
  }
  if (payload.records.length > 500) {
    throw new Error('records too many (max 500)');
  }
  const sheet = sheet_(SHEET_PERSONAL_PROGRESS);
  payload.records.forEach(function (record) {
    const planId = requireString_(record.planId, 'record.planId');
    const planDate = requireString_(record.planDate, 'record.planDate');
    const status = requireString_(record.status, 'record.status');
    if (status !== 'COMPLETED' && status !== 'NOT_COMPLETED') {
      throw new Error('invalid status: ' + status);
    }
    const updatedAt = Number(record.updatedAt || Date.now());
    const existing = findRow_(SHEET_PERSONAL_PROGRESS, function (row) {
      return row[0] === userKey && row[1] === planId && planDateKey_(row[2]) === planDate;
    });
    // 僅在較新時覆寫，避免離線裝置的舊狀態蓋掉新狀態
    if (existing) {
      if (updatedAt >= (Number(existing.row[4]) || 0)) {
        sheet.getRange(existing.rowNumber, 1, 1, 5).setValues([[userKey, planId, planDate, status, updatedAt]]);
      }
    } else {
      sheet.appendRow([userKey, planId, planDate, status, updatedAt]);
    }
  });
  return { synced: payload.records.length };
}

function myPersonalProgress_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  requireRegistered_(userKey);
  const latestByKey = {};
  rows_(SHEET_PERSONAL_PROGRESS).forEach(function (row) {
    if (row[0] !== userKey) return;
    const planId = String(row[1] == null ? '' : row[1]).trim();
    const planDate = planDateKey_(row[2]);
    const status = String(row[3] == null ? '' : row[3]).trim();
    const updatedAt = Number(row[4]) || 0;
    if (!planId || !planDate || (status !== 'COMPLETED' && status !== 'NOT_COMPLETED')) return;
    const key = planId + '\u0001' + planDate;
    if (!latestByKey[key] || updatedAt >= latestByKey[key].updatedAt) {
      latestByKey[key] = { planId: planId, planDate: planDate, status: status, updatedAt: updatedAt };
    }
  });
  const records = Object.keys(latestByKey).map(function (key) { return latestByKey[key]; });
  return { records: records };
}

/* ---------------- 管理者功能 ----------------
   RegisteredUsers 的 role 欄（G 欄）由試算表擁有者手動標記 'SuperAdmin'。
   管理操作以 userKey 驗證 role，與現行 bearer token 模型一致。 */

function requireAdmin_(userKey) {
  const registered = findRow_(SHEET_REGISTERED_USERS, function (row) { return row[0] === userKey; });
  if (!registered) throw new Error('此身份尚未註冊帳號');
  if (String(registered.row[6] || '') !== 'SuperAdmin') throw new Error('需要管理者權限');
  return registered;
}

function buildAdminGroupStats_(groupRows, memberRows, sharedRows) {
  const now = Date.now();
  const weekAgo = now - 7 * 86400000;
  const membersByGroup = {};
  memberRows.forEach(function (row) {
    const groupId = String(row[0] == null ? '' : row[0]);
    const userKey = String(row[1] == null ? '' : row[1]);
    if (!groupId || !userKey) return;
    if (!membersByGroup[groupId]) membersByGroup[groupId] = [];
    membersByGroup[groupId].push({
      userKey: userKey,
      displayName: String(row[2] == null ? '' : row[2]),
      sharing: row[3] === true,
    });
  });

  const currentSharingMember = {};
  Object.keys(membersByGroup).forEach(function (groupId) {
    membersByGroup[groupId].forEach(function (member) {
      currentSharingMember[groupId + '\u0001' + member.userKey] = member.sharing === true;
    });
  });

  const latestByPlanDate = {};
  sharedRows.forEach(function (row) {
    const groupId = String(row[0] == null ? '' : row[0]);
    const userKey = String(row[1] == null ? '' : row[1]);
    const planId = String(row[3] == null ? '' : row[3]).trim();
    const planDate = planDateKey_(row[4]);
    const status = String(row[5] == null ? '' : row[5]).trim();
    const updatedAt = Number(row[6]) || 0;
    if (!groupId || !userKey || !planId || !planDate) return;
    if (status !== 'COMPLETED' && status !== 'NOT_COMPLETED') return;
    if (currentSharingMember[groupId + '\u0001' + userKey] !== true) return;
    const key = [groupId, userKey, planId, planDate].join('\u0001');
    if (!latestByPlanDate[key] || updatedAt >= latestByPlanDate[key].updatedAt) {
      latestByPlanDate[key] = { groupId: groupId, userKey: userKey, planDate: planDate, status: status, updatedAt: updatedAt };
    }
  });

  const latestByDate = {};
  Object.keys(latestByPlanDate).forEach(function (key) {
    const record = latestByPlanDate[key];
    const dateKey = [record.groupId, record.userKey, record.planDate].join('\u0001');
    if (!latestByDate[dateKey] || record.updatedAt >= latestByDate[dateKey].updatedAt) {
      latestByDate[dateKey] = record;
    }
  });

  const memberStats = {};
  const dailyUsers = {};
  Object.keys(latestByDate).forEach(function (key) {
    const record = latestByDate[key];
    const memberKey = record.groupId + '\u0001' + record.userKey;
    if (!memberStats[memberKey]) {
      memberStats[memberKey] = { totalCompleted: 0, monthlyCompleted: {}, lastActive: 0 };
    }
    const stat = memberStats[memberKey];
    if (record.updatedAt > stat.lastActive) stat.lastActive = record.updatedAt;
    if (record.status !== 'COMPLETED') return;
    stat.totalCompleted += 1;
    const monthKey = record.planDate.substring(0, 7);
    stat.monthlyCompleted[monthKey] = (stat.monthlyCompleted[monthKey] || 0) + 1;
    const dailyKey = record.groupId + '\u0001' + record.planDate;
    if (!dailyUsers[dailyKey]) dailyUsers[dailyKey] = {};
    dailyUsers[dailyKey][record.userKey] = true;
  });

  return groupRows.map(function (groupRow) {
    const groupId = String(groupRow[0] == null ? '' : groupRow[0]);
    const members = membersByGroup[groupId] || [];
    const responseMembers = members.map(function (member) {
      if (!member.sharing) {
        return { displayName: member.displayName, sharing: false };
      }
      const stat = memberStats[groupId + '\u0001' + member.userKey] || { totalCompleted: 0, monthlyCompleted: {}, lastActive: 0 };
      return {
        displayName: member.displayName,
        sharing: true,
        totalCompleted: stat.totalCompleted,
        monthlyCompleted: stat.monthlyCompleted,
        lastActive: stat.lastActive,
      };
    }).sort(function (a, b) { return String(a.displayName).localeCompare(String(b.displayName), 'zh-Hant'); });

    const monthlyCompleted = {};
    let totalCompleted = 0;
    let activeMembers7d = 0;
    let lastActive = 0;
    responseMembers.forEach(function (member) {
      if (!member.sharing) return;
      totalCompleted += member.totalCompleted || 0;
      Object.keys(member.monthlyCompleted || {}).forEach(function (monthKey) {
        monthlyCompleted[monthKey] = (monthlyCompleted[monthKey] || 0) + member.monthlyCompleted[monthKey];
      });
      if ((member.lastActive || 0) >= weekAgo) activeMembers7d += 1;
      if ((member.lastActive || 0) > lastActive) lastActive = member.lastActive;
    });

    const daily = Object.keys(dailyUsers).filter(function (key) {
      return key.indexOf(groupId + '\u0001') === 0;
    }).map(function (key) {
      return { date: key.split('\u0001')[1], count: Object.keys(dailyUsers[key]).length };
    }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).slice(-60);

    return {
      groupId: groupId,
      groupName: String(groupRow[1] == null ? '' : groupRow[1]),
      memberCount: members.length,
      sharingMembers: members.filter(function (member) { return member.sharing; }).length,
      notShared: members.filter(function (member) { return !member.sharing; }).length,
      totalCompleted: totalCompleted,
      monthlyCompleted: monthlyCompleted,
      activeMembers7d: activeMembers7d,
      lastActive: lastActive,
      daily: daily,
      members: responseMembers,
    };
  });
}

// 全員進度總覽：註冊使用者彙總＋小組列表＋近 60 日每日完成數
function adminOverview_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  requireAdmin_(userKey);

  const personalRows = rows_(SHEET_PERSONAL_PROGRESS);
  const memberRows = rows_(SHEET_MEMBERS);
  const groupRows = rows_(SHEET_GROUPS);
  const sharedRows = rows_(SHEET_SHARED_PROGRESS);

  // 彙總 PersonalProgress
  const progressByUser = {};
  personalRows.forEach(function (row) {
    const key = String(row[0]);
    if (!progressByUser[key]) progressByUser[key] = { total: 0, monthly: {}, lastActive: 0, dates: {} };
    if (row[3] !== 'COMPLETED') return;
    const dateKey = planDateKey_(row[2]);
    const updatedAt = Number(row[4]) || 0;
    const agg = progressByUser[key];
    // 同日不重複計（不同 planId 可能重複，以日期去重）
    if (!agg.dates[dateKey]) {
      agg.dates[dateKey] = true;
      agg.total += 1;
      const monthKey = dateKey.substring(0, 7);
      agg.monthly[monthKey] = (agg.monthly[monthKey] || 0) + 1;
    }
    if (updatedAt > agg.lastActive) agg.lastActive = updatedAt;
  });

  // 小組成員對照
  const groupsByKey = {};
  const groupMemberCount = {};
  memberRows.forEach(function (row) {
    const gid = String(row[0]);
    if (!groupsByKey[row[1]]) groupsByKey[row[1]] = [];
    groupsByKey[row[1]].push(gid);
    groupMemberCount[gid] = (groupMemberCount[gid] || 0) + 1;
  });
  const groupNames = {};
  const groups = groupRows.map(function (row) {
    groupNames[row[0]] = String(row[1]);
    return { groupId: String(row[0]), groupName: String(row[1]), memberCount: groupMemberCount[row[0]] || 0 };
  });

  const users = rows_(SHEET_REGISTERED_USERS).map(function (row) {
    const key = String(row[0]);
    const agg = progressByUser[key] || { total: 0, monthly: {}, lastActive: 0 };
    return {
      displayName: String(row[1]),
      loginId: effectiveLoginId_(row),
      registeredAt: Number(row[4]) || 0,
      totalCompleted: agg.total,
      monthlyCompleted: agg.monthly,
      lastActive: agg.lastActive,
      groups: (groupsByKey[key] || []).map(function (gid) { return groupNames[gid] || gid; }),
    };
  });

  // 近 60 天每日全員完成總數
  const dailyCount = {};
  personalRows.forEach(function (row) {
    if (row[3] !== 'COMPLETED') return;
    const dateKey = planDateKey_(row[2]);
    if (!dateKey) return;
    if (!dailyCount[dateKey]) dailyCount[dateKey] = {};
    dailyCount[dateKey][row[0]] = true; // 同一人同日只計一次
  });
  const daily = Object.keys(dailyCount).sort().slice(-60).map(function (d) {
    return { date: d, count: Object.keys(dailyCount[d]).length };
  });

  return { users: users, groups: groups, daily: daily, groupStats: buildAdminGroupStats_(groupRows, memberRows, sharedRows) };
}

// 管理員重設使用者密碼（取代手動改試算表的 SOP）；以 loginId 定位，displayName 僅無歧義時相容
function adminResetPassword_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  requireAdmin_(userKey);
  const newPassword = requireNewPassword_(payload.newPassword);
  let target = null;
  const loginIdInput = typeof payload.loginId === 'string' ? payload.loginId.trim() : '';
  if (loginIdInput) {
    target = findRegisteredByLoginId_(loginIdInput);
    if (!target) throw new Error('找不到此使用者');
  } else {
    const targetName = requireString_(payload.displayName, 'displayName');
    const candidates = findRegisteredByDisplayNameAll_(targetName);
    if (candidates.length === 0) throw new Error('找不到此使用者');
    if (candidates.length > 1) throw new Error('此顯示名稱對應多個帳號，請使用帳號 ID');
    target = candidates[0];
  }
  const salt = Utilities.getUuid();
  const hash = hashPassword_(newPassword, salt);
  const sheet = sheet_(SHEET_REGISTERED_USERS);
  sheet.getRange(target.rowNumber, 3).setValue(hash);
  sheet.getRange(target.rowNumber, 4).setValue(salt);
  sheet.getRange(target.rowNumber, 6).setValue(Date.now());
  return { displayName: target.displayName, loginId: target.loginId || '' };
}

/* SuperAdmin 代建小組：只建 Groups 列，不把管理員加為成員（批量開組不污染管理員進度）。
   小組長/組員之後用邀請碼（= groupId）走一般 joinGroup 流程加入。 */
function adminCreateGroup_(payload) {
  const userKey = requireString_(payload.userKey, 'userKey');
  requireAdmin_(userKey);
  const groupName = requireString_(payload.groupName, 'groupName');
  if (groupName.length > 30) throw new Error('小組名稱最多 30 字');
  const groupId = Utilities.getUuid().replace(/-/g, '').substring(0, 8).toUpperCase();
  sheet_(SHEET_GROUPS).appendRow([groupId, groupName, userKey, Date.now()]);
  return { groupId: groupId, groupName: groupName };
}

/* ---------------- 效能測試資料產生器（手動執行） ----------------
   僅供 Apps Script 編輯器手動執行，不暴露為網路 API。
   執行前會先建立整份試算表副本；保留所有 Groups 與老林(0902207630)的資料，
   其餘成員、帳號、進度與留言會被清除並重建為 2026 年約 50 人的接近真實資料。 */

function seedPerformanceTestData2026() {
  const startedAt = Date.now();
  const targetLoginId = '0902207630';
  const targetDisplayName = '老林';
  const registeredRows = rows_(SHEET_REGISTERED_USERS);
  const existingMemberRows = rows_(SHEET_MEMBERS);
  const groupRows = rows_(SHEET_GROUPS);
  if (groupRows.length === 0) {
    throw new Error('找不到任何 Groups；已停止，未清除資料');
  }

  const preservedUserKeys = {};
  let preserveMatchMode = '';
  registeredRows.forEach(function (row) {
    if (effectiveLoginId_(row) === targetLoginId) {
      preservedUserKeys[String(row[0])] = true;
      preserveMatchMode = 'loginId';
    }
  });
  existingMemberRows.forEach(function (row) {
    if (normalizeLoginId_(row[6]) === targetLoginId) {
      preservedUserKeys[String(row[1])] = true;
      preserveMatchMode = 'loginId';
    }
  });

  // 若帳號尚未補 loginId，只在全表唯一同名時 fallback，避免誤保留同名者資料。
  if (Object.keys(preservedUserKeys).length === 0) {
    registeredRows.forEach(function (row) {
      if (normalizeDisplayName_(row[1]) === targetDisplayName) preservedUserKeys[String(row[0])] = true;
    });
    existingMemberRows.forEach(function (row) {
      if (normalizeDisplayName_(row[2]) === targetDisplayName) preservedUserKeys[String(row[1])] = true;
    });
    preserveMatchMode = 'displayName-fallback';
  }
  const preservedKeys = Object.keys(preservedUserKeys);
  if (preservedKeys.length !== 1) {
    throw new Error('找不到唯一的 ' + targetDisplayName + '(' + targetLoginId + ')，匹配數=' + preservedKeys.length + '；已停止，未清除資料');
  }
  const preservedKey = preservedKeys[0];

  // 先備份整份試算表。備份失敗會直接丟出例外，不會進入清除階段。
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const backupStamp = Utilities.formatDate(new Date(startedAt), 'Asia/Taipei', 'yyyyMMdd-HHmmss');
  const backupFile = DriveApp.getFileById(ss.getId()).makeCopy('bible-speedread-backup-before-seed-' + backupStamp);
  const backupId = backupFile.getId();
  const backupUrl = backupFile.getUrl();

  const preservedMembers = filterRowsByUserKeys_(SHEET_MEMBERS, 1, preservedUserKeys);
  const preservedRegistered = filterRowsByUserKeys_(SHEET_REGISTERED_USERS, 0, preservedUserKeys);
  const preservedShared = filterRowsByUserKeys_(SHEET_SHARED_PROGRESS, 1, preservedUserKeys);
  const preservedMessages = filterRowsByUserKeys_(SHEET_MESSAGES, 2, preservedUserKeys);
  const preservedPersonal = filterRowsByUserKeys_(SHEET_PERSONAL_PROGRESS, 0, preservedUserKeys);

  const generated = buildSeedPerformanceRows2026_(groupRows);
  replaceDataRowsBulk_(SHEET_REGISTERED_USERS, preservedRegistered.concat(generated.registered));
  replaceDataRowsBulk_(SHEET_MEMBERS, preservedMembers.concat(generated.members));
  replaceDataRowsBulk_(SHEET_PERSONAL_PROGRESS, preservedPersonal.concat(generated.personal));
  replaceDataRowsBulk_(SHEET_SHARED_PROGRESS, preservedShared.concat(generated.shared));
  replaceDataRowsBulk_(SHEET_MESSAGES, preservedMessages);

  const summary = {
    backupId: backupId,
    backupUrl: backupUrl,
    preserveMatchMode: preserveMatchMode,
    preservedUserKey: preservedKey,
    preservedCounts: {
      registered: preservedRegistered.length,
      members: preservedMembers.length,
      personalProgress: preservedPersonal.length,
      sharedProgress: preservedShared.length,
      messages: preservedMessages.length,
    },
    generatedCounts: {
      users: generated.users,
      registered: generated.registered.length,
      members: generated.members.length,
      personalProgress: generated.personal.length,
      sharedProgress: generated.shared.length,
      groupsUsed: generated.groupsUsed,
      sharingUsers: generated.sharingUsers,
      notSharingUsers: generated.notSharingUsers,
    },
    probe: generated.probe,
    elapsedMs: Date.now() - startedAt,
  };
  PropertiesService.getScriptProperties().setProperty('seedPerformanceTestData2026LastRun', JSON.stringify(summary));
  console.log('seedPerformanceTestData2026 summary:\n' + JSON.stringify(summary, null, 2));
  return summary;
}

// 測試帳號統一密碼：全部 seed 用戶共用同一組 salt/hash。
// hashPassword_ 迭代 1 萬次 digest，全員各算會是 50×1 萬次呼叫，故只算一次。
var SEED_TEST_PASSWORD = 'test2026';
var SEED_TEST_SALT = 'seed-salt-shared';

function seedPerformanceUserKey_(index) {
  const suffix = ('000000000000' + index.toString(16)).slice(-12);
  return '00000000-0000-4000-8000-' + suffix;
}

function filterRowsByUserKeys_(sheetName, userKeyColumnIndex, userKeys) {
  return rows_(sheetName).filter(function (row) {
    return userKeys[String(row[userKeyColumnIndex])] === true;
  });
}

function padRowToWidth_(row, width) {
  const output = row.slice(0, width);
  while (output.length < width) output.push('');
  return output;
}

// 大批量重建用：新版以一次 deleteRows 清除尾部資料，避免逐列 deleteRow 造成數萬次 API 呼叫。
function replaceDataRowsBulk_(sheetName, newRows) {
  const sheet = sheet_(sheetName);
  const width = sheet.getLastColumn();
  const currentCount = Math.max(sheet.getLastRow() - 1, 0);
  const normalizedRows = newRows.map(function (row) { return padRowToWidth_(row, width); });
  const requiredRows = normalizedRows.length + 1;
  if (sheet.getMaxRows() < requiredRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), requiredRows - sheet.getMaxRows());
  }
  if (normalizedRows.length > 0) {
    sheet.getRange(2, 1, normalizedRows.length, width).setValues(normalizedRows);
  }
  if (currentCount > normalizedRows.length) {
    sheet.deleteRows(normalizedRows.length + 2, currentCount - normalizedRows.length);
  }
}

function seedRandom2026_(seed) {
  let state = seed >>> 0;
  return function () {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSeedPerformanceRows2026_(groupRows) {
  const random = seedRandom2026_(20260101);
  const planId = 'test_annual_2026';
  const year = 2026;
  const userCount = 50;
  const registered = [];
  const members = [];
  const personal = [];
  const shared = [];
  let sharingUsers = 0;
  let notSharingUsers = 0;
  const seedHash = hashPassword_(SEED_TEST_PASSWORD, SEED_TEST_SALT);

  for (let index = 1; index <= userCount; index++) {
    const userKey = seedPerformanceUserKey_(index);
    const displayName = '測試者' + ('000' + index).slice(-3);
    const loginId = 'seed' + ('000' + index).slice(-3);
    const groupId = String(groupRows[(index - 1) % groupRows.length][0]);
    const sharing = index % 9 !== 0; // 約一成關閉分享，供統計驗證未分享口徑
    if (sharing) sharingUsers += 1; else notSharingUsers += 1;
    const joinedAt = Date.UTC(year, 0, 1, 0, 0, 0) + index * 60000;
    const registeredAt = joinedAt;

    registered.push([userKey, displayName, seedHash, SEED_TEST_SALT, registeredAt, registeredAt, '', loginId]);
    members.push([groupId, userKey, displayName, sharing, joinedAt, joinedAt, loginId]);

    // 每人 72%–95% 的日期有回報；已回報中 3%–8% 是 NOT_COMPLETED。
    const completionRate = 0.72 + random() * 0.23;
    const notCompletedRate = 0.03 + random() * 0.05;
    for (let month = 1; month <= 12; month++) {
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      for (let day = 1; day <= daysInMonth; day++) {
        if (random() > completionRate) continue;
        const status = random() < notCompletedRate ? 'NOT_COMPLETED' : 'COMPLETED';
        const monthText = ('0' + month).slice(-2);
        const dayText = ('0' + day).slice(-2);
        const planDate = year + '-' + monthText + '-' + dayText;
        const updatedAt = Date.UTC(year, month - 1, day, 12 + Math.floor(random() * 4), Math.floor(random() * 60), Math.floor(random() * 60)) + index;
        personal.push([userKey, planId, planDate, status, updatedAt]);
        if (sharing) {
          shared.push([groupId, userKey, displayName, planId, planDate, status, updatedAt]);
        }
      }
    }
  }

  return {
    users: userCount,
    registered: registered,
    members: members,
    personal: personal,
    shared: shared,
    groupsUsed: groupRows.length,
    sharingUsers: sharingUsers,
    notSharingUsers: notSharingUsers,
    probe: {
      groupId: String(groupRows[0][0]),
      userKey: seedPerformanceUserKey_(1),
      loginId: 'seed001',
      displayName: '測試者001',
      password: SEED_TEST_PASSWORD,
    },
  };
}

/* ---------------- 測試帳號密碼修復（手動執行） ----------------
   早期 seed 版本寫入 placeholder hash 導致測試帳號無法登入。
   此函式只更新 loginId 為 seedNNN 的 RegisteredUsers 列，不動其他資料；
   若之後重跑 seedPerformanceTestData2026 會自動帶入正確 hash，本函式可省略。 */
function repairSeedTestPasswords2026() {
  const hash = hashPassword_(SEED_TEST_PASSWORD, SEED_TEST_SALT);
  const sheet = sheet_(SHEET_REGISTERED_USERS);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { updated: 0 };
  const values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const targets = [];
  for (let i = 0; i < values.length; i++) {
    if (/^seed\d+$/.test(effectiveLoginId_(values[i]))) targets.push(i + 2);
  }
  const now = Date.now();
  targets.forEach(function (rowNumber) {
    sheet.getRange(rowNumber, 3).setValue(hash);
    sheet.getRange(rowNumber, 4).setValue(SEED_TEST_SALT);
    sheet.getRange(rowNumber, 6).setValue(now);
  });
  const result = { updated: targets.length, password: SEED_TEST_PASSWORD };
  console.log('repairSeedTestPasswords2026: ' + JSON.stringify(result));
  return result;
}

/* ---------------- 測試資料 planId 修復（手動執行） ----------------
   早期 seed 使用 planId 'annual_2026'，但前端 2026 測試計畫 ID 為 'test_annual_2026'，
   導致進度已入雲端卻在進度頁看不到。此函式把 PersonalProgress／SharedProgress
   的 annual_2026 原地改寫為 test_annual_2026，不動其他欄位與資料。 */
function repairSeedPlanId2026() {
  const OLD_ID = 'annual_2026';
  const NEW_ID = 'test_annual_2026';

  function fixSheet_(sheetName, planIdColIndex) {
    const sheet = sheet_(sheetName);
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return 0;
    const width = sheet.getLastColumn();
    const values = sheet.getRange(2, 1, lastRow - 1, width).getValues();
    let changed = 0;
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][planIdColIndex]) === OLD_ID) {
        values[i][planIdColIndex] = NEW_ID;
        changed++;
      }
    }
    if (changed) sheet.getRange(2, 1, values.length, width).setValues(values);
    return changed;
  }

  const result = {
    personalFixed: fixSheet_(SHEET_PERSONAL_PROGRESS, 1),
    sharedFixed: fixSheet_(SHEET_SHARED_PROGRESS, 3),
  };
  console.log('repairSeedPlanId2026: ' + JSON.stringify(result));
  return result;
}