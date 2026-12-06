#!/usr/bin/env python3
"""Smoke test the actual unsigned release XPI, in a disposable Firefox profile.
Requires selenium, Firefox and geckodriver already installed. Never signs in or
uses the user's normal Firefox profile. Run: python tests/xpi-smoke.py
"""
import argparse
import json
import os
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--xpi", default=str(ROOT / "xpi/video-timeline-marker-firefox-v1.5.0.xpi"))
parser.add_argument("--driver", default="")
parser.add_argument("--firefox", default="")
args = parser.parse_args()
xpi = Path(args.xpi).resolve(strict=True)
uuid = "a7be1200-18fa-4481-9529-76a05b5ae038"
addon_id = "video-timeline-marker@erttyouo"
options = Options()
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
    assert driver.execute_script("return browser.runtime.getManifest().version") == "1.5.0"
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
    open_extension_page("src/import/import.html")
    WebDriverWait(driver, 10).until(lambda d: d.execute_script("return typeof browser !== 'undefined' && document.readyState === 'complete'"))
    assert driver.execute_script("return browser.runtime.getManifest().version") == "1.5.0"
    print("PASS actual XPI import page loads in disposable Firefox", driver.capabilities.get("browserVersion"))
finally:
    driver.quit()
