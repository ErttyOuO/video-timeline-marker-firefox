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
  <p><a href="#快速上手">快速上手</a> · <a href="#整理與回看">整理與回看</a> · <a href="#同步與隱私">同步與隱私</a> · <a href="CHANGELOG.md">更新紀錄</a></p>
</div>

![在 Twitch 播放頁按下圖釘，記下 09:37 的畫面並輸入剪輯備註](docs/showcase/mark.png)

<sub>Firefox 實際操作截圖。以 [NASA／William Anders〈地出〉](https://commons.wikimedia.org/wiki/File:Space_topic_image.jpg)模擬 Twitch 直播，頻道、時間和回放編號皆為範例。</sub>

## 快速上手

1. **按下圖釘**　在 YouTube 或 Twitch 播放頁按一下，時間就記下來了。也能從 Firefox 工具列按「新增標記」。
2. **邊看邊寫**　備註會自動儲存。按 <kbd>Enter</kbd> 收起面板，<kbd>Shift</kbd> + <kbd>Enter</kbd> 換行。慢了一拍就按「−5 秒」。
3. **回到那一幕**　打開工具列的「時間標記」，點縮圖展開影片，找到備註後按「開啟」。Twitch 直播結束後，可以把同一場的標記連到完整回放。

## 整理與回看

| 找出同一場的三個片段 | 把直播標記連到 Twitch 回放 |
| :---: | :---: |
| ![深色面板顯示直播縮圖與三筆依時間排序的備註](docs/showcase/list.png) | ![淺色面板中貼上回放網址或影片編號](docs/showcase/vod.png) |

**想剪出地球升起的那一幕？** 從清單找出「這一幕留給片尾」就能定位到 **09:37**。想多留一點鋪陳，也可以從上一筆 **09:22** 開始看。

### Twitch 直播結束後

先在 Firefox 開啟那場完整回放，再從標記按「開啟」。當頻道相同、開始時間相差不超過 30 秒，且只有一個符合的分頁時，擴充功能會自動綁定。

若沒有配對成功，按該場右側的 **⋮ → 綁定／更換 VOD**，選取已開啟的分頁，或貼上回放網址或數字 ID，確認後按「綁定並開啟」。下次直接按 **VOD** 即可回看。

<details>
<summary><strong>哪些影片可以標記？回放時間會準嗎？</strong></summary>

| 平台 | 可以標記 | 使用時留意 |
| --- | --- | --- |
| YouTube | 一般影片、直播、直播回放 | 支援一般與全螢幕播放。Shorts 專用介面不支援。 |
| Twitch | 直播、VOD 隨選影片 | 直播時間依頁面時計與播放器校準。支援從已開啟的 VOD 分頁配對或手動綁定。 |

能辨識為同一場的標記共用回放，每筆時間與備註各自保留。只有日期或場次不明的舊資料需要逐筆綁定。跳轉採用標記時間，會忽略貼上網址中的時間參數。

擴充功能只檢查已開啟的回放分頁。若主播未保存、影片過期或帳號沒有觀看權限，就無法回看。剪輯過的回放也可能有時間差。

</details>

<details>
<summary><strong>縮圖怎麼來？為什麼有些只有頻道首字？</strong></summary>

新增 Twitch 直播、回放或 YouTube 直播標記時，會保留同一組標記中第一張成功擷取的播放器畫面。黑畫面會略過，下次標記時再試。舊直播無法回溯擷取，缺圖時會顯示頻道首字與類型。一般 YouTube 影片沿用公開封面。

</details>

### 把時間軸交給剪輯夥伴

用平台和頻道篩選影片，按「批次選取」勾選要分享的內容，再匯出 TXT。對方可以從面板底部的設定匯入，多行備註也會保留。TXT 適合交換時間軸，無法還原全部設定和同步狀態。

誤刪標記後有 **3 秒** 可以復原。垃圾桶保留 **30 天**，永久清除前請先核對內容。

## 同步與隱私

**免登入即可使用本機功能**，介面支援繁體中文、简体中文與 English。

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

<details>
<summary><strong>從原始碼載入與測試</strong></summary>

使用原生 JavaScript、HTML、CSS 和 Manifest V3，無需編譯。開啟 `about:debugging#/runtime/this-firefox`，選擇「載入暫時附加元件」，再選取專案根目錄的 `manifest.json`。建議使用獨立的 Firefox 測試設定檔。

```sh
node tests/audit-regression.cjs
python tests/browser-regression.py --browser firefox
```

瀏覽器測試需先安裝 Python Playwright 與對應的 Firefox。實際 XPI 測試另需 Selenium、Firefox 和 geckodriver。

[專案結構](PROJECT_STRUCTURE.md) · [封裝方式](SOURCE_PACKAGE_NOTES.md) · [測試結果](VALIDATION_REPORT.md) · [發行紀錄](RELEASE_NOTES.md)

</details>

商店版本以 [Firefox Add-ons](https://addons.mozilla.org/zh-TW/firefox/addon/youtube-twitch-%E6%99%82%E9%96%93%E6%A8%99%E8%A8%98/) 為準。各版功能與修正請見[更新紀錄](CHANGELOG.md)。

---

由 [貳緹（erttyouo）](https://github.com/ErttyOuO) 開發　·　[回報問題](https://github.com/ErttyOuO/video-timeline-marker-firefox/issues)　·　[聯絡作者](mailto:Eric208311@gmail.com)　·　[MPL-2.0](LICENSE)
