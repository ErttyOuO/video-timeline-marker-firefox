(() => {
  const twitch = window.__VTM__.platform.twitch;

  function text(selectorList) {
    for (const selector of selectorList) {
      const el = document.querySelector(selector);
      const value = el?.textContent?.trim();
      if (value) return value;
    }
    return "";
  }

  function getTitle() {
    return text([
      "[data-a-target='stream-title']",
      "h2[data-a-target='stream-title']",
      "h1"
    ]) || document.title.replace(/\s*-\s*Twitch\s*$/, "").trim();
  }

  function getCreatorName() {
    return text([
      "[data-a-target='streamer-name']",
      "[data-a-target='channel-header-display-name']",
      "a[href^='/'][data-a-target='channel-name']"
    ]) || twitch.detector.getBroadcasterLogin();
  }

  function read() {
    const vodId = twitch.detector.getVodId();
    const login = twitch.detector.getBroadcasterLogin();
    return {
      mediaId: vodId || login || null,
      streamId: null,
      broadcasterId: null,
      title: getTitle(),
      creatorName: getCreatorName(),
      originalUrl: location.href,
      canonicalUrl: vodId ? `https://www.twitch.tv/videos/${vodId}` : (login ? `https://www.twitch.tv/${login}` : location.href),
      publishedAt: null,
      liveStartedAt: null
    };
  }

  function vodInfo() {
    const id = twitch.detector.getVodId();
    if (!id) return null;
    const media = globalThis.__VTM_MEDIA__;
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let root;
      try { root = JSON.parse(script.textContent); } catch { continue; }
      for (const item of [].concat(root?.["@graph"] || root)) {
        if (item?.["@type"] !== "VideoObject" || media.vodId(item.url || item["@id"]) !== id) continue;
        const author = [].concat(item.author || [])[0];
        const login = String(author?.url || "").match(/^https:\/\/(?:www\.|m\.)?twitch\.tv\/(\w+)\/?$/i)?.[1];
        const start = item.publication?.startDate || item.uploadDate;
        if (login && typeof start === "string" && start.includes("T")) return { id, channel: login.toLowerCase(), start };
      }
    }
    if (media.vodId(document.querySelector('link[rel="canonical"]')?.href) !== id) return null;
    const link = document.querySelector('a[data-a-target="channel-name"], a[data-a-target="video-owner-link"], [data-a-target="streamer-name"] a');
    const login = link?.pathname?.match(/^\/(\w+)\/?$/)?.[1];
    const start = document.querySelector('meta[property="video:release_date"], meta[itemprop="uploadDate"]')?.content
      || document.querySelector('[data-a-target="video-info"] time[datetime], time[data-a-target="video-date"]')?.dateTime;
    return login && start?.includes("T") ? { id, channel: login.toLowerCase(), start } : null;
  }

  twitch.metadata = { read, vodInfo };
})();
