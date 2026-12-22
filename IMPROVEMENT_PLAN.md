# 2027 全年聖經速讀 Web 版改善對策

日期：2026-12-22
範圍：前端 PWA、Apps Script 後端、同步機制、身份與多裝置、管理專區、測試與維運
狀態：待審核；尚未開始實作

---

## 1. 總結

目前系統前端基礎良好：無外部 runtime 依賴、CSP 嚴格、讀經與音訊資料完整、PWA 可離線使用基本 shell。以小型教會內部工具而言，整體方向正確。

主要風險不在 UI，而在：

1. 後端原始碼與測試環境不可完整重現
2. 同步機制存在競態與刪除語意缺口
3. 身份、多裝置與退出流程仍有設計/實作不一致
4. 缺少可持續執行的 CI 與發佈防線

改善原則：**先建立可驗證性，再修資料正確性，接著補身份安全，最後做體驗優化。**

---

## 2. 目前已確認良好的部分

- `script-src 'self'`，無 inline script，前端 XSS 防線基本良好
- 小組留言 Markdown 有 HTML escape、URL scheme 限制、`noopener noreferrer`
- 讀經計劃資料驗證通過：
  - 603 個計劃条目全部可解析
  - `chapterCount` 與解析結果一致
  - 書卷章節結構完整
- 音訊資料完整：1189/1189 章 MP3 URL 存在
- 音訊只串流官方 MP3，不下載、不快取，符合授權限制
- 後端測試路徑修正後，目前可執行並通過：
  - `tools/test-accounts-matrix.cjs`：51 passed, 0 failed
  - `tools/test-join-leave-matrix.cjs`：27 passed, 0 failed

---

## 3. 優先級定義

- **P0**：可能造成資料遺失、身份誤用、後端不可維護或正式上線阻礙
- **P1**：影響可靠性、隱私、信任或日常營運
- **P2**：改善使用者體驗、維護性與擴充性
- **P3**：小型 polish 或長期選項

---

# 4. P0 改善項目

## P0-1. 後端原始碼納入版本控管，測試環境可重現

### 問題

目前測試程式依賴本機絕對路徑：

`D:/Try/1221/bible-reading-plan/tools/apps-script/Code.gs`

雖然此路徑修正後測試已可通過，但仍不是可攜式設計。其他電腦、CI 或新版 checkout 無法保證存在相同路徑。

### 風險

- 無法審核實際部署的後端邏輯
- 文件、測試、部署版本可能漂移
- 無法確認是否具备 rate limit、LockService、輸入驗證、audit log
- 後續修改管理專區或同步 API 風險高

### 對策

1. 將 Apps Script 原始碼納入版本控管，例如：
   - `backend/Code.gs`
   - `backend/appsscript.json`
2. 測試改為讀取 repo 內相對路徑
3. 若要保留外部 Android repo 作為 upstream，應明確記錄同步來源與版本
4. 可評估導入 `clasp`，但不得 commit 任何 secret
5. 記錄每次 Apps Script 部署對應的 git commit/hash

### 驗收方式

- 在乾淨 clone 的 repo 中執行 `node tools/test-accounts-matrix.cjs` 成功
- 在乾淨 clone 的 repo 中執行 `node tools/test-join-leave-matrix.cjs` 成功
- CI 可執行同一組測試

---

## P0-2. 修正同步成功標記競態

### 問題

同步流程先取得待上傳 records，成功後以日期呼叫 `markSynced()`。若使用者在 Apps Script 冷啟動期間再次修改同一天，舊請求成功後仍會把新修改標成已同步。

### 風險

較新的本機狀態永久不上傳，造成雲端回退或前後台資料不一致，而且使用者不會察覺。

### 對策

1. 上傳項目保留原始 `updatedAt`
2. 成功後僅在 `rec.updatedAt === uploadedItem.updatedAt` 時標記 synced
3. 或改為每筆記錄保存 `syncedUpdatedAt`
4. 個人備份與小組同步最好分别記錄 destination 狀態
5. `syncNow()` 增加 in-flight mutex，避免重疊執行
6. 補同步競態 regression test

### 驗收方式

建立測試：上傳進行中再修改同一日期，舊請求成功後，新狀態仍必須保持待同步。

---

## P0-3. 實作「清除回報」的雲端刪除語意

### 問題

目前清除回報只刪除本機 record；雲端沒有 delete/tombstone 概念。之後雲端舊資料可能重新合併回本機。

### 風險

使用者以為已清除，但之後舊回報復活，造成進度與小組統計錯誤。

### 對策

1. 後端新增刪除或 tombstone 機制
2. 本機清除時不要直接消失，先記錄：
   - `deleted: true`
   - `updatedAt`
3. 同步時上傳 tombstone
4. 雲端合併時正確處理刪除
5. 成功同步後可壓縮清除舊 tombstone

### 驗收方式

- 清除某一天後重新同步，雲端不再回復該天舊狀態
- 多裝置情境下，較新的刪除能勝過較舊的完成/未完成狀態

---

## P0-4. 統一多裝置退出語意

### 問題

文件描述借用裝置預設只應本機斷開，但目前實作是所有裝置都直接呼叫 `leaveGroup`。此外 `keyAdopted` 只被寫入，沒有用於退出決策。

`adoptLogin()` 對全新裝置的 `keyAdopted` 判斷也可能不準確：若本來沒有 `oldKey`，`switching` 為 false，可能把借用裝置誤判成原始裝置。

### 風險

借用裝置可能誤刪雲端小組身份，使其他裝置一併退出。

### 對策

先產品決策二選一：

1. 實作文件原定設計：
   - 原始裝置：真正退出
   - 借用裝置：預設只本機斷開
   - 明示勾選後才可真正退出
2. 或改為統一語意：
   - 任一裝置退出即全身份退出
   - 文件與 UI 明確說明

若採用原設計，需同時修正 `keyAdopted` 判定，並補三種裝置情境測試。

### 驗收方式

- 原始裝置退出：後端成員刪除
- 借用裝置退出：預設不影響雲端成員
- 借用裝置明示選擇真正退出：後端成員刪除
- 測試矩阵需覆蓋三種情況

---

## P0-5. 檢討 `userKey` 作為永久憑證的設計

### 問題

目前密碼只用來 claim 原始 `userKey`；之後所有 API 都以 `userKey` 作為身份憑證。改密碼不會旋轉或吊銷 userKey。

此外，localStorage 進度 key 形如 `brp.progress.<userKey>`，即使登出，userKey 仍可能殘留在 key 名稱中。

### 風險

- userKey 外洩後可長期冒充同步
- 改密碼無法踢掉已取得 userKey 的裝置
- 管理者 userKey 外洩風險更高

### 對策

中期目標：

1. `userKey` 僅作 identity id，不作 credential
2. `claimIdentity` 發放 device-specific session token
3. token 有 expiry、scope，可吊銷
4. 後端只保存 hashed token
5. 改密碼時可選擇吊銷其他裝置
6. 管理員可查看/吊銷裝置 session

短期補強：

1. 不以 userKey 作為 localStorage key 名稱
2. 後端加 rate limit
3. 管理員操作加 audit log

### 驗收方式

- 改密碼後可選擇使其他裝置失效
- 被吊銷 token 無法再同步或呼叫管理 API
- localStorage 不再直接暴露 userKey

---

## P0-6. 停用或收口 legacy 同 displayName 自動搬移

### 問題

目前設計允許同名無密碼身份被新 userKey 自動搬移。這是 migration 期便利設計，但同名者在真實教會環境並不少見。

### 風險

未設密碼使用者可能被他人意外或惡意接管身份與進度。

### 對策

1. 設定 legacy relink 退場日期
2. 新使用者加入前強制建立帳號/密碼
3. migration 結束後停用自動搬移
4. 舊無密碼資料改由管理員審核認領

### 驗收方式

- 同名無密碼不再自動搬移
- 有密碼身份仍可依正常 claim 流程還原
- 管理員協助認領有 audit log

---

# 5. P1 改善項目

## P1-1. 禁止或明確處理未來日期回報

### 問題

今日頁與月曆目前都可對未來日期按「速讀已完成」。

### 對策

- 前端未來日期停用完成/未完成按鈕
- 後端拒絕未來日期的完成回報
- 若產品上允許提前閱讀，應另設「提前完成」語意，不與正常進度混淆

### 驗收方式

未來日期無法透過 UI 或直接 API 寫入已完成狀態。

---

## P1-2. 修正分享開關的本機/雲端一致性

### 問題

加入小組與分享 toggle 都是先改本機狀態，再呼叫 API；API 失敗時沒有 rollback。

### 對策

- API 成功後才更新本機
- 或失敗時 rollback
- 加入小組時明確詢問是否分享進度
- 小組頁顯示雲端實際分享狀態

### 驗收方式

模擬 `setShare` 失敗後，本機 checkbox 與雲端狀態一致。

---

## P1-3. 建立同步狀態與自動重試機制

### 問題

`syncQuietly()` 失敗完全安静；離線後沒有明確 retry。

### 對策

- 顯示待同步筆數、上次同步時間、上次錯誤
- 監聽 `online` 與 `visibilitychange` 自動重試
- 保持背景静默，但提供可查询狀態
- 防止多個同步流程並行重疊

### 驗收方式

離線回報後恢復網路，不待使用者手動操作即可自動補上傳。

---

## P1-4. 減少 Apps Script 請求往返

### 狀態

已完成並部署 Apps Script；前端版本 `v0.046`。

### 問題

小組頁與同步流程可能連續呼叫多個 API；冷啟動時體感慢。

### 已實作對策

- 後端新增 `syncBundle` 與 `groupDashboard`，保留所有 legacy action。
- `syncBundle` 一次完成個人／小組 pull、pending records 批次上傳，並可附加 dashboard。
- `groupDashboard` 一次回傳原本 `groupProgress` 與 `groupStats` 的資料。
- 後端批次上傳避免逐筆重複掃描進度表，並保留「先 pull、再決定是否上傳」的語意。
- 前端優先使用聚合 API；只有明確收到 `unknown action` 時才 fallback 到 legacy 流程。

### 驗收結果

- 小組頁首次載入由最多 6 次 Apps Script round trip 降為 1 次。
- 每日狀態切換由 2 次降為 1 次。
- 後端聚合測試 44/44 通過；既有帳號矩陣 51/51、加入／退出矩陣 27/27 通過。
- 前端同步測試 24/24、Gateway 測試 8/8 通過。
- 瀏覽器 mock 驗證 aggregate 與 legacy fallback 均通過。
- 已部署後用無寫入 smoke test 確認線上 `syncBundle` / `groupDashboard` 可用。

---

## P1-5. 移除或隱藏正式環境中的 CORS POC

### 狀態

已完成；正式環境不顯示 POC 入口，直接開啟 POC 頁也會停用測試 UI。

### 問題

設定頁公開連到 `cors-poc.html`；完整測試會建立暫時小組與留言，可能污染正式試算表。

### 對策

- 從使用者 UI 移除連結
- 或只在 localhost / `?dev=1` 顯示
- 更新 POC payload，使其符合目前 API

### 驗收方式

正式 GitHub Pages 使用者看不到 POC 入口。

---

## P1-6. 建立正式測試與 CI 防線

### 問題

許多目前有效的測試程式放在 `%TEMP%`，不是 repo 一部分；repo 內也沒有統一 test runner 與 CI。

### 對策

建立 `tests/` 或擴充 `tools/`：

- parser/data integrity test
- Markdown security test
- audio playlist state machine test
- sync race unit test
- admin dashboard static test
- backend matrix test

GitHub Actions CI 至少執行：

- `node --check`
- 讀經計劃解析
- `chapterCount` consistency
- MP3 map completeness
- Service Worker version 檢查

### 驗收方式

每次 push/PR 自動執行，失敗會阻擋合併。

---

## P1-7. 後端安全與並行寫入審核

### 問題

因後端原始碼長期不在 repo，以下項目尚未能完整審核：

- 是否使用 `LockService`
- 是否驗證 `planId`、`planDate`、status 格式
- 是否有 rate limit / brute force 防護
- invite code 是否足夠高熵
- 管理員操作是否有 audit log
- Google Sheets 大量資料掃描效能

### 對策

後端納管後逐項檢查，至少補：

- 寫入鎖
- 輸入 schema validation
- claim/login rate limit
- invite code 嘗試限制
- `AdminAudit` sheet
- server error log

### 驗收方式

補對應 mock 測試，並能證明並行寫入不產生重複/遺失。

---

# 6. P2 改善項目

## P2-1. 管理專區分析欄位擴充

### 部分完成（2026-12-22）

已完成「以小組為單位」的統計分析：`adminOverview` 附加 `groupStats`，前端提供小組搜尋、排序、CSV、月度明細、成員明細、近 30 天趨勢與分享率。統計尊重分享開關，未分享者只計入人數。

尚未完成的是本項目其餘個人欄位：`totalNotCompleted`、`monthlyNotCompleted`、`lastPlanDate`、`lastStatus`、`planIds`、`lastReportedAt` 與 leader scoped role。

### 問題

目前 adminOverview 主要以 completed count 為主，無法精確分辨：

- 主動回報未完成
- 完全沒回報
- 使用者選擇的計劃
- 最後一次回報的計劃日期與狀態

### 對策

後端補欄位：

- `totalNotCompleted`
- `monthlyNotCompleted`
- `lastPlanDate`
- `lastStatus`
- `planIds`
- `lastReportedAt`
- 小組 leader scoped role

前端之後可提供：

- 每日 heatmap
- 小組 drill-down
- 更需要關懷的名單排序

---

## P2-2. 完整離線經文與更新提示

### 對策

- 全部經文約 4 MB，可評估背景預載
- 或提供「下載離線經文」按鈕與進度
- 音訊仍維持串流，不離線快取
- 新版本可用時顯示「已有更新，點此重整」

---

## P2-3. 補齊 PWA 圖示

### 對策

新增：

- 192 PNG
- 512 PNG
- maskable icon
- Apple touch PNG

---

## P2-4. Accessibility 與年長使用者體驗

### 狀態

已完成；包含經文字級、月曆鍵盤操作、非顏色狀態標示、對比度、觸控目標與 aria-label 改善。

### 對策

優先順序：

1. 經文字級調整
2. 月曆 cell 改 button 或支援鍵盤操作
3. 狀態不只依賴顏色，補文字/圖示
4. 檢查對比度與 `aria-label`

---

## P2-5. 音訊播放體驗

### 對策

- Media Session API
- seek bar
- 記住播放位置，重新開啟可續播
- preload 下一章，減少章節間空隙
- 音訊缺失章節可跳過
- 播放失敗 toast 檢查 token，避免舊錯誤覆蓋新狀態

---

## P2-6. 拆分前端 monolith

### 問題

`app.js` 接近 1500 行，包含 routing、rendering、events、login、group、messages、admin、settings、audio glue。

### 對策

不導入 framework 也可以拆分：

- `views/today.js`
- `views/group.js`
- `views/messages.js`
- `views/admin.js`
- `views/settings.js`
- `ui/dom.js`

並統一：

- render token 防 stale
- HTML escape helper
- event binding pattern

---

## P2-7. 明確日期與時區政策

### 問題

目前計劃日期使用裝置本地日期，updatedAt 也使用裝置時間。

### 對策

先決策：

- 讀經進度是否一律以 `Asia/Taipei` 為準
- 使用者出國時是否仍跟台灣進度
- 多裝置 clock 不準時如何處理 conflict

長期可考慮 server timestamp 或 revision number。

---

## P2-8. 小組留言管理

### 對策

- 使用者可刪除自己的留言
- 管理員可刪除不當留言
- 後端確認留言長度與內容限制
- 必要時加入 audit log

---

## P2-9. 資料來源 provenance

### 問題

文件稱 Excel 是唯一基準來源，但 Excel 或產生器不在此 repo。`audio_mp3_map.json` 為單行 JSON，diff 難以審查，且 `generatedAt` 每次变化。

### 對策

- 將讀經計劃產生器納入 repo
- 或至少記錄 Excel hash/version
- audio map 輸出改為 stable/pretty format，或減少無意義 diff

---

## P2-10. 決定 2026 測試計劃是否继续公開

### 問題

目前正式使用者也能看到一年計劃派生的 2026 測試計劃。

### 對策

- 正式啟用前決定是否隱藏
- 或只在 `?dev=1` / localhost 顯示

---

# 7. P3 改善項目

- 修正使用者可見簡體字，例如「現有」的簡體寫法
- 註冊/設定密碼加二次確認，降低打錯密碼
- 評估密碼強度提示
- GitHub Pages 無法设置 `frame-ancestors` HTTP header；若威胁模型提高，可考虑換 hosting 或加 frame detection
- 文件與註解全面统一 zh-Hant

---

# 8. 文件同步項目

前一輪修改確認後，`AGENTS.md` 至少需要同步：

- 手動裝置配對已移除
- 密碼長度统一為至少 6 字
- 忘記密碼改為管理專區重設
- 管理專區新功能說明
- 後端測試路徑與執行方式
- 多裝置退出語意的最終決策

---

# 9. 建議實施順序

## 第一階段：可驗證性

1. 後端原始碼納入 repo
2. 測試改為相對路徑
3. `%TEMP%` 測試程式正式移入 repo
4. 建立 GitHub Actions CI

## 第二階段：資料正確性

1. 修 sync race/outbox
2. 實作清除回報 tombstone/delete API
3. 決定並统一多裝置退出語意
4. 禁止或明確處理未來日期回報

## 第三階段：身份與安全

1. 收口 legacy relink
2. 設計 session token / device revocation
3. 後端 rate limit、audit log、LockService 審核
4. 修正分享狀態一致性

## 第四階段：體驗與擴充

1. 離線經文完整快取
2. 字級調整與 accessibility
3. Media Session / seek / 續播
4. 管理專區後端欄位擴充

---

# 10. 目前建議決策點

在開始實作前，建議先決定：

1. 後端原始碼是否直接複製進此 repo，或維持外部 repo 作為上游？
2. 借用裝置退出小組的正確語意是什麼？
3. legacy 同 displayName 自動搬移的退場時間？
4. 未來日期是否允許提前回報？
5. 讀經日期是否固定以 `Asia/Taipei` 為準？

---

## 備註

本文件是改善對策，不代表已核准實作。任何程式修改仍需逐項確認後執行。
