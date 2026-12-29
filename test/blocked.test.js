import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadBackground } from "./helpers.js";

const TABS = { 1: "https://my.bank.com/account", 2: "https://shop.com/" };
const load = (options = {}) => {
  const opened = [];
  const bg = loadBackground({
    stored: { blocked: ["bank.com"] },
    ...options,
    tabs: {
      get: async (id) => ({ id, url: TABS[id], title: `title ${id}`, active: id === 1 }),
      query: async () => [1, 2].map((id) => ({ id, url: TABS[id], title: `title ${id}` })),
      create: async (o) => { opened.push(o.url); return { id: 2 }; },
      ...options.tabs,
    },
  });
  const call = async (name, args = {}, conn = {}) => {
    const res = await bg.run("runTool")(name, args, "test", conn);
    return res.error ? `ERROR ${res.error}` : res.content[0].text;
  };
  return { ...bg, call, opened };
};

test("a blocked host covers its subdomains, ports and other ways to show it, but nothing else", async () => {
  const bg = load();
  await bg.run("settingsLoaded");
  const blocked = (url) => bg.run(`isBlocked(${JSON.stringify(url)})`);
  for (const url of ["https://bank.com/", "http://bank.com:8080/x", "https://a.b.bank.com/", "https://BANK.com./", "blob:https://bank.com/123",
    "view-source:https://bank.com/", "about:reader?url=https%3A%2F%2Fbank.com%2Fnews", "wss://bank.com/live", "https://user@bank.com/"]) assert.equal(blocked(url), true, url);
  for (const url of ["https://mybank.com/", "https://bank.com.evil.net/", "https://bankxcom/", "https://shop.com/?u=https://bank.com", "https://shop.com/bank.com", "about:blank", undefined]) assert.equal(blocked(url), false, url);
});

test("every tool that takes a tab refuses blocked sites", async () => {
  const bg = load();
  const names = bg.run("Object.keys(TOOLS)").filter((n) => !["tabs_context", "tabs_create"].includes(n));
  assert.ok(names.length > 10);
  for (const name of names) {
    assert.match(await bg.call(name, { tabId: 1, action: "screenshot", url: "x", code: "1", files: [], query: "", ref: "r" }), /blocked this site/, name);
  }
});

test("blocked sites can't be opened, and the tab list doesn't tell what's on them", async () => {
  const bg = load();
  assert.match(await bg.call("tabs_create", { url: "bank.com" }), /blocked this site/);
  assert.match(await bg.call("navigate", { tabId: 2, url: "https://www.bank.com/login" }), /blocked this site/);
  assert.equal(bg.opened.length, 0);
  const list = await bg.call("tabs_context", { all_windows: true });
  assert.match(list, /title 2/);
  assert.doesNotMatch(list, /title 1|bank\.com/);
});

for (const [name, options] of [["storage.local", { stored: { blocked: ["bank.com"] } }], ["localStorage", { stored: { blocked: [] }, local: { blocked: '["bank.com"]' } }]]) {
  test(`a site stays blocked if only ${name} still has it`, async () => {
    assert.match(await load(options).call("read_page", { tabId: 1 }), /blocked this site/);
  });
}

test("a broken list in storage.local doesn't stop the extension", async () => {
  const bg = load({ stored: { blocked: { nonsense: 1 } }, local: { blocked: '["bank.com"]' } });
  assert.match(await bg.call("read_page", { tabId: 1 }), /blocked this site/);
});

test("sites are added as typed and removed again, in both places", async () => {
  const stored = {}, local = {};
  const bg = load({ stored, local });
  for (const site of [" https://www.Bank.com/login?x=1 ", "mail.example.org", "bank.com", "bücher.de"]) await bg.run("setBlocked")(site, true);
  assert.deepEqual([...stored.blocked], ["bank.com", "mail.example.org", "xn--bcher-kva.de"]);
  assert.equal(local.blocked, JSON.stringify(stored.blocked));
  await bg.run("setBlocked")("bank.com", false);
  assert.deepEqual([...stored.blocked], ["mail.example.org", "xn--bcher-kva.de"]);
  for (const site of ["", "  ", "not a site"]) await assert.rejects(async () => bg.run("setBlocked")(site, true), /look like a site/);
});

test("code doesn't run if the tab has moved on to a blocked site", async () => {
  let page;
  const bg = load({ sendMessage: async () => ({}), executeScript: async (_id, { code }) => [vm.runInNewContext(code, page)] });
  const at = (url) => (page = { location: new URL(url), self: { origin: new URL(url).origin }, ran: 0 });
  at("https://shop.com/");
  assert.equal(await bg.call("javascript", { tabId: 2, code: "ran++; 'done'" }), "done");
  for (const code of ["ran++", "await 0; ran++"]) {
    at("https://my.bank.com/");
    assert.match(await bg.call("javascript", { tabId: 2, code }), /blocked this site/);
    assert.equal(page.ran, 0);
  }
});

test("where code ran, requests to blocked sites are stopped, whichever came first", async () => {
  const listeners = [];
  const event = { addListener: (fn, _filter, extra) => extra?.includes("blocking") && listeners.push(fn), hasListener: (fn) => listeners.includes(fn), removeListener: (fn) => { if (listeners.includes(fn)) listeners.splice(listeners.indexOf(fn), 1); } };
  const bg = load({ stored: {}, webRequest: { onBeforeRequest: event }, sendMessage: async () => ({}), executeScript: async () => [1] });
  await bg.call("javascript", { tabId: 2, code: "1" });
  assert.equal(listeners.length, 0);
  await bg.run("setBlocked")("bank.com", true);
  assert.equal(listeners.length, 1);
  const cancelled = (d) => listeners[0]({ tabId: 2, type: "xmlhttprequest", url: "https://bank.com/", documentUrl: "https://shop.com/", ...d }).cancel;
  assert.equal(cancelled({}), true);
  assert.equal(cancelled({ tabId: 3 }), false);
  const untraced = { tabId: -1, documentUrl: undefined }; // the code's own fetch
  assert.equal(cancelled(untraced), true);
  assert.equal(cancelled({ ...untraced, url: "https://shop.com/" }), false);
  assert.equal(cancelled({ ...untraced, type: "image" }), false); // like the icon of the user's tab
  assert.equal(cancelled({ ...untraced, originUrl: "moz-extension://test/background.html" }), false);
  assert.equal(cancelled({ url: "https://shop.com/" }), false);
  assert.equal(cancelled({ documentUrl: "https://bank.com/frame" }), false);
  assert.equal(cancelled({ type: "main_frame", documentUrl: undefined }), false);
});

test("requests from and to blocked sites aren't listed", async () => {
  const bg = load();
  bg.run(`for (const [url, documentUrl] of [["https://shop.com/a", "https://shop.com/"], ["https://bank.com/b", "https://shop.com/"], ["https://cdn.net/c", "https://bank.com/"]]) pushRequest({ tabId: 2, requestId: "7", timeStamp: 1, method: "GET", type: "image", url, documentUrl }, { status: 200 })`);
  assert.equal(await bg.call("read_network_requests", { tabId: 2 }), "[7] GET 200 image 0ms https://shop.com/a");
  assert.doesNotMatch(await bg.call("read_network_requests", { tabId: 2, id: 7 }), /bank|cdn/);
});

test("in screenshots, iframes are hidden unless they answered", async () => {
  const CHILDREN = { 0: [7, 8, 9], 7: [6], 6: [] }; // 8 is blocked, 9 can't be reached
  const masks = [];
  const bg = load({
    executeScript: async () => { throw new Error("no"); },
    sendMessage: async (_tab, msg, { frameId }) => {
      if (frameId === 9) throw new Error("Receiving end does not exist");
      if (frameId === 8) return { error: "blocked" };
      if (msg.cmd === "mask") masks.push([frameId, msg.on, [...(msg.except ?? [])]]);
      return msg.cmd === "frames" ? { frames: CHILDREN[frameId].map((id) => ({ id })) } : {};
    },
  });
  await bg.run("settingsLoaded");
  await bg.run("withoutOverlay({ id: 2 }, () => 1)");
  assert.deepEqual(masks.filter((m) => m[1]), [[0, true, [7]], [7, true, [6]], [6, true, []]]);
  assert.deepEqual(masks.filter((m) => !m[1]).map((m) => m[0]), [0, 7, 6]);
});
