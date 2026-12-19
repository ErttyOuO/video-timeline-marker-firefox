(() => {
  const root = globalThis;
  const ns = root.__VTM_SYNC__ = root.__VTM_SYNC__ || {};

  const MARKER_KEY = "vtm_markers_v1";
  const META_KEY = "vtm_sync_meta_v1";
  const DEVICE_KEY = "vtm_sync_device_id_v1";
  const TRASH_KEY = "vtm_trash_v1";
  const PURGE_KEY = "vtm_sync_pending_purge_v1";
  const TRASH_TTL = 30 * 24 * 60 * 60 * 1000;
  const CONFIG_KEY = ns.auth.CONFIG_KEY;
  const SCHEMA_VERSION = 1;
  const PERIODIC_ALARM = "vtm-google-drive-sync-periodic";
  const DEBOUNCE_ALARM = "vtm-google-drive-sync-debounce";
  const PERIOD_MINUTES = 15;
  const DEBOUNCE_MS = 6000;
  const DATA_COLLECTION_TYPES = ["authenticationInfo", "websiteActivity", "websiteContent"];

  let syncPromise = null;
  // All local data writers, including sync commits, share one background queue.
  // Network requests are deliberately outside this queue.
  let dataQueue = Promise.resolve();
  let syncAgain = false;
  let syncGeneration = null;
  let configQueue = Promise.resolve();
  let lifecycleQueue = Promise.resolve();
  let disconnectInProgress = null;
  const guard = generation => ns.auth.assertGeneration(generation);
  function withLifecycle(task) {
    const result = lifecycleQueue.then(task);
    lifecycleQueue = result.catch(() => {});
    return result;
  }
  function withDataLock(task) {
    const result = dataQueue.then(task);
    dataQueue = result.catch(() => {});
    return result;
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function serializeError(error, fallback = "sync_failed") {
    const rawCode = String(error?.code || error?.message || fallback || "sync_failed");
    const code = rawCode.replace(/^Error:\s*/i, "").trim() || fallback;
    return {
      code,
      message: String(error?.message || code),
      detail: String(error?.detail || ""),
      httpStatus: Number.isFinite(Number(error?.httpStatus)) ? Number(error.httpStatus) : null,
      at: nowIso()
    };
  }

  function validIso(value, fallback = "1970-01-01T00:00:00.000Z") {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toISOString() : fallback;
  }

  function compareIso(a, b) {
    return new Date(validIso(a)).getTime() - new Date(validIso(b)).getTime();
  }

  function nextVersionIso(entryRaw = null, candidateRaw = null) {
    const entry = entryRaw && typeof entryRaw === "object" ? entryRaw : {};
    const candidateMs = new Date(validIso(candidateRaw || nowIso())).getTime();
    const previousMs = Math.max(
      entry.updatedAt ? new Date(validIso(entry.updatedAt)).getTime() : 0,
      entry.deletedAt ? new Date(validIso(entry.deletedAt)).getTime() : 0
    );
    return new Date(Math.max(candidateMs, previousMs + 1)).toISOString();
  }

  function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === "object") {
      const result = {};
      for (const key of Object.keys(value).sort()) result[key] = canonicalize(value[key]);
      return result;
    }
    return value;
  }

  function canonicalString(value) {
    return JSON.stringify(canonicalize(value));
  }

  function markersSignature(markers) {
    const list = Array.isArray(markers) ? markers : [];
    return canonicalString(list);
  }

  function markerTimestamp(marker) {
    return validIso(marker?.updatedAt || marker?.capturedAt || marker?.publishedAt || marker?.liveStartedAt || nowIso(), nowIso());
  }

  function defaultConfig() {
    return {
      schemaVersion: 1,
      enabled: false,
      autoSync: true,
      lastSyncAt: null,
      lastError: null,
      lastStats: null
    };
  }

  async function getConfig() {
    const result = await browser.storage.local.get(CONFIG_KEY);
    const stored = result[CONFIG_KEY];
    const source = stored && typeof stored === "object" ? stored : {};
    const { clientId: _legacyClientId, ...rest } = source;
    return { ...defaultConfig(), ...rest };
  }

  async function saveConfig(patch, generation = ns.auth.getGeneration()) {
    const result = configQueue.then(async () => {
      guard(generation);
      const current = await getConfig();
      guard(generation);
      const next = { ...current, ...patch, schemaVersion: 1 };
      await browser.storage.local.set({ [CONFIG_KEY]: next });
      guard(generation);
      await configurePeriodicAlarm(next);
      return next;
    });
    configQueue = result.catch(() => {});
    return result;
  }

  async function getDeviceId() {
    const result = await browser.storage.local.get(DEVICE_KEY);
    if (result[DEVICE_KEY]) return result[DEVICE_KEY];
    const id = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    await browser.storage.local.set({ [DEVICE_KEY]: id });
    return id;
  }

  function emptyMeta() {
    return { schemaVersion: SCHEMA_VERSION, entries: {} };
  }

  async function readLocalState() {
    const result = await browser.storage.local.get([MARKER_KEY, META_KEY, TRASH_KEY, PURGE_KEY]);
    const markers = Array.isArray(result[MARKER_KEY]) ? result[MARKER_KEY] : [];
    const rawMeta = result[META_KEY];
    const meta = rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta)
      ? { schemaVersion: SCHEMA_VERSION, entries: { ...(rawMeta.entries || {}) } }
      : emptyMeta();

    let changed = false;
    const liveIds = new Set();
    for (const marker of markers) {
      if (!marker?.id) continue;
      liveIds.add(marker.id);
      const entry = meta.entries[marker.id];
      if (!entry || (!entry.updatedAt && !entry.deletedAt)) {
        meta.entries[marker.id] = { updatedAt: markerTimestamp(marker), deletedAt: null };
        changed = true;
      } else if (entry.deletedAt && compareIso(entry.deletedAt, entry.updatedAt) < 0) {
        meta.entries[marker.id] = { ...entry, deletedAt: null };
        changed = true;
      }
    }

    // A metadata entry that used to be live but no longer has a local marker is
    // itself evidence of a local deletion. Record the tombstone here as a second
    // line of defense in case a manual sync starts before storage.onChanged has
    // finished processing the marker-array deletion.
    const oldTrash = Array.isArray(result[TRASH_KEY]) ? result[TRASH_KEY] : [];
    const trashById = new Map(oldTrash.filter(item => item?.id).map(item => [item.id, item]));
    for (const [id, entryRaw] of Object.entries(meta.entries)) {
      if (liveIds.has(id)) continue;
      const entry = entryRaw && typeof entryRaw === "object" ? entryRaw : {};
      if (entry.updatedAt && !entry.deletedAt) {
        meta.entries[id] = { updatedAt: validIso(entry.updatedAt), deletedAt: nextVersionIso(entry, validIso(trashById.get(id)?.deletedAt, validIso(entry.updatedAt))) };
        changed = true;
      }
    }

    // Old trash entries may predate reliable tombstone writes. Infer missing
    // deletion evidence without changing IDs, notes or captured timestamps.
    for (const item of (Array.isArray(result[TRASH_KEY]) ? result[TRASH_KEY] : [])) {
      if (!item?.id || liveIds.has(item.id)) continue;
      const previous = meta.entries[item.id] || {};
      if (!previous.deletedAt) meta.entries[item.id] = { ...previous, deletedAt: validIso(item.deletedAt, nowIso()) };
    }
    for (const [id, version] of Object.entries(result[PURGE_KEY] || {})) {
      const previous = meta.entries[id] || {};
      meta.entries[id] = { ...previous, deletedAt: previous.deletedAt || validIso(version), purgedAt: previous.purgedAt || validIso(version) };
    }
    return { markers, meta, rawMeta, trash: Array.isArray(result[TRASH_KEY]) ? result[TRASH_KEY] : [] };
  }

  function normalizeCloudPayload(payload) {
    if (!payload) {
      return { schemaVersion: SCHEMA_VERSION, markers: [], versions: {}, tombstones: {}, purges: {} };
    }
    if (Number(payload.schemaVersion) !== SCHEMA_VERSION) {
      const error = new Error("cloud_schema_unsupported");
      error.code = "cloud_schema_unsupported";
      throw error;
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      markers: Array.isArray(payload.markers) ? payload.markers.filter((marker) => marker?.id) : [],
      versions: payload.versions && typeof payload.versions === "object" && !Array.isArray(payload.versions) ? payload.versions : {},
      tombstones: payload.tombstones && typeof payload.tombstones === "object" && !Array.isArray(payload.tombstones) ? payload.tombstones : {},
      purges: payload.purges && typeof payload.purges === "object" && !Array.isArray(payload.purges) ? payload.purges : {}
    };
  }

  function sideEvents(markers, versions, tombstones) {
    const map = new Map();
    for (const marker of markers || []) {
      if (!marker?.id) continue;
      map.set(marker.id, {
        id: marker.id,
        deleted: false,
        version: validIso(versions?.[marker.id] || markerTimestamp(marker)),
        marker
      });
    }
    for (const [id, deletedAtRaw] of Object.entries(tombstones || {})) {
      const deletedAt = validIso(deletedAtRaw);
      const current = map.get(id);
      if (!current || compareIso(deletedAt, current.version) >= 0) {
        map.set(id, { id, deleted: true, version: deletedAt, marker: null });
      }
    }
    return map;
  }

  function localEvents(local) {
    const versions = {};
    const tombstones = {};
    for (const [id, entryRaw] of Object.entries(local.meta.entries || {})) {
      const entry = entryRaw && typeof entryRaw === "object" ? entryRaw : {};
      if (entry.updatedAt) versions[id] = validIso(entry.updatedAt);
      if (entry.deletedAt) tombstones[id] = validIso(entry.deletedAt);
    }
    return sideEvents(local.markers, versions, tombstones);
  }

  function cloudEvents(cloud) {
    return sideEvents(cloud.markers, cloud.versions, cloud.tombstones);
  }

  function chooseEvent(localEvent, cloudEvent) {
    if (!localEvent) return cloudEvent;
    if (!cloudEvent) return localEvent;
    const order = compareIso(localEvent.version, cloudEvent.version);
    if (order > 0) return localEvent;
    if (order < 0) return cloudEvent;

    if (localEvent.deleted !== cloudEvent.deleted) {
      return localEvent.deleted ? localEvent : cloudEvent;
    }
    if (localEvent.deleted) return localEvent;

    const localPayload = canonicalString(localEvent.marker);
    const cloudPayload = canonicalString(cloudEvent.marker);
    return localPayload >= cloudPayload ? localEvent : cloudEvent;
  }

  // Optional clocks on live records only. A legacy writer that changed the
  // record version without refreshing the clocks gets whole-record semantics.
  function fieldTimes(event) {
    const times = event.marker.fieldTimes;
    if (times?.version === event.version && ["note", "position"].every(key =>
      times[key] && validIso(times[key], null) === times[key] && compareIso(times[key], event.version) <= 0)) return times;
    return { note: event.version, position: event.version };
  }

  function mergeLiveFields(a, b, winner) {
    const left = fieldTimes(a), right = fieldTimes(b);
    const marker = { ...winner.marker };
    const times = { version: winner.version };
    for (const [key, fields] of Object.entries({
      note: ["note"],
      position: ["positionSeconds", "timeline", "vodResolution"]
    })) {
      const order = compareIso(left[key], right[key]);
      const source = order > 0 ? a : order < 0 ? b : winner;
      times[key] = order > 0 ? left[key] : right[key];
      for (const field of fields) {
        if (Object.hasOwn(source.marker, field)) marker[field] = source.marker[field];
        else delete marker[field];
      }
    }
    marker.fieldTimes = times;
    return marker;
  }

  function mergeStates(local, cloud) {
    const localMap = localEvents(local);
    const cloudMap = cloudEvents(cloud);
    const purges = { ...(cloud.purges || {}) };
    for (const [id, entry] of Object.entries(local.meta.entries || {})) {
      if (entry?.purgedAt && (!purges[id] || compareIso(entry.purgedAt, purges[id]) > 0)) purges[id] = validIso(entry.purgedAt);
    }
    const ids = new Set([...localMap.keys(), ...cloudMap.keys(), ...Object.keys(purges)]);
    const markers = [];
    const meta = emptyMeta();
    const versions = {};
    const tombstones = {};
    let fromLocal = 0;
    let fromCloud = 0;
    let deleted = 0;

    for (const id of ids) {
      const localEvent = localMap.get(id);
      const cloudEvent = cloudMap.get(id);
      let chosen = chooseEvent(localEvent, cloudEvent);
      if (purges[id]) {
        // Permanent deletion wins even if an offline device edited its stale
        // copy later. Retain only ID + versions, never marker content.
        const version = [purges[id], localEvent?.version, cloudEvent?.version].filter(Boolean).sort((a,b) => compareIso(b,a))[0];
        chosen = { id, deleted: true, version: validIso(version), marker: null };
      }
      if (!chosen) continue;

      if (chosen === localEvent && chosen !== cloudEvent) fromLocal += 1;
      if (chosen === cloudEvent && chosen !== localEvent) fromCloud += 1;

      if (chosen.deleted) {
        deleted += 1;
        tombstones[id] = chosen.version;
        meta.entries[id] = { updatedAt: null, deletedAt: chosen.version, ...(purges[id] ? { purgedAt: purges[id] } : {}) };
      } else {
        const mergeFields = localEvent && cloudEvent && !localEvent.deleted && !cloudEvent.deleted &&
          (localEvent.marker.fieldTimes || cloudEvent.marker.fieldTimes);
        markers.push(mergeFields ? mergeLiveFields(localEvent, cloudEvent, chosen) : chosen.marker);
        versions[id] = chosen.version;
        meta.entries[id] = { updatedAt: chosen.version, deletedAt: null };
      }
    }

    markers.sort((a, b) => {
      const timeOrder = compareIso(a?.capturedAt, b?.capturedAt);
      if (timeOrder !== 0) return timeOrder;
      return String(a?.id || "").localeCompare(String(b?.id || ""));
    });

    return {
      markers,
      meta,
      cloudCore: { schemaVersion: SCHEMA_VERSION, markers, versions, tombstones, purges },
      stats: { live: markers.length, tombstones: deleted, fromLocal, fromCloud }
    };
  }

  function cloudCore(payload) {
    const normalized = normalizeCloudPayload(payload);
    return {
      schemaVersion: SCHEMA_VERSION,
      markers: normalized.markers,
      versions: normalized.versions,
      tombstones: normalized.tombstones,
      purges: normalized.purges
    };
  }

  function cloudAsLocalState(payload) {
    const cloud = normalizeCloudPayload(payload);
    const meta = emptyMeta();
    for (const marker of cloud.markers) {
      const version = validIso(cloud.versions[marker.id] || markerTimestamp(marker));
      meta.entries[marker.id] = { updatedAt: version, deletedAt: null };
    }
    for (const [id, deletedAtRaw] of Object.entries(cloud.tombstones)) {
      const deletedAt = validIso(deletedAtRaw);
      const entry = meta.entries[id];
      if (!entry || compareIso(deletedAt, entry.updatedAt) >= 0) {
        meta.entries[id] = { updatedAt: entry?.updatedAt || null, deletedAt };
      }
    }
    for (const [id, purgedAt] of Object.entries(cloud.purges || {})) {
      meta.entries[id] = { ...(meta.entries[id] || {}), purgedAt: validIso(purgedAt), deletedAt: meta.entries[id]?.deletedAt || validIso(purgedAt) };
    }
    return { markers: cloud.markers, meta };
  }

  function mergeCloudPayloads(payloads) {
    const list = Array.isArray(payloads) ? payloads : [];
    if (!list.length) return normalizeCloudPayload(null);

    let combined = cloudCore(list[0]);
    for (let index = 1; index < list.length; index += 1) {
      const merged = mergeStates(cloudAsLocalState(combined), normalizeCloudPayload(list[index]));
      combined = merged.cloudCore;
    }
    return normalizeCloudPayload(combined);
  }

  async function applyMergedLocal(merged, currentLocal, generation) {
    const markersChanged = canonicalString(currentLocal.markers) !== canonicalString(merged.markers);
    const metaChanged = canonicalString(currentLocal.rawMeta) !== canonicalString(merged.meta);
    const live = new Set(merged.markers.map(m => m.id));
    const permanent = merged.cloudCore.purges || {};
    const trashCutoff = Date.now() - TRASH_TTL;
    const trash = currentLocal.trash.filter(m => !live.has(m.id) && !permanent[m.id] && Date.parse(m.deletedAt) > trashCutoff);
    const retained = new Set(trash.map(m => m.id));
    for (const marker of currentLocal.markers) {
      if (!live.has(marker.id) && !permanent[marker.id] && !retained.has(marker.id)) {
        const deletedAt = merged.meta.entries[marker.id]?.deletedAt || nowIso();
        if (Date.parse(deletedAt) > trashCutoff) trash.push({ ...marker, deletedAt });
      }
    }
    if (!markersChanged && !metaChanged && canonicalString(trash) === canonicalString(currentLocal.trash)) return false;
    guard(generation);
    await browser.storage.local.set({ [MARKER_KEY]: merged.markers, [META_KEY]: merged.meta, [TRASH_KEY]: trash });
    guard(generation);
    return true;
  }

  function adjustedMarker(marker, delta) {
    const value = marker.vodResolution?.resolvedPositionSeconds ?? marker.positionSeconds ?? marker.timeline?.playerCurrentTime;
    if (value == null || !Number.isFinite(Number(value)) || !Number.isFinite(Number(delta))) return null;
    const current = Number(value);
    let next = Math.max(0, current + Number(delta));
    const duration = marker.timeline?.duration;
    if (!(marker.platform === "twitch" && marker.mediaType === "live") && duration != null && Number.isFinite(Number(duration)) && Number(duration) >= 0) next = Math.min(next, Number(duration));
    const updated = { ...marker, positionSeconds: next, timeline: { ...marker.timeline,
      estimatedVodPosition: next,
      manualAdjustmentSeconds: Number(marker.timeline?.manualAdjustmentSeconds || 0) + next - current
    } };
    if (marker.vodResolution?.resolvedPositionSeconds != null) updated.vodResolution = { ...marker.vodResolution, resolvedPositionSeconds: next };
    return updated;
  }

  // Keep frame bytes out of marker records, exports and Drive payloads.
  async function cacheFrame(marker, frame) {
    if (typeof frame !== "string" || frame.length > 24000 || !frame.startsWith("data:image/jpeg;base64,")) return;
    const key = globalThis.__VTM_MEDIA__.key(marker);
    const frames = "vtm_local_frames_v1";
    const settings = "vtm_popup_thumbnail_settings_v1";
    const data = await browser.storage.local.get([settings, frames]);
    const cache = data[frames] || {};
    if (data[settings]?.save === false || cache[key]) return;
    const recent = Object.fromEntries(Object.entries(cache).slice(-99));
    recent[key] = frame;
    await browser.storage.local.set({ [frames]: recent });
  }

  async function mutate(message) {
    const result = await withDataLock(async () => {
      const local = await readLocalState();
      const stored = await browser.storage.local.get([TRASH_KEY, PURGE_KEY]);
      let markers = local.markers.slice();
      const meta = { schemaVersion: SCHEMA_VERSION, entries: { ...local.meta.entries } };
      let trash = Array.isArray(stored[TRASH_KEY]) ? stored[TRASH_KEY].filter(item => Date.parse(item.deletedAt) > Date.now() - TRASH_TTL) : [];
      const pending = { ...(stored[PURGE_KEY] || {}) };
      const ids = new Set((message.ids || (message.id ? [message.id] : [])).filter(Boolean));
      const old = new Map(markers.map(m => [m.id, m]));
      let output;
      switch (message.op) {
        case "add": {
          const marker = message.marker;
          if (!marker?.id || old.has(marker.id) || meta.entries[marker.id]?.deletedAt) throw new Error("marker_id_conflict");
          output = globalThis.__VTM_MEDIA__?.assignSession(marker, markers) || marker;
          const media = globalThis.__VTM_MEDIA__;
          if (media.twitchLive(output) && !output.vodResolution?.vodId) {
            const peers = media.livePeers(output, [...markers, output]);
            const ids = new Set(peers.map(m => media.vodId(m.vodResolution?.vodId)).filter(Boolean));
            if (ids.size === 1) output = media.bind(output, [...ids][0]);
          }
          markers.push(output);
          break;
        }
        case "bindVod": {
          const media = globalThis.__VTM_MEDIA__;
          const target = old.get(message.id);
          const id = message.vodId === null ? null : media.vodId(message.vodId);
          if (!media.twitchLive(target) || (!id && message.vodId !== null)) throw new Error("invalid_vod_binding");
          const peers = media.livePeers(target, markers);
          if (message.automatic && peers.some(m => m.vodResolution?.vodId)) return { output: target, changed: false };
          const group = new Set(peers);
          markers = markers.map(m => group.has(m) ? media.bind(m, id) : m);
          output = markers.find(m => m.id === target.id);
          break;
        }
        case "update":
        case "adjust": {
          const index = markers.findIndex(m => m.id === message.id);
          if (index < 0) return { output: null, changed: false };
          const marker = markers[index];
          output = message.op === "adjust" ? adjustedMarker(marker, message.delta) : { ...marker, ...message.patch, id: marker.id };
          if (!output) return { output: null, changed: false };
          markers[index] = output;
          break;
        }
        case "delete": {
          output = markers.filter(m => ids.has(m.id));
          markers = markers.filter(m => !ids.has(m.id));
          const deleted = new Set(output.map(m => m.id));
          trash = [...trash.filter(m => !deleted.has(m.id)), ...output.map(m => ({ ...m, deletedAt: nowIso() }))];
          break;
        }
        case "restore": {
          output = [];
          for (const item of trash) {
            if (!ids.has(item.id) || old.has(item.id) || pending[item.id] || meta.entries[item.id]?.purgedAt) continue;
            const { deletedAt, ...marker } = item;
            markers.push(marker);
            output.push(marker);
          }
          const restored = new Set(output.map(m => m.id));
          trash = trash.filter(m => !restored.has(m.id));
          break;
        }
        case "pruneTrash":
          output = trash;
          break;
        case "purge": {
          const removed = trash.filter(m => ids.has(m.id) && !old.has(m.id));
          const removedIds = new Set(removed.map(m => m.id));
          trash = trash.filter(m => !removedIds.has(m.id));
          for (const id of removedIds) {
            const previous = meta.entries[id] || {};
            const deletedAt = previous.deletedAt || nextVersionIso(previous);
            meta.entries[id] = { updatedAt: null, deletedAt, purgedAt: deletedAt };
            pending[id] = deletedAt;
          }
          output = { purged: removedIds.size, pending: Object.keys(pending).length, synced: false };
          break;
        }
        case "import": {
          if (!globalThis.__VTM_IMPORT__) throw new Error("import_utilities_unavailable");
          let incoming = Array.isArray(message.incoming) ? message.incoming : [];
          // A file read may overlap deletion. A recently deleted matching record
          // is not re-created by that already-running import.
          let skipped = 0;
          if (message.startedAt) {
            const startedAt = Number(message.startedAt);
            const recent = trash.filter(m => Date.parse(m.deletedAt) >= startedAt);
            const baseline = Array.isArray(message.baseline) ? message.baseline : [];
            const removed = baseline.filter(item => !old.has(item.id) && meta.entries[item.id]?.deletedAt && Date.parse(meta.entries[item.id].deletedAt) >= startedAt);
            const utils = globalThis.__VTM_IMPORT__;
            incoming = incoming.filter(candidate => {
              const pool = [...markers, ...recent, candidate];
              const identity = utils.mediaIdentity(candidate, pool);
              const seconds = utils.timelineSecond(candidate);
              const match = seconds !== null && (
                recent.some(m => utils.mediaIdentity(m, pool) === identity && utils.timelineSecond(m) === seconds) ||
                removed.some(m => m.identity === identity && m.seconds === seconds)
              );
              if (match) skipped++;
              return !match;
            });
          }
          const merged = globalThis.__VTM_IMPORT__.mergeMarkers(markers, incoming);
          markers = merged.markers;
          output = { ...merged.stats, skipped: merged.stats.skipped + skipped };
          break;
        }
        default: throw new Error("unknown_marker_operation");
      }

      const next = new Map(markers.map(m => [m.id, m]));
      let changed = false;
      for (const [id, marker] of next) {
        if (!old.has(id) || canonicalString(old.get(id)) !== canonicalString(marker)) {
          const previous = old.get(id);
          const version = nextVersionIso(meta.entries[id]);
          if (previous) {
            const prior = fieldTimes({ marker: previous, version: meta.entries[id].updatedAt });
            const moved = ["positionSeconds", "timeline", "vodResolution"].some(key =>
              canonicalString(previous[key]) !== canonicalString(marker[key]));
            marker.fieldTimes = { version, note: previous.note !== marker.note ? version : prior.note,
              position: moved ? version : prior.position };
          }
          meta.entries[id] = { updatedAt: version, deletedAt: null };
          changed = true;
        }
      }
      for (const id of old.keys()) {
        if (!next.has(id)) {
          const previous = meta.entries[id] || {};
          meta.entries[id] = { updatedAt: previous.updatedAt || null, deletedAt: nextVersionIso(previous) };
          changed = true;
        }
      }
      // One storage call commits all related state, not three independently
      // racing read/modify/write operations.
      const commit = { [MARKER_KEY]: markers, [META_KEY]: meta, [TRASH_KEY]: trash, [PURGE_KEY]: pending };
      if (changed || canonicalString(meta) !== canonicalString(local.rawMeta) ||
          canonicalString(trash) !== canonicalString(stored[TRASH_KEY] || []) ||
          canonicalString(pending) !== canonicalString(stored[PURGE_KEY] || {})) {
        await browser.storage.local.set(commit);
      }
      if (message.op === "add" && message.frame) {
        // The marker is committed even if thumbnail storage is full.
        await cacheFrame(output, message.frame).catch(() => {});
      }
      return { output, changed: changed || message.op === "purge" };
    });
    if (result.changed) {
      if (syncPromise) syncAgain = true;
      await scheduleSync().catch(error => console.warn("[VTM Sync] schedule failed", error));
    }
    if (message.op === "purge" && result.output.pending) {
      try {
        const config = await getConfig();
        if (config.enabled && (await ns.auth.getState()).connected) {
          const generation = ns.auth.getGeneration();
          await runSync("purge");
          let pending = (await browser.storage.local.get(PURGE_KEY))[PURGE_KEY] || {};
          // If a sync already took its snapshot before the purge, run again
          // instead of incorrectly treating its successful result as this purge.
          if (Object.keys(pending).length && generation === ns.auth.getGeneration()) {
            await runSync("purge-retry");
            pending = (await browser.storage.local.get(PURGE_KEY))[PURGE_KEY] || {};
          }
          result.output.pending = Object.keys(pending).length;
          result.output.synced = !result.output.pending;
        }
      } catch (error) {
        result.output.error = serializeError(error);
      }
    }
    // Capture is already stored. Never hold the write lock waiting for a tab.
    const media = globalThis.__VTM_MEDIA__;
    if (message.op === "add" && media.twitchLive(result.output) && !result.output.vodResolution?.vodId) {
      void media.discoverVod(result.output).then(id => id && mutate({
        op: "bindVod", id: result.output.id, vodId: id, automatic: true
      })).catch(() => {});
    }
    return result.output;
  }

  async function hasDataCollectionConsent() {
    try {
      const all = await browser.permissions.getAll();
      if (!Object.prototype.hasOwnProperty.call(all || {}, "data_collection")) return false;
      return (await browser.permissions.contains({ data_collection: DATA_COLLECTION_TYPES })) === true;
    } catch { return false; }
  }
  function consentError() {
    const error = new Error("data_collection_permission_missing");
    error.code = "data_collection_permission_missing";
    return error;
  }

  async function syncOnce(reason = "manual", generation = ns.auth.getGeneration()) {
    guard(generation);
    const config = await getConfig();
    const authState = await ns.auth.getState();
    guard(generation);
    if (!(await hasDataCollectionConsent())) {
      guard(generation);
      throw consentError();
    }
    guard(generation);
    if (!config.enabled || !authState.connected) {
      const error = new Error("not_connected");
      error.code = "not_connected";
      throw error;
    }
    const remote = await ns.drive.readSyncFile(generation);
    guard(generation);
    const sourcePayloads = remote.exists
      ? (Array.isArray(remote.sources) && remote.sources.length
        ? remote.sources.map((source) => source.payload)
        : [remote.payload])
      : [];
    // Merge every same-name appData file before local/cloud reconciliation.
    // This protects against two devices both creating the first sync file at once.
    const cloud = mergeCloudPayloads(sourcePayloads);
    const { merged, localChanged, pending } = await withDataLock(async () => {
      guard(generation);
      const local = await readLocalState();
      const pending = (await browser.storage.local.get(PURGE_KEY))[PURGE_KEY] || {};
      guard(generation);
      const merged = mergeStates(local, cloud);
      const localChanged = await applyMergedLocal(merged, local, generation);
      return { merged, localChanged, pending };
    });
    const mergedCoreString = canonicalString(merged.cloudCore);
    // Compare against the primary write target, not the already-combined view.
    // If duplicate files contain unique records, this forces the primary file to
    // absorb them and makes subsequent reads converge without deleting anything.
    const remoteCoreString = canonicalString(cloudCore(remote.payload));
    let uploaded = false;

    if (!remote.exists) {
      const payload = {
        ...merged.cloudCore,
        app: "video-timeline-marker",
        updatedAt: nowIso(),
        deviceId: await getDeviceId()
      };
      guard(generation);
      await ns.drive.createSyncFile(payload, generation);
      uploaded = true;
    } else if (remote.uninitialized || mergedCoreString !== remoteCoreString) {
      const payload = {
        ...merged.cloudCore,
        app: "video-timeline-marker",
        updatedAt: nowIso(),
        deviceId: await getDeviceId()
      };
      guard(generation);
      await ns.drive.updateSyncFile(remote.file.id, payload, remote.etag, generation);
      uploaded = true;
    }

    // Remove purged marker content from every duplicate file. Keep tombstones
    // in every rewritten source; failure leaves the persistent intent intact.
    const purgeIds = Object.keys(merged.cloudCore.purges || {});
    for (const source of (remote.sources || [])) {
      if (source.file?.id === remote.file?.id) continue;
      if (!purgeIds.length && !source.uninitialized) continue;
      const payload = normalizeCloudPayload(source.payload);
      const filtered = { ...payload, markers: payload.markers.filter(m => !purgeIds.includes(m.id)),
        versions: { ...payload.versions }, tombstones: { ...payload.tombstones }, purges: { ...payload.purges } };
      for (const id of purgeIds) {
        delete filtered.versions[id];
        filtered.tombstones[id] = merged.cloudCore.tombstones[id];
        filtered.purges[id] = merged.cloudCore.purges[id];
      }
      if (source.uninitialized || canonicalString(cloudCore(payload)) !== canonicalString(cloudCore(filtered))) {
        const deviceId = await getDeviceId();
        guard(generation);
        await ns.drive.updateSyncFile(source.file.id, { ...filtered, app: "video-timeline-marker", updatedAt: nowIso(), deviceId }, source.etag, generation);
      }
    }
    if (Object.keys(pending).length) {
      await withDataLock(async () => {
        guard(generation);
        const latest = { ...((await browser.storage.local.get(PURGE_KEY))[PURGE_KEY] || {}) };
        guard(generation);
        for (const [id, version] of Object.entries(pending)) if (latest[id] === version) delete latest[id];
        await browser.storage.local.set({ [PURGE_KEY]: latest });
      });
    }

    const lastStats = {
      reason,
      ...merged.stats,
      localChanged,
      uploaded,
      duplicateCloudFiles: remote.duplicates || 0
    };
    guard(generation);
    await saveConfig({ lastSyncAt: nowIso(), lastError: null, lastStats }, generation);
    return lastStats;
  }

  async function purgeMarkers(markerIds = []) {
    return mutate({ op: "purge", ids: markerIds });
  }

  async function runSync(reason = "manual") {
    const generation = ns.auth.getGeneration();
    if (syncPromise) {
      if (syncGeneration === generation) { syncAgain = true; return syncPromise; }
      try { await syncPromise; } catch {}
      guard(generation);
      return runSync(reason);
    }
    syncGeneration = generation;
    syncPromise = (async () => {
      let lastError = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          guard(generation);
          return await syncOnce(reason, generation);
        } catch (error) {
          lastError = error;
          if (generation !== ns.auth.getGeneration() || error?.code !== "precondition_failed") break;
        }
      }
      if (generation === ns.auth.getGeneration()) {
        await saveConfig({ lastError: serializeError(lastError) }, generation);
      }
      throw lastError;
    })().finally(() => {
      syncPromise = null;
      syncGeneration = null;
      if (syncAgain) {
        syncAgain = false;
        void scheduleSync().catch(error => console.warn("[VTM Sync] reschedule failed", error));
      }
    });
    return syncPromise;
  }

  async function scheduleSync() {
    const config = await getConfig();
    if (!config.enabled || !config.autoSync) return;
    await browser.alarms.create(DEBOUNCE_ALARM, { when: Date.now() + DEBOUNCE_MS });
  }

  async function configurePeriodicAlarm(configInput = null) {
    const config = configInput || await getConfig();
    if (config.enabled && config.autoSync) {
      const existing = await browser.alarms.get(PERIODIC_ALARM);
      if (!existing) {
        await browser.alarms.create(PERIODIC_ALARM, { delayInMinutes: 1, periodInMinutes: PERIOD_MINUTES });
      }
    } else {
      await browser.alarms.clear(PERIODIC_ALARM);
      await browser.alarms.clear(DEBOUNCE_ALARM);
    }
  }

  // Version metadata is committed by mutate(), not storage.onChanged.
  // This avoids double-versioning a sync commit or losing concurrent entries.
  async function getStatus() {
    const [config, authState, local, pending] = await Promise.all([getConfig(), ns.auth.getState(), withDataLock(readLocalState), browser.storage.local.get(PURGE_KEY)]);
    let tombstones = 0;
    for (const entry of Object.values(local.meta.entries || {})) if (entry?.deletedAt) tombstones += 1;
    return {
      ...config,
      connected: authState.connected,
      redirectUri: authState.redirectUri,
      scope: authState.scope,
      markerCount: local.markers.length,
      tombstoneCount: tombstones,
      pendingPurgeCount: Object.keys(pending[PURGE_KEY] || {}).length,
      syncing: Boolean(syncPromise)
    };
  }

  async function connect() {
    if (disconnectInProgress) await disconnectInProgress.catch(() => {});
    const generation = ns.auth.invalidateSession();
    try {
      await withLifecycle(async () => {
        guard(generation);
        if (!await hasDataCollectionConsent()) throw consentError();
        guard(generation);
        await saveConfig({ enabled: false, lastError: null }, generation);
      });
      await ns.auth.connect(generation);
      guard(generation);
      if (!await hasDataCollectionConsent()) throw consentError();
      await saveConfig({ enabled: true, lastError: null }, generation);
    } catch (error) {
      const authError = serializeError(error, "oauth_connect_failed");
      if (generation === ns.auth.getGeneration()) await saveConfig({ enabled: false, lastError: authError }, generation);
      return { status: await getStatus(), authError };
    }
    let syncError = null;
    try { await runSync("connect"); } catch (error) { syncError = serializeError(error, "sync_failed"); }
    return { status: await getStatus(), syncError };
  }

  async function disconnect() {
    // disconnect() invalidates synchronously before awaiting token revocation.
    if (disconnectInProgress) { await disconnectInProgress; return getStatus(); }
    const authTask = ns.auth.disconnect();
    const generation = ns.auth.getGeneration();
    const localDrain = dataQueue;
    const task = Promise.all([authTask, localDrain.then(() => saveConfig({ enabled: false, lastError: null, lastSyncAt: null, lastStats: null }, generation))]);
    disconnectInProgress = task;
    try { await task; } finally { if (disconnectInProgress === task) disconnectInProgress = null; }
    return getStatus();
  }

  async function updateSettings(settings = {}) {
    const patch = {};
    if (typeof settings.autoSync === "boolean") patch.autoSync = settings.autoSync;
    const config = await saveConfig(patch);
    if (config.enabled && config.autoSync && settings.autoSync === true) await scheduleSync();
    return getStatus();
  }

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[CONFIG_KEY]) {
      const next = { ...defaultConfig(), ...(changes[CONFIG_KEY].newValue || {}) };
      configurePeriodicAlarm(next).catch((error) => console.warn("[VTM Sync] alarm update failed", error));
    }
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== PERIODIC_ALARM && alarm.name !== DEBOUNCE_ALARM) return;
    runSync(alarm.name === PERIODIC_ALARM ? "periodic" : "debounced")
      .catch((error) => console.warn("[VTM Sync] automatic sync failed", error));
  });

  browser.runtime.onStartup.addListener(() => {
    configurePeriodicAlarm()
      .then(async () => {
        const config = await getConfig();
        if (config.enabled && config.autoSync) return runSync("startup");
        return null;
      })
      .catch((error) => console.warn("[VTM Sync] startup sync failed", error));
  });

  browser.permissions?.onRemoved?.addListener((removed) => {
    const removedTypes = Array.isArray(removed?.data_collection) ? removed.data_collection : [];
    if (!removedTypes.some((type) => DATA_COLLECTION_TYPES.includes(type))) return;
    const clearing = ns.auth.clearLocalAuth();
    const generation = ns.auth.getGeneration();
    Promise.all([
      clearing,
      dataQueue.then(() => saveConfig({ enabled: false, lastError: null, lastSyncAt: null, lastStats: null }, generation))
    ]).catch((error) => console.warn("[VTM Sync] failed to stop after data permission removal", error));
  });

  browser.runtime.onMessage.addListener((message) => {
    if (message?.type === "VTM_MARKER_MUTATE") return mutate(message);
    if (message?.type === "VTM_SYNC_GET_STATUS") return getStatus();
    if (message?.type === "VTM_SYNC_UPDATE_SETTINGS") return updateSettings(message.settings || {});
    if (message?.type === "VTM_SYNC_CONNECT") return connect();
    if (message?.type === "VTM_SYNC_DISCONNECT") return disconnect();
    if (message?.type === "VTM_SYNC_NOW") return runSync(message.reason || "manual").then(async (stats) => ({ stats, status: await getStatus() }));
    if (message?.type === "VTM_SYNC_PURGE_MARKERS") return purgeMarkers(message.markerIds || []);
    return undefined;
  });

  configurePeriodicAlarm().catch((error) => console.warn("[VTM Sync] initialization failed", error));

  ns.engine = {
    MARKER_KEY,
    META_KEY,
    CONFIG_KEY,
    getStatus,
    runSync,
    connect,
    disconnect,
    updateSettings,
    mergeStates,
    mergeCloudPayloads,
    normalizeCloudPayload
  };
})();
