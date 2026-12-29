import assert from "node:assert/strict";
import test from "node:test";
import { loadBackground } from "./helpers.js";

// Tab 1 is the one the user is looking at.
function setup({ stored = {}, local = {} } = {}) {
  const open = new Set([1, 2, 3]);
  const tab = (id) => ({ id, windowId: 1, cookieStoreId: id === 1 ? "default" : "claude", active: id === 1, lastAccessed: id, url: `https://site${id}.com/`, title: "" });
  const bg = loadBackground({
    stored, local,
    sendMessage: async (id) => ({ text: `tab ${id}` }),
    tabs: {
      get: async (id) => { if (!open.has(id)) throw new Error("Invalid tab ID"); return tab(id); },
      query: async (q) => (q.active ? [tab(1)] : [...open].map(tab).filter((t) => !q.cookieStoreId || t.cookieStoreId === q.cookieStoreId)),
      create: async () => { open.add(9); return tab(9); },
      remove: async (id) => { open.delete(id); },
    },
  });
  const session = (port) => {
    const conn = {};
    bg.run("state.conns").set(port, conn);
    return async (name, args = {}) => {
      const res = await bg.run("runTool")(name, args, "test", conn);
      return res.error ? `ERROR ${res.error}` : res.content[0].text;
    };
  };
  return { ...bg, open, session };
}

test("each session goes on in the tab it used last", async () => {
  const { session } = setup();
  const a = session(1), b = session(2);
  assert.equal(await a("get_page_text"), "tab 1"); // at first the active one
  await a("get_page_text", { tabId: 2 });
  await b("get_page_text", { tabId: 3 });
  assert.equal(await a("get_page_text"), "tab 2");
  assert.equal(await b("get_page_text"), "tab 3");
  await b("tabs_create");
  assert.equal(await b("get_page_text"), "tab 9");
  assert.equal(await a("get_page_text"), "tab 2");
  const list = JSON.parse(await a("tabs_context")).tabs;
  assert.deepEqual(list.filter((t) => t.yourLastUsed).map((t) => t.tabId), [2]);
});

test("a session doesn't slip into another one's tab, but may name it", async () => {
  const { session } = setup();
  const a = session(1), b = session(2);
  await a("get_page_text");
  assert.match(await b("get_page_text"), /Another Claude Code session is using/);
  assert.equal(await b("get_page_text", { tabId: 1 }), "tab 1");
});

test("if its tab is gone, a session doesn't silently switch to the user's", async () => {
  const { session, open } = setup();
  const a = session(1);
  await a("get_page_text", { tabId: 2 });
  open.delete(2);
  assert.match(await a("get_page_text"), /No tab with id 2/);
});

test("a call that failed doesn't change the session's tab", async () => {
  const { session } = setup();
  const a = session(1);
  await a("get_page_text", { tabId: 2 });
  assert.match(await a("get_page_text", { tabId: 77 }), /ERROR/);
  assert.equal(await a("get_page_text"), "tab 2");
});

test("in Claude's space, sessions start in different tabs", async () => {
  const { session } = setup({ stored: { ownSpace: true } });
  const a = session(1), b = session(2), c = session(3);
  assert.equal(await a("get_page_text"), "tab 3");
  assert.equal(await b("get_page_text"), "tab 2");
  assert.match(await c("get_page_text"), /no tab yet/);
});

test("a tab shared for reading can be read, but not used or left", async () => {
  const bg = setup({ stored: { ownSpace: true } });
  await bg.run("settingsLoaded");
  const a = bg.session(1);
  bg.run("state.shared.set(1, true)");
  assert.equal(await a("get_page_text", { tabId: 1 }), "tab 1");
  const names = bg.run("Object.keys(TOOLS)");
  const reading = ["tabs_context", "tabs_create", "tabs_select", "screenshot", "read_page", "find", "get_page_text", "wait_for", "read_console_messages", "read_network_requests", "resize_window"];
  const args = { action: "left_click", url: "x.com", code: "1", files: [], ref: "r" };
  for (const name of names.filter((n) => !reading.includes(n))) {
    assert.match(await a(name, { tabId: 1, ...args }), /for reading only/, name);
    assert.match(await a(name, args), /for reading only/, `${name} without a tab id`); // it's the last used one
  }
  assert.match(JSON.stringify(JSON.parse(await a("tabs_context"))), /"sharedByUser":"read-only"/);
  assert.doesNotMatch(await a("form_input", { tabId: 2, ref: "r", value: "" }), /reading only/);
  bg.run("state.shared.set(1, false)");
  assert.equal(await a("form_input", { tabId: 1, ref: "r", value: "" }), "tab 1");
});

test("a tab that isn't loaded is loaded before it's used", async () => {
  let asleep = true, tries = 0;
  const reloaded = [];
  const bg = loadBackground({
    sendMessage: async () => ({ text: asleep ? "nothing" : "page" }),
    executeScript: async () => { if (++tries < 3) throw new Error("Missing host permission"); asleep = false; return [1]; },
    tabs: { get: async (id) => ({ id, url: "https://a.com/", discarded: asleep }), reload: async (id) => { reloaded.push(id); } },
  });
  const res = await bg.run("runTool")("get_page_text", { tabId: 4 }, "test");
  assert.equal(res.content[0].text, "page");
  assert.deepEqual(reloaded, [4]);
});
