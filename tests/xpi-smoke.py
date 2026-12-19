#!/usr/bin/env python3
"""Smoke test the actual unsigned release XPI, in a disposable Firefox profile.
Requires selenium, Firefox and geckodriver already installed. Never signs in or
uses the user's normal Firefox profile. Run: python tests/xpi-smoke.py
"""
import argparse
import tempfile
import time
import json
import os
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--xpi", default=str(ROOT / "xpi/video-timeline-marker-firefox-v1.5.5.xpi"))
parser.add_argument("--driver", default="")
parser.add_argument("--firefox", default="")
args = parser.parse_args()
xpi = Path(args.xpi).resolve(strict=True)
uuid = "a7be1200-18fa-4481-9529-76a05b5ae038"
addon_id = "video-timeline-marker@erttyouo"
download_dir = tempfile.TemporaryDirectory(prefix="vtm-export-")
options = Options()
options.set_preference("browser.download.folderList", 2)
options.set_preference("browser.download.dir", download_dir.name)
options.set_preference("browser.download.useDownloadDir", True)
options.add_argument("-headless")
options.set_preference("extensions.webextensions.uuids", json.dumps({addon_id: uuid}))
options.set_preference("browser.startup.homepage", "about:blank")
options.set_preference("browser.startup.page", 0)
options.set_preference("browser.shell.checkDefaultBrowser", False)
options.set_preference("toolkit.telemetry.enabled", False)
options.set_preference("datareporting.healthreport.uploadEnabled", False)
options.set_preference("extensions.update.enabled", False)
options.set_preference("app.update.auto", False)
if args.firefox:
    options.binary_location = args.firefox
candidates = sorted((Path.home() / ".cache/selenium/geckodriver").glob("**/geckodriver.exe"))
driver_path = args.driver or (str(candidates[-1]) if candidates else "")
if not driver_path:
    import shutil
    driver_path = shutil.which("geckodriver") or ""
if not driver_path:
    raise RuntimeError("Provide an existing geckodriver via --driver")
driver = webdriver.Firefox(options=options, service=Service(executable_path=driver_path, service_args=["--allow-system-access"]))
def open_extension_page(relative):
    # WebDriver GET prohibits moz-extension: navigation in a content context.
    # Navigate the disposable profile's tab from its browser chrome instead.
    url = "moz-extension://" + uuid + "/" + relative
    driver.set_context("chrome")
    WebDriverWait(driver, 10).until(lambda d: d.execute_script(
        "return !!gBrowser.selectedBrowser.frameLoader?.remoteTab"))
    driver.execute_script("""
      const uri = arguments[0];
      gBrowser.selectedBrowser.loadURI(Services.io.newURI(uri), {
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()
      });
    """, url)
    driver.set_context("content")
    WebDriverWait(driver, 15).until(lambda d: d.current_url == url and d.execute_script("return document.readyState === 'complete'"))

try:
    driver.set_page_load_timeout(20)
    driver.set_script_timeout(20)
    installed = driver.install_addon(str(xpi), temporary=True)
    assert installed == addon_id, installed
    open_extension_page("src/popup/popup.html")
    WebDriverWait(driver, 15).until(lambda d: d.execute_script("return typeof browser !== 'undefined' && !!browser.runtime?.getManifest"))
    assert driver.execute_script("return browser.runtime.getManifest().version") == "1.5.5"
    result = driver.execute_async_script("""
      const done = arguments[arguments.length - 1];
      (async () => {
        const msg = (op, data) => browser.runtime.sendMessage({type: 'VTM_MARKER_MUTATE', op, ...data});
        const marker = (id) => ({id, platform: 'youtube', mediaType: 'video',
          mediaId: 'SmokeTest01', title: 'Isolated XPI smoke', note: '',
          positionSeconds: 10, capturedAt: '2026-12-06T10:00:00Z',
          canonicalUrl: 'https://www.youtube.com/watch?v=SmokeTest01'});
        await Promise.all([msg('add', {marker: marker('smoke-A')}), msg('add', {marker: marker('smoke-B')})]);
        await Promise.all([msg('adjust', {id:'smoke-A', delta: 5}),msg('adjust', {id:'smoke-A', delta: 5})]);
        await msg('update', {id:'smoke-B', patch:{note:'test\\nsecond line'}});
        await msg('delete', {ids:['smoke-B']});
        let deleted = await browser.storage.local.get(['vtm_markers_v1','vtm_trash_v1','vtm_sync_meta_v1']);
        if (deleted.vtm_markers_v1.length !== 1 || !deleted.vtm_trash_v1.some(m=>m.id==='smoke-B') ||
            !deleted.vtm_sync_meta_v1.entries['smoke-B'].deletedAt) throw new Error('delete transaction failed');
        await msg('restore', {ids:['smoke-B']});
        const current = await browser.storage.local.get(['vtm_markers_v1','vtm_trash_v1','vtm_sync_meta_v1']);
        const status = await browser.runtime.sendMessage({type:'VTM_SYNC_GET_STATUS'});
        return {markers:current.vtm_markers_v1, trash:current.vtm_trash_v1, meta:current.vtm_sync_meta_v1, enabled:status.enabled};
      })().then(done, e => done({error:String(e)}));
    """)
    assert "error" not in result, result
    assert len(result["markers"]) == 2, result
    assert next(m for m in result["markers"] if m["id"]=="smoke-A")["positionSeconds"] == 20, result
    assert next(m for m in result["markers"] if m["id"]=="smoke-B")["note"] == "test\nsecond line", result
    assert result["trash"] == [] and result["enabled"] is False, result
    print("PASS actual XPI installation, extension popup, real runtime messages/storage, concurrent add and +5, trash/restore; sync disabled")
    title = "〖 歌回 〗挑戰只唱三個字的歌！ ║ 瑟思安Cesium\u200b"
    exported = driver.execute_async_script("""
      const [title, marker, done] = arguments;
      (async () => {
        const bg = await browser.runtime.getBackgroundPage();
        const api = bg.browser.downloads;
        const original = api.download;
        // Suppress only the native dialog. Firefox still validates and writes the file.
        api.download = opts => original.call(api, {...opts, saveAs:false});
        try {
          await browser.storage.local.set({vtm_markers_v1:[{...marker,title,publishedAt:"2026-12-13"}]});
          return await browser.runtime.sendMessage({type:'VTM_EXPORT'});
        } finally { api.download = original; }
      })().then(done,e=>done({error:String(e)}));
    """, title, result["markers"][0])
    assert exported == {"count":1,"files":1}, exported
    txt = Path(download_dir.name) / (title[:-1] + " 2026-12-13.txt")
    WebDriverWait(driver, 10).until(lambda d: txt.exists() and txt.stat().st_size > 0)
    assert title in txt.read_text(encoding="utf-8-sig")
    assert len(list(txt.parent.glob("*.txt"))) == 1
    print("PASS Issue #1 real Firefox TXT download, exact filename and original title")
    replay = driver.execute_async_script("""
      const done=arguments[0];
      (async()=>{
        const op=(op, payload)=>browser.runtime.sendMessage({type:"VTM_MARKER_MUTATE",op,...payload});
        const live={platform:"twitch",mediaType:"live",mediaId:"fixture",liveStartedAt:"2026-12-13T04:00:00Z",
          capturedAt:"2026-12-13T05:58:28Z",canonicalUrl:"https://www.twitch.tv/fixture",note:"keep"};
        await op("add",{marker:{...live,id:"live-a",positionSeconds:7108}});
        await op("add",{marker:{...live,id:"live-b",positionSeconds:25}});
        await op("bindVod",{id:"live-a",vodId:"123456"});
        const {vtm_markers_v1:rows}=await browser.storage.local.get("vtm_markers_v1");
        return rows.filter(m=>m.mediaType==="live").map(m=>[markerUrl(m),m.note]);
      })().then(done,e=>done(String(e)));
    """)
    assert sorted(replay)==sorted([["https://www.twitch.tv/videos/123456?t="+t,"keep"] for t in ("1h58m28s","25s")]), replay
    print("PASS Twitch paired session, stored notes and exact timestamp links")
    open_extension_page("src/import/import.html")
    WebDriverWait(driver, 10).until(lambda d: d.execute_script("return typeof browser !== 'undefined' && document.readyState === 'complete'"))
    assert driver.execute_script("return browser.runtime.getManifest().version") == "1.5.5"
    print("PASS actual XPI import page loads in disposable Firefox", driver.capabilities.get("browserVersion"))
    # A tab cannot exercise Firefox's intrinsic toolbar popup sizing.
    driver.execute_async_script("""
      const done = arguments[1];
      browser.storage.local.set({vtm_markers_v1: Array.from({length: 30}, (_, i) => ({
        ...arguments[0], id: 'panel-' + i, mediaId: 'SmokeTest' + String(i).padStart(2, '0'),
        title: 'Long title 影片'.repeat(15)
      }))}).then(done)
    """, result["markers"][0])
    driver.set_context("chrome")
    widget = "video-timeline-marker_erttyouo-browser-action"
    driver.execute_script("CustomizableUI.addWidgetToArea(arguments[0], 'nav-bar')", widget)
    for attempt in range(5):
        driver.execute_script("document.getElementById(arguments[0]).querySelector('toolbarbutton').click()", widget)
        panel = WebDriverWait(driver, 5).until(lambda d: d.execute_script("""
          return [...document.querySelectorAll('panel[panelopen] browser')].find(
            b => b.currentURI.spec.endsWith('/src/popup/popup.html'))
        """))
        time.sleep(0.6)  # Allow the native panel opening animation to finish.
        width = driver.execute_script("return arguments[0].getBoundingClientRect().width", panel)
        assert abs(width - 440) < 1, (attempt, width)
        driver.execute_script("arguments[0].closest('panel').hidePopup()", panel)
        time.sleep(0.3)
    print("PASS toolbar popup stays at 440px across five openings")
finally:
    driver.quit()
    download_dir.cleanup()
