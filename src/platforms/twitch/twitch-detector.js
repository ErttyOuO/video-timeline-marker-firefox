(() => {
  const ns = window.__VTM__;
  ns.platform.twitch = ns.platform.twitch || {};

  function getVideoElement() {
    return document.querySelector("video");
  }

  function getVodId() {
    const match = location.pathname.match(/^\/videos\/(\d+)\/?$/i);
    return match ? match[1] : null;
  }

  function getBroadcasterLogin() {
    const segments = location.pathname.split("/").filter(Boolean);
    if (segments.length !== 1) return "";
    const first = segments[0];
    if (!first || ["videos", "directory", "downloads", "settings", "subscriptions", "jobs", "p", "search", "inventory", "wallet", "drops", "turbo"].includes(first.toLowerCase())) return "";
    return first;
  }

  function isSupportedPage() {
    return Boolean(getVideoElement() && (getVodId() || getBroadcasterLogin()));
  }

  ns.platform.twitch.detector = { getVideoElement, getVodId, getBroadcasterLogin, isSupportedPage };
})();
