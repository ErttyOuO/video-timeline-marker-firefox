<div align="center">
  <img src="icons/icon-128.png" width="88" alt="時間標記圖示">
  <h1>YouTube / Twitch 時間標記</h1>
  <p><strong>看到值得回放的片段，按一下就能記住時間，接著寫下你想留下的話。</strong></p>
  <p>Video Timeline Marker for YouTube &amp; Twitch</p>
  <p>
    <a href="https://addons.mozilla.org/zh-TW/firefox/addon/youtube-twitch-%E6%99%82%E9%96%93%E6%A8%99%E8%A8%98/"><img alt="在 Firefox Add-ons 安裝" src="https://img.shields.io/badge/Firefox_Add--ons-安裝擴充套件-6D40C7?style=for-the-badge&amp;logo=firefoxbrowser&amp;logoColor=white"></a>
  </p>
  <p>
    <a href="CHANGELOG.md"><img alt="原始碼 v1.5.5" src="https://img.shields.io/badge/source-v1.5.5-7057d9"></a>
    <img alt="Firefox 140 以上" src="https://img.shields.io/badge/Firefox-140%2B-e66000">
    <a href="LICENSE"><img alt="MPL 2.0" src="https://img.shields.io/badge/license-MPL_2.0-24866a"></a>
  </p>
  <p><a href="#快速上手">快速上手</a> · <a href="#支援範圍">支援範圍</a> · <a href="#同步與隱私">同步與隱私</a> · <a href="CHANGELOG.md">更新紀錄</a></p>
</div>

在 YouTube 影片、Twitch 實況或回放中留下時間點與備註。看完後，從 Firefox 工具列依影片、平台或頻道找回片段，也可以匯出 TXT 交給剪輯夥伴。

**免登入即可使用**　·　繁體中文、简体中文、English　·　選用 Google Drive 跨裝置同步

| 深色模式 · 依影片整理筆記 | 淺色模式 · 篩選平台與頻道 |
| :---: | :---: |
| ![深色面板，列出四個時間點與剪輯備註](docs/popup-dark.png) | ![淺色面板，篩選出 YouTube 影片](docs/popup-light.png) |

<sub>v1.5.2 介面預覽，使用範例資料並關閉縮圖。點選圖片可查看原尺寸。</sub>

## 快速上手

1. **安裝**　從 [Firefox Add-ons](https://addons.mozilla.org/zh-TW/firefox/addon/youtube-twitch-%E6%99%82%E9%96%93%E6%A8%99%E8%A8%98/) 安裝，將「時間標記」釘選到工具列。
2. **記下片段**　在支援的播放頁按下標記按鈕，或在工具列面板點「新增標記」。時間以按下當下為準，寫備註時影片可以繼續播放。
3. **補上備註**　輸入內容後自動儲存。按 <kbd>Enter</kbd> 確認並關閉，<kbd>Shift</kbd> + <kbd>Enter</kbd> 換行。慢了一拍就用「−5 秒」往前調整。
4. **回看或交稿**　展開影片找到標記，用「開啟」回到支援跳轉的片段。想分享多支影片的筆記時，用「批次選取」勾選後匯出 TXT。

> [!TIP]
> 已有舊版匯出的筆記？在面板底部開啟設定，選擇「匯入 TXT」。新版 TXT 可保留多行備註，也能讀取舊格式。TXT 適合交換時間軸，無法還原所有設定與同步狀態。

## 支援範圍

| 平台 | 可以標記 | 使用時留意 |
| --- | --- | --- |
| YouTube | 一般影片、直播、直播回放 | 支援一般與全螢幕播放。Shorts 專用介面不支援。 |
| Twitch | 直播、VOD 隨選影片 | 直播時間依頁面時計與播放器校準。支援從已開啟的 VOD 分頁配對或手動綁定。 |

**直播縮圖**　新增 Twitch 直播、回放或 YouTube 直播標記時，會保留同一組標記中第一張成功擷取的播放器畫面。黑畫面會略過，下次標記時再試。舊直播無法回溯擷取，缺圖時會顯示頻道首字與類型。一般 YouTube 影片沿用公開封面。

![Firefox 模擬直播縮圖與舊直播的替代圖](docs/thumbnail-v1.5.5.png)

<sub>Firefox 測試畫面，使用模擬直播與範例資料。</sub>

**整理清單**　面板會記住上次選擇的平台與頻道。點標題或縮圖可展開影片，依時間順序查看標記。

**刪除與復原**　誤刪時可在 3 秒內復原。垃圾桶保留 30 天，手動永久清除前請先確認選取內容。

## Twitch 直播標記怎麼回看？

1. 用 Firefox 開啟那場直播的完整 VOD。若剛更新擴充套件，請先重新整理 Twitch 分頁。
2. 新增直播標記或從工具列按「開啟」時，擴充套件會檢查已開啟的 Twitch 回放分頁。只有頻道一致、開始時間相差不超過 30 秒且結果唯一時，才會自動綁定。
3. 缺少資料時，在「綁定／更換 VOD」選已開啟的分頁，或貼上該場回放網址或數字 ID。確認場次後按「綁定並開啟」。還沒找到回放，可先按「前往頻道找過去的直播」，開啟正確影片後再回來。
4. 已綁定的標記按 **VOD** 即可回看。要改綁，點該場右側 **⋮ → 綁定／更換 VOD**。可識別的同場標記共用影片，時間和備註各自保留。只有日期或場次不明的舊資料逐筆綁定。

使用原標記時間，忽略貼上網址的時間參數。沒有透過 Twitch API 在背景搜尋未開啟的影片。若主播未保留回放、影片已過期或帳號無觀看權限，擴充套件無法恢復影片。直播與剪輯過的回放時間可能不同。

## 同步與隱私

預設將標記和備註儲存在 Firefox 本機。想在另一台電腦繼續整理時，點面板中的雲端圖示，依提示授權 Google Drive。同步資料放在自己帳號的隱藏應用程式資料夾，僅要求 `drive.appdata` 範圍。中斷連線會保留本機標記。

- **跨裝置編輯**　支援新版同步的裝置可分別合併備註和時間調整。建議所有裝置一起更新，尤其是在永久清除資料前。
- **Android**　最低版本為 Firefox 140。Android 140、141 可用本機功能，雲端同步需要支援選用資料授權的版本。
- **縮圖**　YouTube 公開封面會向圖片來源載入。縮圖設定預設開啟。播放器畫面只存於本機，最多保留 100 組，不隨 Google Drive 或 TXT 傳輸。刪除標記後快取可能仍保留，可在設定中清除縮圖或關閉儲存。關閉顯示只會隱藏縮圖。

<details>
<summary><strong>Firefox 權限用途</strong></summary>

| 權限 | 使用時機 |
| --- | --- |
| `storage`、`downloads` | 儲存標記與偏好設定、下載匯出的 TXT。 |
| YouTube、Twitch 網域與 `scripting` | 讀取播放時間並顯示標記按鈕。若更新後舊分頁無法回應，從面板新增時可重新載入內建腳本。 |
| `identity`、`webNavigation` | 處理 Google 登入及相容模式下的授權回呼。 |
| `alarms`、Google API 與 OAuth 網域 | 排程自動同步、更新授權與存取 Drive 應用程式資料。 |
| 選用的 `i.ytimg.com` | YouTube 縮圖來源。 |

</details>

[隱私權政策](PRIVACY_POLICY.md) · [服務條款](TERMS_OF_SERVICE.md)

## 近期更新

| 原始碼版本 | 變更 |
| --- | --- |
| **1.5.5** · 2026-12-19 | 直播與 Twitch 回放可顯示本機標記畫面，缺圖時顯示頻道首字。 |
| **1.5.4** · 2026-12-13 | Twitch 直播標記支援同場 VOD 綁定、時間跳轉與改綁。 |
| **1.5.3** · 2026-12-13 | 修正 [#1](https://github.com/ErttyOuO/video-timeline-marker-firefox/issues/1) 影片標題含零寬空格時 TXT 匯出失敗，檔案內保留原標題。 |
| **1.5.2** · 2026-12-13 | 修正首次開啟面板時右側留白、捲動後才縮回的問題。桌面預設寬度為 440 px，窄視窗會配合可用空間。 |
| **1.5.1** · 2026-12-12 | 分別合併備註與時間變更，改善離線刪除和窄面板排版。 |
| **1.5.0** · 2026-12-06 | 改善多分頁寫入、直播場次辨識與全螢幕操作，TXT 支援多行備註。 |

此處列出原始碼版本。商店可安裝版本以 [Firefox Add-ons](https://addons.mozilla.org/zh-TW/firefox/addon/youtube-twitch-%E6%99%82%E9%96%93%E6%A8%99%E8%A8%98/) 頁面為準。

## 開發與測試

使用原生 JavaScript、HTML、CSS 和 Manifest V3，無需編譯。開啟 `about:debugging#/runtime/this-firefox`，選擇「載入暫時附加元件」，再選取專案根目錄的 `manifest.json`。建議使用獨立的 Firefox 測試設定檔。

```sh
node tests/audit-regression.cjs
python tests/browser-regression.py --browser firefox
```

瀏覽器測試需先安裝 Python Playwright 與對應的 Firefox。實際 XPI 測試另需 Selenium、Firefox 和 geckodriver。

[專案結構](PROJECT_STRUCTURE.md) · [封裝方式](SOURCE_PACKAGE_NOTES.md) · [測試結果](VALIDATION_REPORT.md) · [發行紀錄](RELEASE_NOTES.md)

---

由 [貳緹（erttyouo）](https://github.com/ErttyOuO) 開發　·　[回報問題](https://github.com/ErttyOuO/video-timeline-marker-firefox/issues)　·　[聯絡作者](mailto:Eric208311@gmail.com)　·　[MPL-2.0](LICENSE)
