// 版本一致性檢查：app.js 設定頁顯示版本 必須等於 sw.js VERSION
// 用法：node tools/check-version-sync.cjs（不一致時 exit 1）
const fs = require('fs');
const app = fs.readFileSync('app.js', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');
const appVer = (app.match(/Web 版 (v0\.\d+)/) || [])[1];
const swVer = (sw.match(/const VERSION = '(v0\.\d+)'/) || [])[1];
if (!appVer || !swVer) { console.error('FAIL - 找不到版本字串 app=' + appVer + ' sw=' + swVer); process.exit(1); }
if (appVer !== swVer) { console.error('FAIL - 版本不一致：app.js=' + appVer + ' sw.js=' + swVer); process.exit(1); }
console.log('PASS - 版本一致 ' + appVer);
