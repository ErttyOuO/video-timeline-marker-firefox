"use strict";
// Offline positive regression tests. No real network or browser storage is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const KEY = "vtm_markers_v1", META = "vtm_sync_meta_v1", TRASH = "vtm_trash_v1", PURGE = "vtm_sync_pending_purge_v1";
const CONFIG = "vtm_google_drive_sync_config_v1", AUTH = "vtm_google_drive_sync_auth_v1";
const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve, reject; const promise = new Promise((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject}; };
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate, label = "condition") { for(let i=0;i<100;i++){if(predicate())return;await tick();}throw Error("Timed out: "+label); }
const event = () => {
  const handlers = new Set();
  return { handlers, addListener(fn){handlers.add(fn)}, removeListener(fn){handlers.delete(fn)}, emit(...args){return [...handlers].map(fn=>fn(...args))} };
};
function fixture(initial = {}) {
  const data = copy(initial), writes = [], alarms = new Map(), calls = [];
  const hooks = { beforeGet:null, beforeSet:null, consent:true, support:true, throwGetAll:false, throwContains:false, android:false, downloadError:null };
  const change = event(), onMessage = event(), onRemoved = event();
  const local = {
    async get(keys) {
      if(hooks.beforeGet) await hooks.beforeGet(keys);
      const result={};
      for(const key of Array.isArray(keys)?keys:keys==null?Object.keys(data):[keys]) if(Object.hasOwn(data,key))result[key]=copy(data[key]);
      return result;
    },
    async set(patch) {
      if(hooks.beforeSet) await hooks.beforeSet(patch);
      const changes={};
      for(const [key,value] of Object.entries(patch)){changes[key]={oldValue:copy(data[key]),newValue:copy(value)};data[key]=copy(value);}
      writes.push(copy(patch)); change.emit(changes,"local");
    },
    async remove(keys) { for(const key of Array.isArray(keys)?keys:[keys]){const oldValue=data[key];delete data[key];change.emit({[key]:{oldValue}},"local");} }
  };
  const browser = {
    storage:{local,onChanged:change},
    runtime:{onMessage,onStartup:event(),getPlatformInfo:async()=>({os:hooks.android?"android":"win"}), async sendMessage(message){ for(const listener of onMessage.handlers){const result=listener(message);if(result!==undefined)return await result;} throw Error("No handler: "+message.type); }},
    permissions:{onRemoved,async getAll(){if(hooks.throwGetAll)throw Error("unsupported");return hooks.support?{data_collection:hooks.consent?["authenticationInfo","websiteActivity","websiteContent"]:[]}:{}},async contains(){if(hooks.throwContains)throw Error("contains error");return hooks.consent},async request(){return hooks.consent}},
    alarms:{onAlarm:event(),async create(name,details){alarms.set(name,details)},async get(name){return alarms.get(name)},async clear(name){alarms.delete(name)}},
    i18n:{getMessage(k){return ({txtTitle:"Title",txtPlatform:"Platform",txtCreator:"Channel / streamer",txtMediaType:"Media type",txtDate:"Upload / live date",txtOriginalUrl:"Original URL",txtMarkerTimeHeading:"Marker time"})[k]||k}},
    downloads:{async download(options){calls.push(copy(options));if(hooks.downloadError)throw hooks.downloadError;return calls.length;}}
  };
  const blobs=[];
  class TestURL extends URL {}
  TestURL.createObjectURL=blob=>{blobs.push(blob);return "blob:fixture-"+blobs.length;};
  TestURL.revokeObjectURL=()=>{};
  const ctx=vm.createContext({browser,console:{log(){},warn(){},error(){}},URL:TestURL,URLSearchParams,Headers,Response,Blob,AbortController,TextEncoder,TextDecoder,crypto:webcrypto,btoa,atob,Date,Math,structuredClone,
    setTimeout:(fn,ms,...args)=>ms>10000?0:setTimeout(fn,ms,...args),clearTimeout, setInterval,clearInterval,
    fetch:async()=>{throw Error("Unexpected network request");},navigator:{userAgent:"Firefox"}});
  ctx.window=ctx;
  function load(file,transform=s=>s){const source=fs.readFileSync(path.join(ROOT,file),"utf8");vm.runInContext(transform(source),ctx,{filename:file});}
  function run(code){return vm.runInContext(code,ctx);}
  return {data,writes,calls,hooks,browser,ctx,load,run,blobs,alarms};
}
function marker(id, extra={}) {
  return {id,platform:"youtube",mediaType:"video",mediaId:"AbCdEfGhI12",title:"Example",creatorName:"Channel",canonicalUrl:"https://www.youtube.com/watch?v=AbCdEfGhI12",capturedAt:"2025-01-01T00:00:00.000Z",publishedAt:"2025-01-01",positionSeconds:10,note:"",timeline:{playerCurrentTime:10,duration:null},...extra};
}
function cloud(markers=[], versions={}, tombstones={}, purges={}){return {schemaVersion:1,markers,versions,tombstones,purges};}
function remote(payload, sources=null) {
  return {exists:true,file:{id:"primary"},etag:'"v1"',payload,duplicates:sources?Math.max(0,sources.length-1):0,sources:sources||[{file:{id:"primary"},etag:'"v1"',payload}]};
}
function engine(initial = {}, drive = {}, options={}) {
  const f=fixture({[KEY]:[],[CONFIG]:{enabled:true,autoSync:true},...initial});
  f.load("src/core/media-identity.js");f.load("src/import/import-utils.js");
  let generation=0, connected=options.connected!==false, connects=0, controller=new AbortController();
  const invalidate=()=>{generation++;controller.abort();controller=new AbortController();return generation;};
  const assertGen=g=>{if(g!==generation){const e=Error("oauth_session_changed");e.code=e.message;throw e;}};
  const mockAuth={CONFIG_KEY:CONFIG,AUTH_KEY:AUTH,DEFAULT_CLIENT_ID:"fake",getGeneration:()=>generation,assertGeneration:assertGen,signalFor(g){assertGen(g);return controller.signal;},
    async requireConsent(g){assertGen(g);if(!f.hooks.consent)throw Error("data_collection_permission_missing");},getState:async()=>({connected}),invalidateSession:invalidate,
    async clearLocalAuth(){invalidate();connected=false;},async disconnect(){invalidate();connected=false;},async connect(g){assertGen(g);connects++;connected=true;}};
  f.ctx.__VTM_SYNC__={auth:mockAuth,drive:{async readSyncFile(){return {exists:false,payload:null,sources:[]}},async createSyncFile(){},async updateSyncFile(){},...drive}};
  f.load("src/sync/sync-engine.js");
  return {...f,engine:f.ctx.__VTM_SYNC__.engine,drive:f.ctx.__VTM_SYNC__.drive,mutate:(op,args={})=>f.browser.runtime.sendMessage({type:"VTM_MARKER_MUTATE",op,...args}),setConnected(v){connected=v;},connects:()=>connects};
}
const tests=[];
function test(id,name,fn){tests.push({id,name,fn});}

test("VOD","Twitch session binding, tab discovery, rebinding and isolation",async()=>{
  const live=(id,extra={})=>marker(id,{platform:"twitch",mediaId:"kspksp",mediaType:"live",positionSeconds:7108,
    liveStartedAt:"2026-12-13T04:00:00Z",canonicalUrl:"https://www.twitch.tv/kspksp",...extra});
  const a=live("a"),b=live("b",{positionSeconds:20,liveStartedAt:"2026-12-13T04:00:12Z"});
  const f=engine({[KEY]:[a,b,live("c",{mediaId:"other"}),live("d",{liveStartedAt:"2026-12-13T05:00:00Z"}),
    live("e",{liveStartedAt:"2026-12-13"}),live("f",{liveStartedAt:"2026-12-13"})]});
  const m=f.ctx.__VTM_MEDIA__,info={id:"123456",channel:"kspksp",start:"2026-12-13T04:00:02Z"};
  assert.equal(m.vodId("https://www.twitch.tv/videos/123456?t=1m"),"123456");
  assert.equal(m.vodId("https://twitch.tv.example.org/videos/123456"),null);
  assert.equal(m.matchVod(a,[info,{...info,id:"345"}]),null);
  assert.equal(m.matchVod(a,[{...info,channel:"other"}]),null);
  assert.equal(m.matchVod(a,[{...info,start:"2026-12-13T05:00:00Z"}]),null);
  f.browser.tabs={query:async()=>[{id:2,url:"https://www.twitch.tv/videos/123456"}],sendMessage:async()=>info};
  const get=id=>f.data[KEY].find(m=>m.id===id);
  await f.mutate("add",{marker:live("new")});
  await until(()=>get("a").vodResolution?.vodId==="123456","auto-link live session");
  assert.equal(get("b").vodResolution.resolvedPositionSeconds,20);
  for(const id of ["c","d","e","f"])assert.ok(!get(id).vodResolution?.vodId);
  await f.mutate("adjust",{id:"a",delta:5});
  await f.mutate("bindVod",{id:"b",vodId:"789"});
  await f.mutate("bindVod",{id:"a",vodId:"123456",automatic:true});
  assert.equal(get("a").vodResolution.resolvedPositionSeconds,7113);
  assert.equal(get("a").vodResolution.vodId,"789");
  await f.mutate("add",{marker:live("later")});
  assert.equal(get("later").vodResolution.vodId,"789");
  f.load("src/background/background.js");
  await f.browser.runtime.sendMessage({type:"VTM_EXPORT",markerIds:["a","b"]});
  const utils=f.ctx.__VTM_IMPORT__;
  const restored=utils.buildMarkers(utils.parseTxt(await f.blobs[0].text(),"live.txt"));
  assert.deepEqual(Array.from(restored,m=>m.vodResolution.vodId),["789","789"]);
  await f.mutate("bindVod",{id:"e",vodId:"888"});
  assert.ok(!get("f").vodResolution?.vodId);
  await assert.rejects(f.mutate("bindVod",{id:"a",vodId:"javascript:alert(1)"}),/invalid_vod_binding/);
});

test("B01 B11","concurrent add, edits, increments and metadata",async()=>{
  const f=engine();
  await Promise.all([f.mutate("add",{marker:marker("A")}),f.mutate("add",{marker:marker("B")})]);
  const before=copy(f.data[META]);
  await Promise.all([f.mutate("adjust",{id:"A",delta:5}),f.mutate("adjust",{id:"A",delta:5}),f.mutate("update",{id:"B",patch:{note:"kept"}})]);
  assert.equal(f.data[KEY].length,2);assert.equal(f.data[KEY].find(m=>m.id==="A").positionSeconds,20);
  assert.equal(f.data[KEY].find(m=>m.id==="B").note,"kept");
  assert.ok(f.data[META].entries.A.updatedAt>before.entries.A.updatedAt);
  assert.ok(f.data[META].entries.B.updatedAt>before.entries.B.updatedAt);
  await f.mutate("add",{marker:marker("LIVE",{platform:"twitch",mediaType:"live",positionSeconds:60,timeline:{duration:null}})});
  assert.equal((await f.mutate("adjust",{id:"LIVE",delta:5})).positionSeconds,65);
  await f.mutate("add",{marker:marker("V",{positionSeconds:98,timeline:{duration:100}})});
  assert.equal((await f.mutate("adjust",{id:"V",delta:5})).positionSeconds,100);
  assert.equal((await f.mutate("adjust",{id:"V",delta:-200})).positionSeconds,0);
});
test("B14","atomic deletion failure and concurrent undo",async()=>{
  const f=engine();await f.mutate("add",{marker:marker("A")});
  let failed=false;f.hooks.beforeSet=async patch=>{if(!failed&&patch[TRASH]?.some(m=>m.id==="A")){failed=true;throw Error("disk failure");}};
  await assert.rejects(f.mutate("delete",{id:"A"}),/disk failure/);
  assert.equal(f.data[KEY][0].id,"A");assert.ok(!f.data[TRASH]?.length);
  f.hooks.beforeSet=null;
  const deleted=await f.mutate("delete",{id:"A"});assert.equal(deleted.length,1);assert.equal(f.data[TRASH][0].id,"A");assert.ok(f.data[META].entries.A.deletedAt);
  await Promise.all([f.mutate("add",{marker:marker("B")}),f.mutate("restore",{ids:["A"]})]);
  assert.deepEqual(f.data[KEY].map(m=>m.id).sort(),["A","B"]);
  assert.equal(f.data[TRASH].length,0);assert.equal(f.data[META].entries.A.deletedAt,null);
});
test("B01 B03","import uses latest state and honors deletion during file read",async()=>{
  const f=engine({[CONFIG]:{enabled:false}},{},{connected:false});
  await f.mutate("add",{marker:marker("A")});
  const startedAt=Date.now();
  const utils=f.ctx.__VTM_IMPORT__;
  const baseline=f.data[KEY].map(m=>({id:m.id,identity:utils.mediaIdentity(m,f.data[KEY]),seconds:utils.timelineSecond(m)}));
  await f.mutate("add",{marker:marker("C",{positionSeconds:30})});
  await f.mutate("delete",{id:"A"});await f.mutate("purge",{ids:["A"]});
  const stats=await f.mutate("import",{startedAt,baseline,incoming:[marker("A-import",{note:"do not resurrect"}),marker("D",{positionSeconds:40,note:"new import"})]});
  assert.equal(stats.skipped,1);assert.equal(stats.added,1);
  assert.deepEqual(f.data[KEY].map(m=>m.id).sort(),["C","D"]);
  assert.ok(f.data[META].entries.A.purgedAt);
});
test("B02","edits during download preserved; 412 retry re-reads current state",async()=>{
  const entered=deferred(),release=deferred();let reads=0,uploads=0,last;
  const a=marker("A"),d=marker("D",{positionSeconds:50});
  const f=engine({[KEY]:[a,d]},{
    async readSyncFile(){reads++;if(reads===1){entered.resolve();await release.promise;}return remote(cloud([a,d,marker("B",{positionSeconds:20}),...(reads>1?[marker("E",{positionSeconds:55})]:[])]));},
    async updateSyncFile(id,payload){uploads++;if(uploads===1){const e=Error("412");e.code="precondition_failed";throw e;}last=copy(payload);}
  });
  const sync=f.engine.runSync("test");await entered.promise;
  await f.mutate("add",{marker:marker("C",{positionSeconds:30})});
  await f.mutate("update",{id:"A",patch:{note:"new local"}});await f.mutate("delete",{id:"D"});
  release.resolve();await sync;
  assert.equal(reads,2);assert.equal(uploads,2);
  assert.deepEqual(f.data[KEY].map(m=>m.id).sort(),["A","B","C","E"]);
  assert.equal(f.data[KEY].find(m=>m.id==="A").note,"new local");
  assert.ok(last.tombstones.D);assert.equal(last.markers.find(m=>m.id==="A").note,"new local");
});
test("B03","offline purge survives second-source failure and newer stale device",async()=>{
  const x=marker("X",{note:"private note"});
  let sources=[{file:{id:"primary"},etag:'"p"',payload:cloud([x])},{file:{id:"secondary"},etag:'"s"',payload:cloud([x],{X:"2090-01-01T00:00:00Z"})}];
  let failSecond=true;
  const f=engine({[CONFIG]:{enabled:false}},{async readSyncFile(){return remote(sources[0].payload,sources.map(copy));},async updateSyncFile(id,payload){if(id==="secondary"&&failSecond)throw Error("offline");sources.find(s=>s.file.id===id).payload=copy(payload);}}, {connected:false});
  await f.mutate("add",{marker:x});await f.mutate("delete",{id:"X"});
  const purged=await f.mutate("purge",{ids:["X"]});assert.equal(purged.pending,1);assert.equal(f.data[TRASH].length,0);assert.ok(f.data[META].entries.X.purgedAt);
  f.setConnected(true);await f.browser.storage.local.set({[CONFIG]:{enabled:true,autoSync:true}});
  await assert.rejects(f.engine.runSync("retry"),/offline/);assert.ok(f.data[PURGE].X);assert.equal(f.data[KEY].length,0);
  failSecond=false;await f.engine.runSync("retry");
  assert.equal(Object.keys(f.data[PURGE]).length,0);
  for(const s of sources){assert.equal(s.payload.markers.length,0);assert.ok(s.payload.tombstones.X);assert.ok(s.payload.purges.X);}
  sources[1].payload=cloud([x],{X:"2099-01-01T00:00:00Z"});
  await f.engine.runSync("stale-device");assert.equal(f.data[KEY].length,0);assert.ok(f.data[META].entries.X.purgedAt);
  for(const s of sources)assert.equal(s.payload.markers.length,0);
  assert.equal((await f.mutate("restore",{ids:["X"]})).length,0);
});
test("B04","revocation while actual auth refresh is pending prevents Drive and stale token writes",async()=>{
  const f=fixture({[CONFIG]:{enabled:true,autoSync:true},[AUTH]:{refreshToken:"fake-refresh"},[KEY]:[marker("A")]});
  const started=deferred(),reply=deferred();const network=[];
  f.ctx.fetch=async(url,options)=>{network.push(String(url));if(String(url).includes("/token")){started.resolve(options.signal);return reply.promise;}throw Error("unexpected Drive request");};
  f.load("src/core/media-identity.js");f.load("src/import/import-utils.js");f.load("src/sync/google-auth.js");f.load("src/sync/google-drive.js");f.load("src/sync/sync-engine.js");
  const syncing=f.ctx.__VTM_SYNC__.engine.runSync("test");const observed=syncing.then(()=>false,()=>true);
  const signal=await started.promise;f.hooks.consent=false;
  f.browser.permissions.onRemoved.emit({data_collection:["websiteContent"]});
  await until(()=>!f.data[AUTH]&&f.data[CONFIG]?.enabled===false,"revoke completion");
  assert.equal(signal.aborted,true);
  reply.resolve(new Response(JSON.stringify({access_token:"fake-access",expires_in:3600,refresh_token:"rotated"}),{status:200,headers:{"Content-Type":"application/json"}}));
  assert.equal(await observed,true);assert.equal(network.length,1);assert.equal(f.data[AUTH],undefined);
  assert.equal(f.data[CONFIG].enabled,false);assert.equal(f.data[KEY].length,1);
});
test("B05","consent missing, denied, exceptions fail closed; local capture works",async()=>{
  for(const mode of ["unsupported","denied","getAll","contains"]){
    let reads=0;const f=engine({}, {async readSyncFile(){reads++;throw Error("should not read");}});
    if(mode==="unsupported")f.hooks.support=false;
    if(mode==="denied")f.hooks.consent=false;
    if(mode==="getAll")f.hooks.throwGetAll=true;
    if(mode==="contains")f.hooks.throwContains=true;
    await assert.rejects(f.engine.runSync("test"),/data_collection_permission_missing/);
    const result=await f.engine.connect();assert.equal(result.authError.code,"data_collection_permission_missing");
    assert.equal(f.connects(),0);assert.equal(reads,0);
    await f.mutate("add",{marker:marker(mode)});assert.equal(f.data[KEY].length,1);
  }
  let reads=0;const f=engine({}, {async readSyncFile(){reads++;return {exists:false,payload:null,sources:[]};}});
  await f.engine.runSync("granted");assert.equal(reads,1);
});
test("B06 B07","Drive pagination, multipart creation, legacy empty recovery and corrupt JSON rejection",async()=>{
  const f=fixture();
  const auth={getGeneration:()=>0,signalFor:()=>new AbortController().signal,requireConsent:async()=>{},assertGeneration(){},getAccessToken:async()=>"fake"};
  f.ctx.__VTM_SYNC__={auth};
  const calls=[];let corrupt=false, failCreate=true;
  const files=[{id:"valid",name:"video-timeline-marker-sync.json",modifiedTime:"2026-01-02",size:"80"},{id:"empty",name:"video-timeline-marker-sync.json",modifiedTime:"2026-01-01",size:"0",appProperties:{app:"video-timeline-marker",schema:"1"}}];
  f.ctx.fetch=async(url,options)=>{const u=new URL(url);calls.push({url:String(url),method:options.method||"GET",body:options.body,headers:options.headers});
    if(u.hostname==="www.googleapis.com"&&u.pathname==="/drive/v3/files"){
      const token=u.searchParams.get("pageToken");if(!token)return new Response(JSON.stringify({files:[files[0]],nextPageToken:"empty-page"}));
      if(token==="empty-page")return new Response(JSON.stringify({files:[],nextPageToken:"last"}));
      return new Response(JSON.stringify({files:[files[1]]}));
    }
    if(u.pathname.includes("/upload/")&&options.method==="POST"){
      if(failCreate){failCreate=false;throw Error("network");}return new Response(JSON.stringify({id:"new"}));
    }
    const id=u.pathname.split("/").pop();const file=files.find(x=>x.id===id);
    if(u.searchParams.get("alt")==="media"){const body=id==="empty"?(corrupt?"null":""):JSON.stringify(cloud([marker("A")]));return new Response(body,{headers:{etag:'"content-'+id+'"'}});}
    return new Response(JSON.stringify(file),{headers:{etag:'"meta-'+id+'"'}});
  };
  f.load("src/sync/google-drive.js");
  const drive=f.ctx.__VTM_SYNC__.drive;
  const state=await drive.readSyncFile();assert.equal(state.sources.length,2);assert.equal(state.sources[1].uninitialized,true);
  assert.equal(calls.filter(c=>new URL(c.url).pathname==="/drive/v3/files").length,3);
  await assert.rejects(drive.createSyncFile(cloud()),/network/);await drive.createSyncFile(cloud([marker("N")]));
  const creates=calls.filter(c=>c.method==="POST");assert.equal(creates.length,2);assert.match(creates[1].url,/uploadType=multipart/);assert.match(creates[1].body,/appDataFolder/);assert.match(creates[1].body,/"id":"N"/);
  corrupt=true;await assert.rejects(drive.readSyncFile(),/cloud_json_invalid/);
  const old=calls.length;await assert.rejects(drive.updateSyncFile("valid",cloud(),null),/drive_etag_missing/);assert.equal(calls.length,old);
});
test("B22","native login cancellation never launches fallback tab",async()=>{
  const f=fixture();let tabs=0,tokens=0;
  f.browser.identity={getRedirectURL:()=>"https://abc.extensions.allizom.org/",launchWebAuthFlow:async()=>{throw Error("User cancelled or denied access");}};
  f.browser.tabs={create:async()=>{tabs++;return {id:1}},update:async()=>{},remove:async()=>{},onRemoved:event()};
  f.browser.webNavigation={onBeforeNavigate:event()};
  f.ctx.fetch=async()=>{tokens++;throw Error("unexpected token");};
  f.load("src/sync/google-auth.js");await assert.rejects(f.ctx.__VTM_SYNC__.auth.connect(),/User cancelled/);
  assert.equal(tabs,0);assert.equal(tokens,0);
});
test("Issue #1","Firefox TXT filename safety, original metadata and bounded fallback",async()=>{
  const title="〖 歌回 〗挑戰只唱三個字的歌！ ║ 瑟思安Cesium\u200b";
  const f=fixture({[KEY]:[marker("issue1",{title})]});
  f.load("src/core/media-identity.js");f.load("src/background/background.js");
  const save=()=>f.browser.runtime.sendMessage({type:"VTM_EXPORT"});
  await save();
  assert.equal(f.calls.at(-1).filename,title.slice(0,-1)+" 2025-01-01.txt");
  assert.ok((await f.blobs[0].text()).includes(title));
  const clean=f.run("sanitizeFilename");
  assert.equal(clean("中文 日本語 한글 🎵👩‍💻\u202E\uFEFF"),"中文 日本語 한글 🎵👩💻");
  assert.equal(clean("CON.log"),"_CON.log");
  assert.equal(clean("a/b:c?*"),"a_b_c__");
  assert.ok(clean("\u200B...").length);
  for(const t of ["🎵".repeat(150),"歌".repeat(120),"a".repeat(119)+"🚀"]){
    assert.ok(Buffer.byteLength(clean(t))<=220);
    assert.doesNotMatch(clean(t),/\p{Cs}/u);
  }
  const attempts=[];
  f.browser.downloads.download=async options=>{
    attempts.push(options);
    if(attempts.length===1)throw Error("filename must not contain illegal characters");
    return 7;
  };
  await save();
  assert.equal(attempts.length,2);
  assert.equal(attempts[1].filename,"VTM-2025-01-01.txt");
  assert.equal(attempts[1].url,attempts[0].url);
  assert.equal(attempts[1].saveAs,true);
  let count=0;
  f.browser.downloads.download=async()=>{count++;throw Error("filename must not contain illegal characters");};
  await assert.rejects(save(),/illegal/);
  assert.equal(count,2);
});
test("B08 B09 B10 B21 B23","versioned TXT roundtrip, case, sessions, dates and download cancellation",async()=>{
  const note="first line\n[01:23]\n01:24\nAccuracy: exact\nNote: reserved\nTimestamp URL: https://example.com\nMarker time\n──────────\n\n中文 🚀 \"quote\" \\\\ \r\nlast line\n";
  const f=fixture({[KEY]:[marker("A",{note})]});
  f.load("src/core/media-identity.js");f.load("src/import/import-utils.js");f.load("src/background/background.js");
  const utils=f.ctx.__VTM_IMPORT__,media=f.ctx.__VTM_MEDIA__;
  await f.browser.runtime.sendMessage({type:"VTM_EXPORT"});assert.equal(f.blobs.length,1);
  const exported=await f.blobs[0].text();assert.ok(exported.includes("VTM-TXT: 2"));
  const parsed=utils.parseTxt(exported,"export.txt");assert.equal(parsed.markers.length,1);assert.equal(parsed.markers[0].note,note);assert.equal(parsed.markers[0].seconds,10);
  const rebuilt=utils.buildMarkers(parsed);assert.equal(rebuilt[0].publishedAt,"2025-01-01");assert.equal(rebuilt[0].note,note);
  const legacy=utils.parseTxt("Title: Legacy\nPlatform: youtube\nOriginal URL: https://www.youtube.com/watch?v=AbCdEfGhI12\nMarker time\n[00:10]\nNote: first\nsecond","legacy.txt");
  assert.equal(legacy.markers[0].note,"first\nsecond");
  const merged=utils.mergeMarkers([marker("A")],[marker("B",{mediaId:"aBcDeFgHi12",note:"distinct"})]);assert.equal(merged.markers.length,2);
  assert.notEqual(media.key(marker("a",{mediaId:null,canonicalUrl:"https://example.com/Case?v=Ab"})),media.key(marker("b",{mediaId:null,canonicalUrl:"https://example.com/case?v=ab"})));
  const conflict=utils.mergeMarkers([marker("A",{note:"one"})],[marker("B",{note:"two"})]);assert.equal(conflict.stats.conflicts,1);assert.equal(conflict.markers[0].note,"one");
  const live=(id,start,extra={})=>marker(id,{platform:"twitch",mediaType:"live",mediaId:"Channel",canonicalUrl:"https://www.twitch.tv/channel",publishedAt:null,liveStartedAt:start,...extra});
  const a=live("L1","2026-01-01T23:59:58Z"),b=live("L2","2026-01-02T00:00:03Z"),c=live("L3","2026-01-03T23:59:58Z");
  assert.equal(media.key(a,[a,b,c]),media.key(b,[a,b,c]));assert.notEqual(media.key(a,[a,b,c]),media.key(c,[a,b,c]));
  const assigned=media.assignSession(b,[a]);assert.equal(media.key(assigned,[a]),media.key(a,[a]));
  const legacyDate=live("L4","2026-01-01",{diagnostics:{imported:true}});assert.notEqual(media.key(a,[a,legacyDate]),media.key(legacyDate,[a,legacyDate]));
  await f.browser.storage.local.set({[KEY]:[a,b,c]});const result=await f.browser.runtime.sendMessage({type:"VTM_EXPORT"});assert.equal(result.files,2);
  for(const blob of f.blobs.slice(1)){const parsed=utils.parseTxt(await blob.text(),"twitch.txt");assert.ok(parsed.meta.liveSessionId);assert.ok(utils.buildMarkers(parsed).every(m=>m.liveSessionId));}
  for(const tz of ["Asia/Taipei","America/Los_Angeles","Pacific/Auckland","Pacific/Kiritimati"]){const old=process.env.TZ;process.env.TZ=tz;try{assert.equal(f.run('toDate("2026-10-03")'),"2026-10-03");assert.equal(utils.buildMarkers(utils.parseTxt("Title: D\nPlatform: youtube\nUpload / live date: 2026-10-03\nOriginal URL: https://www.youtube.com/watch?v=A\n[00:10]\nNote: d","date.txt"))[0].publishedAt,"2026-10-03");}finally{if(old===undefined)delete process.env.TZ;else process.env.TZ=old;}}
  f.hooks.downloadError=Error("User canceled");const before=f.calls.length;await assert.rejects(f.browser.runtime.sendMessage({type:"VTM_EXPORT"}),/canceled/);assert.equal(f.calls.length-before,1);
  f.hooks.downloadError=null;f.hooks.android=true;await f.browser.runtime.sendMessage({type:"VTM_EXPORT",markerIds:["L1"]});assert.equal(Object.hasOwn(f.calls.at(-1),"saveAs"),false);
});
test("B18","BFCache repeated pagehide/pageshow leaves exactly one refresh interval",async()=>{
  for(const platform of ["youtube","twitch"]){
    const f=fixture();const listeners={},docListeners={},intervals=new Set();let n=0;
    f.ctx.addEventListener=(name,fn)=>{(listeners[name]??=[]).push(fn);};
    f.ctx.setInterval=(fn,ms)=>{const id=++n;intervals.add(id);return id;};
    f.ctx.clearInterval=id=>intervals.delete(id);
    f.ctx.location={href:platform==="youtube"?"https://www.youtube.com/watch?v=A":"https://www.twitch.tv/channel"};
    const video={};
    f.ctx.document={getElementById:()=>({}),querySelector:()=>video,hidden:false,addEventListener:(name,fn)=>{(docListeners[name]??=[]).push(fn);}};
    f.ctx.__VTM__={platform:{[platform]:{detector:{isSupportedPage:()=>true,getVideoElement:()=>video},metadata:{read:()=>({mediaId:"A"})},timeline:{capture:()=>({positionSeconds:5}),attach(){},detach(){}}}},ui:{marker:{mount(){},isInlinePlacementValid:()=>true,setVisible(){}}}};
    f.load("src/content/"+platform+"-content.js");assert.equal(intervals.size,1);
    for(let i=0;i<4;i++){for(const fn of listeners.pagehide)fn({persisted:true});assert.equal(intervals.size,0);for(const fn of listeners.pageshow)fn({persisted:true});assert.equal(intervals.size,1);for(const fn of listeners.pageshow)fn({persisted:true});assert.equal(intervals.size,1);}
  }
});
test("B30","locale keys and placeholders match; required new messages present",async()=>{
  const read=locale=>JSON.parse(fs.readFileSync(path.join(ROOT,"_locales",locale,"messages.json"),"utf8"));
  const en=read("en"),keys=Object.keys(en).sort();
  for(const lang of ["zh_CN","zh_TW"]){const messages=read(lang);assert.deepEqual(Object.keys(messages).sort(),keys);for(const key of keys)assert.deepEqual(Object.keys(messages[key].placeholders||{}).sort(),Object.keys(en[key].placeholders||{}).sort());}
  for(const key of ["noteSaveFailed","purgePending","operationFailed","mediaMenu","popupSettings","filterAllChannels","syncConsentUnsupported"])assert.ok(en[key]?.message,key);
});
(async()=>{let passed=0;for(const {id,name,fn} of tests){try{await fn();passed++;console.log("PASS",id,name);}catch(error){console.error("FAIL",id,name,"\n",error.stack||error);process.exitCode=1;}}console.log(JSON.stringify({passed,failed:tests.length-passed,total:tests.length,root:ROOT}));})();
