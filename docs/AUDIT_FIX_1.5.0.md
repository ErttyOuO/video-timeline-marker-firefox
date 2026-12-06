# v1.5.0 — B01–B30 修復與驗收報告

日期：2026-12-06（台灣）  
基準：頂層現行 manifest / src / _locales / icons；保留此前 Twitch 全螢幕控制列修正，未使用舊 v1.4.3 XPI 反向覆蓋。  
成果：`xpi/video-timeline-marker-firefox-v1.5.0.xpi`，42 entries，500044 bytes。  
SHA-256：`13e8614dc0f19fa6b953481579ae50c04cb19bb2375026f82913eef03a689e61`。  
狀態：未簽署開發／送審候選包；未推送 GitHub、未提交 AMO、未觸碰使用者現有瀏覽器標記或 Google 帳號資料。

## 實際測試

| 測試 | 結果 |
|---|---|
| `node tests/audit-regression.cjs` | 12/12 正向測試群組通過，exit 0；真實 JS，隔離 storage/API/network 替身 |
| `python tests/browser-regression.py --browser firefox` | 6/6 群組通過，exit 0；Firefox 146.0.1 Gecko 真實瀏覽器，合成網站及 WebExtension API mock |
| `python xpi/release.py` | exit 0；所有 JS 語法、manifest/locales JSON、manifest 引用檢查；42 個封裝檔案與原碼逐位元組一致，github-upload 程式鏡像一致 |
| `python tests/xpi-smoke.py --firefox "C:\Program Files\Mozilla Firefox\firefox.exe"` | exit 0；Firefox 161.0.1 全新臨時 profile，實際 XPI 暫時安裝、popup/import extension 頁面載入、真實背景 runtime/storage、並行新增、連續 +5、刪除與復原皆通過；未啟用雲端同步 |

測試代碼是修正版正向斷言，不是原始 bug reproduction 的反向斷言。Firefox 合成頁不等於真實 Twitch/YouTube 網站驗收；XPI smoke 不等於 V01–V07 全部完成。

## B01–B30 逐項對照

「已修／測」表示已變更實作且有至少一組相關正向回歸測試；不代表原審查列出的每個實機組合都已測。

| ID | 處理狀態 | 根因與修改位置 | 實際驗證 | 仍需確認 |
|---|---|---|---|---|
| B01 P1 | 已修／測 | `sync-engine.js` 共同 background mutation；`marker-store.js`、popup、import 改用 runtime message；在同一受控寫入更新版本 | Node 並行不同 ID、連續 +5、import 期間刪除；XPI 真實 storage/訊息 | 多真實分頁長時間同時操作 |
| B02 P1 | 已修／測 | `sync-engine.js` 網路完成後在資料鎖重讀、合併、提交，412 重讀重試 | Node 網路等待期間新增/編輯/刪除/412 | V02 真實 Drive 及兩台裝置 |
| B03 P1 | 已修／測 | `sync-engine.js` 保留 tombstone、purgedAt、雲端 purges 及待同步清除；清理同名來源，失敗顯示/重試 | Node 離線清除、次來源失敗重試、較新舊副本不復活 | V02；舊版裝置不能保證理解 purges，須升級 |
| B04 P1 | 已修／測 | `google-auth.js` 連線世代及 AbortController、`google-drive.js` 網路前後驗證、`sync-engine.js` 舊提交失效 | Node 實際 auth refresh 模擬撤銷，阻止後續網路及 token 寫入 | 真實 OAuth 權限事件與 MV3 休眠；已送出的伺服器請求無法保證撤回 |
| B05 P1 | 已修／測 | popup、auth、sync engine 權限檢查 fail-closed；140/141 Android 保留本機，僅支援同意的版本可同步 | Node 同意、拒絕、API 例外、不支援；Gecko popup | V06 Android 真機權限矩陣 |
| B06 P1 | 已修／測 | `google-drive.js` metadata+內容 multipart 原子建立；僅認明確舊零位元組初始化檔，不把損壞 JSON 當空資料 | Node multipart、舊空檔、無效 JSON | 真實 Drive 建立中斷 |
| B07 P2 | 已修／測 | `google-drive.js` 持續讀取 nextPageToken | Node 分頁與來源 | 真實多頁 appData |
| B08 P1 | 已修／測 | `background.js` TXT v2，`import-utils.js` JSON 字串解碼、舊版解析保留；拒絕無效 v2 備註 | Node TXT 多行、保留字、同秒衝突往返 | 真實檔案下載/選檔跨裝置；TXT 非全量備份 |
| B09 P2 | 已修／測 | `media-identity.js` 與 importer 保留大小寫敏感 ID/URL | Node 大小寫不同媒體分開 | 真實平台媒體樣本 |
| B10 P2 | 已修／測 | 共用直播場次 identity；已知 stream ID 優先，起始時間近似聚合，TXT 帶場次 | Node 同頻道不同場、接近起始、跨午夜 | 無 stream ID 且舊時間不明的資料不能可靠推斷場次 |
| B11 P1 | 已修／測 | `time-format.js`、`sync-engine.js`、`marker-ui.js` 未知時長不當作 0；微調在背景對最新值執行 | Node 微調與 duration:null；Gecko 介面；XPI +5 | 真實直播 seekable/live-edge |
| B12 P1 | 已修／測 | `marker-ui.js` 固定操作目標 ID 與快照；舊回應不改新面板；失敗不換 active | Gecko 延遲回應與新增失敗 | 真實 SPA 多次導航 |
| B13 P1 | 已修／測 | `marker-ui.js` 存檔狀態/錯誤、保留草稿並可重試；不因失敗關閉/切換 | Gecko 儲存失敗與重試 | 實機強制關閉/崩潰後未保存草稿不承諾恢復 |
| B14 P1 | 已修／測 | 共同 mutation 單次寫 active、trash、version；影片內單筆刪除也有 3 秒復原 | Node 寫入失敗/並行復原；Gecko 刪除復原；XPI 真實 storage | 真實 popup 關閉時背景休眠與磁碟故障 |
| B15 P1 | 已修／測 | `confirm-dialog.js`、`marker-ui.js` 先隔離確認框事件；背景 pointer、Cancel、Esc/退出全螢幕取消計時 | Gecko Twitch 合成播放器原生 fullscreen API；確認、取消與復原 | 真實雙平台 fullscreen/觸控矩陣 |
| B16 P2 | 已修／測 | `marker-ui.js` 按下同步凍結快照，再等前次備註提交 | Gecko 注入存檔延遲，點擊時間未漂移 | 真實網站切源 |
| B17 P2 | 已修／測 | `marker-ui.js`、`youtube-content.js`、popup capture bridge 隱藏舊鈕並驗證支援頁 | Gecko 合成 YouTube 路由離開/返回 | 真實 miniplayer 與 SPA |
| B18 P2 | 已修／測 | `youtube-content.js`、`twitch-content.js` pageshow/pagehide 對稱管理唯一刷新 interval | Node 重複 BFCache 事件 | 真實瀏覽器歷史前後頁與晚到播放器 |
| B19 P2 | 已修／測 | `popup.js` render generation、fragment 一次提交 | Gecko 延遲/快速 render | 實際大量標記效能 |
| B20 P2 | 已修／測 | `import.js` 區分 marker 提交與 report 持久化；失敗後釋放忙碌狀態 | Gecko report failure 和狀態 | 真實磁碟錯誤 |
| B21 P2 | 已修／測 | `background.js` 依平台決定下載參數，不在取消/任意錯誤後再下載 | Node 取消只呼叫一次 | 真實 Firefox 系統另存新檔、Android download |
| B22 P2 | 已修／測 | `google-auth.js` 原生取消不 fallback；只在 API 不可用/明確相容錯誤使用相容流程，abort 清理 tab/listener | Node 原生取消不重開 | 真實 native/fallback 取消與 MV3 idle |
| B23 P2 | 已修／測 | `background.js`、`time-format.js`、`import-utils.js` 日期字串不經 UTC 日期轉換 | Node 日期往返、時區情境 | 實際裝置跨時區 |
| B24 P2 | 已修／測 | manifest v1.5.0，`xpi/release.py` 位元組比對與同版異內容拒絕覆蓋 | 42 entries 相同；實際 XPI Firefox smoke；合成頁 Twitch fullscreen 測試 | 實際發布 XPI 在真實 Twitch 頁全螢幕；AMO 簽署/送審 |
| B25 P2 | 已修／測 | `popup.html/css/js` 標記 article 可聚焦並以 focus-within 顯示操作列 | Gecko 鍵盤焦點 | 螢幕閱讀器及完整觸控矩陣 |
| B26 P2 | 已修／測 | `import.css` 自適應寬度、可換行 | Gecko 320、360、390、620 viewport | 真實 Firefox Android |
| B27 P3 | 已修／測 | `popup.js` collapse pruning 依完整群組 | Gecko 篩選往返狀態 | 真實長期跨會話 |
| B28 P3 | 已修／測 | `popup.js` 載入後同步 chip/filter state/ARIA | Gecko filter 重開/狀態 | 所有頻道實際資料組合 |
| B29 P3 | 已修／測 | `popup.js` 全域一次註冊的點外與 Escape 關閉處理 | Gecko 選單重複關閉 | 真實鍵盤及觸控 |
| B30 P3 | 已修／測 | en、zh_CN、zh_TW 189 keys；popup / import / marker UI 新增文字本地化 | Node key/placeholder parity；Gecko 三語 DOM | 真實系統語系全路徑 |

## 剩餘實機驗收 V01–V07

| ID | 狀態 | 待驗證 |
|---|---|---|
| V01 | 部分（mock／XPI 本機訊息） | 真實 OAuth 原生與 fallback、popup 關閉、30 秒以上背景休眠後恢復 |
| V02 | 部分（mock） | 實際 Google Drive appData 強 ETag、If-Match、412、建立中斷與兩裝置競態。無強 ETag 時程式拒絕覆寫，不以不安全請求換取可用性 |
| V03 | 部分（靜態／合成） | 真實 Twitch clips、channel videos、首頁預覽、廣告及來源切換 |
| V04 | 部分（Gecko 合成） | 真實 YouTube URL/DOM 不一致、Shorts/Live 路由、miniplayer、晚到播放器 |
| V05 | 部分（Gecko 真 fullscreen API 合成頁） | 真實 YouTube/Twitch video/live/VOD 一般、劇院、全螢幕、暫停、live-edge、換源、廣告及 Android video-only |
| V06 | 部分（mock／桌面實際載入） | Firefox 140/142+ 各版、Android 真機、同意/拒絕/撤銷及網站權限 |
| V07 | 部分（Gecko 窄視窗、鍵盤、三語、XPI smoke） | 螢幕閱讀器、真實 Android、IME、系統下載對話框及完整發布 XPI 路徑 |

## 決策 D01–D03 與相容性

- D01 保留同媒體同秒不同非空備註的現行 conflict/skip 規則，不靜默覆寫；TXT v2 可保留單筆完整多行備註，新版可讀舊 TXT，但舊版不保證能讀新版 TXT。TXT 不包含完整 marker ID、capturedAt、accuracy、VOD 等欄位；不要將它當作完整備份。
- D02 介面改稱縮圖網址保存，保留原功能而不聲稱儲存實際圖片 bytes/離線快取；尚未新增完整圖片快取系統。
- D03 保留 3 秒 undo、30 天保留及永久清除；統一影片內與 popup 刪除入口，未額外設計垃圾桶的一般長期還原 UI。
- 資料 storage key、extension ID 維持不變；舊標記不批量重建或改 ID。已遺失的歷史備註不能靠本次修補還原。永久清除保留最少 ID/版本刪除證據，而非備註內容。多裝置皆應升級才依賴新永久刪除協定。
- 同頻道缺少可靠場次資料時只能保守分組，估算起始時間以 30 秒容差聚合；不宣稱可辨別所有歷史直播。
- 所有測試使用虛構資料及獨立瀏覽器 profile。未接觸正式帳號。尚未完成實機矩陣前，本版為候選版，不宣稱可以直接發布為已全面驗收的正式版。
