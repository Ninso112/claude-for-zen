import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { loadBackground, openSocket, startBridge } from "./helpers.js";

// Sends one frame from an unpaired client and checks the bridge still serves afterwards.
async function survives(t, send) {
  const { client, port } = await startBridge(t);
  const ws = openSocket(port);
  ws.on("error", () => {});
  await once(ws, "message"); // challenge
  send(ws);
  await new Promise((r) => setTimeout(r, 200));
  ws.terminate();
  assert.ok((await client.listTools()).tools.length > 0);
}

test("bridge survives a non-ASCII proof", (t) =>
  survives(t, (ws) => ws.send(JSON.stringify({ type: "hello", proof: "é".repeat(64), nonce: "0".repeat(32) }))));

test("bridge survives a null message", (t) => survives(t, (ws) => ws.send("null")));

test("bridge survives an invalid WebSocket frame", (t) =>
  survives(t, (ws) => ws._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff]))));

test("bridge rejects a wrong proof", async (t) => {
  const { port } = await startBridge(t);
  const ws = openSocket(port);
  await once(ws, "message");
  ws.send(JSON.stringify({ type: "hello", proof: "0".repeat(64), nonce: "0".repeat(32) }));
  const [code] = await once(ws, "close");
  assert.equal(code, 4001);
});

test("paired extension answers calls, including tools it doesn't know", { timeout: 10_000 }, async (t) => {
  const { client, port, key } = await startBridge(t);
  const bg = loadBackground({ port, key });
  t.after(bg.close);

  const waited = await client.callTool({ name: "computer", arguments: { action: "screenshot", tabId: 1 } });
  assert.equal(waited.isError, true); // no real tab 1, but the round trip works
  assert.match(waited.content[0].text, /No tab with id 1/);

  // An extension older than the bridge: forget one tool.
  bg.forget("find");
  const unknown = await client.callTool({ name: "find", arguments: { query: "x" } });
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /doesn't support "find".*[Uu]pdate/);
});

test("a stored pause still blocks calls after the extension restarts", async (t) => {
  const { client, port, key } = await startBridge(t);
  const bg = loadBackground({ port, key, stored: { paused: true } });
  t.after(bg.close);
  const res = await client.callTool({ name: "tabs_context", arguments: {} });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /paused/);
});
