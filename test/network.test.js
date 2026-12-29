import assert from "node:assert/strict";
import test from "node:test";
import { loadBackground } from "./helpers.js";

function setup() {
  const listeners = {};
  const event = (name) => ({ addListener: (fn) => (listeners[name] ??= new Set()).add(fn), removeListener: (fn) => listeners[name]?.delete(fn), hasListener: () => false });
  const names = ["onBeforeRequest", "onSendHeaders", "onCompleted", "onErrorOccurred"];
  const bg = loadBackground({ webRequest: Object.fromEntries(names.map((n) => [n, event(n)])), tabs: { get: async (id) => ({ id, url: "https://a.com/" }) } });
  const fire = (name, d) => { for (const fn of listeners[name] ?? []) fn({ tabId: 1, method: "GET", type: "xmlhttprequest", ...d }); };
  const read = async (args = {}) => { const r = await bg.run("runTool")("read_network_requests", { tabId: 1, ...args }, "test"); return r.error ? `ERROR ${r.error}` : r.content[0].text; };
  const connected = (on) => { on ? bg.run("state.conns").set(1, {}) : bg.run("state.conns").clear(); bg.run("syncHeaderCapture()"); };
  return { bg, fire, read, connected, listeners };
}
const request = (fire, id, { url = "https://a.com/x", sent = [], received = [], ...done } = {}) => {
  fire("onBeforeRequest", { requestId: id, url, timeStamp: 1000 });
  fire("onSendHeaders", { requestId: id, url, timeStamp: 1010, requestHeaders: sent });
  fire("onCompleted", { requestId: id, url, timeStamp: 1250, statusCode: 200, responseHeaders: received, ...done });
};

test("requests are listed with duration and size, and have details", async () => {
  const { fire, read, connected } = setup();
  connected(true);
  request(fire, "5", { responseSize: 2048, sent: [{ name: "Accept", value: "text/html" }], received: [{ name: "Content-Type", value: "application/json" }] });
  request(fire, "6", { fromCache: true });
  assert.equal(await read(), "[5] GET 200 xmlhttprequest 250ms 2.0 KB https://a.com/x\n[6] GET 200 xmlhttprequest 250ms (cached) https://a.com/x");
  assert.match(await read({ id: 5 }), /^\[5\][^]*Request headers:\n  Accept: text\/html[^]*Response headers:\n  Content-Type: application\/json$/);
  assert.match(await read({ id: 99 }), /ERROR No request 99/);
});

test("logins in headers and addresses are hidden, and not even kept", async () => {
  const { bg, fire, read, connected } = setup();
  connected(true);
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJTRUNSRVQifQ.SECRETsig";
  request(fire, "5", {
    url: "https://user:SECRET@a.com/x?page=2&access_token=SECRET&code=SECRET&q=ok#id_token=SECRET",
    sent: ["Cookie", "Authorization", "X-CSRF-Token", "X-Api-Key", "Proxy-Authorization", "X-Session"].map((name) => ({ name, value: "SECRET" })).concat({ name: "Referer", value: "https://a.com/?token=SECRET" }, { name: "X-Data", value: `x ${jwt}` }),
    received: [{ name: "Set-Cookie", value: "sid=SECRET" }, { name: "Location", value: "https://b.com/cb?state=1&sid=SECRET" }, { name: "Server", value: "nginx" }],
  });
  const out = (await read()) + (await read({ id: 5 }));
  assert.doesNotMatch(out, /SECRET/);
  assert.match(out, /page=2&access_token=\(hidden\)&code=\(hidden\)&q=ok/);
  assert.match(out, /Cookie: \(hidden\)[^]*Location: https:\/\/b\.com\/cb\?state=1&sid=\(hidden\)\n  Server: nginx/);
  assert.doesNotMatch(JSON.stringify([...bg.run("network").get(1)].map((r) => [r.sent, r.received])), /SECRET/);
});

test("headers are only recorded while connected, and only for the last 100", async () => {
  const { fire, read, connected, listeners } = setup();
  assert.equal(listeners.onSendHeaders?.size ?? 0, 0);
  connected(true);
  for (let i = 1; i <= 101; i++) request(fire, String(i), { sent: [{ name: "Accept", value: "x" }] });
  assert.match(await read({ id: 1 }), /not recorded/);
  assert.match(await read({ id: 2 }), /Accept: x/);
  connected(false);
  assert.equal(listeners.onSendHeaders.size, 0);
  assert.equal(listeners.onCompleted.size, 1);
});
