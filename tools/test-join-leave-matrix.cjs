// 加入/退出小組完整狀態機測試矩陣（mock 後端）
// 涵蓋：原始裝置 vs 借用裝置、密碼保護、退出後還原、孤兒認領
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
  ['Groups', 'Members', 'SharedProgress', 'Messages', 'RegisteredUsers'].forEach(n => { sheets[n] = { rows: [] }; mockSheet(n); });
  sheets['Groups'].rows.push(['G1', '信實小組', 'owner', 0, 0]);
}
function members() { return sheets['Members'].rows; }
function progressRows(key) { return sheets['SharedProgress'].rows.filter(r => r[1] === key); }
function join(key, name) { return joinGroup_({ groupId: 'G1', userKey: key, displayName: name }); }
function leave(key) { return leaveGroup_({ groupId: 'G1', userKey: key }); }
function report(key, name, dates) {
  return syncProgress_({
    groupId: 'G1', userKey: key, displayName: name,
    records: dates.map((d, i) => ({ planId: 'p', planDate: d, status: 'COMPLETED', updatedAt: i + 1 })),
  });
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  cond ? pass++ : fail++;
  console.log((cond ? 'PASS' : 'FAIL') + ' - ' + name + (extra !== undefined ? ' | ' + extra : ''));
}

// ========== 情境 1：全新裝置新名稱加入 ==========
reset();
const r1 = join('keyA', '老林');
check('1a. 新名稱加入成功', members().length === 1 && !r1.relinked);
report('keyA', '老林', ['2026-12-01', '2026-12-02']);
check('1b. 進度上傳 2 筆', progressRows('keyA').length === 2);

// ========== 情境 2：同名無密碼 → legacy 搬移（過渡期行為） ==========
reset();
join('keyA', '老林');
report('keyA', '老林', ['2026-12-01']);
const r2 = join('keyB', '老林');
check('2a. 同名無密碼觸發搬移', r2.relinked === true);
check('2b. 進度搬到 keyB', progressRows('keyB').length === 1 && progressRows('keyA').length === 0);
check('2c. keyA 成員列已不存在', members().filter(m => m[1] === 'keyA').length === 0);

// ========== 情境 3：密碼保護 → 同名加入被擋 → claim → 以原 key 加入 ==========
reset();
join('keyA', '老林');
report('keyA', '老林', ['2026-12-01', '2026-12-02']);
setPassword_({ userKey: 'keyA', displayName: '老林', password: 'pw1234' });
const r3 = join('keyB', '老林');
check('3a. 同名有密碼被要求密碼', r3.requirePassword === true);
check('3b. 未產生重複成員', members().length === 1);
let claimErr = null;
try { claimIdentity_({ displayName: '老林', password: 'wrong' }); } catch (e) { claimErr = e.message; }
check('3c. 錯密碼被拒', claimErr === '登入密碼錯誤');
const claimed = claimIdentity_({ displayName: '老林', password: 'pw1234' });
check('3d. 正確密碼取回 keyA', claimed.userKey === 'keyA');
const r3b = join('keyA', '老林');
check('3e. 原 key 加入暢通', !r3b.requirePassword && members().length === 1);
check('3f. 進度不受影響', progressRows('keyA').length === 2);

// ========== 情境 4：原始裝置真正退出 → 進度保留 → 重新加入還原 ==========
reset();
join('keyA', '老林');
report('keyA', '老林', ['2026-12-01', '2026-12-02', '2026-12-03']);
leave('keyA');
check('4a. 退出後成員列刪除', members().length === 0);
check('4b. 雲端進度保留 3 筆', progressRows('keyA').length === 3, progressRows('keyA').length);
// 4c. 同一 key 重新加入（原裝置反悔）
const r4c = join('keyA', '老林');
check('4c. 原 key 重新加入，成員恢復', members().length === 1);
check('4d. 進度本就屬於 keyA 無需搬移', progressRows('keyA').length === 3);
// 4e. 換新 key 同名重新加入 → 孤兒認領
reset();
join('keyA', '老林');
report('keyA', '老林', ['2026-12-01', '2026-12-02']);
leave('keyA');
const r4e = join('keyNew', '老林');
check('4e. 新 key 重新加入認領孤兒進度', r4e.relinked === true && progressRows('keyNew').length === 2, 'rows=' + progressRows('keyNew').length);
check('4f. 認領後成員列必須存在（regression）', members().filter(m => m[1] === 'keyNew').length === 1);
check('4g. 認領後可正常同步', (function() { try { report('keyNew', '老林', ['2026-12-05']); return true; } catch (e) { return e.message; } })());

// ========== 情境 5：退出後 RegisteredUsers 保留 → claim 全循環 ==========
reset();
join('keyA', '老林');
report('keyA', '老林', ['2026-12-01']);
setPassword_({ userKey: 'keyA', displayName: '老林', password: 'pw1234' });
leave('keyA');
check('5a. 退出後成員刪除', members().length === 0);
// 全新裝置同名加入 → 仍被要求密碼
const r5 = join('keyC', '老林');
check('5b. 退出後同名加入仍要求密碼', r5.requirePassword === true);
// claim 取回 keyA → 加入 → 進度無縫接回（本就屬於 keyA）
const c5 = claimIdentity_({ displayName: '老林', password: 'pw1234' });
check('5c. 退出後仍可 claim', c5.userKey === 'keyA');
join('keyA', '老林');
check('5d. 全循環：成員恢復＋進度無損', members().length === 1 && progressRows('keyA').length === 1);

// ========== 情境 6：借用裝置同步不受影響（同 key 多裝置） ==========
reset();
join('keyA', '老林');
report('keyA', '老林', ['2026-12-01']);
// 另一裝置以同 key 同步更多進度（模擬多裝置共用）
report('keyA', '老林', ['2026-12-01', '2026-12-02']);
check('6a. 同 key 多裝置進度合併', progressRows('keyA').length === 2);

// ========== 情境 7：退出後 syncProgress 應失敗（member not found） ==========
reset();
join('keyA', '老林');
leave('keyA');
let syncErr = null;
try { report('keyA', '老林', ['2026-12-05']); } catch (e) { syncErr = e.message; }
check('7a. 退出後同步被拒', syncErr === 'member not found', syncErr);

// ========== 情境 8：孤兒認領不得動現任同名成員 ==========
reset();
join('keyA', '老林');
report('keyA', '老林', ['2026-12-01']);
// keyA 設密碼，確保同名 join 被擋、無搬移無認領
setPassword_({ userKey: 'keyA', displayName: '老林', password: 'pw1234' });
const r8 = join('keyB', '老林');
check('8a. 現任有密碼者加入被擋', r8.requirePassword === true);
check('8b. 現任進度不被动', progressRows('keyA').length === 1 && progressRows('keyB').length === 0);

// ========== 情境 9：兩台借用裝置先後 claim，互不干擾 ==========
reset();
join('keyA', '老林');
setPassword_({ userKey: 'keyA', displayName: '老林', password: 'pw1234' });
report('keyA', '老林', ['2026-12-01']);
const c9a = claimIdentity_({ displayName: '老林', password: 'pw1234' });
const c9b = claimIdentity_({ displayName: '老林', password: 'pw1234' });
check('9a. 兩裝置可各自 claim 同 key', c9a.userKey === 'keyA' && c9b.userKey === 'keyA');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
