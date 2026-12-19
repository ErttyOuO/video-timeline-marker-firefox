const STORAGE_KEY = "vtm_markers_v1";
const t = (key, substitutions) => browser.i18n.getMessage(key, substitutions) || key;

function sanitizeFilename(value) {
  // Firefox rejects Unicode format controls (including U+200B) in download
  // names. Keep the original title untouched in the TXT metadata.
  const cleaned = String(value || "")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?= *(?:\.|$))/i, "_$&");

  // Leave space for the date, extension and a duplicate-file suffix.
  const encoder = new TextEncoder();
  let name = "";
  let bytes = 0;
  for (const char of cleaned) {
    bytes += encoder.encode(char).length;
    if (bytes > 220 || name.length + char.length > 120) break;
    name += char;
  }
  return name.replace(/[. ]+$/g, "") || t("unnamedVideo");
}

function formatClock(value) {
  const total = value != null && Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : null;
  if (total === null) return "--:--";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function toDate(iso) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return iso;
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return t("unknownDate");
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatTxtClock(value) {
  const total = value != null && Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : null;
  if (total === null) return "--:--";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function twitchTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h ? `${h}h` : ""}${m || h ? `${m}m` : ""}${s}s`;
}

function timeUrl(marker) {
  const seconds = marker.vodResolution?.resolvedPositionSeconds ?? marker.positionSeconds ?? marker.timeline?.playerCurrentTime;
  if (seconds == null || !Number.isFinite(Number(seconds))) return marker.canonicalUrl || marker.originalUrl || "";
  if (marker.platform === "youtube" && marker.mediaId) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(marker.mediaId)}&t=${Math.floor(seconds)}s`;
  }
  if (marker.platform === "twitch") {
    const vodId = marker.vodResolution?.vodId || (marker.mediaType === "vod" ? marker.mediaId : null);
    if (vodId) return `https://www.twitch.tv/videos/${vodId}?t=${twitchTime(seconds)}`;
  }
  return marker.canonicalUrl || marker.originalUrl || "";
}

function markerText(marker) {
  const seconds = marker.vodResolution?.resolvedPositionSeconds ?? marker.positionSeconds ?? marker.timeline?.playerCurrentTime;
  const lines = [`[${formatTxtClock(seconds)}]`];
  const note = String(marker.note ?? "");
  // JSON encodes newlines and reserved tokens reversibly on one line.
  lines.push("VTM-Note-JSON: " + JSON.stringify(note));
  return lines.join("\r\n");
}

function markerTimelineSeconds(marker) {
  const value = marker?.vodResolution?.resolvedPositionSeconds ?? marker?.positionSeconds ?? marker?.timeline?.playerCurrentTime;
  const seconds = value == null ? NaN : Number(value);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : null;
}

function compareMarkersByTimelineAsc(a, b) {
  const aSeconds = markerTimelineSeconds(a);
  const bSeconds = markerTimelineSeconds(b);
  if (aSeconds !== null && bSeconds !== null && aSeconds !== bSeconds) return aSeconds - bSeconds;
  if (aSeconds !== null && bSeconds === null) return -1;
  if (aSeconds === null && bSeconds !== null) return 1;
  return new Date(a?.capturedAt || 0) - new Date(b?.capturedAt || 0);
}

async function exportMarkers(markerIds) {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const all = Array.isArray(result[STORAGE_KEY]) ? result[STORAGE_KEY] : [];
  const selected = markerIds?.length ? all.filter((m) => markerIds.includes(m.id)) : all;
  if (!selected.length) throw new Error(t("exportNoMarkers"));

  const groups = new Map();
  for (const marker of selected) {
    const key = globalThis.__VTM_MEDIA__.key(marker, all);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(marker);
  }

  for (const group of groups.values()) {
    group.sort(compareMarkersByTimelineAsc);
    const first = group.reduce((latest, marker) => {
      if (!latest) return marker;
      return new Date(marker?.capturedAt || 0) > new Date(latest?.capturedAt || 0) ? marker : latest;
    }, null) || group[0];
    const date = toDate(first.publishedAt || first.liveStartedAt || first.capturedAt);
    const vodId = globalThis.__VTM_MEDIA__.vodId(first.vodResolution?.vodId);
    const header = [
      "VTM-TXT: 2",
      `${t("txtTitle")}: ${first.title || t("unnamedVideo")}`,
      `${t("txtPlatform")}: ${first.platform}`,
      `${t("txtCreator")}: ${first.creatorName || ""}`,
      `${t("txtMediaType")}: ${first.mediaType || ""}`,
      `${t("txtDate")}: ${date}`,
      `${t("txtOriginalUrl")}: ${first.canonicalUrl || first.originalUrl || ""}`,
      ...(first.platform === "twitch" && first.mediaType === "live" ? [
        ...(vodId && group.every(m => String(m.vodResolution?.vodId) === vodId)
          ? ["VTM-VOD: https://www.twitch.tv/videos/" + vodId] : []),
        "VTM-Live-Session: " + JSON.stringify(globalThis.__VTM_MEDIA__.sessionId(first, all)),
        "VTM-Live-Started-At: " + JSON.stringify(first.liveStartedAt || "")
      ] : []),
      "",
      "────────────────────────",
      t("txtMarkerTimeHeading")
    ].join("\r\n");
    const body = group.map(markerText).join("\r\n\r\n");
    const content = `\uFEFF${header}\r\n${body}\r\n`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const filename = `${sanitizeFilename(first.title)} ${date}.txt`;
    try {
      let android = false;
      try { android = (await browser.runtime.getPlatformInfo()).os === "android"; } catch {}
      // Select supported options before requesting a download. Never retry a
      // canceled native save dialog as a new, unprompted download.
      const download = name => browser.downloads.download(android
        ? { url, filename: name }
        : { url, filename: name, saveAs: true, conflictAction: "uniquify" });
      try {
        await download(filename);
      } catch (error) {
        // Retry only Firefox's explicit pre-download filename validation error.
        if (!/filename must not contain illegal characters/i.test(String(error?.message || error))) throw error;
        await download(/^\d{4}-\d{2}-\d{2}$/.test(date) ? "VTM-" + date + ".txt" : "VTM.txt");
      }
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }

  return { count: selected.length, files: groups.size };
}

browser.runtime.onMessage.addListener((message) => {
  if (message?.type === "VTM_EXPORT") return exportMarkers(message.markerIds || null);
  return undefined;
});
