import assert from "node:assert/strict";
import test from "node:test";
import { loadBackground } from "./helpers.js";

// Each answer is what the page says on one check; the last one repeats.
function setup(...answers) {
  let checks = 0;
  const bg = loadBackground({
    sendMessage: async (_tab, { cmd }) => {
      if (cmd === "frames") return { frames: [] };
      const a = answers[Math.min(checks++, answers.length - 1)];
      if (a instanceof Error) throw a;
      return a;
    },
  });
  const wait = (args) => bg.run(`runTool("wait_for", ${JSON.stringify({ tabId: 1, ...args })}, "test")`);
  return { bg, wait, checks: () => checks };
}

test("waits until it appears, also across a page load", async () => {
  const { wait, checks } = setup({ found: false }, new Error("message port closed"), { found: true, line: "- button [ref_1]" });
  assert.match((await wait({ selector: "button" })).content[0].text, /is there[^]*ref_1/);
  assert.equal(checks(), 3);
});

test("gone waits until it's no longer there and the page has loaded", async () => {
  const { wait, checks } = setup({ found: true }, { found: false, loading: true }, { found: false });
  assert.match((await wait({ text: "Loading", gone: true })).content[0].text, /is gone/);
  assert.equal(checks(), 3);
});

test("fails after the timeout and says why", async () => {
  assert.match((await setup({ found: false }).wait({ text: "x", timeout: 0 })).error, /didn't appear/);
  assert.match((await setup({ found: true }).wait({ text: "x", gone: true, timeout: 0 })).error, /still there/);
  assert.match((await setup(new Error("port closed")).wait({ text: "x", timeout: 0 })).error, /port closed/);
});

test("an invalid selector fails right away", async () => {
  const { wait, checks } = setup({ error: "not a valid selector" });
  assert.match((await wait({ selector: "((" })).error, /not a valid selector/);
  assert.equal(checks(), 1);
});

test("needs exactly one of text and selector", async () => {
  for (const args of [{}, { text: " " }, { text: "a", selector: "b" }]) assert.match((await setup().wait(args)).error, /either text or selector/);
});

test("Stop ends the wait", async () => {
  const { bg, wait } = setup({ found: false });
  const waiting = wait({ text: "x" });
  setTimeout(() => bg.run("state.paused = true"), 50);
  assert.match((await waiting).error, /paused/);
});
