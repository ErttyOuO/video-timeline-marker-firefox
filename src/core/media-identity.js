(() => {
  // Stable media identity shared by capture, popup, export and import.
  // Twitch stream start estimates can differ by a few seconds across devices.
  const START_TOLERANCE_MS = 30_000;
  const dateOnly = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
  function normalizedUrl(value) {
    try { const url = new URL(value); url.hash = ""; return url.toString(); }
    catch { return String(value || "unknown"); }
  }
  function twitchLive(marker) { return marker?.platform === "twitch" && marker?.mediaType === "live"; }
  function channel(marker) {
    const value = marker.mediaId || (() => { try { return new URL(marker.canonicalUrl || marker.originalUrl).pathname.split("/").filter(Boolean)[0]; } catch { return ""; } })();
    return String(value || marker.creatorName || "unknown").toLowerCase();
  }
  function descriptor(marker) {
    if (marker.streamId) return { kind: "stream", id: String(marker.streamId) };
    const explicit = String(marker.liveSessionId || "");
    if (explicit.startsWith("stream:")) return { kind: "stream", id: explicit.slice(7) };
    if (explicit.startsWith("date:")) return { kind: "date", id: explicit.slice(5) };
    if (explicit.startsWith("legacy:")) return { kind: "legacy", id: explicit.slice(7) };
    const raw = marker.liveStartedAt;
    // Legacy TXT imports used a synthetic UTC noon for a date-only field.
    if (dateOnly(raw) || (marker.diagnostics?.imported && !explicit && /T12:00:00\.000Z$/.test(raw || ""))) {
      return { kind: "date", id: String(raw).slice(0, 10) };
    }
    const timestamp = Date.parse(explicit.startsWith("start:") ? explicit.slice(6) : raw || "");
    if (Number.isFinite(timestamp)) return { kind: "start", time: timestamp };
    if (explicit) return { kind: "legacy", id: explicit };
    // No reliable date or time: keep in an explicitly unknown legacy group.
    return { kind: "legacy", id: "unknown" };
  }
  function anchor(marker, allMarkers = []) {
    const own = descriptor(marker);
    if (own.kind !== "start") return own;
    const sameChannel = allMarkers.filter(m => twitchLive(m) && channel(m) === channel(marker));
    const starts = [...new Set([...sameChannel.map(descriptor).filter(d => d.kind === "start").map(d => d.time), own.time])].sort((a,b)=>a-b);
    let first = starts[0];
    for (const time of starts) {
      // Anchored clusters avoid chaining many drifting estimates into one.
      if (time - first > START_TOLERANCE_MS) first = time;
      if (time === own.time) return { kind: "start", time: first };
    }
    return own;
  }
  function sessionId(marker, allMarkers = []) {
    const d = anchor(marker, allMarkers);
    return d.kind === "start" ? "start:" + new Date(d.time).toISOString() : d.kind + ":" + d.id;
  }
  function key(marker, allMarkers = []) {
    if (!marker) return null;
    const platform = String(marker.platform || "unknown").toLowerCase();
    if (twitchLive(marker)) return "twitch:live:" + channel(marker) + ":" + sessionId(marker, allMarkers);
    const id = String(marker.mediaId || "").trim();
    // Preserve existing YouTube/VOD group keys (including their collapse preferences).
    if (id) return platform + ":" + id;
    return platform + ":url:" + normalizedUrl(marker.canonicalUrl || marker.originalUrl);
  }
  function assignSession(marker, allMarkers = []) {
    if (!twitchLive(marker) || marker.liveSessionId) return marker;
    return { ...marker, liveSessionId: sessionId(marker, allMarkers) };
  }
  globalThis.__VTM_MEDIA__ = { key, assignSession, sessionId };
})();
