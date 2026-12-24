// 帳號系統測試矩陣（mock 後端）
// 涵蓋：註冊、登入 claim、個人雲端備份、多人隔離、新裝置還原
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
eval(fs.readFileSync('D:/Try/1221/bible-reading-plan/tools/apps-script/Code.gs', 'utf8'));

function reset() {
  ['Groups', 'Members', 'SharedProgress', 'Messages', 'RegisteredUsers', 'PersonalProgress'].forEach(n => { sheets[n] = { rows: [] }; mockSheet(n); });
  sheets['Groups'].rows.push(['G1', '信實小組', 'owner', 0, 0]);
}
function personal(key) { return sheets['PersonalProgress'].rows.filter(r => r[0] === key); }
function syncP(key, recs) {
  return syncPersonalProgress_({ userKey: key, records: recs.map((r, i) => ({ planId: 'p', planDate: r[0], status: r[1], updatedAt: r[2] })) });
}
let pass = 0, fail = 0;
function check(name, cond, extra) {
  cond ? pass++ : fail++;
  console.log((cond ? 'PASS' : 'FAIL') + ' - ' + name + (extra !== undefined ? ' | ' + extra : ''));
}
function throws(name, fn, msgPart) {
  try { fn(); check(name + '（應拋錯卻成功）', false); }
  catch (e) { check(name, String(e.message).includes(msgPart), e.message); }
}

// ========== 1. 註冊 ==========
reset();
const reg = registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
check('1a. 註冊成功回傳 userKey', reg.userKey === 'keyA');
throws('1b. 同 loginId 不可重複註冊', () => registerAccount_({ userKey: 'keyX', loginId: 'laolin', displayName: '老林', password: 'otherpw' }), '帳號 ID');
// loginId 制度：同 displayName 不同 loginId 可各自註冊
const regSame = registerAccount_({ userKey: 'keyX', loginId: 'lin2', displayName: '老林', password: 'otherpw' });
check('1b2. 同顯示名稱不同帳號 ID 可註冊', regSame.userKey === 'keyX' && regSame.loginId === 'lin2');
throws('1c. 同 key 不可重複註冊', () => registerAccount_({ userKey: 'keyA', loginId: 'bianming', displayName: '別名', password: 'pw1234' }), '已註冊過');
throws('1d. 密碼太短拒絕', () => registerAccount_({ userKey: 'keyY', displayName: '新人', password: 'ab' }), '至少 6');

// ========== 2. 登入 claim 回傳成員資格 ==========
reset(); // 清除 1b2 的同名測試帳號，恢復單一「老林」
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
joinGroup_({ groupId: 'G1', userKey: 'keyA', displayName: '老林' });
const claim = claimIdentity_({ displayName: '老林', password: 'pw1234' });
check('2a. claim 回傳原始 userKey', claim.userKey === 'keyA');
check('2b. claim 回傳小組成員資格', Array.isArray(claim.memberships) && claim.memberships.length === 1 && claim.memberships[0].groupId === 'G1' && claim.memberships[0].groupName === '信實小組', JSON.stringify(claim.memberships));
throws('2c. 錯密碼拒絕', () => claimIdentity_({ displayName: '老林', password: 'wrong' }), '密碼錯誤');

// ========== 3. 個人雲端備份 ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
registerAccount_({ userKey: 'keyB', loginId: 'xiaomei', displayName: '小美', password: 'pw5678' });
syncP('keyA', [['2027-01-01', 'COMPLETED', 100], ['2027-01-02', 'COMPLETED', 200]]);
syncP('keyB', [['2027-01-01', 'NOT_COMPLETED', 150]]);
check('3a. keyA 個人記錄 2 筆', personal('keyA').length === 2);
check('3b. keyB 個人記錄 1 筆（多人隔離）', personal('keyB').length === 1);
const mineA = myPersonalProgress_({ userKey: 'keyA' });
check('3c. 拉取僅含自己的記錄', mineA.records.length === 2 && mineA.records.every(r => r.status === 'COMPLETED'));
const mineB = myPersonalProgress_({ userKey: 'keyB' });
check('3d. keyB 狀態不受 keyA 影響', mineB.records.length === 1 && mineB.records[0].status === 'NOT_COMPLETED');

// upsert：同日較新覆寫、較舊不覆寫
syncP('keyA', [['2027-01-01', 'NOT_COMPLETED', 300]]);
check('3e. 較新狀態覆寫', myPersonalProgress_({ userKey: 'keyA' }).records.find(r => r.planDate === '2027-01-01').status === 'NOT_COMPLETED');
syncP('keyA', [['2027-01-01', 'COMPLETED', 50]]);
check('3f. 較舊狀態不覆寫（離線保護）', myPersonalProgress_({ userKey: 'keyA' }).records.find(r => r.planDate === '2027-01-01').status === 'NOT_COMPLETED');
check('3g. upsert 不產生重複列', personal('keyA').filter(r => r[2] === '2027-01-01').length === 1);

// ========== 4. 未註冊不能使用個人同步 ==========
throws('4a. 未註冊 syncPersonal 拒絕', () => syncP('stranger', [['2027-01-01', 'COMPLETED', 1]]), '尚未註冊');
throws('4b. 未註冊 myPersonal 拒絕', () => myPersonalProgress_({ userKey: 'stranger' }), '尚未註冊');

// ========== 5. 新裝置還原全流程 ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
syncP('keyA', [['2027-01-01', 'COMPLETED', 100], ['2027-01-02', 'COMPLETED', 200], ['2027-01-03', 'NOT_COMPLETED', 300]]);
// 新裝置：claim → 拉取
const c2 = claimIdentity_({ displayName: '老林', password: 'pw1234' });
const restored = myPersonalProgress_({ userKey: c2.userKey });
check('5a. 新裝置完整還原 3 筆', restored.records.length === 3, restored.records.length);
check('5b. 狀態保真', restored.records.find(r => r.planDate === '2027-01-03').status === 'NOT_COMPLETED');

// ========== 6. 改密碼：註冊使用者無需小組成員 ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
setPassword_({ userKey: 'keyA', displayName: '老林', password: 'newpass99', oldPassword: 'pw1234' });
const c3 = claimIdentity_({ displayName: '老林', password: 'newpass99' });
check('6a. 非成員也可改密碼並生效', c3.userKey === 'keyA');
throws('6b. 舊密碼失效', () => claimIdentity_({ displayName: '老林', password: 'pw1234' }), '密碼錯誤');
throws('6c. 完全陌生 key 仍不可設密碼', () => setPassword_({ userKey: 'stranger', displayName: '路人', password: 'pw1234' }), '請先加入小組');

// ========== 7. claim 無小組時 memberships 為空 ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
const c4 = claimIdentity_({ displayName: '老林', password: 'pw1234' });
check('7a. 無小組 memberships 空陣列', Array.isArray(c4.memberships) && c4.memberships.length === 0);

// ========== 8. 資安強化：改密碼須驗舊密碼 ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
throws('8a. 改密碼未提供舊密碼拒絕', () => setPassword_({ userKey: 'keyA', displayName: '老林', password: 'brandnew1' }), '目前密碼');
throws('8b. 舊密碼錯誤拒絕', () => setPassword_({ userKey: 'keyA', displayName: '老林', password: 'brandnew1', oldPassword: 'wrong' }), '目前密碼');
setPassword_({ userKey: 'keyA', displayName: '老林', password: 'brandnew1', oldPassword: 'pw1234' });
check('8c. 舊密碼正確可改', claimIdentity_({ displayName: '老林', password: 'brandnew1' }).userKey === 'keyA');

// ========== 9. 資安強化：hash 版本化與透明升級 ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
const ruRow = sheets['RegisteredUsers'].rows.find(r => r[0] === 'keyA');
check('9a. 新註冊為 v2 迭代格式', ruRow[2].startsWith('v2$'), ruRow[2].slice(0, 14));
// 模擬遷移前的舊版單輪 hash（sha256(salt::password)）
const legacyHash = crypto.createHash('sha256').update('legacySalt::pw1234', 'utf8').digest('hex');
ruRow[2] = legacyHash; ruRow[3] = 'legacySalt';
check('9b. 舊格式 hash 仍可登入', claimIdentity_({ displayName: '老林', password: 'pw1234' }).userKey === 'keyA');
check('9c. 登入後透明升級為 v2', ruRow[2].startsWith('v2$'), ruRow[2].slice(0, 14));
check('9d. 升級後仍可登入', claimIdentity_({ displayName: '老林', password: 'pw1234' }).userKey === 'keyA');
throws('9e. 升級後錯密碼仍拒絕', () => claimIdentity_({ displayName: '老林', password: 'wrong99' }), '密碼錯誤');

// ========== 10. 資安強化：records 上限 500 ==========
reset();
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
joinGroup_({ groupId: 'G1', userKey: 'keyA', displayName: '老林' });
const bigRecs = [];
for (let i = 0; i < 501; i++) bigRecs.push({ planId: 'p', planDate: '2027-01-01', status: 'COMPLETED', updatedAt: i });
throws('10a. syncProgress 501 筆拒絕', () => syncProgress_({ groupId: 'G1', userKey: 'keyA', displayName: '老林', records: bigRecs }), 'too many');
throws('10b. syncPersonalProgress 501 筆拒絕', () => syncPersonalProgress_({ userKey: 'keyA', records: bigRecs }), 'too many');
check('10c. 500 筆可接受', syncPersonalProgress_({ userKey: 'keyA', records: bigRecs.slice(0, 500) }).synced === 500);

// ========== 11. 資安強化：新密碼最小長度 6（驗證登入不受限） ==========
throws('11a. 註冊 5 字密碼拒絕', () => registerAccount_({ userKey: 'keyZ', displayName: '新人', password: 'abcde' }), '至少 6');
throws('11b. 改密碼 5 字拒絕', () => setPassword_({ userKey: 'keyA', displayName: '老林', password: 'abcde', oldPassword: 'pw1234' }), '至少 6');

// ========== 12. 管理者功能 ==========
reset();
registerAccount_({ userKey: 'adminKey', loginId: 'quzhang', displayName: '區長', password: 'admin123' });
registerAccount_({ userKey: 'keyA', loginId: 'laolin', displayName: '老林', password: 'pw1234' });
registerAccount_({ userKey: 'keyB', loginId: 'xiaomei', displayName: '小美', password: 'pw5678' });
syncP('keyA', [['2027-01-01', 'COMPLETED', 100], ['2027-01-02', 'COMPLETED', 200], ['2027-02-05', 'COMPLETED', 300]]);
syncP('keyB', [['2027-01-01', 'COMPLETED', 150], ['2027-01-02', 'NOT_COMPLETED', 160]]);
throws('12a. 非管理員被拒', () => adminOverview_({ userKey: 'keyA' }), '管理者權限');
throws('12b. 未註冊被拒', () => adminOverview_({ userKey: 'stranger' }), '尚未註冊');
// 標記 SuperAdmin（模擬試算表擁有者手動設定 G 欄）
const adminRow = sheets['RegisteredUsers'].rows.find(r => r[0] === 'adminKey');
adminRow[6] = 'SuperAdmin';
const ov = adminOverview_({ userKey: 'adminKey' });
check('12c. 管理員取得總覽', ov.users.length === 3, ov.users.length);
const lin = ov.users.find(u => u.displayName === '老林');
check('12d. 老林完成 3 天', lin.totalCompleted === 3, lin.totalCompleted);
check('12e. 月度彙總', lin.monthlyCompleted['2027-01'] === 2 && lin.monthlyCompleted['2027-02'] === 1);
check('12f. lastActive 正確', lin.lastActive === 300);
const mei = ov.users.find(u => u.displayName === '小美');
check('12g. 小美僅 COMPLETED 計入（NOT_COMPLETED 不計）', mei.totalCompleted === 1, mei.totalCompleted);
check('12h. 每日活動統計存在', Array.isArray(ov.daily) && ov.daily.length > 0);
check('12i. claim 回傳 role', claimIdentity_({ displayName: '區長', password: 'admin123' }).role === 'SuperAdmin');
check('12j. 非管理員 role 空', (claimIdentity_({ displayName: '老林', password: 'pw1234' }).role || '') === '');

// 12k. 小組總覽
joinGroup_({ groupId: 'G1', userKey: 'keyA', displayName: '老林' });
const ov2 = adminOverview_({ userKey: 'adminKey' });
check('12k. 小組成員數統計', ov2.groups.find(g => g.groupId === 'G1').memberCount === 1);
check('12l. 使用者小組名稱對照', ov2.users.find(u => u.displayName === '老林').groups.includes('信實小組'));

// 13. 管理員重設密碼
throws('13a. 非管理員重設被拒', () => adminResetPassword_({ userKey: 'keyA', displayName: '小美', newPassword: 'reset99' }), '管理者權限');
adminResetPassword_({ userKey: 'adminKey', displayName: '小美', newPassword: 'reset99' });
check('13b. 重設後新密碼可登入', claimIdentity_({ displayName: '小美', password: 'reset99' }).userKey === 'keyB');
throws('13c. 重設後舊密碼失效', () => claimIdentity_({ displayName: '小美', password: 'pw5678' }), '密碼錯誤');
throws('13d. 重設不存在使用者', () => adminResetPassword_({ userKey: 'adminKey', displayName: '不存在', newPassword: 'reset99' }), '找不到');

console.log('\n=== ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
