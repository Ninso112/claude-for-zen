import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { i18n, readExtension } from "./helpers.js";

test("the popup shows sessions, switches and the log", async (t) => {
  const { window } = new JSDOM(readExtension("popup/popup.html"), { runScripts: "outside-only" });
  t.after(() => window.close());
  const state = {
    paused: false, ownSpace: true, readOnly: true, shared: [], needsPairing: false,
    sessions: [{ port: 1, session: "my-app", cwd: "/code/my-app", version: "0" }],
    log: [{ t: Date.now(), tool: "find", summary: "“x”", ok: true }, { t: Date.now() - 90_000, tool: "computer", error: "No such ref", ok: false }],
  };
  const sent = [];
  window.browser = {
    i18n,
    runtime: { getManifest: () => ({ version: "1" }), onMessage: { addListener() {} }, sendMessage: async (m) => { sent.push(m.type); return m.type === "closeClaudeTabs" ? 2 : state; } },
    tabs: { query: async () => [{ id: 5, cookieStoreId: "default" }] },
    contextualIdentities: { query: async () => [] },
  };
  window.eval(readExtension("popup/popup.js"));
  await new Promise((r) => setTimeout(r, 20));
  const $ = (id) => window.document.getElementById(id);
  assert.equal($("status-text").textContent, "Connected to 1 Claude Code session");
  assert.deepEqual([...$("log").children].map((li) => li.textContent), ["Find“x”now", "InteractNo such ref1m"]);
  assert.deepEqual([$("own-space").checked, $("read-only").checked, $("read-only-info").hidden], [true, true, false]);
  assert.equal($("share").textContent, "Share this tab with Claude");
  assert.match($("space-info").textContent, /container\. Set up the space/);
  $("close-tabs").click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal($("closed").textContent, "Closed 2 tabs.");
  assert.ok(sent.includes("closeClaudeTabs"));
});
