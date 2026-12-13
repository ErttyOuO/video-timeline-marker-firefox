# v1.5.3 測試紀錄

2026-12-13 · Windows · 本機測試 · 未簽署 XPI

| 測試 | 結果 | 範圍 |
| --- | --- | --- |
| Node.js | 13 / 13 通過 | 並行操作、模擬 Drive 同步、離線刪除、TXT 與語系 |
| Playwright Firefox 146.0.1 | 6 / 6 通過 | 模擬網站與擴充套件 API，涵蓋標記、復原、篩選、匯入及三語介面 |
| Firefox 162.0 | 通過 | 獨立設定檔暫時安裝 XPI，驗證實際背景訊息、本機儲存、匯入頁及工具列面板 |
| XPI 內容 | 42 個檔案一致 | 逐檔比對儲存庫內的執行檔案與本機版本封裝 |

## Issue #1 匯出檔名

Firefox 162.0 拒絕 v1.5.2 產生的含 U+200B 檔名。移除零寬空格並保留 ║ 後可下載。v1.5.3 使用同一標題和合成標記，透過實際 XPI 匯出一份 TXT，確認檔名與原始標題。無頭測試只停用另存對話框，使用真實下載 API。取消、備用檔名與重試次數以程式模擬驗證。

## 面板寬度

v1.5.1 在 Firefox 工具列曾量到 800 px，內容只佔 440 px。v1.5.2 使用 30 筆長標題範例資料連開五次，動畫結束後均為 440 px。另以 Playwright 模擬 320、390、440、800 px 視窗，面板分別為 320、390、440、440 px，未出現水平溢位。

## 重跑方式

在儲存庫根目錄執行。最後一項需提供本機 XPI 路徑，並安裝 Firefox、Selenium 和 geckodriver。

```sh
node tests/audit-regression.cjs
python tests/browser-regression.py --browser firefox
python tests/xpi-smoke.py --xpi /path/to/video-timeline-marker-firefox-v1.5.3.xpi
```

本輪未登入 Google、未連線測試真實 YouTube 或 Twitch 播放頁，也未使用 Android 實機。歷史測試見 [v1.5.0 審查紀錄](docs/AUDIT_FIX_1.5.0.md)。
