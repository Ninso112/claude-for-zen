import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSocket } from "ws";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");
export const readExtension = (file) => fs.readFileSync(path.join(root, "extension", file), "utf8");

const MESSAGES = JSON.parse(readExtension("_locales/en/messages.json"));
export const i18n = { getMessage: (key, values = []) => (MESSAGES[key]?.message ?? "").replace(/\$(\d)/g, (_, n) => values[n - 1] ?? "") };

const ORIGIN = "moz-extension://test";
export const openSocket = (port) => new WebSocket(`ws://127.0.0.1:${port}`, { origin: ORIGIN });

// Starts the real bridge with a throwaway key, so a developer's own pairing isn't touched.
export async function startBridge(t, { cwd, env } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zen-bridge-test-"));
  const key = crypto.randomBytes(32).toString("hex");
  const keyFile = path.join(dir, "key");
  fs.writeFileSync(keyFile, key);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "server", "index.js")],
    cwd,
    env: { ...process.env, ...env, ZEN_CLAUDE_KEY_FILE: keyFile },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr.on("data", (d) => (stderr += d));
  const client = new Client({ name: "test", version: "0" });
  t.after(async () => {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await client.connect(transport);
  return { client, key, port: Number(stderr.match(/127\.0\.0\.1:(\d+)/)[1]) };
}

// Loads background.js outside a browser. It may only reach the bridge on `port`, never the
// developer's own running bridges.
export function loadBackground({ port, key, webRequest, stored = {}, local = {}, keys = new Map(), tabs = {}, executeScript = async () => [], sendMessage } = {}) {
  const event = { addListener() {}, removeListener() {}, hasListener: () => false };
  const sockets = [];
  if (key) stored.pairingKey = key;
  // Just enough IndexedDB for background.js: one store, backed by `keys`.
  const later = (o, event, result) => { o.result = result; setTimeout(() => o[event]()); return o; };
  const store = { get: (k) => ({ result: keys.get(k) }), put: (v, k) => ({ result: void keys.set(k, v) }) };
  const db = { close() {}, transaction: () => later({ objectStore: () => store }, "oncomplete") };
  const context = vm.createContext({
    browser: {
      i18n,
      storage: { local: { get: async () => ({ ...stored }), set: async (v) => { Object.assign(stored, v); }, remove: async (k) => { delete stored[k]; } } },
      runtime: { sendMessage: async () => {}, onMessage: event, getURL: (p) => `${ORIGIN}/${p}` },
      browserAction: { setBadgeText() {}, setBadgeBackgroundColor() {} },
      contextualIdentities: { query: async () => [{ name: "Claude", cookieStoreId: "claude" }] },
      contentScripts: { register: async () => ({ unregister: async () => {} }) },
      webRequest: { onBeforeRequest: event, onCompleted: event, onErrorOccurred: event, onSendHeaders: event, ...webRequest },
      windows: { getLastFocused: async () => ({ id: 1 }) },
      tabs: { onRemoved: event, onCreated: event, onActivated: event, executeScript, sendMessage, get: async (id) => { if (!sendMessage) throw new Error(); return { id }; }, ...tabs },
    },
    indexedDB: { open: () => later({}, "onsuccess", db) },
    localStorage: { getItem: (k) => local[k] ?? null, setItem: (k, v) => { local[k] = v; } },
    fetch: (url, opts) => (new URL(url).port === String(port) ? fetch(url, opts) : Promise.reject(new Error("blocked"))),
    WebSocket: class extends WebSocket {
      constructor(url) {
        super(url, { origin: ORIGIN });
        sockets.push(this);
      }
    },
    navigator: { userAgent: "test" },
    crypto: globalThis.crypto,
    TextEncoder,
    URL,
    Uint8Array, // Node's WebCrypto rejects typed arrays from another realm.
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); if (ms >= 3000) t.unref(); return t; }, // don't hold up the tests
    clearTimeout,
    setInterval() {},
  });
  vm.runInContext(readExtension("background.js"), context);
  return { context, run: (code) => vm.runInContext(code, context), forget: (tool) => vm.runInContext(`delete TOOLS.${tool}`, context), close: () => sockets.forEach((s) => s.terminate()) };
}
