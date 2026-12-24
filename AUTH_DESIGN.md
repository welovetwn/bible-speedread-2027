# 註冊 / 登入制度設計（含同名字衝突）

狀態：設計定稿前草案（2026-12-24）。前後端皆需修改；後端 `Code.gs` 位於 `D:\Try\1221\bible-reading-plan\tools\apps-script\`，前端位於本 repo。

## 1. 目標

- 建立正式的「註冊 → 登入 → 多裝置還原」帳號制度。
- 解決 displayName 全域唯一造成的同名字衝突（不同小組的「小明」互相擋註冊）。
- 登入憑證與顯示名稱分離：改顯示名稱不影響登入。
- 補上現有漏洞（`setPassword` 改名撞名、競態註冊）。
- 維持 Apps Script + Spreadsheet 架構，不引入 Firebase。

## 2. 現況摘要

- 身份 = `userKey`（裝置端產生的 UUID）+ `displayName`（顯示名，全域唯一於 RegisteredUsers）。
- `RegisteredUsers`：`userKey | displayName | passwordHash | salt | createdAt | updatedAt | role`
- 現有 action：`registerAccount`、`claimIdentity`、`setPassword`、`joinGroup`（含 `requirePassword`）、`adminResetPassword`、`adminOverview`
- 密碼：salt + 1 萬輪 SHA-256（`v2$` 格式，相容舊單輪）。
- 已知漏洞：
  1. `setPassword_` 改寫 displayName 時不檢查撞名 → RegisteredUsers 可出現重複 displayName，`findRegisteredUser_` 只回傳第一筆，另一人永遠登入失敗。
  2. 登入憑證 = displayName，改名即改登入名。
  3. 兩裝置同時註冊同名無交易保護（機率低）。
  4. 每個 API 僅以 userKey 授權，非強認證（已知限制，維持不變）。

## 3. 身份模型（方案 B：帳號 ID 分離）

### 3.1 新欄位（已實作）

為避免搬動既有試算表欄位，loginId 採**附加欄**而非插入第 2 欄：

```
RegisteredUsers：userKey | displayName | passwordHash | salt | createdAt | updatedAt | role | loginId（H 欄）
Members：        groupId | userKey | displayName | shareReadingProgress | joinedAt | shareUpdatedAt | loginId（G 欄）
```

| 欄位 | 規則 |
|---|---|
| `loginId` | 全域唯一、**註冊後不可修改**。3–32 字，允許中英文、數字、`. _ -`；正規化 = trim + NFKC + Latin 字母轉小寫。登入唯一憑證（搭配密碼）。 |


### 3.1 前端驗證與錯誤回饋（2026-12-24 定案）

- 長度下限維持 3 字：**2 字中文姓名（如「小林」）不合法**，這是刻意取捨；重點是錯誤必須清楚回饋，而非放寬限制。
- 前端 `validateLoginIdFormat()`（app.js）與後端 `normalizeLoginId_`/`requireLoginId_` 規則完全一致：trim → NFKC → 小寫；3–32 字；開頭中文/英文/數字，之後可含 `. _ -`。
- 註冊表單：帳號 ID 欄**輸入中即時驗證**（`regLoginIdErr` 紅字），格式不合法時「建立帳號」不送後端；顯示名稱前端檢查 1–20 字。
- **錯誤回饋位置原則**：表單的錯誤必須顯示在該表單盒內、操作按鈕旁。註冊盒有專屬 `#regMsg`（`role="alert"`），不得共用登入盒的 `#loginMsg`——曾因錯誤顯示在別的盒子導致使用者以為「沒有任何回饋」。
- 登入欄位不做 loginId 格式阻擋：過渡期舊用戶可能以 2 字 displayName 登入（fallback）。
| `displayName` | 1–20 字，可重複、可修改（透過 setPassword/改名流程）。僅作為群組內顯示與成員識別。 |
| `userKey` | 帳號擁有者的「主裝置 key」；claim 登入後所有裝置共用此 key。 |
| `role` | 維持試算表手動標記 `SuperAdmin`。 |

### 3.2 同名字衝突規則

- **帳號層**：同名完全允許——兩人都可用 loginId `ming` / `ming.tw` 各自註冊，displayName 都可叫「小明」。登入不歧義（loginId 唯一）。
- **群組成員層**：同小組允許同 displayName 多 key 並存（現狀不變）。為避免成員列表混淆，成員顯示改為 `displayName (@loginId)`；未註冊 guest 成員顯示 `displayName`。
- **legacy relink**：僅在「同小組恰好一個同 displayName 成員 且 非未命名成員」時搬移（現狀）。多同名 → `relinkSkipped`。
- **密碼閘門**：`joinGroup` 由「displayName 是否已註冊」改為「loginId 是否已註冊且有密碼」。前端加入流程改為：先登入/註冊取得 loginId，再帶 loginId 加入；未登入 guest 加入不受閘門影響，但 guest 同名不再觸發搬移歧義（見 §5.4）。

### 3.3 為何不用其他方案

- 全域 displayName 唯一（現狀）：跨組同名互擋，需取「小明2」等怪名。
- 小組範圍唯一：個人帳號不屬於小組，且登入需帶小組碼，UX 差。

## 4. API 變更

| action | 變更 |
|---|---|
| `registerAccount` | payload 加 `loginId`（缺省時以 displayName 推導，相容舊客戶端；推導不出合法 ID 則報錯）；改驗 loginId 全域唯一（不再驗 displayName 唯一）；displayName 限 1–20 字；回傳 `{userKey, loginId, displayName}`。 |
| `claimIdentity` | 優先用 `loginId`；僅帶 `displayName` 時要求全域唯一匹配（多個同名 → 「對應多個帳號，請使用帳號 ID」）；回傳加 `loginId`。 |
| `setPassword` | 驗 userKey 持有者；displayName 正規化 1–20 字、不再有唯一性限制；可選 `loginId` 僅在尚未明確設定時補登，已設定者不可改（驗證在寫入前完成）。 |
| `joinGroup` | payload 加選填 `loginId`（正規化後寫入 Members G 欄）；帶 loginId 時閘門查帳號 ID，未帶時沿用 displayName 單一匹配舊邏輯、多同名略過；`reconcileSameDisplayName_` 在既有同名成員已有 loginId 且與加入者不同時跳過搬移（`relinkSkipped='loginId mismatch'`）。 |
| `createGroup` | 加選填 `loginId` 寫入 owner 成員列。 |
| `adminResetPassword` | 優先以 `loginId` 定位；僅帶 `displayName` 時要求唯一匹配。 |
| `adminOverview` | users 清單加 `loginId` 欄位；groupProgress/groupStats/groupDashboard 的 members 加 `loginId`。 |
| `syncBundle` 等同步類 | 不變（仍以 userKey 授權）。 |

### 4.1 新錯誤碼/訊息

- `loginId 已被使用`（registerAccount 撞名）
- `loginId 格式不正確`（長度/字元）
- `此帳號尚未註冊`（claimIdentity 查無）
- `密碼錯誤`（claimIdentity 驗證失敗，不洩漏帳號是否存在之外的資訊）

## 5. 前端變更

### 5.1 登入頁（Views.login）

- 欄位改為「帳號 ID（loginId）」+「密碼」；登入按鈕送 `claimIdentity(loginId, pw)`。
- 「尚未註冊」提示改為引導至「建立帳號」表單：loginId + displayName + 密碼 + 確認密碼。
- 未登入狀態下加一行說明：「尚未登入時，進度只保存在這台裝置；註冊帳號或加入小組後才會雲端備份。」避免使用者誤以為已有備份。
- registerAccount 成功後 `Store.patchIdentity({ loginId, displayName, hasPairPassword: true })`。

### 5.2 Store identity

`brp.identity` 增加 `loginId`；舊裝置無 loginId 視為 guest/未遷移，登入後補上。

### 5.3 加入小組

- 已登入：送 `{groupId(邀請碼), userKey, displayName, loginId}`。
- 未登入 guest：維持現行流程（無 loginId），群組內顯示名不加 `@loginId`。
- `requirePassword` 分支改為提示「此帳號 ID 已有人使用，請先登入該帳號再加入」。
- guest 加入小組後，小組頁加提示：「您尚未註冊帳號，換裝置需以相同顯示名稱加入才能還原進度。」（小組鏡像 `SharedProgress` 不需註冊即可同步，僅個人備份 `PersonalProgress` 需要帳號。）

### 5.4 成員顯示

- groupProgress/groupDashboard/groupInfo 回傳的成員 displayName 前端渲染時，若該成員有 loginId 則顯示 `displayName (@loginId)`；Members sheet 可加 loginId 欄或由 RegisteredUsers 反查（建議：Members 加第 7 欄 loginId，join 時寫入）。

### 5.5 設定頁

- 「登入密碼」區塊文案改為帳號導向；改名入口（若保留）標明「僅影響群組顯示名，不影響登入帳號」。

## 6. 資料遷移（已定案：免強制遷移＋建議補登）

程式已內建過渡相容，**不強制遷移**：

- `effectiveLoginId_`：H 欄為空時以 `normalizeLoginId_(displayName)` 推導（僅當結果合法時）。
- `claimIdentity` 僅帶 displayName 時要求全域唯一匹配，多同名自動要求改用帳號 ID。
- `registerAccount` 缺 loginId 時以 displayName 推導（≥3 字、無空格等限制；不符者報錯要求明確 loginId）。
- `setPassword` 可為舊列補登 loginId（僅一次，之後鎖定）。

仍建議人工於試算表補登 H 欄，處理兩類推導不出來的舊帳號：

1. displayName 正規化後 <3 字或含非法字元（如「老林」「John Smith」）→ loginId 留空者只能用 displayName 單一匹配登入；若同名衝突出現，必須補登。
2. 同 displayName 多帳號 → 各自補不同 loginId 後才能用帳號 ID 登入。

Members G 欄 loginId 由新加入/設定密碼流程自動寫入，舊成員列留空即視為 guest 顯示。

## 7. 驗收標準（測試矩陣）

比照 `tools/test-accounts-matrix.cjs`（mock SpreadsheetApp + eval Code.gs），已建立 `tools/test-auth-regime.cjs`（48 項全過）；既有 `test-accounts-matrix.cjs`（52 項）與 `test-join-leave-matrix.cjs`（27 項）同步更新後全過。

### 7.1 loginId 驗證
- 長度 3 / 32 邊界通過；2 / 33 拒絕
- 允許 `abc`、`ming.tw`、`小明_01`；拒絕空白、`@`、`/` 等非法字元
- 大小寫/全半形正規化：`Ming.TW` 與 `ming.tw` 視為同一 loginId
- 註冊後不可修改 loginId（setPassword 不接受 loginId 欄位）

### 7.2 註冊
- 新 loginId+displayName+密碼 → 成功，回傳 userKey/loginId/displayName
- loginId 重複 → `loginId 已被使用`
- 同 userKey 重複註冊 → 拒絕
- 密碼 <6 / >100 / 空白 → 拒絕
- **同 displayName 不同 loginId → 雙雙註冊成功**（本制度核心驗收）

### 7.3 登入（claimIdentity）
- 正確 loginId+密碼 → 回傳原 userKey、memberships、role、loginId
- 錯密碼 → `密碼錯誤`；未註冊 loginId → `此帳號尚未註冊`
- 同 displayName 兩帳號：各自 loginId+密碼登入回各自 userKey，互不干擾
- v1 舊雜湊登入成功後自動升級 v2（既有行為保留）

### 7.4 密碼管理
- setPassword：未註冊者（無成員）拒絕；已設密碼者需舊密碼；改 displayName 不觸發撞名錯誤（新規則）也不影響 loginId
- adminResetPassword：以 loginId/userKey 定位成功；重設後舊密碼失效
- 兩裝置同 loginId：A 改密碼後 B 舊密碼登入失敗（預期行為，文件記載）

### 7.5 同名衝突（群組層）
- 同組兩「小明」（不同 loginId）：成員列表各自獨立、進度不互染
- guest「小明」加入已有註冊「小明」的組：不觸發 requirePassword、不觸發 relink（guest 無 loginId）
- 已登入「小明A」加入他組：帶 loginId，閘門正確放行/攔截
- 多同名 relinkSkipped、孤兒進度認領：既有測試保留並通過

### 7.6 前端驗收（瀏覽器）
- 註冊→登出→登入還原個人進度與小組成員資格
- 同名第二帳號註冊/登入/加入不同小組互不影響
- guest（未註冊未入組）進度僅存本機、syncNow 回 skipped；guest 入組後小組鏡像正常、個人備份仍關閉
- `%TEMP%` 測試程式 + `node --check` 各 js 檔 + parser/playlist/markdown 既有測試不回歸

## 8. 風險與限制

- Apps Script 非強認證：loginId+密碼只證明「知道密碼」，userKey 洩漏仍可冒名同步（既有限制，不變）。
- 過渡期雙軌（loginId/displayName fallback）已內建於前後端；待舊帳號補登完畢且 Android 端評估後，可考慮收斂。
- 部署順序：必須先部署 Apps Script `/exec` 新版 Code.gs 再更新前端；前端 claimIdentity 雖對舊後端有 displayName 相容，但 registerAccount 的 loginId 唯一性與同名規則需新後端才生效。
- Members 加 loginId 欄需同步 Android 版（1218/1218→1219?）——Android app 是否跟進需另行評估；若不同步，Android 端 displayName 行為維持舊制（以 displayName 當登入），兩平台帳號不互通屬可接受降級，需使用者確認。
- 忘記密碼仍無自助重置（admin 介面處理），維持現狀。
