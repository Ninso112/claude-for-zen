import assert from "node:assert/strict";
import test from "node:test";
import { loadBackground } from "./helpers.js";

const TABS = [
  { id: 1, cookieStoreId: "firefox-default", lastAccessed: 9, active: true, title: "bank" },
  { id: 2, cookieStoreId: "claude", lastAccessed: 1, title: "old" },
  { id: 3, cookieStoreId: "claude", lastAccessed: 5, title: "recent" },
];
// Like Zen, query only returns tabs of the open space, here the user's.
const load = ({ local = {}, ...options }) => loadBackground({
  tabs: {
    query: async (q) => TABS.filter((t) => t.id === 1 && (!q.cookieStoreId || q.cookieStoreId === t.cookieStoreId)),
    get: async (id) => {
      const tab = TABS.find((t) => t.id === id);
      if (!tab) throw new Error("Invalid tab ID");
      return { ...tab };
    },
  },
  local: { claudeTabs: "[1,2,3,99]", ...local }, // 1 isn't Claude's, 99 is gone
  ...options,
});
const tool = (bg, name, args = {}) => bg.run(`runTool(${JSON.stringify(name)}, ${JSON.stringify(args)}, "test")`);

test("Claude only sees tabs in its container, plus shared ones", async () => {
  const bg = load({ stored: { ownSpace: true } });
  const listed = async () => JSON.parse((await tool(bg, "tabs_context", { all_windows: true })).content[0].text).tabs.map((t) => t.tabId).sort();
  assert.deepEqual(await listed(), [2, 3]);
  bg.run("state.shared.add(1)");
  assert.deepEqual(await listed(), [1, 2, 3]);
});

test("every tool that takes a tab refuses the user's tabs", async () => {
  const bg = load({ stored: { ownSpace: true } });
  const names = bg.run("Object.keys(TOOLS)").filter((n) => !["tabs_context", "tabs_create"].includes(n));
  assert.ok(names.length > 10);
  for (const name of names) {
    const res = await tool(bg, name, { tabId: 1, action: "screenshot", url: "x", code: "1", files: [], query: "", ref: "r" });
    assert.match(res.error ?? "", /Tab 1 isn't available/, name);
  }
});

test("without a tab id, Claude's last used tab is meant, not the user's active one", async () => {
  const bg = load({ stored: { ownSpace: true } });
  assert.equal((await bg.run("settingsLoaded.then(() => resolveTab())")).id, 3);
});

// Code from the javascript tool can change storage.local; clearing the history empties localStorage.
for (const [name, stored, local] of [["storage.local", { ownSpace: true }, {}], ["localStorage", { ownSpace: false }, { ownSpace: "1" }]]) {
  test(`the restriction holds if only ${name} still has it`, async () => {
    assert.match((await tool(load({ stored, local }), "tabs_close", { tabId: 1 })).error, /isn't available/);
  });
}

test("tabs that aren't Claude's any more are forgotten", async () => {
  const bg = load({ stored: { ownSpace: true } });
  await tool(bg, "tabs_context");
  assert.equal(bg.run("JSON.stringify([...claudeTabs])"), "[2,3]");
});

test("turning it off clears both copies", async () => {
  const stored = {}, local = {};
  const bg = loadBackground({ stored, local });
  await bg.run("setOwnSpace(true)");
  assert.deepEqual([stored.ownSpace, local.ownSpace], [true, "1"]);
  await bg.run("setOwnSpace(false)");
  assert.deepEqual([stored.ownSpace, local.ownSpace], [false, ""]);
});
