#!/usr/bin/env python3
"""Real browser engines, isolated synthetic pages and mocked WebExtension APIs.
No production Twitch, YouTube, Google account or network access is needed.
Run: python tests/browser-regression.py --browser firefox [--root github-upload]
"""
import argparse
import json
import os
import re
import sys
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("--browser", choices=["firefox", "chromium"], default="firefox")
parser.add_argument("--root", default=str(Path(__file__).resolve().parents[1]))
args = parser.parse_args()
ROOT = Path(args.root).resolve()
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

KEY = "vtm_markers_v1"
TRASH = "vtm_trash_v1"
META = "vtm_sync_meta_v1"
CONFIG = "vtm_google_drive_sync_config_v1"
REPORT = "vtm_last_import_report_v1"

MOCK = r"""
({data, messages, language}) => {
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const event = () => {
    const handlers = new Set();
    return {handlers, addListener(fn){handlers.add(fn)}, removeListener(fn){handlers.delete(fn)}, emit(...args){for(const fn of [...handlers])fn(...args)}};
  };
  window.fixture = {data:clone(data), messages:[], alerts:[], failOps:[], failKeys:[], position:10,
    blockNote:null, writeWaiting:false, holdResponse:null, responseWaiting:false, holdNextGet:false, getWaiting:false};
  const f=window.fixture;
  const changed=event(), onMessage=event(), removed=event(), alarms=new Map();
  let generation=0;
  window.browser={
    storage:{
      onChanged:changed,
      local:{
        async get(keys){
          const result={};
          for(const key of Array.isArray(keys)?keys:keys==null?Object.keys(f.data):[keys])if(Object.hasOwn(f.data,key))result[key]=clone(f.data[key]);
          if(f.holdNextGet && (keys==="vtm_markers_v1" || Array.isArray(keys)&&keys.includes("vtm_markers_v1"))){
            f.holdNextGet=false;f.getWaiting=true;await new Promise(resolve=>f.releaseGet=resolve);
          }
          return result;
        },
        async set(patch){
          if(Object.keys(patch).some(key=>f.failKeys.includes(key)))throw Error("injected storage failure");
          if(f.blockNote&&patch.vtm_markers_v1?.some(m=>m.note===f.blockNote)){
            f.blockNote=null;f.writeWaiting=true;await new Promise(resolve=>f.releaseWrite=resolve);
          }
          const changes={};
          for(const [key,value] of Object.entries(patch)){changes[key]={oldValue:clone(f.data[key]),newValue:clone(value)};f.data[key]=clone(value);}
          changed.emit(changes,"local");
        },
        async remove(keys){for(const key of Array.isArray(keys)?keys:[keys])delete f.data[key];}
      }
    },
    runtime:{
      onMessage,onStartup:event(),
      getManifest:()=>({version:"test"}),
      getURL:()=> "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3C/svg%3E",
      getPlatformInfo:async()=>({os:"win"}),
      async sendMessage(message){
        f.messages.push(clone(message));
        if(f.failOps.includes(message.op))throw Error("injected "+message.op+" failure");
        for(const fn of onMessage.handlers){
          const result=fn(message);
          if(result!==undefined){
            const value=await result;
            if(f.holdResponse===message.op && message.op){
              f.holdResponse=null;f.responseWaiting=true;await new Promise(resolve=>f.releaseResponse=resolve);
            }
            return value;
          }
        }
        throw Error("no message handler: "+message.type);
      }
    },
    permissions:{onRemoved:removed,async getAll(){return {data_collection:[]}},async contains(){return true},async request(){if(f.permissionError)throw Error("consent API error");return true}},
    alarms:{onAlarm:event(),async get(key){return alarms.get(key)},async create(key,details){alarms.set(key,details)},async clear(key){alarms.delete(key)}},
    tabs:{query:async()=>[],create:async()=>({id:1}),update:async()=>{},sendMessage:async()=>({ok:false})},
    windows:{create:async()=>({id:1})},
    i18n:{getUILanguage:()=>language,getMessage(key,substitutions=[]){
      const item=messages[key];
      if(!item)return "";
      const values=Array.isArray(substitutions)?substitutions:[substitutions];
      return item.message.replace(/\$([A-Za-z0-9_]+)\$/g,(all,name)=>{
        const content=item.placeholders?.[name.toLowerCase()]?.content;
        if(!content)return all;
        return content.replace(/\$(\d+)/g,(_,n)=>String(values[Number(n)-1]??""));
      });
    }},
    downloads:{download:async()=>1}
  };
  window.alert=message=>f.alerts.push(String(message));
  window.confirm=()=>true;
  window.__VTM_SYNC__={
    auth:{CONFIG_KEY:"vtm_google_drive_sync_config_v1",getGeneration:()=>generation,assertGeneration(g){if(g!==generation)throw Error("oauth_session_changed")},
      getState:async()=>({connected:false}),invalidateSession:()=>++generation,clearLocalAuth:async()=>{generation++},disconnect:async()=>{generation++},connect:async()=>{}},
    drive:{readSyncFile:async()=>({exists:false,sources:[]}),createSyncFile:async()=>{},updateSyncFile:async()=>{}}
  };
}
"""

TWITCH = """<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#161616;color:white;font:16px Arial}
#player{position:relative;width:800px;height:450px;background:#232329}
#player:fullscreen{width:100%;height:100%}
video{width:100%;height:100%;background:#282828}
.controls{position:absolute;right:0;bottom:0;display:flex;gap:8px}
.player-controls__right-control-group{display:flex;gap:5px;align-items:center}
button{cursor:pointer}
.controls button{height:30px;min-width:30px}
[data-target=channel-header-right]{margin:12px;display:flex}
#follow-group{display:flex;gap:8px;align-items:center}
#follow-group button{height:36px;width:44px;border:0;border-radius:4px}
</style></head><body>
<div id="player" class="video-player" data-a-target="video-player"><video></video>
<div id="controls" class="controls"><div class="player-controls__right-control-group">
<div><button data-a-target="player-theatre-mode-button">T</button></div>
<div><button data-a-target="player-fullscreen-button" id="fs">F</button></div>
</div></div></div>
<div data-target="channel-header-right"><div id="follow-group"><div><button data-a-target="follow-button">Follow</button></div><div><button aria-label="Notification">N</button></div></div></div>
<script>document.getElementById('fs').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.getElementById('player').requestFullscreen();</script>
</body></html>"""

YOUTUBE = """<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font:16px Arial}#movie_player{position:relative;width:800px;height:450px;background:#222}video{width:100%;height:100%}.ytp-right-controls{position:absolute;bottom:0;right:0;display:flex}.ytp-button{height:40px;width:40px}
#owner{display:flex;align-items:center;gap:8px;margin:16px}#subscribe-button button{width:110px;height:40px;border-radius:20px}
</style></head><body><div id="movie_player" class="html5-video-player"><video class="html5-main-video"></video><div class="ytp-right-controls"><button class="ytp-button">Settings</button></div><div class="ytp-overlay-top-right"><div class="ytp-chrome-top-buttons"></div></div></div>
<ytd-watch-metadata><div id="owner"><span>Channel</span><div id="subscribe-button"><button>Subscribe</button></div></div></ytd-watch-metadata></body></html>"""

def source(rel):
    return (ROOT / rel).read_text(encoding="utf-8-sig")

def stripped_html(rel):
    text = source(rel)
    text = re.sub(r"<script\b[^>]*>.*?</script>", "", text, flags=re.S | re.I)
    return re.sub(r"<link\b[^>]*rel=[\"']stylesheet[\"'][^>]*>", "", text, flags=re.I)

def marker(id_, media="AbCdEfGhI12", pos=10, **extra):
    return dict(id=id_, platform="youtube", mediaType="video", mediaId=media, title="Title " + id_,
                creatorName="Creator", canonicalUrl="https://www.youtube.com/watch?v="+media,
                publishedAt="2025-01-01", capturedAt="2025-01-01T00:00:00Z", positionSeconds=pos,
                note="", timeline=dict(duration=None, playerCurrentTime=pos)) | extra

def wait(page, expression, timeout=5000):
    page.wait_for_function(expression, timeout=timeout)

def scripts(page, paths):
    for rel in paths:
        page.add_script_tag(path=str(ROOT / rel))

def styles(page, paths):
    for rel in paths:
        page.add_style_tag(path=str(ROOT / rel))

def setup(context, url, html, data=None, locale="en"):
    page = context.new_page()
    page.set_default_timeout(5000)
    page.route("**/*", lambda route: route.fulfill(status=200,content_type="text/html",body=html) if route.request.is_navigation_request() and route.request.url==url else route.abort())
    page.route("https://vtm.test/icons/icon-48.png", lambda route: route.fulfill(path=str(ROOT/"icons/icon-48.png")))
    page.goto(url, wait_until="load")
    messages=json.loads(source("_locales/"+locale+"/messages.json"))
    page.evaluate(MOCK, {"data":{KEY:[],CONFIG:{"enabled":False,"autoSync":True}, **(data or {})},"messages":messages,"language":locale.replace("_","-")})
    scripts(page, ["src/core/media-identity.js","src/import/import-utils.js","src/sync/sync-engine.js"])
    return page

def capture_setup(context, platform="twitch"):
    page=setup(context, "https://www.twitch.tv/fixture" if platform=="twitch" else "https://www.youtube.com/watch?v=AbCdEfGhI12", TWITCH if platform=="twitch" else YOUTUBE)
    scripts(page,["src/core/namespace.js","src/core/time-format.js","src/core/i18n.js","src/core/marker-store.js","src/core/confirm-dialog.js",
                  "src/platforms/"+platform+"/"+platform+"-detector.js"])
    if platform=="twitch":
        scripts(page,["src/platforms/twitch/twitch-metadata.js"])
        page.evaluate("""() => {const p=window.__VTM__.platform.twitch;p.timeline={attach(){},detach(){},capture(){return {mediaType:"live",positionSeconds:fixture.position,accuracy:"calibrated",liveStartedAt:"2026-01-01T10:00:00Z",timeline:{duration:null,playerCurrentTime:fixture.position,liveElapsed:fixture.position}}}}}""")
    else:
        page.evaluate("""() => {const p=window.__VTM__.platform.youtube;p.metadata={read(){return {mediaId:p.detector.getVideoId(),title:"YouTube",creatorName:"Creator",canonicalUrl:location.href}}};p.timeline={capture(){return {mediaType:"video",positionSeconds:fixture.position,accuracy:"exact",timeline:{duration:1000,playerCurrentTime:fixture.position}}}}}""")
    styles(page,["src/core/confirm-dialog.css","src/ui/marker-ui.css"])
    scripts(page,["src/ui/marker-ui.js","src/content/"+platform+"-content.js"])
    wait(page,"() => document.querySelector('#vtm-mark-button')?.classList.contains('vtm-inline-mounted')")
    return page

def create_marker(page, pos):
    page.evaluate("(pos)=>fixture.position=pos",pos)
    count=page.evaluate("fixture.data.vtm_markers_v1.length")
    page.locator("#vtm-mark-button").click()
    wait(page,"() => fixture.data.vtm_markers_v1.length === "+str(count+1)+" && document.querySelector('#vtm-panel').classList.contains('vtm-open') && !document.querySelector('#vtm-note').readOnly")
    return page.evaluate("fixture.data.vtm_markers_v1.at(-1).id")

def test_capture(context):
    page=capture_setup(context)
    try:
        a=create_marker(page,10)
        # B16: Old pending note takes longer than 5 seconds of playback.
        page.evaluate("fixture.blockNote='pending old note'")
        page.locator("#vtm-note").fill("pending old note")
        page.evaluate("fixture.position=60")
        page.locator("#vtm-mark-button").click()
        wait(page,"() => fixture.writeWaiting")
        page.evaluate("fixture.position=65;fixture.releaseWrite()")
        wait(page,"() => fixture.data.vtm_markers_v1.length===2&&!document.querySelector('#vtm-note').readOnly")
        assert page.evaluate("fixture.data.vtm_markers_v1.at(-1).positionSeconds")==60
        assert page.evaluate("fixture.data.vtm_markers_v1[0].note")=="pending old note"
        b=page.evaluate("fixture.data.vtm_markers_v1.at(-1).id")
        # B12: delay the response (not the committed mutation) until a new
        # marker becomes active. The late old result must not change its UI.
        page.evaluate("fixture.holdResponse='adjust'")
        page.locator("#vtm-time-plus").click()
        wait(page,"() => fixture.responseWaiting")
        c=create_marker(page,100)
        page.evaluate("fixture.releaseResponse()")
        page.wait_for_timeout(200)
        page.locator("#vtm-time-plus").click()
        wait(page,"() => fixture.data.vtm_markers_v1.at(-1).positionSeconds===105")
        assert page.evaluate("(id)=>fixture.data.vtm_markers_v1.find(m=>m.id===id).positionSeconds",b)==65
        # B12: failed new capture preserves old marker and old active ID.
        page.evaluate("fixture.position=200;fixture.failOps=['add']")
        page.locator("#vtm-mark-button").click()
        wait(page,"() => fixture.alerts.length>0&&!document.querySelector('#vtm-note').readOnly")
        page.evaluate("fixture.failOps=[]")
        page.locator("#vtm-time-plus").click()
        wait(page,"() => fixture.data.vtm_markers_v1.at(-1).positionSeconds===110")
        assert page.evaluate("fixture.data.vtm_markers_v1.length")==3
        # B13: failure cannot close or erase the draft; explicit retry works.
        page.evaluate("fixture.failOps=['update']")
        page.locator("#vtm-note").fill("draft retained after failure")
        page.locator("#vtm-note").press("Enter")
        wait(page,"() => document.querySelector('#vtm-save-status').classList.contains('vtm-save-error')")
        assert page.locator("#vtm-panel").evaluate("(e)=>e.classList.contains('vtm-open')")
        assert page.locator("#vtm-note").input_value()=="draft retained after failure"
        assert page.evaluate("fixture.data.vtm_markers_v1.at(-1).note")==""
        page.evaluate("fixture.failOps=[]")
        page.locator("#vtm-note").press("Enter")
        wait(page,"() => !document.querySelector('#vtm-panel').classList.contains('vtm-open')&&fixture.data.vtm_markers_v1.at(-1).note==='draft retained after failure'")
    finally:
        page.close()

def test_fullscreen(context):
    page=capture_setup(context)
    try:
        page.locator("#fs").click()
        wait(page,"() => document.fullscreenElement && document.querySelector('.player-controls__right-control-group #vtm-mark-button')")
        assert page.locator("#vtm-mark-button").evaluate("(e)=>e.dataset.vtmPlacement")== "twitch-fullscreen-controls"
        page.evaluate("document.getElementById('controls').style.visibility='hidden'")
        assert page.locator("#vtm-mark-button").evaluate("(e)=>getComputedStyle(e).visibility")=="hidden"
        page.evaluate("document.getElementById('controls').style.visibility='visible'")
        mid=create_marker(page,60)
        assert page.locator("#vtm-root").evaluate("(e)=>document.fullscreenElement.contains(e)")
        # A backdrop pointerdown shortly before timer expiry stops the auto
        # confirm; the ensuing click cancels rather than reaching the player.
        page.locator("#vtm-delete-current").click()
        page.locator(".vtm-confirm-overlay").wait_for(state="visible")
        page.mouse.move(5,5);page.mouse.down();page.wait_for_timeout(1150);page.mouse.up()
        wait(page,"() => !document.querySelector('.vtm-confirm-overlay')")
        assert page.evaluate("fixture.data.vtm_markers_v1.length")==1
        page.locator("#vtm-delete-current").click()
        page.locator(".vtm-confirm-cancel").click()
        assert page.evaluate("fixture.data.vtm_markers_v1.length")==1
        page.locator("#vtm-delete-current").click()
        page.keyboard.press("Escape")
        wait(page,"() => !document.querySelector('.vtm-confirm-overlay')")
        assert page.evaluate("fixture.data.vtm_markers_v1.length")==1
        # If the browser itself handled Escape by exiting fullscreen, enter
        # again before checking the confirm and undo paths.
        if not page.evaluate("!!document.fullscreenElement"):
            page.locator("#fs").click()
            wait(page,"() => !!document.fullscreenElement")
        # Clicking a native fullscreen control outside the note panel can
        # legitimately close it. Create a fresh marker for confirm/undo.
        new_id=create_marker(page,75)
        page.locator("#vtm-delete-current").click()
        page.locator(".vtm-confirm-danger").click()
        wait(page,"() => fixture.data.vtm_markers_v1.length===1 && fixture.data.vtm_trash_v1?.length===1")
        assert page.evaluate("fixture.data.vtm_markers_v1[0].id")==mid
        page.locator("#vtm-delete-undo").click()
        wait(page,"() => fixture.data.vtm_markers_v1.length===2 && fixture.data.vtm_trash_v1.length===0")
        assert page.evaluate("(id)=>fixture.data.vtm_markers_v1.some(m=>m.id===id)",new_id)
        if page.evaluate("!!document.fullscreenElement"):
            page.evaluate("document.exitFullscreen()")
        wait(page,"() => document.querySelector('#follow-group #vtm-mark-button')")
    finally:
        page.close()

def test_unsupported(context):
    page=capture_setup(context,"youtube")
    try:
        assert page.locator("#vtm-mark-button-player").count()==1
        page.evaluate("history.pushState({},'', '/results?search_query=test');window.dispatchEvent(new Event('yt-navigate-finish'))")
        wait(page,"() => !document.querySelector('#vtm-mark-button-player')")
        assert page.evaluate("window.__VTM__.ui.marker.openCapturePanel()")==False
        assert page.evaluate("fixture.data.vtm_markers_v1.length")==0
        page.evaluate("history.pushState({},'', '/watch?v=AbCdEfGhI12');window.dispatchEvent(new Event('yt-navigate-finish'))")
        wait(page,"() => document.querySelector('#vtm-mark-button-player')")
        assert page.locator("#vtm-mark-button-player").count()==1
    finally:
        page.close()

def popup_setup(context,data=None,locale="en"):
    page=setup(context,"https://vtm.test/popup.html",stripped_html("src/popup/popup.html"),data,locale)
    styles(page,["src/core/confirm-dialog.css","src/popup/popup.css"])
    scripts(page,["src/core/confirm-dialog.js","src/popup/popup.js"])
    wait(page,"() => document.querySelector('#list').children.length>0")
    return page

def test_popup(context):
    twitch=marker("T",platform="twitch",mediaType="live",mediaId="channel",canonicalUrl="https://www.twitch.tv/channel",liveStartedAt="2026-01-01T10:00:00Z")
    key="twitch:live:channel:start:2026-01-01T10:00:00.000Z"
    page=popup_setup(context,{KEY:[marker("A"),twitch],"vtm_popup_group_collapse_v1":{key:False},"vtm_popup_list_filter_v1":{"platform":"youtube","channel":"all"}})
    try:
        for width in (320, 390, 440, 800):
            page.set_viewport_size({"width": width, "height": 600})
            page.wait_for_function("w => innerWidth === w && document.body.clientWidth === Math.min(w, 440)", arg=width, timeout=3000)
            assert page.evaluate("document.body.scrollWidth <= document.body.clientWidth")
        assert page.locator(".filter-chip[data-filter=youtube]").evaluate("(e)=>e.classList.contains('is-active')")
        assert page.locator(".media-group").count()==1
        assert page.evaluate("(key)=>fixture.data.vtm_popup_group_collapse_v1[key]",key)==False
        page.locator("#filter-toolbar-toggle").click()
        page.locator(".filter-chip[data-filter=all]").click()
        wait(page,"() => document.querySelectorAll('.media-group').length===2")
        assert not page.locator(".media-group[data-platform=twitch]").evaluate("(e)=>e.classList.contains('is-collapsed')")
        # Repeat outside dismissal and Escape, no one-time handler loss.
        toggle=page.locator(".group-menu-toggle").first
        for _ in range(5):
            toggle.click();assert toggle.get_attribute("aria-expanded")=="true"
            page.locator("#popup-title").click();assert toggle.get_attribute("aria-expanded")=="false"
        toggle.click();page.keyboard.press("Escape");assert toggle.get_attribute("aria-expanded")=="false"
        # A focusable article reveals its action buttons for the next Tab.
        if page.locator(".item:visible").count()==0:
            page.locator(".group-toggle").first.click()
        item=page.locator(".item:visible").first
        item.focus()
        wait(page,"() => getComputedStyle(document.activeElement.querySelector('.actions')).visibility==='visible'")
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.classList.contains('open')")
        # Force an old render to resume after the latest render has committed.
        page.evaluate("() => {fixture.holdNextGet=true;window.staleRender=render();}")
        wait(page,"() => fixture.getWaiting")
        page.evaluate("(marker)=>{fixture.data.vtm_markers_v1=[marker]}",marker("NEW","NewVideoXYZ"))
        page.evaluate("render()")
        page.evaluate("fixture.releaseGet()")
        page.evaluate("window.staleRender")
        assert page.locator(".media-group").count()==1
        assert "Title NEW" in page.locator(".group-title").inner_text()
        # Failed native data consent request must not initiate OAuth.
        page.evaluate("fixture.permissionError=true")
        page.locator("#sync-panel-toggle").click()
        page.locator("#sync-connect").click()
        wait(page,"() => document.querySelector('#sync-error').textContent.length>0")
        assert not page.evaluate("fixture.messages.some(m=>m.type==='VTM_SYNC_CONNECT')")
    finally:
        page.close()

def test_import(context):
    page=setup(context,"https://vtm.test/import.html",stripped_html("src/import/import.html"))
    try:
        styles(page,["src/import/import.css"])
        scripts(page,["src/import/import.js"])
        for width in [320,360,390,620]:
            page.set_viewport_size({"width":width,"height":700})
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),width
            assert page.locator("#choose-files").bounding_box()["x"]>=0
            assert page.locator("#close-window").bounding_box()["x"]+page.locator("#close-window").bounding_box()["width"]<=width+1
        txt=b"Title: Fixture\nPlatform: youtube\nOriginal URL: https://www.youtube.com/watch?v=AbCdEfGhI12\nMarker time\n[00:10]\nNote: note"
        page.evaluate("fixture.failKeys=['vtm_last_import_report_v1']")
        page.locator("#import-files").set_input_files({"name":"example.txt","mimeType":"text/plain","buffer":txt})
        wait(page,"() => fixture.data.vtm_markers_v1.length===1&&!document.querySelector('#import-report').hidden&&!document.querySelector('#choose-files').disabled")
        assert page.locator("#import-progress").evaluate("(e)=>e.hidden")
        assert "report could not be saved" in page.locator("#import-report-summary").inner_text()
        page.evaluate("fixture.failOps=['import']")
        page.locator("#import-files").set_input_files({"name":"failure.txt","mimeType":"text/plain","buffer":txt})
        wait(page,"() => document.querySelector('#import-report').dataset.state==='error'&&!document.querySelector('#choose-files').disabled")
        assert page.evaluate("fixture.data.vtm_markers_v1.length")==1
        assert page.locator("#import-progress").evaluate("(e)=>e.hidden")
    finally:
        page.close()

def test_locales(context):
    for locale in ["en","zh_CN","zh_TW"]:
        page=popup_setup(context,{KEY:[marker("A")]},locale)
        try:
            msgs=json.loads(source("_locales/"+locale+"/messages.json"))
            for selector,key in [("#popup-settings-heading","popupSettings"),(".filter-chip[data-filter=all]","filterAll"),("#trash-empty","purgeAll"),("#batch-select-cancel","batchCancel"),("#delete-undo","undoDelete"),(".minus5","minusFiveSeconds")]:
                assert page.locator(selector).first.text_content()==msgs[key]["message"],(locale,selector)
            assert page.locator(".group-menu-toggle").get_attribute("aria-label")==msgs["mediaMenu"]["message"]
            assert page.locator("#filter-toolbar-toggle").get_attribute("aria-label")==msgs["filterTitle"]["message"]
        finally:
            page.close()

def test_vod_metadata(context):
    page=setup(context,"https://www.twitch.tv/videos/123456",'<link rel="canonical" href="https://www.twitch.tv/videos/123456"><a data-a-target="channel-name" href="/KspKsp">KSP</a><meta property="video:release_date" content="2026-12-13T04:00:00Z">')
    try:
        scripts(page,["src/core/namespace.js","src/platforms/twitch/twitch-detector.js","src/platforms/twitch/twitch-metadata.js"])
        assert page.evaluate("__VTM__.platform.twitch.metadata.vodInfo()")==dict(channel="kspksp",id="123456",start="2026-12-13T04:00:00Z")
        page.evaluate("history.replaceState({},'', '/videos/888')")
        assert page.evaluate("__VTM__.platform.twitch.metadata.vodInfo()") is None
    finally:
        page.close()

def test_vod(context):
    live=marker("T",platform="twitch",mediaType="live",mediaId="kspksp",pos=7108,
                canonicalUrl="https://www.twitch.tv/kspksp",liveStartedAt="2026-12-13T04:00:00Z")
    page=popup_setup(context,{KEY:[live]},"zh_TW")
    try:
        page.set_viewport_size({"width":320,"height":600})
        page.evaluate("window.opened=[]; browser.tabs.create=async({url})=>opened.push(url); void 0")
        if not page.locator(".item").first.is_visible(): page.locator(".group-toggle").first.click()
        def click_open():
            page.locator(".item").first.hover()
            page.locator(".item .open").first.click(timeout=3000)
        click_open()
        page.locator(".vod-picker input").fill("https://example.org/videos/100")
        page.locator(".vod-picker input").press("Enter")
        assert page.locator(".vod-picker [role=alert]").inner_text()
        assert page.evaluate("opened.length===0 && document.querySelector('dialog[open]').scrollWidth <= document.querySelector('dialog[open]').clientWidth")
        page.locator(".vod-picker input").fill("https://www.twitch.tv/videos/123456?t=5s")
        page.locator(".vod-picker input").press("Enter")
        wait(page,"()=>opened.length===1")
        click_open()
        wait(page,"()=>opened.length===2")
        assert page.evaluate("opened")==["https://www.twitch.tv/videos/123456?t=1h58m28s"]*2
        page.locator(".group-menu-toggle").click()
        page.locator(".group-menu button").first.click()
        page.locator(".vod-picker input").fill("789")
        page.locator(".vod-picker input").press("Enter")
        wait(page,"()=>opened.length===3")
        assert page.evaluate("opened[2]")=="https://www.twitch.tv/videos/789?t=1h58m28s"
    finally:
        page.close()

def test_frames(context):
    frames="vtm_local_frames_v1"
    page=capture_setup(context)
    try:
        page.evaluate("""() => {
          const c=window.scene=document.createElement("canvas"); c.width=640;c.height=360;
          const g=c.getContext("2d");
          const sky=g.createLinearGradient(0,0,0,360);
          sky.addColorStop(0,"#404598");sky.addColorStop(.55,"#ff9478");sky.addColorStop(1,"#352468");
          g.fillStyle=sky;g.fillRect(0,0,640,360);
          g.fillStyle="#fff0b3";g.beginPath();g.arc(345,158,66,0,7);g.fill();
          for(let i=0;i<3;i++){
            g.fillStyle=["#974673","#5a3672","#231f50"][i];
            g.beginPath();g.moveTo(0,360);
            for(let x=0;x<=640;x+=40)g.lineTo(x,165+i*56+45*Math.sin(x/85+i)+15*Math.cos(x/14));
            g.lineTo(640,360);g.fill();
          }
          const v=document.querySelector("video");v.muted=true;v.srcObject=c.captureStream(15);return v.play();
        }""")
        wait(page,"()=>document.querySelector('video').readyState>=2")
        page.evaluate("fixture.data.vtm_popup_thumbnail_settings_v1={save:false}")
        create_marker(page,1)
        assert not page.evaluate("fixture.data.vtm_local_frames_v1")
        page.evaluate("fixture.data.vtm_popup_thumbnail_settings_v1.save=true")
        create_marker(page,10)
        scripts(page,["src/content/popup-capture-bridge.js"])
        response=page.evaluate("browser.runtime.sendMessage({type:'VTM_CAPTURE_FROM_POPUP'})")
        assert response["frame"].startswith("data:image/jpeg;")
        cache=page.evaluate("fixture.data.vtm_local_frames_v1")
        assert len(cache)==1 and next(iter(cache.values())).startswith("data:image/jpeg;")
        page.evaluate("scene.getContext('2d').fillRect(0,0,640,360)")
        page.wait_for_timeout(150)
        create_marker(page,20)
        data=page.evaluate("fixture.data")
        assert data[frames]==cache and "data:image" not in json.dumps(data[KEY])
        page.evaluate("delete fixture.data.vtm_local_frames_v1;const ctx=scene.getContext('2d');ctx.fillStyle='black';ctx.fillRect(0,0,640,360)")
        page.wait_for_timeout(150)
        create_marker(page,25)
        assert not page.evaluate("fixture.data.vtm_local_frames_v1")
    finally:
        page.close()
    for item in data[KEY]:
        item.update(title="暮色山景｜週末直播",creatorName="Mountain Studio")
    data[KEY].append(marker("old",platform="twitch",mediaType="live",mediaId="kino",creatorName="Kino",title="週五雜談｜過往直播",canonicalUrl="https://www.twitch.tv/kino"))
    data["vtm_popup_group_collapse_v1"]={next(iter(cache)):True}
    page=popup_setup(context,data,"zh_TW")
    try:
        page.emulate_media(color_scheme="dark")
        page.set_viewport_size({"width":440,"height":500})
        wait(page,"()=>document.querySelector('img.group-thumbnail')?.naturalWidth===192")
        assert page.locator(".thumb-placeholder").count()==1
        if os.environ.get("VTM_PREVIEW"):
            page.mouse.move(430,490)
            page.screenshot(path=os.environ["VTM_PREVIEW"],clip={"x":0,"y":0,"width":440,"height":int(page.locator(".media-group").last.bounding_box()["y"]+page.locator(".media-group").last.bounding_box()["height"]+12)})
        page.locator("img.group-thumbnail").click()
        page.locator("#popup-settings-toggle").click()
        page.locator("#thumbnail-show").uncheck()
        wait(page,"()=>!document.querySelector('.group-thumbnail')")
        page.locator("#thumbnail-show").check()
        wait(page,"()=>document.querySelector('img.group-thumbnail')?.naturalWidth===192")
        page.locator("#thumbnail-clear").click()
        wait(page,"()=>document.querySelectorAll('.thumb-placeholder').length===2")
        assert not page.evaluate("fixture.data.vtm_local_frames_v1")
        assert page.evaluate("""async response=>{
          browser.tabs.query=async()=>[{id:2,url:"https://www.twitch.tv/fixture"}];
          browser.tabs.sendMessage=async(id,msg)=>msg.type==="VTM_CAPTURE_BRIDGE_PING"?{supported:true}:response;
          const result=await captureMarkerFromCurrentTab();
          return result.ok && !result.marker.frame && Object.values(fixture.data.vtm_local_frames_v1)[0]===response.frame;
        }""",response)
    finally:
        page.close()

tests=[
    ("THUMB","local first frame, settings, black video and fallback",test_frames),
    ("VOD","Twitch metadata and stale SPA rejection",test_vod_metadata),
    ("VOD","Twitch live binding and exact replay position",test_vod),
    ("B11 B12 B13 B16","capture snapshot, delayed response, failed add and draft retry",test_capture),
    ("B14 B15 B24","Twitch fullscreen control, backdrop/Cancel/Esc, confirm and undo",test_fullscreen),
    ("B17","YouTube unsupported navigation and stale button",test_unsupported),
    ("B05 B19 B25 B27 B28 B29","popup consent failure, latest render, keyboard, filters and menu",test_popup),
    ("B20 B26","import report failure and four viewport widths",test_import),
    ("B30","three locales in actual popup DOM",test_locales),
]

def main():
    passed=0
    with sync_playwright() as pw:
        typ=getattr(pw,args.browser)
        launch={"headless":True}
        if args.browser=="chromium" and not Path(typ.executable_path).exists():
            launch["executable_path"]=r"C:\Program Files\Google\Chrome\Application\chrome.exe"
        browser=typ.launch(**launch)
        try:
            print("ENGINE",args.browser,browser.version,flush=True)
            context=browser.new_context(viewport={"width":1000,"height":750},ignore_https_errors=True)
            try:
                for ids,name,test in tests:
                    try:
                        test(context);passed+=1;print("PASS",ids,name,flush=True)
                    except Exception:
                        print("FAIL",ids,name,flush=True);traceback.print_exc()
            finally:
                context.close()
        finally:
            browser.close()
    print(json.dumps({"passed":passed,"failed":len(tests)-passed,"engine":args.browser,"root":str(ROOT)},ensure_ascii=False),flush=True)
    return 0 if passed==len(tests) else 1

if __name__=="__main__":
    sys.exit(main())
