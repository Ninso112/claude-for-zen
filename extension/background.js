// Claude for Zen — background page.
// Connects to every running zen-claude-bridge (one per Claude Code session) over
// localhost WebSockets and executes the browser tools they forward.

const PORTS = Array.from({ length: 10 }, (_, i) => 47321 + i);
const MAX_SHOT_EDGE = 1456;
const MAX_SHOT_PIXELS = 1_150_000;
const MAX_PAGE_SHOTS = 8;
const MAX_FRAMES = 30;
const SCROLL_THROUGH_MS = 20_000; // for loading a page, or an area that scrolls inside it
const LOG_LIMIT = 60;
const RESTRICTIONS = ["paused", "ownSpace", "readOnly"];

const state = {
  paused: false,
  ownSpace: false, // Claude may only use tabs in its own container, plus shared ones
  readOnly: false, // Claude may look, but not act on pages
  blocked: [], // hosts Claude may not touch, subdomains included
  shared: new Map(), // tab id -> read-only?, for tabs the user shared with Claude; forgotten on restart
  needsPairing: false,
  conns: new Map(), // port -> { ws, session, cwd, pid, since, tabId (last used) }
  log: [], // newest first
};
// These restrictions must survive a restart, such as the one after an automatic update.
// Code from the javascript tool can write storage.local but not this page's localStorage,
// and clearing the browsing history wipes localStorage only. So each is kept in both, and
// either copy is enough to keep a restriction in place.
function saveRestriction(name, on) {
  state[name] = on;
  localStorage.setItem(name, on ? "1" : "");
  return browser.storage.local.set({ [name]: on });
}
const settingsLoaded = browser.storage.local.get([...RESTRICTIONS, "blocked"]).then((s) => {
  for (const name of RESTRICTIONS) state[name] ||= !!s[name] || localStorage.getItem(name) === "1";
  const stored = [s.blocked, JSON.parse(localStorage.getItem("blocked") || "[]")].flatMap((l) => (Array.isArray(l) ? l : []));
  state.blocked = [...new Set([...state.blocked, ...stored.map(hostFrom).filter(Boolean)])].sort();
  broadcast();
});
const connecting = new Set();
const shotScale = new Map(); // tabId -> CSS px per screenshot px
const network = new Map(); // tabId -> requests[]
let withHeaders = false; // see syncHeaderCapture

// ---------- blocked sites ----------

// The host in what the user typed: an address, or just "bank.com". Null if there is none.
function hostFrom(site) {
  site = String(site).trim();
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(site) ? site : `https://${site}`).hostname.replace(/^www\.|\.$/g, "") || null;
  } catch { return null; }
}

async function setBlocked(site, on) {
  const host = hostFrom(site);
  if (!host) throw new Error(browser.i18n.getMessage("blockInvalid"));
  await settingsLoaded; // or it would save an incomplete list
  state.blocked = state.blocked.filter((h) => h !== host).concat(on ? host : []).sort();
  localStorage.setItem("blocked", JSON.stringify(state.blocked)); // in both places, see saveRestriction
  await browser.storage.local.set({ blocked: state.blocked });
  guardRequests();
  broadcast();
}

// Source of a regular expression for hosts and origins, or "" if nothing is blocked.
const blockedPattern = () => (state.blocked.length ? `(^|[./])(${state.blocked.map((h) => h.replace(/[^a-z0-9-]/gi, "\\$&")).join("|")})\\.?(:\\d+)?$` : "");

function isBlocked(url) {
  const pattern = blockedPattern();
  if (!pattern || !url) return false;
  // Pages can also be shown through these.
  const reader = /^about:reader\?url=([^&]+)/.exec(url);
  try {
    const u = new URL(reader ? decodeURIComponent(reader[1]) : url.replace(/^view-source:/, ""));
    const re = new RegExp(pattern, "i");
    return re.test(u.hostname) || re.test(u.origin); // blob: URLs only have an origin
  } catch { return false; }
}
const BLOCKED = "The user blocked this site for Claude. Don't try to reach it another way; if the task needs it, ask the user to unblock it from the Claude for Zen toolbar button.";

// Code from the javascript tool may send requests to any site, with the user's cookies. So
// in tabs where it ran, only a blocked site's own frames may still load anything from there.
const scripted = new Set(); // tab ids
function stopRequest(d) {
  // For fetch and XMLHttpRequest in that code, Firefox names neither the tab nor the origin.
  const untraced = d.tabId < 0 && !d.originUrl && !d.documentUrl && /^(xmlhttprequest|websocket|beacon)$/.test(d.type);
  const suspect = untraced || (scripted.has(d.tabId) && !/^(main|sub)_frame$/.test(d.type) && !isBlocked(d.documentUrl));
  return { cancel: suspect && isBlocked(d.url) };
}
function guardRequests() {
  const { onBeforeRequest } = browser.webRequest;
  const want = scripted.size > 0 && state.blocked.length > 0;
  if (want && !onBeforeRequest.hasListener(stopRequest)) onBeforeRequest.addListener(stopRequest, { urls: ["<all_urls>"] }, ["blocking"]);
  else if (!want) onBeforeRequest.removeListener(stopRequest);
}

// ---------- pairing ----------

// Code from the javascript tool can read storage.local, but not this page's IndexedDB. And
// what's stored there is a key object that can only sign, so nothing can read the key back.
function keyStore(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("pairing", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("keys", mode);
      const req = run(tx.objectStore("keys"));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onabort = () => { open.result.close(); reject(tx.error); };
    };
  });
}

const KEY_FORMAT = /^[0-9a-f]{64}$/;
async function storeKey(keyHex) {
  const raw = new Uint8Array(keyHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  await keyStore("readwrite", (s) => s.put(key, "pairing"));
  return key;
}

async function loadKey() {
  let key = await keyStore("readonly", (s) => s.get("pairing"));
  // Up to version 1.2.0 the key was in storage.local. Never let that copy replace a newer
  // key: code from the javascript tool could have put it there.
  const { pairingKey: old } = await browser.storage.local.get("pairingKey");
  if (old !== undefined) {
    if (!key && KEY_FORMAT.test(old)) key = await storeKey(old);
    await browser.storage.local.remove("pairingKey");
  }
  return key ?? null;
}

let cachedKey; // promise of the key, or of null if there is none
function pairingKey() {
  return (cachedKey ??= loadKey().catch((err) => { cachedKey = undefined; throw err; }));
}

const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(key, message) {
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function setPairingKey(key) {
  key = String(key ?? "").trim().toLowerCase();
  if (!KEY_FORMAT.test(key)) throw new Error("That doesn't look like a pairing key (64 hex characters).");
  await pairingKey().catch(() => {}); // finish moving an old key first, or it could win
  cachedKey = Promise.resolve(await storeKey(key));
  state.needsPairing = false;
  // Drop sessions authenticated with the old key and reconnect with the new one.
  for (const c of state.conns.values()) c.ws.close();
  state.conns.clear();
  broadcast();
  scan();
}

// ---------- connections ----------

async function connect(port) {
  connecting.add(port);
  // Probe over HTTP first: failed WebSocket attempts make Firefox back off for up to a minute.
  try {
    const res = await fetch(`http://127.0.0.1:${port}/zen-bridge`, { cache: "no-store" });
    if ((await res.json()).bridge !== "zen-claude") throw new Error();
  } catch {
    connecting.delete(port);
    return;
  }
  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}`);
  } catch {
    connecting.delete(port);
    return;
  }
  // Mutual auth: we answer the bridge's challenge with HMAC(key), and only trust the
  // bridge once it answers ours. Commands from an unverified socket are ignored.
  let myNonce = null, verified = false;
  // Handle messages strictly in order: the bridge sends its first call right after its
  // hello, and that call must not be judged before the hello's proof is checked.
  let queue = Promise.resolve();
  ws.onmessage = (ev) => { queue = queue.then(() => handle(ev)).catch(() => {}); };
  const handle = async (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === "challenge" && !myNonce) {
      const key = await pairingKey();
      if (!key) {
        state.needsPairing = true;
        broadcast();
        ws.close();
        return;
      }
      myNonce = randomHex(16);
      ws.send(JSON.stringify({ type: "hello", proof: await hmac(key, `zen-ext:${msg.nonce}`), nonce: myNonce, browser: navigator.userAgent }));
    } else if (msg.type === "hello" && myNonce && !verified) {
      const key = await pairingKey();
      if (!key || msg.proof !== (await hmac(key, `zen-bridge:${myNonce}`))) {
        ws.close();
        return;
      }
      verified = true;
      connecting.delete(port);
      state.needsPairing = false;
      state.conns.set(port, { ws, session: msg.session, cwd: msg.cwd, pid: msg.pid, version: msg.version, since: Date.now() });
      broadcast();
    } else if (msg.type === "call" && verified) {
      if (!Object.hasOwn(TOOLS, msg.tool)) {
        const error = `This version of the Claude for Zen extension doesn't support "${msg.tool}". Ask the user to update the extension in Zen.`;
        ws.send(JSON.stringify({ type: "result", id: msg.id, error }));
        return;
      }
      // Not awaited: calls run concurrently; only the handshake is ordered.
      const conn = state.conns.get(port);
      runTool(msg.tool, msg.args ?? {}, conn?.session ?? "Claude", conn).then((reply) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", id: msg.id, ...reply }));
      });
    }
  };
  ws.onclose = (ev) => {
    connecting.delete(port);
    // 4001 = the bridge didn't accept our key.
    if (ev.code === 4001 && !verified) {
      state.needsPairing = true;
      broadcast();
    }
    if (state.conns.get(port)?.ws === ws) {
      state.conns.delete(port);
      broadcast();
    }
  };
  ws.onerror = () => {};
}

function scan() {
  for (const p of PORTS) {
    if (!state.conns.has(p) && !connecting.has(p)) connect(p);
  }
}
setInterval(scan, 1500);
scan();

// ---------- popup / overlay state ----------

function setPaused(paused) {
  saveRestriction("paused", paused);
  broadcast();
  if (paused) hideAllOverlays();
}

function snapshot() {
  return {
    paused: state.paused,
    ownSpace: state.ownSpace,
    readOnly: state.readOnly,
    blocked: state.blocked,
    shared: [...state.shared],
    needsPairing: state.needsPairing,
    sessions: [...state.conns.entries()].map(([port, c]) => ({ port, session: c.session, cwd: c.cwd, version: c.version, since: c.since })),
    log: state.log,
  };
}

// Console capture and the hook for dialogs run only while a Claude Code session is connected.
const PAGE_HOOKS = ["console-hook.js", "dialogs.js"];
const EVERY_FRAME = { allFrames: true, matchAboutBlank: true, runAt: "document_start" };
let consoleReg = null, consoleSync = Promise.resolve();
function syncConsoleCapture() {
  consoleSync = consoleSync.then(async () => {
    const want = state.conns.size > 0;
    if (want && !consoleReg) {
      consoleReg = await browser.contentScripts.register({ matches: ["<all_urls>"], js: PAGE_HOOKS.map((file) => ({ file })), ...EVERY_FRAME });
    } else if (!want && consoleReg) {
      await consoleReg.unregister();
      consoleReg = null;
    }
  }).catch(() => {});
}

function broadcast() {
  syncConsoleCapture();
  syncHeaderCapture();
  const n = state.conns.size;
  browser.browserAction.setBadgeText({ text: state.paused ? "II" : n ? String(n) : "" });
  browser.browserAction.setBadgeBackgroundColor({ color: state.paused ? "#8a8580" : "#D97757" });
  browser.browserAction.setBadgeTextColor?.({ color: "#ffffff" });
  browser.runtime.sendMessage({ type: "state", state: snapshot() }).catch(() => {});
}
broadcast();

function record(entry) {
  state.log.unshift({ t: Date.now(), ...entry });
  state.log.length = Math.min(state.log.length, LOG_LIMIT);
  broadcast();
}

browser.runtime.onMessage.addListener((msg, sender) => {
  // Content scripts (which also run code from the javascript tool) may only press Stop;
  // pairing and state are for the popup alone.
  const fromPopup = sender.url === browser.runtime.getURL("popup/popup.html");
  if (msg?.type === "setPaused" && msg.paused && !fromPopup) {
    setPaused(true);
    return Promise.resolve(snapshot());
  }
  if (msg?.type === "dialog" && sender.tab) return void onDialog(msg, sender);
  if (!fromPopup) return;
  if (msg?.type === "setPairingKey") return setPairingKey(msg.key).then(snapshot);
  if (msg?.type === "getState") return Promise.resolve(snapshot());
  if (msg?.type === "setPaused") {
    setPaused(!!msg.paused);
    return Promise.resolve(snapshot());
  }
  if (msg?.type === "setOwnSpace") return setOwnSpace(!!msg.on).then(snapshot);
  if (msg?.type === "setReadOnly") return saveRestriction("readOnly", !!msg.on).then(broadcast).then(snapshot);
  if (msg?.type === "setBlocked") return setBlocked(msg.site, !!msg.on).then(snapshot);
  if (msg?.type === "closeClaudeTabs") return closeClaudeTabs();
  if (msg?.type === "shareTab") {
    if (msg.on) state.shared.set(msg.tabId, !!msg.readOnly);
    else state.shared.delete(msg.tabId);
    broadcast();
    return Promise.resolve(snapshot());
  }
  if (msg?.type === "clearLog") {
    state.log = [];
    broadcast();
    return Promise.resolve(snapshot());
  }
});

async function hideAllOverlays() {
  const ids = (await browser.tabs.query({})).map((t) => t.id);
  for (const id of new Set([...ids, ...claudeTabs])) {
    browser.tabs.sendMessage(id, { zen: true, cmd: "overlay", mode: "off" }, { frameId: 0 }).catch(() => {});
  }
}

// ---------- Claude's own space ----------
// Extensions can't see Zen's spaces, but they can open tabs in a container, and Zen can send
// a container's tabs to the space it belongs to. The container is also what the restriction
// checks, so it holds even if no space is set up.

// Looked up by name every time: a stored id could be tampered with (see saveRestriction).
async function claudeStore() {
  const [found] = await browser.contextualIdentities.query({ name: "Claude" });
  return (found ?? (await browser.contextualIdentities.create({ name: "Claude", color: "orange", icon: "circle" }))).cookieStoreId;
}

async function setOwnSpace(on) {
  if (on) await claudeStore(); // so that it can be picked when creating the space
  await saveRestriction("ownSpace", on);
  broadcast();
}

// tabs.query only returns tabs of the space that's open right now, while tabs.get finds any
// tab. So remember which ones were Claude's; what they are now is checked on every use.
const claudeTabs = new Set(JSON.parse(localStorage.getItem("claudeTabs") ?? "[]"));
const saveClaudeTabs = () => localStorage.setItem("claudeTabs", JSON.stringify([...claudeTabs]));

// Opens a tab in Claude's container. Zen switches to its space, and the onActivated listener
// below brings the user back to their tab. But Zen's empty start page isn't a tab to
// extensions, so if the user is there, they need a stand-in to return to.
async function openClaudeTab(store, url) {
  const win = await browser.windows.getLastFocused({ windowTypes: ["normal"] });
  const [current] = await browser.tabs.query({ active: true, windowId: win.id });
  const standIn = current ? null : await browser.tabs.create({ url: "about:blank", active: true });
  const tab = await browser.tabs.create({ url, cookieStoreId: store, active: false });
  if (standIn) sleep(3000).then(() => browser.tabs.remove(standIn.id)).catch(() => {});
  return tab;
}

// After a restart, Zen gives restored tabs an id only once their space is opened, so until
// then no API can reach them. If Claude had tabs, open its space for a moment by adding a
// tab there.
let finderTab = null;
async function findRestoredTabs(store) {
  const known = await Promise.all([...claudeTabs].map((id) => browser.tabs.get(id).catch(() => null)));
  if (known.every((t) => t?.cookieStoreId === store)) return; // the extension restarted, not Zen
  if ((await browser.tabs.query({ cookieStoreId: store })).length) return; // its space is open
  const { id } = await openClaudeTab(store, "about:blank");
  finderTab = id;
  for (let i = 0; i < 30; i++) {
    const tabs = await browser.tabs.query({ cookieStoreId: store });
    for (const t of tabs) claudeTabs.add(t.id);
    if (tabs.some((t) => t.id === id)) break;
    await sleep(100);
  }
  // Closing it while its space is still open would keep the user there.
  sleep(3000).then(() => browser.tabs.remove(id)).catch(() => {});
}
let restoredTabs;

// The tabs Claude may use, or null if it may use all of them.
async function allowedTabs() {
  if (!state.ownSpace) return null;
  const store = await claudeStore();
  await (restoredTabs ??= findRestoredTabs(store).catch(() => {}));
  for (const t of await browser.tabs.query({ cookieStoreId: store })) claudeTabs.add(t.id);
  claudeTabs.delete(finderTab);
  const ids = [...new Set([...claudeTabs, ...state.shared.keys()])];
  const tabs = await Promise.all(ids.map((id) => browser.tabs.get(id).catch(() => null)));
  ids.forEach((id, i) => { if (tabs[i]?.cookieStoreId !== store) claudeTabs.delete(id); });
  saveClaudeTabs();
  return tabs.filter((t) => t && (t.cookieStoreId === store || state.shared.has(t.id)));
}

// For the popup. Returns how many tabs it closed.
async function closeClaudeTabs() {
  callsRunning++; // looking for restored tabs may switch spaces, see below
  try {
    const store = await claudeStore();
    const ids = ((await allowedTabs()) ?? []).filter((t) => t.cookieStoreId === store && !state.shared.has(t.id)).map((t) => t.id);
    await browser.tabs.remove(ids);
    return ids.length;
  } finally {
    callsRunning--;
    lastCallEnd = Date.now();
  }
}

// Zen switches to Claude's space whenever a tab opens there, even in the background. If
// Claude caused that, bring the user back to the tab they were on.
const SPACE_SWITCH_MS = 400; // Zen ignores a switch back while its own is still animating.
let callsRunning = 0, lastCallEnd = 0;
const justOpened = new Set();
browser.tabs.onCreated.addListener(async (tab) => {
  if (!state.ownSpace) return;
  claudeTabs.add(tab.id); // right away, the next call may already need it
  if (callsRunning || Date.now() - lastCallEnd < 1500) {
    justOpened.add(tab.id);
    sleep(3000).then(() => justOpened.delete(tab.id));
  }
  if (tab.cookieStoreId !== (await claudeStore())) claudeTabs.delete(tab.id);
  saveClaudeTabs();
});
// When Zen quits, its tabs must stay on the list: findRestoredTabs looks for them later.
browser.tabs.onRemoved.addListener((id, { isWindowClosing }) => {
  if (!isWindowClosing && claudeTabs.delete(id)) saveClaudeTabs();
});
browser.tabs.onActivated.addListener(async ({ tabId, previousTabId }) => {
  if (!justOpened.has(tabId) || previousTabId == null) return;
  const store = await claudeStore();
  const [tab, previous] = await Promise.all([tabId, previousTabId].map((id) => browser.tabs.get(id).catch(() => null)));
  if (tab?.cookieStoreId !== store || !previous || previous.cookieStoreId === store) return;
  for (let i = 0; i < 4; i++) {
    await sleep(SPACE_SWITCH_MS);
    // Stop once it worked, or if the user or tabs_select moved on in the meantime.
    if (!justOpened.has(tabId) || !(await browser.tabs.get(tabId).catch(() => null))?.active) return;
    await browser.tabs.update(previousTabId, { active: true }).catch(() => {});
  }
});

// ---------- page dialogs ----------
// See dialogs.js, which answers and reports them.

const dialogs = new Map(); // tabId -> what Claude hasn't been told yet
const openDialogWaiters = new Set(); // called with the tab id when a dialog opens that only the user can answer

function onDialog({ kind, text, accepted, open, closed }, { tab, url, frameId }) {
  // Only for tabs Claude works in; what the user does elsewhere is none of its business.
  if (isBlocked(url) || isBlocked(tab.url)) return;
  if (!running.has(tab.id) && ![...state.conns.values()].some((c) => c.tabId === tab.id)) return;
  const list = (dialogs.get(tab.id) ?? []).filter((d) => !(closed && d.open && d.frameId === frameId));
  if (!closed) list.push({ kind: String(kind), text: String(text), accepted, open, frameId });
  dialogs.set(tab.id, list.slice(-20));
  if (open) for (const fn of openDialogWaiters) fn(tab.id);
}

// Has every frame answer dialogs for as long as the action takes, and a little longer.
async function answerDialogs(tabId, { accept_dialogs, prompt_text }) {
  await browser.tabs.executeScript(tabId, { file: "/dialogs.js", ...EVERY_FRAME }).catch(() => {}); // the page may be older than the connection
  await browser.tabs.sendMessage(tabId, { zen: true, cmd: "dialogs", ms: 4000, accept: accept_dialogs, text: prompt_text, blocked: blockedPattern() }).catch(() => {});
}

function dialogNotes(tabId) {
  const list = dialogs.get(tabId) ?? [];
  dialogs.set(tabId, list.filter((d) => d.open)); // still there, so tell Claude every time
  return list.map((d) => `The page ${d.open ? "is showing" : "showed"} ${d.kind === "alert" ? "an alert" : `a ${d.kind}`}: ${JSON.stringify(d.text)}. ` + (
    d.open ? "It opened outside of your own actions, so only the user can answer it. Ask them to."
    : d.kind === "alert" ? "It was closed."
    : d.accepted ? "It was answered with OK."
    : `It was answered with Cancel. If the user wants OK, repeat the action with accept_dialogs${d.kind === "prompt" ? " and prompt_text" : ""}.`));
}

// ---------- network capture ----------

const requests = new Map(); // requestId -> { t, sent }, while it's running

// Headers and addresses can hold logins, which are never kept.
const SECRET = /auth|cookie|token|secret|passw|api-?_?key|session|csrf|xsrf|signature|credential/i;
const hideSecrets = (s) => s
  .replace(/([?&#;][^=&#;\s]*?)=([^&#;\s]+)/g, (all, name) => (SECRET.test(name) || /[?&#](code|key|sig|sid)$/i.test(name) ? `${name}=(hidden)` : all))
  .replace(/\beyJ[\w-]+\.[\w-]+(\.[\w-]*)?/g, "(hidden)")
  .replace(/\/\/[^/@\s]+@/g, "//(hidden)@");
const cleanHeaders = (list) => list?.map(({ name, value }) => `${name}: ${SECRET.test(name) ? "(hidden)" : hideSecrets(value ?? "(binary)").slice(0, 1000)}`);

const pushRequest = (d, extra) => {
  const { t = d.timeStamp, sent } = requests.get(d.requestId) ?? {};
  requests.delete(d.requestId);
  if (d.tabId < 0) return;
  const list = network.get(d.tabId) ?? [];
  list.push({ id: d.requestId, method: d.method, url: d.url, from: d.documentUrl, type: d.type, ms: Math.round(d.timeStamp - t),
    size: d.responseSize, cached: d.fromCache, sent, received: cleanHeaders(d.responseHeaders), ...extra });
  if (list.length > 400) list.splice(0, list.length - 400);
  const old = list[list.length - 101]; // headers take up room, so only the last 100 keep them
  if (old) old.sent = old.received = undefined;
  network.set(d.tabId, list);
};
browser.webRequest.onBeforeRequest.addListener((d) => {
  if (d.tabId < 0) return;
  if (!requests.has(d.requestId)) requests.set(d.requestId, { t: d.timeStamp }); // a redirect keeps its id
  if (d.type === "main_frame") network.set(d.tabId, []);
}, { urls: ["<all_urls>"] });
const onSendHeaders = (d) => { const r = requests.get(d.requestId); if (r) r.sent = cleanHeaders(d.requestHeaders); };
const onCompleted = (d) => pushRequest(d, { status: d.statusCode });
browser.webRequest.onCompleted.addListener(onCompleted, { urls: ["<all_urls>"] });
// Headers are only recorded while a session is connected.
function syncHeaderCapture() {
  const want = state.conns.size > 0;
  if (want === withHeaders) return;
  withHeaders = want;
  const { onSendHeaders: sending, onCompleted: completed } = browser.webRequest;
  completed.removeListener(onCompleted);
  completed.addListener(onCompleted, { urls: ["<all_urls>"] }, want ? ["responseHeaders"] : []);
  if (want) sending.addListener(onSendHeaders, { urls: ["<all_urls>"] }, ["requestHeaders"]);
  else sending.removeListener(onSendHeaders);
}
browser.webRequest.onErrorOccurred.addListener((d) => pushRequest(d, { error: d.error }), { urls: ["<all_urls>"] });
browser.tabs.onRemoved.addListener((id) => { network.delete(id); dialogs.delete(id); shotScale.delete(id); state.shared.delete(id); scripted.delete(id); guardRequests(); });

// ---------- helpers ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`Timed out: ${what}`); })]);
const text = (t) => ({ content: [{ type: "text", text: t }] });
const json = (v) => text(JSON.stringify(v, null, 2));

async function resolveTab(tabId, conn) {
  const tab = await findTab(tabId, conn);
  if (isBlocked(tab.url)) throw new Error(`Tab ${tab.id} is off-limits. ${BLOCKED}`);
  return tab;
}

// Without a tab id, each session goes on in the tab it used last. If it has none yet, it
// must not end up in a tab that another session is working in.
async function findTab(tabId, conn) {
  tabId ??= conn?.tabId;
  const taken = new Set([...state.conns.values()].filter((c) => c !== conn).map((c) => c.tabId));
  const allowed = await allowedTabs();
  if (allowed) {
    const tab = tabId != null ? allowed.find((t) => t.id === tabId) : allowed.filter((t) => !taken.has(t.id)).sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
    if (tab) return tab;
    throw new Error(
      (tabId != null ? `Tab ${tabId} isn't available` : "You have no tab yet") + ": the user keeps Claude in its own space. " +
      "Open the page with tabs_create, or ask the user to share their tab from the Claude for Zen toolbar button."
    );
  }
  if (tabId != null) {
    try { return await browser.tabs.get(tabId); } catch { throw new Error(`No tab with id ${tabId}. Call tabs_context for current ids.`); }
  }
  const win = await browser.windows.getLastFocused({ windowTypes: ["normal"] });
  const [tab] = await browser.tabs.query({ active: true, windowId: win.id });
  if (!tab) throw new Error("No active tab found.");
  if (taken.has(tab.id)) throw new Error(`Another Claude Code session is using the active tab (${tab.id}). Open your own with tabs_create, or pass tabId if you mean this one.`);
  return tab;
}

async function content(tab, msg, frameId = 0) {
  // The page itself checks whether it's blocked: it may have changed since resolveTab looked.
  const send = () => browser.tabs.sendMessage(tab.id, { zen: true, ...msg, blocked: blockedPattern() }, { frameId });
  try {
    // content.js always answers. If there's no answer, only dialogs.js is listening there.
    const res = await send();
    if (res !== undefined) return res;
  } catch (err) {
    if (!/Receiving end does not exist|Could not establish connection/i.test(String(err?.message ?? err))) throw err;
  }
  try {
    await browser.tabs.executeScript(tab.id, { file: "/content.js", runAt: "document_start", frameId, matchAboutBlank: true });
  } catch {
    if (frameId) throw new Error("Can't access this iframe, or it's no longer on the page. Call read_page or find again for fresh refs.");
    throw new Error(`Can't access this page (${tab.url}). Browser-internal pages like about: and the add-ons store are off-limits to extensions.`);
  }
  return await send();
}

async function contentOk(tab, msg, frameId) {
  const res = await content(tab, msg, frameId);
  if (res?.error) throw new Error(res.error);
  return res;
}

// ---------- iframes ----------

// The frame a ref belongs to: ref_<frame>_<n>, or ref_<n> in the top frame.
const frameOf = (ref) => Number(/^ref_(\d+)_\d+$/.exec(ref ?? "")?.[1] ?? 0);

// For everything but the frame that was asked for: one that can't be read is left out.
const askFrame = (tab, msg, frameId) => withTimeout(content(tab, msg, frameId), 2000, "iframe").then((res) => (res?.error ? null : res), () => null);

// The visible iframes below a frame (or below an element in it), nested ones too. After
// that, `readable` tells which of them answered; blocked ones don't.
async function framesBelow(tab, frameId = 0, ref_id) {
  const found = [];
  for (let next = { id: frameId, ref_id }, i = 0; next; next = found[i++]) {
    const res = await askFrame(tab, { cmd: "frames", ref_id: next.ref_id }, next.id);
    next.readable = !!res;
    found.push(...(res?.frames ?? []).slice(0, MAX_FRAMES - found.length).map((f) => ({ ...f, parent: next.id })));
  }
  return found;
}

// Asks a frame and all iframes below it, and puts their texts one after the other.
async function readFrames(tab, msg, maxChars = 50000) {
  const frameId = frameOf(msg.ref_id);
  const main = await contentOk(tab, { ...msg, max_chars: maxChars }, frameId);
  if (main.notHooked) return main;
  let out = main.empty ? "" : main.text;
  for (const frame of await framesBelow(tab, frameId, msg.ref_id)) {
    const left = maxChars - out.length;
    if (left < 200) {
      out += "\n…(more iframes left out — raise max_chars, or pass an iframe's ref as ref_id)";
      break;
    }
    const res = await askFrame(tab, { ...msg, ref_id: undefined, max_chars: left }, frame.id);
    if (res && !res.empty) out += `${out && "\n\n"}Inside ${frame.line.replace(/^- /, "")}:\n${res.text}`;
  }
  return out || main.text;
}

// The frame to run code in, given the ref of an iframe or of anything inside it.
async function frameFor(tab, ref) {
  return ref ? (await contentOk(tab, { cmd: "frame_of", ref }, frameOf(ref))).id : 0;
}

// What `present` in content.js says, for the page and its iframes together.
async function presentAnywhere(tab, msg) {
  const page = await withTimeout(content(tab, msg), 5000, "the page didn't answer");
  if (page?.error || page?.found) return page;
  for (const { id } of await framesBelow(tab)) {
    const res = await askFrame(tab, msg, id);
    if (res?.found) return res;
    if (res?.loading) page.loading = true;
  }
  return page;
}

// Runs `start` (which triggers a navigation and returns the tab id) and waits for that
// tab to finish loading. The listener is attached first so no status event is missed.
async function navigateAndWait(start, timeout = 20000) {
  const progress = new Map(); // tabId -> "loading" | "complete"
  let tabId = null, finish;
  const finished = new Promise((r) => (finish = r));
  const onUpd = (id, info) => {
    if (info.status === "loading") progress.set(id, "loading");
    else if (info.status === "complete" && progress.get(id) === "loading") progress.set(id, "complete");
    if (id === tabId && progress.get(id) === "complete") finish(true);
  };
  const onOpenDialog = (id) => { if (tabId == null || id === tabId) finish(false); }; // it won't load any further
  browser.tabs.onUpdated.addListener(onUpd);
  openDialogWaiters.add(onOpenDialog);
  const timer = setTimeout(() => finish(false), timeout);
  try {
    tabId = await start();
    if (progress.get(tabId) === "complete") finish(true);
    // Hash changes and same-document navigations never report "loading".
    setTimeout(async () => {
      if (progress.has(tabId)) return;
      const t = await browser.tabs.get(tabId).catch(() => null);
      if (!t || t.status === "complete") finish(true);
    }, 1500);
    return { tabId, loaded: await finished };
  } finally {
    clearTimeout(timer);
    openDialogWaiters.delete(onOpenDialog);
    browser.tabs.onUpdated.removeListener(onUpd);
  }
}

// Restored tabs, and ones Zen put to sleep, have no page until they're loaded. Unlike
// opening the address again, reloading keeps the tab's history.
async function wakeTab(id) {
  if (state.ownSpace) {
    justOpened.add(id); // Zen may switch to it, then the user has to be brought back
    sleep(3000).then(() => justOpened.delete(id));
  }
  await browser.tabs.reload(id);
  // It reports an empty page as loaded first, so try until the real one can be reached.
  for (let i = 0; i < 50; i++) {
    if (await browser.tabs.executeScript(id, { code: "1", runAt: "document_end" }).then(() => true, () => false)) return;
    await sleep(100);
  }
}

function normalizeUrl(url) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url)) return `http://${url}`;
  return `https://${url}`;
}

function describeTab(t, conn) {
  if (isBlocked(t.url)) return { tabId: t.id, blocked: "The user blocked this site for Claude.", active: t.active };
  return { tabId: t.id, title: t.title, url: t.url, active: t.active, ...(t.hidden ? { hidden: "other workspace" } : {}), ...(t.pinned ? { pinned: true } : {}), ...(state.ownSpace && state.shared.has(t.id) ? { sharedByUser: state.shared.get(t.id) ? "read-only" : true } : {}), ...(conn?.tabId === t.id ? { yourLastUsed: true } : {}) };
}

// ---------- screenshots ----------

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode screenshot"));
    img.src = dataUrl;
  });
}

// Runs fn(viewport) while the overlay is hidden. The viewport is null if the page can't be reached.
async function withoutOverlay(tab, fn) {
  let vp = null;
  try { vp = await withTimeout(content(tab, { cmd: "overlay", mode: "hide" }), 3000, "overlay"); } catch {}
  const masked = new Set();
  const mask = async () => { for (const id of await maskFrames(tab)) masked.add(id); };
  await mask();
  await sleep(60);
  try {
    const res = await fn(vp, mask);
    await resolveTab(tab.id); // not on a blocked site by now?
    return res;
  } finally {
    for (const id of masked) askFrame(tab, { cmd: "mask", on: false }, id);
    if (vp) content(tab, { cmd: "overlay", mode: "show" }).catch(() => {});
  }
}

// Hides iframes of blocked sites. To be safe, that's all but those known to be fine. Returns
// the frames that were told to.
async function maskFrames(tab) {
  if (!state.blocked.length) return [];
  const frames = await framesBelow(tab);
  const fine = frames.filter((f) => f.readable);
  const parents = [0, ...fine.map((f) => f.id)];
  await Promise.all(parents.map((id) => askFrame(tab, { cmd: "mask", on: true, except: fine.filter((f) => f.parent === id).map((f) => f.id) }, id)));
  return parents;
}

async function capture(tab) {
  if (!tab.active && !state.ownSpace) {
    await browser.tabs.update(tab.id, { active: true });
    await sleep(250);
  }
  // Unlike captureVisibleTab, this never gets another tab the user just switched to. It also
  // works on background tabs, so the user isn't pulled into Claude's space.
  const grab = () => withTimeout(browser.tabs.captureTab(tab.id, { format: "png" }), 10000,
    "Zen didn't paint the tab in time — is the window minimized?");
  return withoutOverlay(tab, async (vp) => {
    let dataUrl;
    try {
      dataUrl = await grab();
    } catch (err) {
      // Windows stops painting occluded/minimized windows; bring Zen forward and retry.
      const win = await browser.windows.get(tab.windowId);
      await browser.windows.update(tab.windowId, { focused: true, ...(win.state === "minimized" ? { state: "normal" } : {}) });
      await sleep(400);
      dataUrl = await grab();
    }
    const img = await loadImage(dataUrl);
    const cssW = vp?.w ?? img.naturalWidth / (vp?.dpr ?? 1);
    return { img, cssW };
  });
}

// Scrolls the page, or the area inside it that scrolls, and waits for images to load there.
async function scrollPage(tab, to) {
  let res = await contentOk(tab, { cmd: "page_scroll", to });
  for (let i = 0; i < 8 && (i === 0 || res.loading); i++) {
    await sleep(120);
    res = await contentOk(tab, { cmd: "page_scroll" });
  }
  return res;
}

async function fullPage(tab) {
  const { inner } = await contentOk(tab, { cmd: "page_start" });
  try {
    if (inner) return await fullArea(tab, inner);
    // Go through it once, so that what only loads when scrolled to is there.
    const end = Date.now() + SCROLL_THROUGH_MS;
    for (let y = 0, more = true; more && Date.now() < end;) {
      const { total, step } = await scrollPage(tab, y);
      y += step;
      more = y < Math.min(total, MAX_PAGE_SHOTS * MAX_SHOT_EDGE);
    }
  } finally {
    await content(tab, { cmd: "page_end" }).catch(() => {}); // back to where the user was
  }
  return fullDocument(tab);
}

// Many apps don't scroll as a page, only an area inside them does. One image shows the
// whole window, the others what's in that area, put together from one shot per scroll step.
async function fullArea(tab, area) {
  const zoomed = await browser.tabs.getZoom(tab.id);
  const scale = fit(area.w, MAX_SHOT_EDGE)[0] / area.w;
  const limit = (MAX_PAGE_SHOTS - 1) * MAX_SHOT_EDGE;
  const end = Date.now() + SCROLL_THROUGH_MS;
  const shots = [];
  let total = 0, bottom = 0;
  const overview = await withoutOverlay(tab, async (vp, mask) => {
    const shoot = (rect) => withTimeout(browser.tabs.captureTab(tab.id, { format: "png", rect, scale: scale / zoomed }), 6000,
      "Zen didn't paint the page in time — is the window minimized?").then(loadImage);
    await scrollPage(tab, 0);
    const window = await shoot(area.window);
    while (bottom < limit && Date.now() < end) {
      const res = await scrollPage(tab, Math.max(0, bottom - 4)); // overlapping, as a shot's last line of pixels can be empty
      total = res.total;
      await mask(); // scrolling may have brought in new iframes
      shots.push({ img: await shoot({ x: area.x, y: area.y, width: area.w, height: area.h }), top: res.top });
      if (res.top + area.h <= bottom) break; // can't scroll any further
      bottom = res.top + area.h;
      if (bottom >= total - 1) break;
    }
    return window;
  });
  const covered = Math.min(bottom, limit);
  const image = (data) => ({ type: "image", data, mimeType: "image/jpeg" });
  const images = [image(toJpeg(overview, 0, 0, overview.naturalWidth, overview.naturalHeight, ...fit(overview.naturalWidth, overview.naturalHeight)))];
  for (let y = 0; y < covered; y += MAX_SHOT_EDGE) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(area.w * scale);
    canvas.height = Math.round(Math.min(MAX_SHOT_EDGE, covered - y) * scale);
    const ctx = canvas.getContext("2d");
    for (const { img, top } of shots) ctx.drawImage(img, 0, Math.round((top - y) * scale));
    images.push(image(canvas.toDataURL("image/jpeg", 0.85).split(",")[1]));
  }
  const cut = covered < total - 1 ? ` Only the first ${Math.round(covered)} of ${total}px of it are shown; scroll for the rest.` : "";
  return { content: [...images, { type: "text", text: `Tab ${tab.id} in ${images.length} images, for reading only: their coordinates can't be clicked. The first shows the window, the others the whole content of the area that scrolls inside the page, from top to bottom.${cut} "${tab.title}" — ${tab.url}` }] };
}

// The whole page in slices, because a single image would be scaled down until it's unreadable.
async function fullDocument(tab) {
  const { w, h } = await contentOk(tab, { cmd: "page_size" });
  const zoomed = await browser.tabs.getZoom(tab.id); // captureTab multiplies its scale by this
  const covered = Math.min(h, MAX_PAGE_SHOTS * MAX_SHOT_EDGE);
  const images = await withoutOverlay(tab, async () => {
    const shots = [];
    for (let y = 0; y < covered; y += MAX_SHOT_EDGE) {
      const height = Math.min(MAX_SHOT_EDGE, covered - y);
      const scale = fit(w, MAX_SHOT_EDGE)[0] / w / zoomed;
      const url = await withTimeout(browser.tabs.captureTab(tab.id, { format: "jpeg", quality: 85, rect: { x: 0, y, width: w, height }, scale }), 6000,
        "Zen didn't paint the page in time — is the window minimized?");
      shots.push({ type: "image", data: url.split(",")[1], mimeType: "image/jpeg" });
    }
    return shots;
  });
  const cut = covered < h ? ` Only the first ${covered} of ${h}px are shown; use get_page_text or scroll for the rest.` : "";
  return { content: [...images, { type: "text", text: `Full page of tab ${tab.id} in ${images.length} image(s) from top to bottom, for reading only: their coordinates can't be clicked.${cut} "${tab.title}" — ${tab.url}` }] };
}

function toJpeg(img, sx, sy, sw, sh, w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}

function fit(w, h, maxW = Infinity) {
  const s = Math.min(1, maxW / w, MAX_SHOT_EDGE / Math.max(w, h), Math.sqrt(MAX_SHOT_PIXELS / (w * h)));
  return [Math.round(w * s), Math.round(h * s)];
}

async function screenshot(tab) {
  const { img, cssW } = await capture(tab);
  const [w, h] = fit(img.naturalWidth, img.naturalHeight, cssW);
  shotScale.set(tab.id, cssW / w);
  return {
    content: [
      { type: "image", data: toJpeg(img, 0, 0, img.naturalWidth, img.naturalHeight, w, h), mimeType: "image/jpeg" },
      { type: "text", text: `Screenshot of tab ${tab.id} (${w}x${h}). "${tab.title}" — ${tab.url}` },
    ],
  };
}

async function zoom(tab, region) {
  if (!region) throw new Error("zoom needs region: [x0, y0, x1, y1]");
  const { img, cssW } = await capture(tab);
  const k = shotScale.get(tab.id) ?? 1; // CSS px per screenshot px
  const devPerCss = img.naturalWidth / cssW;
  const [x0, y0, x1, y1] = region.map((v) => v * k * devPerCss);
  const sw = Math.max(1, x1 - x0), sh = Math.max(1, y1 - y0);
  const [w, h] = fit(sw, sh);
  return {
    content: [
      { type: "image", data: toJpeg(img, x0, y0, sw, sh, w, h), mimeType: "image/jpeg" },
      { type: "text", text: `Zoomed region [${region.join(", ")}] of tab ${tab.id}.` },
    ],
  };
}

// ---------- JavaScript ----------

// Ways to run the user's code, most faithful first. Plain code returns its last
// expression natively; top-level await needs an async wrapper, where we look for the last
// expression by trying ever more trailing lines, and fall back to no return if none parses.
// ponytail: one attempt per line, 50 at most; use a real parser if longer expressions matter.
function codeVariants(code) {
  if (!/\bawait\b/.test(code)) return [code];
  const lines = code.trimEnd().replace(/;$/, "").split("\n");
  // Runtime errors are caught inside the wrapper, so a rejected executeScript means the
  // variant failed to parse (the code never ran, retrying is safe) or, checked in
  // runUserCode, that it ran but its result can't be cloned.
  // Unlike in Chrome, e.stack doesn't include the message.
  const wrap = (body) => `(async () => { try {\n${body}\n} catch (e) { return { __zenError: String(e) + "\\n" + ((e && e.stack) || "") }; } })()`;
  const variants = [];
  for (let i = lines.length - 1; i >= 0 && variants.length < 50; i--) {
    // The newline before the bracket keeps a trailing // comment from swallowing it.
    variants.push(wrap([...lines.slice(0, i), `return (${lines.slice(i).join("\n")}\n);`].join("\n")));
  }
  return [...variants, wrap(code)];
}

async function runUserCode(tabId, code, frameId = 0) {
  // Checked by the code itself, since the tab may have moved on to a blocked site by now.
  const pattern = blockedPattern();
  const guard = pattern && `if ([location.hostname, self.origin].some((h) => new RegExp(${JSON.stringify(pattern)}, "i").test(h))) throw new Error(${JSON.stringify(BLOCKED)}); `;
  const variants = codeVariants(code).map((v) => guard + v);
  let lastErr;
  for (const variant of variants) {
    let result;
    try {
      [result] = await browser.tabs.executeScript(tabId, { code: variant, frameId, matchAboutBlank: true });
    } catch (err) {
      lastErr = err;
      if (/non-structured-clonable/.test(err?.message)) throw err;
      continue;
    }
    if (result && typeof result === "object" && "__zenError" in result) throw new Error(result.__zenError);
    return result;
  }
  throw lastErr;
}

function formatValue(v) {
  if (v === undefined) return "undefined";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}

function describeRequest(r) {
  const size = r.size > 0 ? ` ${r.size < 1024 ? `${r.size} B` : `${(r.size / 1024).toFixed(1)} KB`}` : "";
  return `[${r.id}] ${r.method} ${r.status ?? r.error} ${r.type} ${r.ms}ms${size}${r.cached ? " (cached)" : ""} ${hideSecrets(r.url)}`;
}

// ---------- tools ----------

// Shown in the popup, so in the user's language.
const t = (key, ...values) => browser.i18n.getMessage(key, values.map(String));
const place = (ref, point) => ref ?? (point ? `(${point.join(", ")})` : "");
const SUMMARY = {
  navigate: (a) => a.url,
  tabs_create: (a) => a.url ?? t("sum_new_tab"),
  computer: (a) => [t(`action_${a.action}`), place(a.ref, a.coordinate), a.action === "left_click_drag" ? `→ ${place(a.to_ref, a.to_coordinate)}` : "", a.text ? `“${a.text.slice(0, 40)}”` : ""].filter(Boolean).join(" "),
  find: (a) => `“${a.query}”`,
  form_input: (a) => `${a.ref} = ${String(a.value).slice(0, 40)}`,
  file_upload: (a) => a.files.map((f) => f.name).join(", "),
  javascript: (a) => a.code.slice(0, 60),
  tabs_close: (a) => t("sum_tab", a.tabId),
  tabs_select: (a) => t("sum_tab", a.tabId),
  resize_window: (a) => `${a.width}×${a.height}`,
  read_page: (a) => t(a.filter === "interactive" ? "sum_interactive" : "sum_full_page"),
  screenshot: (a) => t(a.full_page ? "sum_full_page" : "sum_visible"),
  tabs_context: (a) => t(a.all_windows ? "sum_all_windows" : "sum_this_window"),
  get_page_text: () => t("sum_page_text"),
  wait_for: (a) => (a.gone ? t("sum_gone", a.selector ?? `“${a.text}”`) : a.selector ?? `“${a.text}”`),
  read_console_messages: (a) => t(a.onlyErrors ? "sum_errors" : "sum_all_messages"),
  read_network_requests: (a) => a.urlPattern ? `“${a.urlPattern}”` : t("sum_all_requests"),
};

// What's still allowed in read-only mode. Anything not listed, like a new tool, is refused.
const READ_ONLY_TOOLS = new Set(["tabs_context", "tabs_create", "tabs_close", "tabs_select", "navigate", "screenshot", "read_page", "find",
  "get_page_text", "wait_for", "read_console_messages", "read_network_requests", "resize_window"]);
const READ_ONLY_ACTIONS = new Set(["scroll", "scroll_to", "wait", "screenshot", "zoom"]);
const readsOnly = (name, args) => READ_ONLY_TOOLS.has(name) || (name === "computer" && READ_ONLY_ACTIONS.has(args.action));

const TABLESS_TOOLS = new Set(["tabs_context", "tabs_create"]);
// In a tab the user shared for reading only, Claude may not leave the page either.
const readsTab = (name, args) => readsOnly(name, args) && name !== "navigate" && name !== "tabs_close";

// conn is the entry in state.conns, where each session's last used tab is kept.
async function runTool(name, args, session, conn = {}) {
  try { await settingsLoaded; } catch { return { error: "Couldn't load the extension's settings. Ask the user to restart Zen." }; }
  if (state.paused) {
    return { error: "The user paused Claude in Zen. Ask them to resume it from the Claude for Zen toolbar button." };
  }
  if (state.readOnly && !readsOnly(name, args)) {
    return { error: "The user set Claude to read-only in Zen: you can open, read, scroll and capture pages, but not click, type, fill in forms, upload files or run JavaScript. If the task needs that, ask them to turn it off from the Claude for Zen toolbar button." };
  }
  const entry = { session, tool: name, summary: SUMMARY[name]?.(args) ?? "" };
  callsRunning++;
  try {
    if (!TABLESS_TOOLS.has(name)) {
      const { id, discarded } = await resolveTab(args.tabId, conn);
      if (state.ownSpace && state.shared.get(id) && !readsTab(name, args)) {
        throw new Error(`The user shared tab ${id} for reading only: you can read, scroll and capture it, but not act on it, navigate it or close it. Use a tab of your own, or ask them to share it with full control from the Claude for Zen toolbar button.`);
      }
      args = { ...args, tabId: id };
      if (discarded && name !== "tabs_close" && name !== "navigate") await wakeTab(id);
    }
    const acts = !readsOnly(name, args) && args.tabId != null;
    if (acts) await answerDialogs(args.tabId, args);
    const res = await orOpenDialog(args.tabId, TOOLS[name](args, conn));
    if (name === "tabs_close") { if (conn.tabId === args.tabId) conn.tabId = undefined; }
    else if (args.tabId != null) conn.tabId = args.tabId;
    const notes = dialogNotes(args.tabId ?? conn.tabId);
    record({ ...entry, ok: true });
    return notes.length ? { ...res, content: [...(res.content ?? []), { type: "text", text: notes.join("\n") }] } : res;
  } catch (err) {
    const message = [String(err?.message ?? err), ...dialogNotes(args.tabId)].join("\n");
    record({ ...entry, ok: false, error: message });
    return { error: message };
  } finally {
    callsRunning--;
    lastCallEnd = Date.now();
  }
}

// An action that opens a dialog doesn't end before the user has answered it. Don't wait for that.
const running = new Map(); // tabId -> number of calls
async function orOpenDialog(tabId, result) {
  if (tabId == null) return result;
  running.set(tabId, (running.get(tabId) ?? 0) + 1);
  let onOpen;
  const opened = new Promise((resolve) => {
    onOpen = (id) => { if (id === tabId) resolve(text("Done, but the page is stopped by a dialog.")); };
    openDialogWaiters.add(onOpen);
  });
  result.catch(() => {}); // it may still fail after the dialog won
  try {
    return await Promise.race([result, opened]);
  } finally {
    openDialogWaiters.delete(onOpen);
    if (running.get(tabId) > 1) running.set(tabId, running.get(tabId) - 1);
    else running.delete(tabId);
  }
}

const TOOLS = {
  async tabs_context({ all_windows }, conn) {
    const allowed = await allowedTabs();
    if (allowed) return json({ note: "The user keeps Claude in its own space. Only these tabs are available.", tabs: allowed.map((t) => describeTab(t, conn)) });
    const win = await browser.windows.getLastFocused({ windowTypes: ["normal"] });
    const tabs = await browser.tabs.query(all_windows ? {} : { windowId: win.id });
    return json({ windowId: win.id, tabs: tabs.map((t) => describeTab(t, conn)) });
  },

  async tabs_create({ url }, conn) {
    const target = url ? normalizeUrl(url) : undefined;
    if (isBlocked(target)) throw new Error(BLOCKED);
    const create = async () => (await (state.ownSpace ? openClaudeTab(await claudeStore(), target) : browser.tabs.create({ url: target, active: true }))).id;
    const tabId = url ? (await navigateAndWait(create)).tabId : await create();
    const tab = await resolveTab(tabId);
    conn.tabId = tabId;
    return json(describeTab(tab));
  },

  async tabs_close({ tabId }) {
    await resolveTab(tabId);
    await browser.tabs.remove(tabId);
    return text(`Closed tab ${tabId}.`);
  },

  async tabs_select({ tabId }) {
    const tab = await resolveTab(tabId);
    justOpened.delete(tab.id); // this switch is on purpose
    await browser.tabs.update(tab.id, { active: true });
    await browser.windows.update(tab.windowId, { focused: true });
    return json(describeTab(await browser.tabs.get(tab.id)));
  },

  async navigate({ url, tabId }) {
    const tab = await resolveTab(tabId);
    if (isBlocked(normalizeUrl(url))) throw new Error(BLOCKED);
    const { loaded } = await navigateAndWait(async () => {
      if (url === "back") await browser.tabs.goBack(tab.id);
      else if (url === "forward") await browser.tabs.goForward(tab.id);
      else await browser.tabs.update(tab.id, { url: normalizeUrl(url) });
      return tab.id;
    });
    const t = await resolveTab(tab.id); // a redirect may have led to a blocked site
    content(t, { cmd: "overlay", mode: "pulse" }).catch(() => {});
    return text(`${loaded ? "Loaded" : "Still loading (stopped waiting)"}: "${t.title}" — ${t.url}`);
  },

  async screenshot({ tabId, full_page }) {
    const tab = await resolveTab(tabId);
    return full_page ? fullPage(tab) : screenshot(tab);
  },

  async computer(args) {
    const tab = await resolveTab(args.tabId);
    const { action } = args;
    if (action === "screenshot") return screenshot(tab);
    if (action === "zoom") return zoom(tab, args.region);
    if (action === "wait") {
      await sleep(Math.min(args.duration ?? 1, 10) * 1000);
      return text(`Waited ${args.duration ?? 1}s.`);
    }
    const k = shotScale.get(tab.id) ?? 1;
    const css = (point) => (point ? point.map((v) => v * k) : null);
    const msg = { cmd: "computer", action, point: css(args.coordinate), ref: args.ref, to: css(args.to_coordinate), toRef: args.to_ref, text: args.text, direction: args.scroll_direction, amount: args.scroll_amount };
    let frame = frameOf(args.ref);
    if (action === "left_click_drag" && (args.to_ref ? frameOf(args.to_ref) !== frame : frame)) {
      throw new Error("Can't drag between an iframe and the rest of the page. Inside an iframe, give both ends as refs or both as coordinates.");
    }
    if (frame) content(tab, { cmd: "overlay", mode: "pulse" }).catch(() => {});
    let res = await contentOk(tab, msg, frame);
    // The target is inside an iframe: hand over until its own frame does the work.
    for (let depth = 0; res.frame && depth < 10; depth++) {
      frame = res.frame;
      res = await contentOk(tab, { ...msg, point: res.point, to: res.to }, frame);
    }
    if (res.outside) res = await contentOk(tab, { ...msg, here: true });
    if (!res.text) throw new Error("Couldn't reach the iframe this belongs to.");
    // Give the page a moment to react (navigation, re-render) before the next step.
    await sleep(action === "hover" || action === "scroll" ? 150 : 350);
    return text(res.text);
  },

  async read_page({ tabId, filter, ref_id, max_chars }) {
    const tab = await resolveTab(tabId);
    return text(await readFrames(tab, { cmd: "read_page", filter, ref_id }, max_chars));
  },

  async find({ query, tabId }) {
    return text(await readFrames(await resolveTab(tabId), { cmd: "find", query }));
  },

  async form_input({ ref, value, tabId }) {
    const res = await contentOk(await resolveTab(tabId), { cmd: "form_input", ref, value }, frameOf(ref));
    return text(res.text);
  },

  async file_upload({ ref, files, tabId }) {
    const res = await contentOk(await resolveTab(tabId), { cmd: "file_upload", ref, files }, frameOf(ref));
    return text(res.text);
  },

  async get_page_text({ tabId, max_chars }) {
    return text(await readFrames(await resolveTab(tabId), { cmd: "page_text" }, max_chars));
  },

  // Polls from here instead of watching inside the page, so it carries on across navigations.
  async wait_for({ text: wanted, selector, gone = false, timeout = 10, tabId }) {
    let tab = await resolveTab(tabId);
    if (!wanted?.trim() === !selector?.trim()) throw new Error("wait_for needs either text or selector.");
    const start = Date.now();
    const seconds = () => `${((Date.now() - start) / 1000).toFixed(1)}s`;
    const what = selector ? `Element ${selector}` : `Text "${wanted}"`;
    for (;;) {
      let res = null, unreachable = null;
      try {
        res = await presentAnywhere(tab, { cmd: "present", text: wanted, selector });
      } catch (err) {
        unreachable = err; // normal while a page is loading
      }
      if (res?.error) throw new Error(res.error);
      // A page that's still loading may not have shown it yet, so it can't be gone.
      if (res && (gone ? !res.found && !res.loading : res.found)) return text(`${what} ${gone ? "is gone" : "is there"} (${seconds()}).${res.line ? `\n${res.line}` : ""}`);
      if (Date.now() - start >= timeout * 1000) {
        throw unreachable ?? new Error(`${what} ${gone ? "is still there" : "didn't appear"} after ${seconds()}. Call read_page or screenshot to see the page.`);
      }
      await sleep(250);
      if (state.paused) throw new Error("The user paused Claude in Zen.");
      tab = await resolveTab(tab.id); // closed or no longer shared?
    }
  },

  async javascript({ code, ref, tabId }) {
    const tab = await resolveTab(tabId);
    const frameId = await frameFor(tab, ref);
    scripted.add(tab.id);
    guardRequests();
    content(tab, { cmd: "overlay", mode: "pulse" }).catch(() => {});
    let result;
    try {
      result = await runUserCode(tab.id, code, frameId);
    } catch (err) {
      throw new Error(`JavaScript error: ${err?.message ?? err}`);
    }
    const out = formatValue(result);
    return text(out.length > 30000 ? out.slice(0, 30000) + "\n…(truncated)" : out);
  },

  async read_console_messages({ tabId, onlyErrors, pattern, limit, clear }) {
    const tab = await resolveTab(tabId);
    const res = await readFrames(tab, { cmd: "console", onlyErrors, pattern, limit, clear });
    if (res.notHooked) {
      // The page loaded before any session connected; start capturing now.
      await browser.tabs.executeScript(tab.id, { file: "/console-hook.js", ...EVERY_FRAME });
      return text("Console capture just started for this tab (it loaded before Claude connected). Reload the page or repeat the action, then read again.");
    }
    return text(res);
  },

  async read_network_requests({ tabId, urlPattern, limit = 50, id }) {
    const tab = await resolveTab(tabId);
    let list = (network.get(tab.id) ?? []).filter((r) => !isBlocked(r.url) && !isBlocked(r.from));
    if (id != null) {
      const r = list.findLast((r) => r.id === String(id));
      if (!r) throw new Error(`No request ${id} in this tab since it loaded. Call read_network_requests without id for the current ones.`);
      const headers = (title, lines) => `${title}:\n${lines?.map((l) => `  ${l}`).join("\n") || "  (not recorded: only kept for the last 100 requests, while Claude is connected)"}`;
      return text([describeRequest(r), headers("Request headers", r.sent), headers("Response headers", r.received)].join("\n\n"));
    }
    if (urlPattern) list = list.filter((r) => r.url.includes(urlPattern));
    list = list.slice(-limit);
    if (!list.length) return text("No requests recorded for this tab (requests are captured from page load once the extension is running).");
    return text(list.map(describeRequest).join("\n"));
  },

  async resize_window({ width, height, tabId }) {
    const tab = await resolveTab(tabId);
    const win = await browser.windows.update(tab.windowId, { width, height, state: "normal" });
    return text(`Window ${win.id} is now ${win.width}x${win.height}.`);
  },
};
