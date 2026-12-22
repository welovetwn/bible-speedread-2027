/* Apps Script CORS POC：驗證瀏覽器 simple request 能否跨域讀寫 Apps Script Web App */
'use strict';

const resultsEl = document.getElementById('results');
const summaryEl = document.getElementById('summary');

// 核心：以 simple request 送出 POST（text/plain 不觸發 preflight），body 仍是 JSON 字串
async function postSimple(endpoint, payload) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    redirect: 'follow',
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* 非 JSON 回應 */ }
  return { status: res.status, json, textPreview: text.slice(0, 300) };
}

function addTest(id, title) {
  const div = document.createElement('div');
  div.className = 'test run';
  div.id = 'test-' + id;
  div.innerHTML = '<h3>' + title + '<span class="badge">執行中</span></h3>';
  resultsEl.appendChild(div);
  return div;
}

function finishTest(div, pass, detail) {
  div.classList.remove('run');
  div.classList.add(pass ? 'pass' : 'fail');
  div.querySelector('.badge').textContent = pass ? 'PASS' : 'FAIL';
  if (detail) {
    const pre = document.createElement('pre');
    pre.textContent = detail;
    div.appendChild(pre);
  }
  return pass;
}

// T1: 未知 action — 後端一定回 ok:false，重點是瀏覽器「讀不讀得到」
async function t1_unknownAction(endpoint) {
  const div = addTest('t1', 'T1. POST simple request — 可讀取 JSON 錯誤回應（unknown action）');
  try {
    const r = await postSimple(endpoint, { action: 'pocNonexistentAction' });
    if (r.json && r.json.ok === false && /unknown action/.test(r.json.error || '')) {
      return finishTest(div, true, '讀到預期的後端錯誤回應，代表 CORS 讀取成功：\n' + JSON.stringify(r.json, null, 2));
    }
    if (r.json) {
      return finishTest(div, true, '可讀取 JSON 回應（內容非預期但 CORS 已通過）：\n' + JSON.stringify(r.json, null, 2));
    }
    return finishTest(div, false, 'HTTP ' + r.status + '，回應不是 JSON：\n' + r.textPreview);
  } catch (e) {
    return finishTest(div, false, 'fetch 失敗（通常是 CORS 封鎖或網路錯誤）：\n' + e.message);
  }
}

// T2: groupInfo 查不存在的小組 — 驗證帶參數的讀取路徑
async function t2_groupInfo(endpoint) {
  const div = addTest('t2', 'T2. groupInfo 查詢不存在小組 — 可讀取業務錯誤');
  try {
    const r = await postSimple(endpoint, { action: 'groupInfo', groupId: 'POCXXXXX', userKey: 'poc-readonly' });
    if (r.json && r.json.ok === false) {
      return finishTest(div, true, JSON.stringify(r.json, null, 2));
    }
    if (r.json) {
      return finishTest(div, true, '可讀取回應：\n' + JSON.stringify(r.json, null, 2));
    }
    return finishTest(div, false, 'HTTP ' + r.status + '，非 JSON：\n' + r.textPreview);
  } catch (e) {
    return finishTest(div, false, 'fetch 失敗：\n' + e.message);
  }
}

// T3: 多次並行請求 — 確認 redirect/follow 在連續呼叫下穩定
async function t3_parallel(endpoint) {
  const div = addTest('t3', 'T3. 三個並行請求 — 連續呼叫穩定性');
  try {
    const rs = await Promise.all([
      postSimple(endpoint, { action: 'groupInfo', groupId: 'POCAAAAA', userKey: 'poc-readonly' }),
      postSimple(endpoint, { action: 'groupInfo', groupId: 'POCBBBBB', userKey: 'poc-readonly' }),
      postSimple(endpoint, { action: 'listMessages', groupId: 'POCAAAAA', userKey: 'poc' }),
    ]);
    const readable = rs.filter(r => r.json !== null).length;
    return finishTest(div, readable === 3, readable + '/3 個請求可讀取 JSON 回應');
  } catch (e) {
    return finishTest(div, false, 'fetch 失敗：\n' + e.message);
  }
}

// T4: 完整寫入流程 — createGroup → postMessage → listMessages → leaveGroup
async function t4_writeFlow(endpoint) {
  const div = addTest('t4', 'T4. 完整讀寫流程 — createGroup / postMessage / listMessages / leaveGroup');
  const log = [];
  const userKey = 'poc-web-' + Date.now();
  let groupId = null;
  try {
    const create = await postSimple(endpoint, {
      action: 'createGroup', groupName: 'POC測試小組(可刪)', userKey, displayName: 'POC測試員',
    });
    log.push('createGroup: ' + JSON.stringify(create.json));
    if (!create.json || create.json.ok !== true || !create.json.groupId) {
      return finishTest(div, false, 'createGroup 失敗：\n' + log.join('\n'));
    }
    groupId = create.json.groupId;

    const msg = await postSimple(endpoint, {
      action: 'postMessage', groupId, userKey, body: 'CORS POC 測試訊息',
    });
    log.push('postMessage: ' + JSON.stringify(msg.json));
    if (!msg.json || msg.json.ok !== true) {
      return finishTest(div, false, 'postMessage 失敗：\n' + log.join('\n'));
    }

    const list = await postSimple(endpoint, { action: 'listMessages', groupId, userKey });
    log.push('listMessages: ' + JSON.stringify(list.json).slice(0, 400));
    const found = list.json && list.json.ok === true &&
      Array.isArray(list.json.messages) &&
      list.json.messages.some(m => m.body === 'CORS POC 測試訊息');
    if (!found) {
      return finishTest(div, false, 'listMessages 讀不到剛寫入的訊息：\n' + log.join('\n'));
    }

    const info = await postSimple(endpoint, { action: 'groupInfo', groupId, userKey });
    log.push('groupInfo: ' + JSON.stringify(info.json));
    if (!info.json || info.json.ok !== true || info.json.groupName !== 'POC測試小組(可刪)') {
      return finishTest(div, false, 'groupInfo 讀不到剛建立的小組；詳見 log');
    }

    const leave = await postSimple(endpoint, { action: 'leaveGroup', groupId, userKey });
    log.push('leaveGroup: ' + JSON.stringify(leave.json));

    return finishTest(div, true, '寫入→讀取→清理完整成功：\n' + log.join('\n'));
  } catch (e) {
    return finishTest(div, false, '例外（groupId=' + groupId + '）：\n' + e.message + '\n' + log.join('\n'));
  }
}

// T5: syncProgress 寫讀 — 最接近實際 App 同步行為
async function t5_syncProgress(endpoint) {
  const div = addTest('t5', 'T5. syncProgress + myProgress — 進度同步讀寫');
  const log = [];
  const userKey = 'poc-web-' + Date.now();
  let groupId = null;
  try {
    const create = await postSimple(endpoint, {
      action: 'createGroup', groupName: 'POC同步測試(可刪)', userKey, displayName: 'POC同步員',
    });
    if (!create.json || !create.json.groupId) {
      return finishTest(div, false, 'createGroup 失敗：' + JSON.stringify(create.json));
    }
    groupId = create.json.groupId;
    await postSimple(endpoint, { action: 'setShare', groupId, userKey, shareReadingProgress: true });

    const sync = await postSimple(endpoint, {
      action: 'syncProgress', groupId, userKey, displayName: 'POC同步員',
      records: [{ planId: 'poc_plan', planDate: '2027-01-01', status: 'COMPLETED', updatedAt: Date.now() }],
    });
    log.push('syncProgress: ' + JSON.stringify(sync.json));

    const mine = await postSimple(endpoint, { action: 'myProgress', groupId, userKey, planId: 'poc_plan' });
    log.push('myProgress: ' + JSON.stringify(mine.json).slice(0, 400));

    await postSimple(endpoint, { action: 'leaveGroup', groupId, userKey });

    const record = mine.json && Array.isArray(mine.json.records) &&
      mine.json.records.find(r => r.planId === 'poc_plan' && r.planDate === '2027-01-01');
    const ok = mine.json && mine.json.ok === true && record && record.status === 'COMPLETED';
    return finishTest(div, ok === true, log.join('\n'));
  } catch (e) {
    return finishTest(div, false, '例外：\n' + e.message + '\n' + log.join('\n'));
  }
}

async function runTests(includeWrite) {
  resultsEl.innerHTML = '';
  summaryEl.hidden = true;
  const endpoint = document.getElementById('endpoint').value.trim();
  const tests = [t1_unknownAction, t2_groupInfo, t3_parallel];
  if (includeWrite) tests.push(t4_writeFlow, t5_syncProgress);
  let pass = 0, total = 0;
  for (const t of tests) {
    total++;
    if (await t(endpoint)) pass++;
  }
  summaryEl.hidden = false;
  summaryEl.textContent = pass === total
    ? '全部通過（' + pass + '/' + total + '）：Apps Script 可直接供 Web App 使用 simple request 讀寫'
    : '部分失敗（' + pass + '/' + total + '）：需要 proxy 後備方案，詳見上方各測試細節';
  summaryEl.style.color = pass === total ? '#2e7d32' : '#c62828';
}

const pocDevMode = location.hostname === 'localhost' || location.hostname === '127.0.0.1' ||
  new URLSearchParams(location.search).get('dev') === '1';

if (!pocDevMode) {
  document.getElementById('prodNotice').hidden = false;
  document.getElementById('endpointCard').hidden = true;
  document.getElementById('testPanel').hidden = true;
} else {
  document.getElementById('btnReadonly').addEventListener('click', () => runTests(false));
  document.getElementById('btnFull').addEventListener('click', () => runTests(true));
}
