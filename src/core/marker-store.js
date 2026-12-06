(() => {
  const ns = window.__VTM__;
  const KEY = "vtm_markers_v1";
  async function getAll() {
    const result = await browser.storage.local.get(KEY);
    return Array.isArray(result[KEY]) ? result[KEY] : [];
  }
  function mutate(op, args) { return browser.runtime.sendMessage({ type: "VTM_MARKER_MUTATE", op, ...args }); }
  const add = marker => mutate("add", { marker });
  const update = (id, patch) => mutate("update", { id, patch });
  const adjust = (id, delta) => mutate("adjust", { id, delta });
  const remove = id => mutate("delete", { id });
  const restore = ids => mutate("restore", { ids });
  ns.core.store = { KEY, getAll, add, update, adjust, remove, restore };
})();
