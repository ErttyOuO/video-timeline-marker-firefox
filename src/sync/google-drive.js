(() => {
  const root = globalThis;
  const ns = root.__VTM_SYNC__ = root.__VTM_SYNC__ || {};
  const API_ROOT = "https://www.googleapis.com/drive/v3";
  const UPLOAD_ROOT = "https://www.googleapis.com/upload/drive/v3";
  const FILE_NAME = "video-timeline-marker-sync.json";

  async function authorizedFetch(url, options = {}, expected = ns.auth.getGeneration()) {
    const signal = ns.auth.signalFor(expected);
    const request = async (forceRefresh = false) => {
      await ns.auth.requireConsent(expected);
      const token = await ns.auth.getAccessToken({ generation: expected, forceRefresh });
      await ns.auth.requireConsent(expected);
      ns.auth.assertGeneration(expected);
      const headers = new Headers(options.headers || {});
      headers.set("Authorization", `Bearer ${token}`);
      const response = await fetch(url, { cache: "no-store", ...options, headers, signal });
      ns.auth.assertGeneration(expected);
      return response;
    };
    let response = await request();
    if (response.status === 401) response = await request(true);
    return response;
  }

  async function parseError(response, fallbackCode) {
    let details = null;
    try {
      details = await response.json();
    } catch {
      try {
        details = await response.text();
      } catch {}
    }
    const message = details?.error?.message || details?.error_description || details?.error || fallbackCode || `http_${response.status}`;
    const error = new Error(typeof message === "string" ? message : JSON.stringify(message));
    error.code = response.status === 412 ? "precondition_failed" : (fallbackCode || `http_${response.status}`);
    error.httpStatus = response.status;
    error.details = details;
    return error;
  }

  async function listSyncFiles(expected = ns.auth.getGeneration()) {
    const params = new URLSearchParams({
      spaces: "appDataFolder", q: `name='${FILE_NAME}' and trashed=false`,
      fields: "nextPageToken,files(id,name,modifiedTime,size,version,md5Checksum,appProperties)",
      pageSize: "100"
    });
    const files = [];
    const seen = new Set();
    do {
      const response = await authorizedFetch(`${API_ROOT}/files?${params}`, {}, expected);
      if (!response.ok) throw await parseError(response, "drive_list_failed");
      const payload = await response.json();
      ns.auth.assertGeneration(expected);
      files.push(...(Array.isArray(payload.files) ? payload.files : []));
      if (!payload.nextPageToken) break;
      if (seen.has(payload.nextPageToken)) throw new Error("drive_page_token_loop");
      seen.add(payload.nextPageToken);
      params.set("pageToken", payload.nextPageToken);
    } while (true);
    return files;
  }

  async function getMetadata(fileId, expected) {
    const params = new URLSearchParams({ fields: "id,name,modifiedTime,size,version,md5Checksum,appProperties" });
    const response = await authorizedFetch(`${API_ROOT}/files/${encodeURIComponent(fileId)}?${params}`, {}, expected);
    if (!response.ok) throw await parseError(response, "drive_metadata_failed");
    const metadata = await response.json();
    metadata.etag = response.headers.get("etag") || null;
    return metadata;
  }

  async function downloadJson(fileId, metadata, expected) {
    const response = await authorizedFetch(`${API_ROOT}/files/${encodeURIComponent(fileId)}?alt=media`, {}, expected);
    if (!response.ok) throw await parseError(response, "drive_download_failed");
    const etag = response.headers.get("etag") || null;
    const body = await response.text();
    ns.auth.assertGeneration(expected);
    // Only recognize the exact zero-byte files produced by the old two-step
    // create flow; nonempty or unrecognized corrupt JSON remains an error.
    if (body === "" && String(metadata.size) === "0" && metadata.appProperties?.app === "video-timeline-marker" && metadata.appProperties?.schema === "1") {
      return { payload: { schemaVersion: 1, markers: [], versions: {}, tombstones: {} }, etag, uninitialized: true };
    }
    try {
      const payload = JSON.parse(body);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid cloud payload");
      return { payload, etag, uninitialized: false };
    }
    catch (cause) { const error = new Error("cloud_json_invalid"); error.code = "cloud_json_invalid"; error.cause = cause; throw error; }
  }

  async function readSyncFile(expected = ns.auth.getGeneration()) {
    const files = await listSyncFiles(expected);
    if (!files.length) {
      return { exists: false, duplicates: 0, file: null, payload: null, etag: null, sources: [] };
    }

    files.sort((a, b) => new Date(b.modifiedTime || 0) - new Date(a.modifiedTime || 0));
    const sources = [];
    for (const listedFile of files) {
      const metadata = await getMetadata(listedFile.id, expected);
      const content = await downloadJson(listedFile.id, metadata, expected);
      sources.push({
        file: { ...listedFile, ...metadata },
        payload: content.payload,
        uninitialized: content.uninitialized,
        etag: content.etag || metadata.etag || null
      });
    }

    // The newest file is the primary write target, but every same-name file is
    // returned so the sync engine can merge first-sync races without losing data.
    const primary = sources[0];
    return {
      exists: true,
      duplicates: Math.max(0, sources.length - 1),
      file: primary.file,
      payload: primary.payload,
      uninitialized: primary.uninitialized,
      etag: primary.etag,
      sources
    };
  }

  async function createSyncFile(payload, expected = ns.auth.getGeneration()) {
    const boundary = "vtm_" + (crypto.randomUUID?.() || Math.random().toString(36).slice(2));
    const metadata = { name: FILE_NAME, mimeType: "application/json", parents: ["appDataFolder"],
      appProperties: { app: "video-timeline-marker", schema: "1" } };
    const body = [
      "--" + boundary, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(metadata),
      "--" + boundary, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(payload),
      "--" + boundary + "--", ""
    ].join("\r\n");
    const response = await authorizedFetch(`${UPLOAD_ROOT}/files?uploadType=multipart&fields=id,name,modifiedTime,size,version`, {
      method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + boundary }, body
    }, expected);
    if (!response.ok) throw await parseError(response, "drive_create_failed");
    return response.json();
  }

  async function updateSyncFile(fileId, payload, etag = null, expected = ns.auth.getGeneration()) {
    const headers = new Headers({ "Content-Type": "application/json;charset=UTF-8" });
    // Never overwrite a shared file unconditionally if the server did not
    // supply a usable strong ETag. Real Drive conditional semantics still
    // require an end-to-end test; the local client must not bypass them.
    if (!etag || /^W\//i.test(etag)) { const error = new Error("drive_etag_missing"); error.code = error.message; throw error; }
    headers.set("If-Match", etag);
    const response = await authorizedFetch(
      `${UPLOAD_ROOT}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,modifiedTime,size,version,md5Checksum`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify(payload)
      }, expected
    );
    if (!response.ok) throw await parseError(response, "drive_update_failed");
    return response.json();
  }

  ns.drive = {
    FILE_NAME,
    listSyncFiles,
    readSyncFile,
    createSyncFile,
    updateSyncFile
  };
})();
