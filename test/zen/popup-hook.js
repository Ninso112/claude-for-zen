// Added to the popup in the test copy only: does what the tests need the extension's APIs for.
// The popup's security policy forbids eval, so there's a fixed list.
const OPS = {
  container: async () => (await browser.contextualIdentities.query({ name: "Claude" }))[0]?.cookieStoreId,
  open: async (url) => (await browser.tabs.create({ url, active: true })).id,
  goTo: async (id, url) => { await browser.tabs.update(id, { url }); },
  // The popup of the tests is in a tab itself, so its own buttons would share that one.
  share: async (tabId, on, readOnly) => { await browser.runtime.sendMessage({ type: "shareTab", tabId, on, readOnly }); },
  block: async (site, on) => { await browser.runtime.sendMessage({ type: "setBlocked", site, on }); },
};
document.addEventListener("zen-test", async () => {
  const [op, ...args] = JSON.parse(document.body.dataset.request);
  let reply;
  try { reply = { value: await OPS[op](...args) }; } catch (err) { reply = { error: String(err) }; }
  document.body.dataset.reply = JSON.stringify(reply);
});
