// 註冊/登入制度測試矩陣（loginId 制度，mock 後端）
// 涵蓋：loginId 驗證、同名雙帳號、claim 不歧義、群組同名隔離、密碼管理
// 對應 AUTH_DESIGN.md §7 驗收標準
const fs = require('fs');
const crypto = require('crypto');

const sheets = {};
function mockSheet(name) {
  if (!sheets[name]) sheets[name] = { rows: [] };
  const data = sheets[name];
  return {
    getLastRow: () => data.rows.length + 1,
    getLastColumn: () => 8,
    getMaxRows: () => 1000,
    appendRow: (row) => data.rows.push(row),
    getRange: (row, col, nrows, ncols) => ({
      getValues: () => data.rows.slice(row - 2, row - 2 + (nrows || 1)).map(r => r.slice()),
      setValue: (v) => { data.rows[row - 2][col - 1] = v; },
      setValues: (vals) => { vals.forEach((r, i) => { data.rows[row - 2 + i] = r; }); },
      setNumberFormat: () => {},
    }),
    deleteRow: (r) => data.rows.splice(r - 2, 1),
  };
}
global.SpreadsheetApp = { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets[n] ? mockSheet(n) : null }) };
global.Utilities = {
  computeDigest: (a, input) => [...crypto.createHash('sha256').update(input, 'utf8').digest()].map(b => b > 127 ? b - 256 : b),
  DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' }, getUuid: () => crypto.randomUUID(),
};
eval(fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'));

function reset() {
  ['Groups', 'Members', 'SharedProgress', 'Messages', 'RegisteredUsers', 'PersonalProgress'].forEach(n => { sheets[n] = { rows: [] }; mockSheet(n); });
  sheets['Groups'].rows.push(['G1', '信實小組', 'owner', 0, 0]);
}
function regRows() { return sheets['RegisteredUsers'].rows; }
function memberRows() { return sheets['Members'].rows; }
let pass = 0, fail = 0;
function check(name, cond, extra) {
  cond ? pass++ : fail++;
  console.log((cond ? 'PASS' : 'FAIL') + ' - ' + name + (extra !== undefined ? ' | ' + extra : ''));
}
function throws(name, fn, msgPart) {
  try { fn(); check(name + '（應拋錯卻成功）', false); }
  catch (e) { check(name, String(e.message).includes(msgPart), e.message); }
}

// ========== 1. loginId 驗證 ==========
check('1a. normalizeLoginId_ 基本正規化', normalizeLoginId_('  Ming.TW ') === 'ming.tw');
check('1b. NFKC 全形轉半形', normalizeLoginId_('ＭＩＮＧ') === 'ming');
check('1c. 中文 loginId 合法', normalizeLoginId_('小明_01') === '小明_01');
check('1d. 長度下限 3', normalizeLoginId_('ab') === '');
check('1e. 長度上限 32', normalizeLoginId_('a'.repeat(33)) === '');
check('1f. 恰好 32 字合法', normalizeLoginId_('a'.repeat(32)) === 'a'.repeat(32));
check('1g. 空白字元拒絕', normalizeLoginId_('a b') === '');
check('1h. 特殊字元拒絕', normalizeLoginId_('a@b') === '');
throws('1i. requireLoginId_ 錯誤訊息', () => requireLoginId_('x'), '帳號 ID');

// ========== 2. 註冊 ==========
reset();
const r1 = registerAccount_({ userKey: 'keyA', loginId: 'Ming.TW', displayName: '小明', password: 'pw1234' });
check('2a. 註冊成功回傳正規化 loginId', r1.loginId === 'ming.tw' && r1.userKey === 'keyA');
check('2b. loginId 寫入 H 欄（第 8 欄）', regRows()[0][7] === 'ming.tw');
throws('2c. loginId 大小寫視為同一個', () => registerAccount_({ userKey: 'keyB', loginId: 'ming.tw', displayName: '另一個小明', password: 'pw5678' }), '帳號 ID');
throws('2d. 同 userKey 不可重複註冊', () => registerAccount_({ userKey: 'keyA', loginId: 'other01', displayName: '別名', password: 'pw1234' }), '已註冊過');
throws('2e. 不合法 loginId 拒絕', () => registerAccount_({ userKey: 'keyC', loginId: 'a@b', displayName: '壞帳號', password: 'pw1234' }), '帳號 ID');
throws('2f. 密碼太短拒絕', () => registerAccount_({ userKey: 'keyD', loginId: 'short1', displayName: '新人', password: 'ab' }), '至少 6');
throws('2g. 顯示名稱超過 20 字拒絕', () => registerAccount_({ userKey: 'keyE', loginId: 'longnm1', displayName: '一二三四五六七八九十一二三四五六七八九十一', password: 'pw1234' }), '1–20');
// 核心驗收：同 displayName 不同 loginId 雙雙成功
const r2 = registerAccount_({ userKey: 'keyB', loginId: 'ming.tw2', displayName: '小明', password: 'pw5678' });
check('2h. 同顯示名稱不同帳號 ID 可註冊', r2.userKey === 'keyB');
check('2i. 兩筆 RegisteredUsers 都存在', regRows().length === 2);
// loginId 缺省時以 displayName 推導（舊客戶端相容）
const r3 = registerAccount_({ userKey: 'keyC', displayName: '阿花子', password: 'pw9999' });
check('2j. 無 loginId 時由 displayName 推導', r3.loginId === '阿花子');
throws('2k. displayName 含空格且無 loginId 拒絕', () => registerAccount_({ userKey: 'keyF', displayName: 'John Smith', password: 'pw1234' }), '帳號 ID');

// ========== 3. 登入 claimIdentity ==========
joinGroup_({ groupId: 'G1', userKey: 'keyA', displayName: '小明', loginId: 'ming.tw' });
const c1 = claimIdentity_({ loginId: 'Ming.TW', password: 'pw1234' });
check('3a. loginId+密碼取回原 userKey', c1.userKey === 'keyA');
check('3b. 回傳 loginId 與 displayName', c1.loginId === 'ming.tw' && c1.displayName === '小明');
check('3c. 回傳小組成員資格', c1.memberships.length === 1 && c1.memberships[0].groupId === 'G1');
throws('3d. 錯密碼拒絕', () => claimIdentity_({ loginId: 'ming.tw', password: 'wrong' }), '密碼錯誤');
throws('3e. 未註冊 loginId 拒絕', () => claimIdentity_({ loginId: 'nobody1', password: 'pw1234' }), '尚未註冊');
// 同名雙帳號各自登入互不干擾
const c2 = claimIdentity_({ loginId: 'ming.tw2', password: 'pw5678' });
check('3f. 同名第二帳號取回不同 userKey', c2.userKey === 'keyB' && c2.userKey !== c1.userKey);
throws('3g. 第二帳號錯用第一帳號密碼拒絕', () => claimIdentity_({ loginId: 'ming.tw2', password: 'pw1234' }), '密碼錯誤');
// displayName fallback：多個同名 → 歧義錯誤
throws('3h. displayName 對多帳號歧義拒絕', () => claimIdentity_({ displayName: '小明', password: 'pw1234' }), '多個帳號');
const c3 = claimIdentity_({ displayName: '阿花子', password: 'pw9999' });
check('3i. displayName 單一匹配仍可登入（過渡期）', c3.userKey === 'keyC');

// ========== 4. 密碼管理 ==========
// setPassword：非成員非註冊拒絕
throws('4a. 陌生 key 不可設密碼', () => setPassword_({ userKey: 'stranger', displayName: '路人', password: 'pw1234' }), '請先加入小組');
// keyB 已註冊 → 改密碼需舊密碼
throws('4b. 改密碼未驗舊密碼拒絕', () => setPassword_({ userKey: 'keyB', displayName: '小明', password: 'newpass1' }), '目前密碼');
setPassword_({ userKey: 'keyB', displayName: '小美', password: 'newpass1', oldPassword: 'pw5678' });
check('4c. 改密碼＋改顯示名稱成功', claimIdentity_({ loginId: 'ming.tw2', password: 'newpass1' }).displayName === '小美');
// loginId 不可修改
throws('4d. loginId 不可修改', () => setPassword_({ userKey: 'keyB', displayName: '小美', password: 'newpass2', oldPassword: 'newpass1', loginId: 'changed1' }), '不可修改');
check('4e. loginId 維持不變', claimIdentity_({ loginId: 'ming.tw2', password: 'newpass1' }).loginId === 'ming.tw2');
// setPassword 為無 loginId 舊列補登
reset();
joinGroup_({ groupId: 'G1', userKey: 'keyM', displayName: '老王' });
setPassword_({ userKey: 'keyM', displayName: '老王', password: 'pw1234', loginId: 'laowang' });
check('4f. setPassword 可補登 loginId', regRows()[0][7] === 'laowang');
throws('4g. 補登撞名 loginId 拒絕', () => setPassword_({ userKey: 'keyM', displayName: '老王', password: 'pw9999', oldPassword: 'pw1234', loginId: 'laowang2' }), '不可修改');
// adminResetPassword 以 loginId 定位
const adminKey = 'adminKey';
registerAccount_({ userKey: adminKey, loginId: 'admin001', displayName: '區長', password: 'admin123' });
sheets['RegisteredUsers'].rows.find(r => r[0] === adminKey)[6] = 'SuperAdmin';
adminResetPassword_({ userKey: adminKey, loginId: 'laowang', newPassword: 'reset99' });
check('4h. admin 以 loginId 重設密碼', claimIdentity_({ loginId: 'laowang', password: 'reset99' }).userKey === 'keyM');
throws('4i. 重設後舊密碼失效', () => claimIdentity_({ loginId: 'laowang', password: 'pw1234' }), '密碼錯誤');

// ========== 5. 同名衝突（群組層） ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'ming.a', displayName: '小明', password: 'pw1111' });
registerAccount_({ userKey: 'keyB', loginId: 'ming.b', displayName: '小明', password: 'pw2222' });
// 兩人各自 claim 後帶 loginId 加入同組
const ca = claimIdentity_({ loginId: 'ming.a', password: 'pw1111' });
const cb = claimIdentity_({ loginId: 'ming.b', password: 'pw2222' });
const j1 = joinGroup_({ groupId: 'G1', userKey: ca.userKey, displayName: '小明', loginId: 'ming.a' });
const j2 = joinGroup_({ groupId: 'G1', userKey: cb.userKey, displayName: '小明', loginId: 'ming.b' });
check('5a. 同名雙帳號加入同組不衝突', !j1.requirePassword && !j2.requirePassword && memberRows().length === 2);
check('5b. 成員列各自帶 loginId', memberRows()[0][6] === 'ming.a' && memberRows()[1][6] === 'ming.b');
// 進度隔離
syncProgress_({ groupId: 'G1', userKey: 'keyA', displayName: '小明', records: [{ planId: 'p', planDate: '2027-01-01', status: 'COMPLETED', updatedAt: 1 }] });
syncProgress_({ groupId: 'G1', userKey: 'keyB', displayName: '小明', records: [{ planId: 'p', planDate: '2027-01-01', status: 'NOT_COMPLETED', updatedAt: 2 }] });
const gp = groupProgress_({ groupId: 'G1', userKey: 'keyA', planId: 'p' });
check('5c. groupProgress 回傳 loginId 供消歧義', gp.members.every(m => m.loginId === 'ming.a' || m.loginId === 'ming.b'));
const mineA = myProgress_({ groupId: 'G1', userKey: 'keyA' });
const mineB = myProgress_({ groupId: 'G1', userKey: 'keyB' });
check('5d. 同名進度各自獨立', mineA.records.length === 1 && mineA.records[0].status === 'COMPLETED' && mineB.records[0].status === 'NOT_COMPLETED');
// 未經 claim 的陌生 key 帶別人 loginId 加入 → requirePassword
const j3 = joinGroup_({ groupId: 'G1', userKey: 'keyStranger', displayName: '小明', loginId: 'ming.a' });
check('5e. 冒用 loginId 被要求密碼', j3.requirePassword === true);
// guest（無 loginId）同名加入不受閘門影響
const j4 = joinGroup_({ groupId: 'G1', userKey: 'keyGuest', displayName: '小明' });
check('5f. guest 同名加入不觸發 requirePassword', !j4.requirePassword);
check('5g. guest 成員列無 loginId', memberRows().find(m => m[1] === 'keyGuest')[6] === '');
// displayName fallback 閘門：多個同名帳號時略過（無歧義才擋）
const j5 = joinGroup_({ groupId: 'G1', userKey: 'keyGuest2', displayName: '小明' });
check('5h. 多同名帳號時 displayName 閘門略過', !j5.requirePassword);

// ========== 6. 過渡期：舊資料無 loginId H 欄 ==========
reset();
// 模擬遷移前舊列：只有 7 欄，無 loginId（displayName 需 ≥3 字才推導得出合法 loginId）
sheets['RegisteredUsers'].rows.push(['keyOld', '陳老師', '', 'oldsalt', 1, 1, '']);
const legacyHash = crypto.createHash('sha256').update('oldsalt::pw1234', 'utf8').digest('hex');
sheets['RegisteredUsers'].rows[0][2] = legacyHash;
const cold = claimIdentity_({ displayName: '陳老師', password: 'pw1234' });
check('6a. 無 loginId 舊列以 displayName 可登入', cold.userKey === 'keyOld' && cold.loginId === '陳老師', JSON.stringify(cold));
check('6b. 舊列 v1 hash 登入後升級 v2', sheets['RegisteredUsers'].rows[0][2].startsWith('v2$'));

// ========== 7. 一次性自動遷移 migrateLoginIdsOnce_ ==========
const propStore = {};
global.PropertiesService = { getScriptProperties: () => ({
  getProperty: (k) => propStore[k] === undefined ? null : propStore[k],
  setProperty: (k, v) => { propStore[k] = String(v); },
}) };
reset();
// 舊制資料：RegisteredUsers 7 欄無 loginId；Members 6 欄無 loginId
sheets['RegisteredUsers'].rows.push(['keyU1', '陳老師', 'h', 's', 1, 1, '']);
sheets['RegisteredUsers'].rows.push(['keyU2', 'ming', 'h', 's', 1, 1, '']);
sheets['RegisteredUsers'].rows.push(['keyU3', 'ＭＩＮＧ', 'h', 's', 1, 1, '']); // NFKC 後與 ming 撞名
sheets['RegisteredUsers'].rows.push(['keyU4', 'ab', 'h', 's', 1, 1, '']); // 推導不合法（<3 字）
sheets['Members'].rows.push(['G1', 'keyU1', '陳老師', false, 1, 1]);
sheets['Members'].rows.push(['G1', 'keyGuestX', '路人', false, 1, 1]); // 未註冊，無法回填
migrateLoginIdsOnce_();
const migRows = sheets['RegisteredUsers'].rows;
check('7a. 遷移回填 loginId', migRows[0][7] === '陳老師' && migRows[1][7] === 'ming');
check('7b. 撞名列保留空白（先入者贏）', !migRows[2][7], JSON.stringify(migRows[2]));
check('7c. 推導不合法保留空白', !migRows[3][7]);
const migMembers = sheets['Members'].rows;
check('7d. Members 依 userKey 回填', migMembers[0][6] === '陳老師', JSON.stringify(migMembers[0]));
check('7e. 未註冊成員不回填', migMembers[1][6] === undefined || migMembers[1][6] === '');
// 旗標防重入：手改資料後再跑不得覆寫
migRows[0][7] = 'manual.fix';
migrateLoginIdsOnce_();
check('7f. 第二次執行為 no-op（旗標生效）', sheets['RegisteredUsers'].rows[0][7] === 'manual.fix');
check('7g. 遷移旗標已寫入', !!propStore['loginIdMigrationV1Done']);

// ========== 8. adminCreateGroup ==========
reset();
registerAccount_({ userKey: 'admK', loginId: 'admin002', displayName: '管區', password: 'admin123' });
throws('8a. 非管理者代建小組拒絕', () => adminCreateGroup_({ userKey: 'admK', groupName: '測試組' }), '需要管理者權限');
sheets['RegisteredUsers'].rows.find(r => r[0] === 'admK')[6] = 'SuperAdmin';
const cg = adminCreateGroup_({ userKey: 'admK', groupName: '恩典小組' });
check('8b. 管理者建組回傳 8 碼邀請碼', /^[0-9A-F]{8}$/.test(cg.groupId) && cg.groupName === '恩典小組', cg.groupId);
const gRows = sheets['Groups'].rows;
check('8c. Groups 新增一列', gRows.some(r => r[0] === cg.groupId && r[1] === '恩典小組'));
check('8d. 管理員不成為成員', !sheets['Members'].rows.some(r => r[0] === cg.groupId));
throws('8e. 空白名稱拒絕', () => adminCreateGroup_({ userKey: 'admK', groupName: '  ' }), 'groupName');
throws('8f. 超過 30 字拒絕', () => adminCreateGroup_({ userKey: 'admK', groupName: '長'.repeat(31) }), '30');
// 建出的空小組可被一般流程加入
joinGroup_({ groupId: cg.groupId, userKey: 'm1', displayName: '組員甲' });
check('8g. 空小組可用邀請碼加入', sheets['Members'].rows.some(r => r[0] === cg.groupId && r[1] === 'm1'));

// ========== 9. 留言編輯／刪除 ==========
reset();
joinGroup_({ groupId: 'G1', userKey: 'u1', displayName: '甲' });
joinGroup_({ groupId: 'G1', userKey: 'u2', displayName: '乙' });
postMessage_({ groupId: 'G1', userKey: 'u1', displayName: '甲', body: '**原文**' });
postMessage_({ groupId: 'G1', userKey: 'u2', displayName: '乙', body: '別人的' });
const msgId1 = listMessages_({ groupId: 'G1', userKey: 'u1' }).messages.find(m => m.displayName === '甲').messageId;
const msgId2 = listMessages_({ groupId: 'G1', userKey: 'u1' }).messages.find(m => m.displayName === '乙').messageId;
check('9a. listMessages 回傳 messageId/updatedAt/mine', msgId1 && msgId2 && typeof listMessages_({ groupId: 'G1', userKey: 'u1' }).messages[0].updatedAt === 'number');
const edited = editMessage_({ groupId: 'G1', userKey: 'u1', messageId: msgId1, body: '*新* 文' });
check('9b. 本人可編輯且保留 Markdown 原文', edited.message.body === '*新* 文' && listMessages_({ groupId: 'G1', userKey: 'u1' }).messages.find(m => m.messageId === msgId1).body === '*新* 文');
const beforeEdit = listMessages_({ groupId: 'G1', userKey: 'u1' }).messages.find(m => m.messageId === msgId1);
check('9c. listMessages 回傳 createdAt/updatedAt 數值', typeof beforeEdit.createdAt === 'number' && typeof beforeEdit.updatedAt === 'number');
const createdBefore = beforeEdit.createdAt;
editMessage_({ groupId: 'G1', userKey: 'u1', messageId: msgId1, body: '*再改*' });
const afterEdit = listMessages_({ groupId: 'G1', userKey: 'u1' }).messages.find(m => m.messageId === msgId1);
check('9c2. createdAt 保留原發表時間且 updatedAt 更新', afterEdit.createdAt === createdBefore && afterEdit.updatedAt > afterEdit.createdAt, afterEdit.createdAt + '/' + afterEdit.updatedAt);
throws('9d. 他人不可編輯', () => editMessage_({ groupId: 'G1', userKey: 'u1', messageId: msgId2, body: 'x' }), '無權限');
throws('9e. 空白內容拒絕', () => editMessage_({ groupId: 'G1', userKey: 'u1', messageId: msgId1, body: '  ' }), 'message');
deleteMessage_({ groupId: 'G1', userKey: 'u1', messageId: msgId1 });
check('9f. 本人可刪除', !sheets['Messages'].rows.some(r => r[1] === msgId1));
throws('9g. 他人不可刪除', () => deleteMessage_({ groupId: 'G1', userKey: 'u1', messageId: msgId2 }), '無權限');
throws('9h. 刪除後再編輯失敗', () => editMessage_({ groupId: 'G1', userKey: 'u1', messageId: msgId1, body: 'x' }), '無權限');

console.log('\n=== ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
