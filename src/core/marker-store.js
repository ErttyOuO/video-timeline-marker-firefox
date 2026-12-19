(() => {
  const ns = window.__VTM__;
  const KEY = "vtm_markers_v1";
  async function getAll() {
    const result = await browser.storage.local.get(KEY);
    return Array.isArray(result[KEY]) ? result[KEY] : [];
  }
  function mutate(op, args) { return browser.runtime.sendMessage({ type: "VTM_MARKER_MUTATE", op, ...args }); }
  // Only sample the player, never the surrounding page or browser window.
  async function captureFrame(marker) {
    if (marker.platform !== "twitch" && marker.mediaType !== "live") return "";
    try {
      const video = ns.platform[marker.platform].detector.getVideoElement();
      if (!video?.videoWidth || !video.videoHeight || video.readyState < 2) return "";
      const settings = "vtm_popup_thumbnail_settings_v1";
      if ((await browser.storage.local.get(settings))[settings]?.save === false) return "";
      const canvas = document.createElement("canvas");
      canvas.width = 192;
      canvas.height = 108;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      // Skip black transition frames so a later marker can fill the slot.
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < pixels.length; i += 16) {
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 90) return canvas.toDataURL("image/jpeg", 0.72);
      }
    } catch { /* Cross-origin or protected playback may block canvas reads. */ }
    return "";
  }
  const add = async marker => mutate("add", { marker, frame: await captureFrame(marker) });
  const update = (id, patch) => mutate("update", { id, patch });
  const adjust = (id, delta) => mutate("adjust", { id, delta });
  const remove = id => mutate("delete", { id });
  const restore = ids => mutate("restore", { ids });
  ns.core.store = { KEY, getAll, captureFrame, add, update, adjust, remove, restore };
})();
