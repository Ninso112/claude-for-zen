import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadBackground, readExtension } from "./helpers.js";

// dialogs.js in a page whose own dialogs are recorded in `native`.
function openPage(host = "a.com") {
  const native = [], sent = [];
  let listener;
  const page = Object.fromEntries(["alert", "confirm", "prompt"].map((kind) => [kind, (...args) => { native.push([kind, ...args]); return `native ${kind}`; }]));
  const window = { wrappedJSObject: page };
  vm.runInNewContext(readExtension("dialogs.js"), {
    window, location: { hostname: host }, self: { origin: `https://${host}` }, Date,
    exportFunction: (fn, target, { defineAs }) => { target[defineAs] = fn; },
    browser: { runtime: { sendMessage: async (m) => { sent.push(m); }, onMessage: { addListener: (fn) => (listener = fn) } } },
  });
  return { page, window, native, sent, arm: (o = {}) => listener({ zen: true, cmd: "dialogs", ms: 4000, blocked: "", ...o }) };
}

test("without an action of Claude's, the page gets the real dialogs", () => {
  const { page, native, sent } = openPage();
  assert.equal(page.confirm("Sure?"), "native confirm");
  assert.deepEqual(native, [["confirm", "Sure?"]]);
  assert.deepEqual(sent.map((m) => ({ ...m })), [{ type: "dialog", kind: "confirm", text: "Sure?", open: true }, { type: "dialog", closed: true }]);
});

test("during an action they are answered with Cancel, or as asked", () => {
  const { page, window, native, sent, arm } = openPage();
  arm();
  assert.deepEqual([page.alert("Hi"), page.confirm("Sure?"), page.prompt("Name?", "x"), window.confirm("from code")], [undefined, false, null, false]);
  arm({ accept: true });
  assert.deepEqual([page.confirm("Sure?"), page.prompt("Name?", "default"), page.prompt("Name?")], [true, "default", ""]);
  arm({ accept: true, text: "Ada" });
  assert.equal(page.prompt("Name?", "default"), "Ada");
  assert.equal(native.length, 0);
  assert.deepEqual([sent[1].kind, sent[1].text, sent[1].accepted, sent[4].accepted], ["confirm", "Sure?", false, true]);
  arm({ ms: -1 });
  assert.equal(page.confirm("Later"), "native confirm");
});

test("a page that keeps asking gets the real dialog in the end", () => {
  const { page, arm } = openPage();
  arm();
  let n = 0;
  while (page.confirm("Again?") === false) n++;
  assert.equal(n, 10);
});

test("dialogs of blocked sites are left alone", () => {
  const { page, arm } = openPage("my.bank.com");
  arm({ blocked: "(^|[./])(bank\\.com)\\.?(:\\d+)?$" });
  assert.equal(page.confirm("Pay?"), "native confirm");
});

// The background side: what Claude is told.
function setup({ stored = {} } = {}) {
  const calls = [];
  let during = () => ({ text: "Clicked." });
  const bg = loadBackground({
    stored,
    executeScript: async () => [],
    sendMessage: async (_id, msg) => { calls.push(msg); return msg.cmd === "computer" ? during() : { text: "page" }; },
    tabs: { get: async (id) => ({ id, url: "https://a.com/" }) },
  });
  const conn = {};
  bg.run("state.conns").set(1, conn);
  return {
    bg, calls, act: (fn) => (during = fn),
    dialog: (msg, sender = {}) => bg.run("onDialog")(msg, { tab: { id: 1, url: "https://a.com/" }, url: "https://a.com/", frameId: 0, ...sender }),
    call: async (name, args = {}) => { const r = await bg.run("runTool")(name, { tabId: 1, ...args }, "test", conn); return r.error ? `ERROR ${r.error}` : r.content.map((c) => c.text).join("\n"); },
  };
}
const click = { action: "left_click", ref: "ref_1" };

test("Claude is told what was asked, once, and how to say OK", async () => {
  const { act, dialog, call, calls } = setup();
  act(() => { dialog({ kind: "confirm", text: 'Delete "x"?', accepted: false }); return { text: "Clicked." }; });
  assert.match(await call("computer", click), /^Clicked\.\nThe page showed a confirm: "Delete \\"x\\"\?"\. It was answered with Cancel\. If the user wants OK, repeat the action with accept_dialogs\.$/);
  assert.equal(calls.find((m) => m.cmd === "dialogs").accept, undefined);
  assert.equal(await call("get_page_text"), "page");
  act(() => { dialog({ kind: "prompt", text: "Name?", accepted: true }); return { text: "Clicked." }; });
  assert.match(await call("computer", { ...click, accept_dialogs: true, prompt_text: "Ada" }), /answered with OK/);
  assert.deepEqual([calls.findLast((m) => m.cmd === "dialogs").accept, calls.findLast((m) => m.cmd === "dialogs").text], [true, "Ada"]);
});

test("reading doesn't touch the page's dialogs", async () => {
  const { call, calls } = setup();
  await call("get_page_text");
  await call("computer", { action: "scroll" });
  assert.ok(!calls.some((m) => m.cmd === "dialogs"));
});

test("an action that hangs in a real dialog returns, and Claude is told until it's closed", async () => {
  const { act, dialog, call } = setup();
  act(() => { dialog({ kind: "alert", text: "Hi", open: true }); return new Promise(() => {}); });
  assert.match(await call("computer", click), /is showing an alert: "Hi"\. .*only the user can answer/);
  assert.match(await call("get_page_text"), /is showing an alert/);
  dialog({ closed: true });
  assert.equal(await call("get_page_text"), "page");
});

test("dialogs in the user's own tabs and on blocked sites aren't recorded", async () => {
  const { bg, dialog } = setup({ stored: { blocked: ["bank.com"] } });
  await bg.run("settingsLoaded");
  dialog({ kind: "alert", text: "private", open: true }, { tab: { id: 2, url: "https://a.com/" } });
  await bg.run("runTool")("get_page_text", { tabId: 1 }, "test", bg.run("state.conns").get(1));
  dialog({ kind: "alert", text: "balance", open: true }, { url: "https://bank.com/frame", frameId: 5 });
  assert.equal(JSON.stringify([...bg.run("dialogs").values()].flat()), "[]");
});
