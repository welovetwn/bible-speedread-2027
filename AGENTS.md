# 2027 全年聖經速讀 Web 版

移植自 Android 版（`D:\try\1218`），純 vanilla JS PWA，無建置工具。

## 驗證指令

- 本地測試：`npx serve -l 8321 .` 後開 `http://localhost:8321`
- 語法檢查：`node --check app.js`（對各 js 檔分別執行）
- **版本一致性**：`node tools/check-version-sync.cjs`——commit 前必跑；任何功能修改都要同時 bump `sw.js` 的 `VERSION` 與 `app.js` 設定頁「Web 版 vX.XXX」字串（兩處必須相等，使用者會在設定頁確認線上版本）
- 解析器驗證：node 載入 parser.js 對 `data/plans/*.json` 全部条目 parse，應 0 失敗
- 音訊 URL 重建：`node tools/resolve-audio.mjs`（約 5 分鐘，輸出 `data/audio_mp3_map.json`）

## 重要原則

- 讀經計劃 JSON 複製自 Android repo `app/src/main/assets/reading_plans/`，不得手改；Excel 是唯一基準來源。
- 經文為 1919 繁體和合本 public domain，不得改寫。
- 音訊只串流遠東福音會官方 MP3；`audio_mp3_map.json` 只存 URL 指標（建置期預解析，因 feearadio.net 無 CORS 標頭，瀏覽器無法 runtime 爬章節頁）。音訊不下載、不快取（sw.js 刻意排除跨域請求）。
- 後端 Apps Script 呼叫一律用 simple request（`Content-Type: text/plain`）避免 preflight；已 POC 驗證可行。
- app 啟動時背景 `Gateway.warmup()` 預熱後端（fire-and-forget，不可 await 阻塞啟動）；後端 `ping` 是短路輕量 action，不得加重
- 狀態碼轉換：本機 `done`/`not_completed` ↔ 雲端 `COMPLETED`/`NOT_COMPLETED`（sync.js）。
- 已知限制：清除回報只作用於本機（後端無刪除 API）；iOS 鎖屏後連續播放會中斷（平台限制）。

## CSP 設定（index.html meta）

- `script-src 'self'`：任何 inline/外部注入腳本都會被擋；修改時不得加入 inline script
- `connect-src` 僅開放 script.google.com / script.googleusercontent.com（Apps Script redirect 鏈需要兩者）
- `media-src` 需同時含 www.feearadio.net 與 media.feearadio.net（MP3 請求會 302 到 media 子網域）
- `style-src` 含 'unsafe-inline' 是因為大量動態產生的 inline style 屬性；script 層面無此例外
- GitHub Pages 無法設自訂 HTTP header，CSP 只能放 meta（frame-ancestors 在 meta 無效，如需要靠其他層面補）

## 有聲聖經 playlist（2026-12-22 新增）

- 當天 `readingText` 解析出的全部章節視為一份 playlist；章節按鈕代表「從本章開始連播到今日範圍結束」，另提供「連續播放全部」從第 1 章開始。今日頁「連續播放全部」按鈕渲染於讀經內容卡右側的 `#playAllSlot`（窄螢幕自動換行靠右，不擠壓標題）；月曆明細等無 slot 的容器仍沿用獨立 `playlist-controls` 控制盒。播放狀態刷新需同時查找容器內與 slot 內的 `.playlist-all`。
- `AudioPlayer` 以 `playlist` / `playlistKey` / `playlistIndex` / `playToken` 管理連播；`ended` 自動載入下一章，最後一章結束後停留於原章，不循環。
- `playToken` 用於避免快速切章、停止或重新播放時，舊 async 播放流程覆蓋新狀態；修改播放流程時不得移除此保護。
- 高亮 callback 格式為 `(chapterKey, verseIndex|null)`；重新渲染同一 playlist 的經文容器時需重新接上 callback，避免離開再回頁後高亮失效。
- 音訊仍只串流官方 MP3，不預先下載整份 playlist、不快取音訊；章間只依目前章串流，iOS 鎖屏後連續播放仍受平台限制。
- 修改播放流程後需執行 playlist 單元測試與瀏覽器驗證；測試程式依開發流程放在 `%TEMP%`。

## 心得共筆 Markdown（原「小組留言」，2026-12-25 改名）

- 功能名稱定案（2026-12-25）：「小組留言」更名「**心得共筆**」，底部分頁籤為「心得」；新增相關 UI 文字時使用此命名，單則內容的通用字串（如「留言最多 500 字」）維持不變。
- `markdown.js` 為無外部依賴的安全 Markdown 子集解析器；支援粗體、斜體、刪除線、行內/區塊程式碼、標題、清單、引用、分隔線、連結與自動連結。
- 留言 `body` 在後端仍保存原始 Markdown 字串；只有前端顯示與預覽時渲染為 HTML。
- 所有普通文字必須 HTML escape；連結僅允許 `http:`、`https:`、`mailto:`，且輸出需帶 `rel="noopener noreferrer"`。不得直接將留言 `body` 放入 `innerHTML`。
- 修改留言 Markdown 後，需重新執行 JS 語法檢查、Markdown 安全性測試與瀏覽器預覽驗證；測試程式依開發流程放在 `%TEMP%`。
- 功能命名定案：頁面標題「心得共筆」、底部分頁籤「心得」；後端 action 與資料表仍沿用 messages 命名不動。


## 心得共筆聊天版面（2026-12-25 定案）

- 通訊軟體泡泡式版面：他人靠左白泡（上方小字顯示名）、自己靠右綠泡（`#95ec69` LINE 風格），無頭像；泡泡 max-width 82%，時間小字在泡泡內右下。
- 訊息順序舊→新（最新在底部）；後端 listMessages 回傳新→舊，**前端負責反轉**，後端順序不動。載入後自動捲到最新。
- 自己泡泡內文字色 `#153100`、連結 `#0a5296`、時間 `#3c6b23`；深色模式綠泡不變（比照 LINE）。
- 頁首「重新整理」按鈕與 h1 標題同列靠右（flex `margin-left:auto`）；小組頁、今日讀經卡的按鈕併列亦同此 flex-wrap 模式——窄螢幕自動換行靠右、不擠壓文字。月曆日期明細的操作按鈕（回報/開啟）亦同。

- 編輯器 `.msg-composer` 為 fixed 固定於 tab bar 上方（不受捲動影響），播放中時自動上移 `--player-h` 避免與播放器重疊；高度由 ResizeObserver 實測寫入 `--composer-h`，頁面底部留白靠 `body.composing` 隨路由切換，**離開心得頁必須移除該 class**（route() 已處理，改動路由時不得略過）。
- `--player-h` 為播放器實際列高（目前 41px），播放器列高再調整時必須同步更新此變數，否則經節捲動定位與頁面留白會失準。
- `markdown.js` 需載入於 `app.js` 前，並列入 `sw.js` shell 快取；新增或更名檔案時記得調整版本。

## 多裝置身份（重要）

- 後端 relink 設計假設「一人一台裝置」：同 displayName 加入會觸發進度搬移並刪除舊 userKey 成員列。
- 同時多裝置使用必須在「設定 → 裝置配對」讓兩台裝置共用同一 userKey，**且在加入小組前完成配對**。
- 若已發生 member not found：選一台當主要裝置，複製其配對碼到另一台，重新加入小組即可修復（進度已在雲端，不會遺失）。

# 配對密碼身份制（2026-12 新增）

- 後端 `RegisteredUsers` sheet：userKey | displayName | passwordHash | salt | createdAt | updatedAt
- `setPassword`：須為至少一小組成員；密碼 4–100 字，SHA-256+salt 雜湊儲存，不明文
- `claimIdentity`：displayName+密碼驗證通過回傳原始 userKey（多裝置還原用）
- `joinGroup` 回 `requirePassword:true` 表示該 displayName 已設密碼且 userKey 不符，前端須導向密碼輸入流程
- 設計重點：一旦設定密碼，displayName 自動搬移（relink）對該身份失效——密碼是唯一接管憑證
- 表單錯誤回饋必須顯示在該表單盒內按鈕旁（如註冊盒 `#regMsg`），不得共用其他盒子的訊息元素；loginId 前端驗證 `validateLoginIdFormat()` 須與後端規則一致，修改後端 loginId 規則時前端必須同步
- 未設密碼的舊用戶沿用 legacy relink（遷移期行為）
- 忘記密碼無自助重置：管理員在試算表刪除該列 passwordHash/salt 後由用戶重設
- 部署注意：更新 Code.gs 後須在 Apps Script 編輯器手動執行一次 `setupSheets()` 建立 RegisteredUsers sheet；loginId 遷移為自動（部署後第一個請求觸發），詳見 backend repo AGENTS.md 與 AUTH_DESIGN.md

# 加入/退出小組狀態機（2026-12-22 定版）

## 裝置類型
- 原始裝置：本機自行產生 userKey（identity.keyAdopted 為 false/undefined）
- 借用裝置：userKey 由密碼 claim 或手動配對而來（keyAdopted=true），與原始裝置共用雲端身份

## 加入路徑
1. 新名稱 → 直接建立成員
2. 同名無密碼 → legacy 搬移（過渡期；設密碼後失效）
3. 同名有密碼 → requirePassword → claimIdentity 驗證 → 採用原 key → 以原 key 加入
4. 退出過的人重新加入 → 認領同名孤兒進度列（adoptOrphanedProgress_）

## 退出語意（關鍵設計）
- 原始裝置：真正退出——後端刪成員列，**雲端進度保留**（leaveGroup 不刪 SharedProgress）
- 借用裝置：**預設僅本機斷開**（不呼叫後端，其他裝置不受影響）；勾選「真的退出」才刪雲端身份
- RegisteredUsers（密碼註冊）永不隨退出刪除 → claim 全循環可用

## 測試
- 後端矩陣：node tools/test-join-leave-matrix.cjs（25 項）
- 前端三分支已於瀏覽器驗證

## 效能測試資料產生器（2026-12-29 新增）

- `Code.gs` 的 `seedPerformanceTestData2026()` 僅供 Apps Script 編輯器手動執行：先整份試算表備份，再保留所有 Groups 與老林（loginId `0902207630`）資料，其餘重建為 50 位測試者（loginId `seed001`–`seed050`，displayName `測試者001`–`050`）。
- 測試帳號統一密碼 `test2026`（`SEED_TEST_PASSWORD`）；早期版本寫入 placeholder hash 導致無法登入，已修正 generator 並提供 `repairSeedTestPasswords2026()` 可只修密碼不重建資料。
- 測試進度必須使用前端實際計畫 ID `test_annual_2026`（由 `annual_2027` 動態產生的 2026 測試計畫），不是 `annual_2026`；否則 sync 會拉回記錄但目前計畫頁看不到。
- 注意：本檔是 backend repo 的納管副本，seed 函式的正式來源同步程序比照上方「後端 Code.gs 納管副本」規則。

## CORS POC 開發限制（2026-12-22 新增）

- 設定頁只在 `localhost`、`127.0.0.1` 或 URL 帶 `?dev=1` 時顯示 `cors-poc.html` 連結；正式 GitHub Pages 不輸出此入口。
- 直接開啟 `cors-poc.html` 時，非開發環境只顯示停用提示，並隱藏 endpoint 與測試按鈕；這是防誤用設計，不是真正的存取控制。
- POC payload 必須跟隨目前後端 API：`setShare` 使用 `shareReadingProgress`；`syncProgress` 使用 `records`，狀態為 `COMPLETED`/`NOT_COMPLETED`；`groupInfo` 需帶 `userKey`。
- 完整讀寫 POC 會在正式試算表建立測試小組，且 `Groups` 表會殘留測試列；未經使用者明確同意不得執行。

## Accessibility 與年長使用者體驗（2026-12-22 新增）

- 經文字級設定值為 `bibleFontSize`，允許 19 / 22 / 25 / 28 px，預設 19；啟動時以 `applyBibleFontSize()` 套用 `--fs`，節數字大小需跟隨 `--fs` 比例縮放。
- 月曆日期必須使用真正的 `<button type="button">`，不得改回 `div`；每個日期需提供含日期、讀經內容、狀態與選取狀態的 `aria-label`，今天需有 `aria-current="date"`。
- 月曆鍵盤操作：方向鍵移動日期焦點、Enter/Space 選取、Home/End 移到月初/月末、PageUp/PageDown 切換月份；選取後需恢復焦點到所選日期。
- 月曆鍵盤連續回報（2026-12-25 新增）：D=完成、N=未完成，回報後焦點與選取自動前進次日（跨月自動切月）。**必須冪等寫入**（`Store.setDayStatus` 直接設定），不得用 `reportDay` 的切換語意——否則按到已完成日期會誤刪紀錄。
- 完成／未完成狀態不得只依賴顏色，必須同時有文字或符號；月曆需保留狀態圖例與鍵盤操作說明。
- 主題 accent、狀態底色與 muted 文字對比不可低於 4.5:1；深色系統模式也需覆蓋月曆完成／未完成底色。
- 主要按鈕與輸入欄位維持至少 44px 觸控高度；新增 icon-only 控制項必須提供 `aria-label`，純裝飾圖示需 `aria-hidden`。


## 播放器列版面（2026-12-25 定案）

- 播放器列為單列緊湊版面：`.player-info` 橫排（書名＋章節進度與時間同列），列 padding 2px、列高約 41px。
- **例外**：播放器內按鈕（速度/暫停/停止）`min-height: 36px`，是使用者明確裁決的 44px 規範例外（換取列高 0.6x）；其他主要按鈕仍維持 44px。
- `playerSpeed` 速度循環按鈕：點按循環 1x→1.25x→1.5x→2x，即時寫入 `playbackSpeed` 並刷新；狀態列不再重複顯示倍速尾綴（按鈕已涵蓋），寬度留給書名。
- 書名過長以省略號收尾；`#playerStatus`（時間）`flex-shrink: 0` 永遠完整顯示。
- 修改相關 UI 後需執行 `%TEMP%` 的 `validate-accessibility-p2.cjs` 靜態檢查與瀏覽器鍵盤操作驗證。

## Apps Script 聚合同步 API（2026-12-22 新增）

- `syncBundle` 一次完成個人／小組雲端 pull、pending records 上傳，並可選擇 `includeDashboard` 同時回傳小組 dashboard；`personal` 與 `group` 會分別回報成功或失敗。
- 後端必須保持「先 pull、再決定哪些 records 需要上傳」的語意：任一啟用目的地已有較新或同時間雲端記錄時，該筆不得再以本機舊記錄上傳覆寫。
- `groupDashboard` 一次回傳原 `groupProgress` 與 `groupStats` 的資料，必須沿用未分享者不回進度細節、userKey 匿名化為 `member-n` 的隱私規則。
- 前端 `Sync.syncNow()` 優先使用 `syncBundle`；小組頁首次載入使用 `includeDashboard`，每日狀態切換使用 `groupDashboard`。
- 只有後端明確回傳 `unknown action` 時才可 fallback 到 legacy 多請求流程；capability 只在本頁面生命周期記住，不得永久停用新 API。
- 只有所有啟用目的地都成功時才可將 pending records 標記為 synced；部分失敗需保留下次重試與 `partialErrors`。
- 聚合 API 的巢狀 `group.error` 若為 member/group not found，必須沿用原本自動清除本機小組狀態的處理。
- 後端新版必須先部署 `/exec`，前端聚合路徑才會生效；未部署時前端會 fallback，功能可用但請求數不會下降。

## 管理專區小組統計（2026-12-22 新增）

- `adminOverview` 除 `users`／`groups`／`daily` 外會回傳 `groupStats`；前端仍只呼叫一次管理 API，不得為小組統計增加额外 round trip。
- 小組統計尊重分享開關：未分享者只計入 `memberCount`／`notShared`，不得納入完成人次，也不得在成員明細暴露完成天數或最近活躍。
- 統計只計算目前仍是小組成員的人；退出者殘留的 `SharedProgress` 不得計入目前小組。
- 同一成員同一 `planDate` 跨 plan 只計一次；同一日期多筆記錄以較新 `updatedAt` 為準，較新的 `NOT_COMPLETED` 不得誤算為完成。
- 前端小組統計需支援搜尋、排序、CSV、月度明細、成員明細與近 30 天趨勢圖；所有小組名稱、成員姓名與日期插入 HTML 前必須 escape。
- 若後端尚未部署新版而未回傳 `groupStats`，前端需顯示後端更新提示並保留舊版小組人數總覽，不得直接失效。
- 修改管理專區後需執行 `%TEMP%` 的 `test-admin-static.cjs`、後端 mock `test-admin-group-stats.cjs` 與瀏覽器驗證。

## 帳號制度 loginId（2026-12-24 新增，詳見 AUTH_DESIGN.md）

- 身份三層：`userKey`（裝置/帳號主 key）＋ `loginId`（全域唯一、註冊後不可改、唯一登入憑證）＋ `displayName`（可重複、純顯示）。
- RegisteredUsers loginId 存 H 欄（第 8 欄，附加不插入）；Members loginId 存 G 欄（第 7 欄）。`effectiveLoginId_` 在 H 欄空白時以 displayName 推導，免強制遷移。
- `claimIdentity` 優先 loginId，僅 displayName 時要求全域唯一匹配；`registerAccount` 缺 loginId 時以 displayName 推導；`setPassword` 可為舊列補登一次 loginId。
- `joinGroup`/`reconcileSameDisplayName_`：既有同名成員已有 loginId 且與加入者不同時跳過 legacy 搬移；guest（無 loginId）不受密碼閘門影響。
- 前端 `memberLabel(m)` 渲染 `顯示名 (@loginId)`；登入頁為帳號 ID＋密碼，含建立帳號表單與 guest 備份提示。
- 測試：`node tools/test-auth-regime.cjs`（48 項）、`test-accounts-matrix.cjs`、`test-join-leave-matrix.cjs` 皆須全過；修改後端需重新部署 Apps Script `/exec`。

## 同步可靠性（2026-12-25 新增）

- **序列化**：所有同步經 `Sync._chain` promise 鏈序列化，任何時候只有一個 sync 在飛；`syncNow()` 的包裝設計不得繞過（手動呼叫與排程都走同一條鏈）。
- **debounce 合併**：`syncQuietly()` 只排程不直發（1.5s debounce）——鍵盤批次回報 30 天只產生 1–2 次同步；不得改回每次回報直發（Apps Script script lock 互鎖超時是當初雲端缺筆的主因）。
- **失敗重試**：`_runScheduled` 指數退避 10s/20s/40s/60s 封顶最多 5 次；`online`／`visibilitychange` 時有 pending 才補觸發。`_retryDelay` 可覆寫是測試注入點，正式碼不得依賴。
- **逐筆稽核自愈**：每次同步以 pull 回的雲端鍵集核對本機已同步（`syncedAt` 涵蓋 `updatedAt`）紀錄，任一啟用目的地缺失即清 `syncedAt` 自動補傳；**本輪剛上傳成功的鍵必須補入鍵集**（pull 早於上傳，否則無窮迴圈），此防誤殺不得移除。
- **進度頁對帳卡**：逐月比對本機回報數 vs 雲端存在數，缺筆顯示「立即修復」（`repairMonth`＝清該月缺筆 syncedAt＋走序列化佇列）；`sync-done` 事件驅動自動刷新，離開進度頁監聽器自退訂。
- 對帳語意與稽核一致：紀錄須存在於**每個**已啟用目的地才算一致；雲端多於本機（多裝置）不算異常。
- 對帳卡節流上限 30 秒（只防快速翻頁連發）並顯示對帳時間＋「重新對帳」按鈕；**不得再拉長節流**——拿陳舊快照顯示「一致」曾造成刪列偵測失明。
- 稽核自愈的補寫依賴後端逐目的地覆蓋過濾（2026-12-25 修正）：舊版後端合併判斷會把「個人備份有、小組被刪」的補傳整筆丟棄，前端會誤標已同步並顯示一致假象。後端未部署修正版前，有帳號用戶的 SharedProgress 刪列無法自愈。
- 測試：`%TEMP%	est-sync-reliability.cjs`（21 項，vm harness 需注入 setTimeout/clearTimeout）。

## 系統交接 handover（2026-12-25 新增，詳見 HANDOVER.md）

- 邀請連結格式：`?endpoint=<URL編碼的exec網址>&group=<8碼邀請碼>`；開啟即寫入裝置設定並從網址列移除參數；endpoint 僅接受 https 的 script.google.com / script.googleusercontent.com（防惡意連結劫持後端），此白名單不得放寬
- 模板複製路徑：容器綁定 Apps Script 隨試算表副本一起走（已實測）；「部署為網路應用程式」是 Google 硬性人工步驟，不可自動化，文件須保留圖文授權導引
- 模板複製連結與維護責任（Code.gs 改版須同步貼回模板）記錄於 HANDOVER.md 附錄 C

## 管理專區新增小組（2026-12-25 新增）

- 後端 `adminCreateGroup`：`requireAdmin_` 把關，只建 Groups 列，**管理員不成為成員**（使用者裁決：批量開組不污染管理員進度）；名稱上限 30 字。
- 前端管理專區「小組邀請」區塊（原「新增小組」）：上半下拉選擇器列出全部小組 `名稱（邀請碼）`＋即時預覽連結＋複製邀請碼/連結鈕；下半建立新小組，成功後即時加入選擇器並自動選中，不做整頁重載。
- 邀請連結統一由 `inviteLinkFor(code)` 產生（endpoint 取自 Gateway.endpoint()，格式同 handover 邀請連結）；他處需要邀請連結時必須複用此格式。
- 前端沒有一般使用者建組 UI——小組只能由 SuperAdmin 在管理專區建立；HANDOVER.md 流程依此為準，不得寫出不存在的「小組頁建立小組」路徑。
- 模板試算表維護：`Code.gs` 每次改版須同步貼回模板（步驟見 HANDOVER.md 附錄 C）；可用本地一次性伺服器＋Monaco `setValue`＋Ctrl+S 自動化代勞（已驗證）。
- 後端測試：`tools/test-auth-regime.cjs` 62 項（含 adminCreateGroup 7 項）須全過。

## 連續完成天數語意（2026-12-25 修正）

- `stats.js` streak：今天未完成（未回報**或**回報未完成）不算中斷——今天還沒結束，從前一個計劃日起往回數；昨天（含）以前未回報/未完成才算中斷。使用者已確認此語意（含「今天回報未完成不提前歸零」的裁決）。
- 注意此語意與 Android 原版 `PersonalStatsCalculator.calculateStreak` 不同（Android 版仍有今天未回報即歸零的 bug）；web 版不再與其對齊。
- 測試：`%TEMP%/test-streak.cjs` 7 項須全過。

## 品牌標題依計劃年度（2026-12-25 新增）

- 品牌列中文/英文與 document.title 由 `applyBrand()` 動態產生：`plan.year + ' ' + plan.name`（year 缺漏 fallback startDate 前 4 碼）；**不得再寫死年份**——計劃可為任何年度。
- 套用時機：app 啟動、選擇計劃後；未選計劃或離線失敗時維持 index.html 預設。
- manifest.webmanifest 為靜態檔無法動態化，仍寫 2027；若要通用化需改用無年份名稱（使用者尚未裁決）。

## 管理專區分頁結構（2026-12-25 新增）

- 三頁籤：**總覽**（摘要卡＋每日人數圖）／**成員**（全員進度＋重設密碼）／**小組**（小組統計＋小組邀請）；新增管理功能須歸入對應分頁，不得再平鋪堆疊。
- 內容分別組裝於 `tabOverview`/`tabUsers`/`tabGroups` 三變數，最後才併入 panels；切換純前端 hidden 切換，不重拉資料。
- 分頁選擇記於 `sessionStorage.adminTab`；預設 overview。

## 非同步按鈕防連點（2026-12-25 新增）

- 觸發後端請求的按鈕（加入小組、重新整理、送出留言、登入/註冊等）按下後必須立即 disable，Promise 完成後於 finally 恢復；新增此類按鈕時比照辦理，不得允許連點重複送請求。

## 後端 Code.gs 納管副本（2026-12-26 新增）

- `tools/apps-script/Code.gs` 是後端（`D:\Try\1221\bible-reading-plan`）的**納管副本**；正式來源仍在 backend repo，修改後端一律在 1221 進行。
- 後端矩陣測試（test-auth-regime／test-accounts-matrix／test-join-leave-matrix）改讀此副本（`__dirname + '/apps-script/Code.gs'`），不再依賴 1221 絕對路徑——測試結果與本 repo 版本鎖定、可重現。
- **同步程序**：1221 的 Code.gs 修改並部署後，複製覆寫本副本，並重跑三個矩陣測試；副本落後會導致測試測的是舊行為。
