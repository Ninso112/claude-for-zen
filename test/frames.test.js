import assert from "node:assert/strict";
import test from "node:test";
import { loadBackground } from "./helpers.js";

// A page with an iframe (7), which has another one in it (8). Frame 9 can't be read.
const CHILDREN = { 0: [7, 9], 7: [8], 8: [] };
function setup(answer) {
  const sent = [];
  const bg = loadBackground({
    executeScript: async () => { throw new Error("Missing host permission"); },
    sendMessage: async (_tab, msg, { frameId }) => {
      if (frameId === 9) throw new Error("Could not establish connection. Receiving end does not exist.");
      if (msg.cmd === "frames") return { frames: CHILDREN[frameId].map((id) => ({ id, line: `- iframe "f${id}" [ref_${id}]` })) };
      if (msg.cmd === "overlay") return {};
      sent.push({ frameId, ...msg });
      return answer(frameId, msg);
    },
  });
  const call = async (name, args) => {
    const res = await bg.run(`runTool(${JSON.stringify(name)}, ${JSON.stringify({ tabId: 1, ...args })}, "test")`);
    return res.error ? `ERROR ${res.error}` : res.content[0].text;
  };
  return { call, sent };
}

test("reading covers nested iframes and skips empty and unreachable ones", async () => {
  const { call } = setup((id) => ({ text: `text ${id}`, empty: id === 7 }));
  assert.equal(await call("read_page", {}), 'text 0\n\nInside iframe "f8" [ref_8]:\ntext 8');
});

test("a ref inside an iframe reads only that iframe and those in it", async () => {
  const { call, sent } = setup((id) => ({ text: `text ${id}` }));
  assert.equal(await call("read_page", { ref_id: "ref_7_3" }), 'text 7\n\nInside iframe "f8" [ref_8]:\ntext 8');
  assert.equal(sent[1].ref_id, undefined);
});

test("max_chars covers all frames together", async () => {
  const { call } = setup(() => ({ text: "x".repeat(300) }));
  assert.match(await call("get_page_text", { max_chars: 400 }), /^x{300}\n…\(more iframes left out/);
});

test("actions go to the frame of their ref", async () => {
  const { call, sent } = setup(() => ({ text: "ok" }));
  await call("form_input", { ref: "ref_8_1", value: "x" });
  await call("computer", { action: "left_click", ref: "ref_7_2" });
  await call("computer", { action: "left_click", ref: "ref_2" });
  assert.deepEqual(sent.map((m) => m.frameId), [8, 7, 0]);
});

test("a click on an iframe is handed over with the point as that iframe counts it", async () => {
  const { call, sent } = setup((id) => (id === 0 ? { frame: 7, point: [5, 6] } : id === 7 ? { frame: 8, point: [1, 2] } : { text: "Clicked." }));
  assert.equal(await call("computer", { action: "left_click", coordinate: [50, 60] }), "Clicked.");
  assert.deepEqual(sent.map((m) => [m.frameId, ...m.point]), [[0, 50, 60], [7, 5, 6], [8, 1, 2]]);
});

test("the page scrolls if the iframe under the pointer can't", async () => {
  const { call, sent } = setup((id, msg) => (msg.here ? { text: "Scrolled." } : id ? { outside: true } : { frame: 7, point: [1, 1] }));
  assert.equal(await call("computer", { action: "scroll", coordinate: [50, 60] }), "Scrolled.");
  assert.deepEqual([...sent.at(-1).point], [50, 60]);
});

test("dragging between frames is refused", async () => {
  const { call, sent } = setup(() => ({ text: "ok" }));
  for (const args of [{ ref: "ref_7_1", to_ref: "ref_2" }, { ref: "ref_1", to_ref: "ref_7_1" }, { ref: "ref_7_1", to_coordinate: [1, 1] }, { coordinate: [1, 1], to_ref: "ref_7_1" }]) {
    assert.match(await call("computer", { action: "left_click_drag", ...args }), /Can't drag between/);
  }
  assert.equal(sent.length, 0);
  assert.equal(await call("computer", { action: "left_click_drag", ref: "ref_7_1", to_ref: "ref_7_2" }), "ok");
});

test("wait_for looks into iframes, too", async () => {
  const { call } = setup((id) => ({ found: id === 8 }));
  assert.match(await call("wait_for", { text: "x" }), /is there/);
  assert.match(await call("wait_for", { text: "x", gone: true, timeout: 0 }), /still there/);
});

test("javascript runs in the iframe of a ref", async () => {
  const ran = [];
  const bg = loadBackground({
    executeScript: async (_tab, o) => { if (o.code) ran.push(o.frameId); return [o.frameId]; },
    sendMessage: async (_tab, msg, opts) => (msg.cmd === "frame_of" ? { id: { ref_3: 7, ref_7_2: 7, ref_7_9: 8, ref_1: 0 }[msg.ref] } : { asked: opts?.frameId }),
  });
  for (const ref of ["ref_3", "ref_7_2", "ref_7_9", "ref_1", undefined]) await bg.run("runTool")("javascript", { tabId: 1, code: "1", ref }, "test");
  assert.deepEqual(ran, [7, 7, 8, 0, 0]);
});

test("console output of iframes comes after the page's", async () => {
  const { call } = setup((id) => (id === 7 ? { empty: true, text: "No console messages captured." } : { text: `log ${id}` }));
  assert.equal(await call("read_console_messages", {}), 'log 0\n\nInside iframe "f8" [ref_8]:\nlog 8');
});

test("content.js is added to a frame where only dialogs.js is listening", async () => {
  let added = false;
  const bg = loadBackground({
    executeScript: async (_tab, o) => { if (o.file === "/content.js") added = true; return []; },
    sendMessage: async () => (added ? { text: "read" } : undefined),
  });
  const res = await bg.run("runTool")("get_page_text", { tabId: 1 }, "test");
  assert.equal(res.content[0].text, "read");
});
