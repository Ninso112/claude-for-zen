// Starts Zen with a copy of the extension, a bridge, and a small web server. Zen is remote
// controlled over Marionette, the protocol behind geckodriver, to act as the user would.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const root = path.resolve(import.meta.dirname, "../..");

export function findZen() {
  const candidates = [
    process.env.ZEN_BIN,
    "/opt/zen-browser-bin/zen-bin", "/opt/zen-browser/zen-bin", "/opt/zen/zen", "/usr/lib/zen-browser/zen-bin",
    "/Applications/Zen.app/Contents/MacOS/zen", "/Applications/Zen Browser.app/Contents/MacOS/zen",
    "C:\\Program Files\\Zen Browser\\zen.exe",
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (found) return found;
  console.error("Couldn't find Zen. Set ZEN_BIN to the path of its executable.");
  process.exit(1);
}

// Every suite has its own ports, so that they can run side by side.
const BASE = 48321 + 20 * Number(process.env.ZEN_TEST_SLOT ?? 0);
const WEB_PORT = BASE + 10, MARIONETTE_PORT = BASE + 11;
export const WEB = `http://127.0.0.1:${WEB_PORT}`;
export const site = (host) => `http://${host}:${WEB_PORT}`; // localhost and *.localhost work

// ---------- copy of the extension and the bridge ----------

let dir, profile;
const key = crypto.randomBytes(32).toString("hex");

function edit(file, changes) {
  let s = fs.readFileSync(file, "utf8");
  for (const [from, to] of changes) {
    if (!s.includes(from)) throw new Error(`${path.basename(file)} doesn't contain ${from}`);
    s = s.replace(from, () => to);
  }
  fs.writeFileSync(file, s);
}

function prepare(prefs) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zen-test-"));
  profile = path.join(dir, "profile");
  const ext = path.join(dir, "extension"), popup = path.join(ext, "popup");
  fs.cpSync(path.join(root, "extension"), ext, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, "popup-hook.js"), path.join(popup, "hook.js"));
  edit(path.join(popup, "popup.html"), [['<script src="popup.js"></script>', '<script src="popup.js"></script><script src="hook.js"></script>']]);
  edit(path.join(ext, "background.js"), [["47321 + i", `${BASE} + i`]]);
  fs.appendFileSync(path.join(ext, "background.js"), `\nif (!localStorage.seeded) { localStorage.seeded = 1; setPairingKey("${key}"); }\n`);
  const manifest = JSON.parse(fs.readFileSync(path.join(ext, "manifest.json"), "utf8"));
  delete manifest.browser_specific_settings.gecko.update_url;
  fs.writeFileSync(path.join(ext, "manifest.json"), JSON.stringify(manifest));

  fs.mkdirSync(path.join(profile, "extensions"), { recursive: true });
  execFileSync(process.execPath, [path.join(root, "node_modules/web-ext/bin/web-ext.js"), "build", "--source-dir", ext,
    "--artifacts-dir", dir, "--filename", "test.xpi"], { stdio: "ignore" });
  // Zen goes by the file name. web-ext would replace the @ in it.
  fs.renameSync(path.join(dir, "test.xpi"), path.join(profile, "extensions", `${manifest.browser_specific_settings.gecko.id}.xpi`));

  // Node looks for the bridge's dependencies next to it.
  fs.mkdirSync(path.join(dir, "server"));
  fs.copyFileSync(path.join(root, "server/index.js"), path.join(dir, "server/index.js"));
  edit(path.join(dir, "server/index.js"), [["47321 + i", `${BASE} + i`]]);
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "junction");
  fs.writeFileSync(path.join(dir, "key"), key);

  const all = {
    "xpinstall.signatures.required": false,
    "extensions.autoDisableScopes": 0,
    "extensions.update.enabled": false,
    "app.update.enabled": false,
    "zen.workspaces.force-container-workspace": true,
    "zen.welcome-screen.seen": true,
    "browser.startup.page": 3, // bring back the tabs after a restart
    "browser.sessionstore.resume_from_crash": true,
    "marionette.port": MARIONETTE_PORT,
    ...prefs,
  };
  fs.writeFileSync(path.join(profile, "user.js"), Object.entries(all).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(""));
}

// ---------- web server ----------

// path -> HTML, or a function (request, response) for anything else.
export const pages = {};
const web = http.createServer((req, res) => {
  const page = pages[req.url.split("?")[0]];
  if (typeof page === "function") return page(req, res);
  res.setHeader("content-type", "text/html");
  res.end(page ?? `<title>${req.url}</title><input placeholder=Name>`);
});

// ---------- Zen ----------

let zen, socket, seq = 0, popupTab, extensionHost;
const replies = new Map();

export function cmd(name, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    replies.set(id, ([, , error, result]) => (error ? reject(new Error(`${name}: ${error.message}`)) : resolve(result)));
    const body = JSON.stringify([0, id, name, params]);
    socket.write(`${Buffer.byteLength(body)}:${body}`);
  });
}

// Messages look like "17:[1,1,null,{...}]", the number being the length in bytes.
function readReplies() {
  let buf = Buffer.alloc(0);
  socket.on("error", () => {});
  socket.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const colon = buf.indexOf(":");
      if (colon < 0) return;
      const end = colon + 1 + Number(buf.subarray(0, colon));
      if (buf.length < end) return;
      const msg = JSON.parse(buf.subarray(colon + 1, end));
      buf = buf.subarray(end);
      if (Array.isArray(msg)) replies.get(msg[1])?.(msg);
    }
  });
}

// Runs code in Zen's own window, where `return` gives back JSON.
export async function chrome(code) {
  const script = `const done = arguments[arguments.length - 1]; (async () => { ${code} })().then((v) => done(JSON.stringify(v ?? null)), (e) => done(JSON.stringify("ERROR " + e)))`;
  return JSON.parse((await cmd("WebDriver:ExecuteAsyncScript", { script, args: [] })).value);
}

export async function launch() {
  zen = spawn(findZen(), ["--headless", "--no-remote", "--marionette", "--profile", profile],
    { stdio: "ignore", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });
  socket = null;
  for (let i = 0; i < 150 && !socket; i++) {
    socket = await new Promise((resolve) => {
      const s = net.connect(MARIONETTE_PORT, "127.0.0.1", () => resolve(s));
      s.on("error", () => resolve(null));
    });
    if (!socket) await sleep(200);
  }
  if (!socket) throw new Error("Zen didn't start");
  readReplies();
  await cmd("WebDriver:NewSession");
  await cmd("Marionette:SetContext", { value: "chrome" });
  await chrome("await window.gZenWorkspaces.promiseInitialized");
  await sleep(1500);
  extensionHost = await chrome('return WebExtensionPolicy.getByID("claude-for-zen@local").mozExtensionHostname');
}

export async function quit() {
  const gone = new Promise((r) => zen.once("exit", r));
  cmd("Marionette:Quit", { flags: ["eAttemptQuit"] }).catch(() => {});
  await gone;
}

async function inContent(fn) {
  await cmd("Marionette:SetContext", { value: "content" });
  try { return await fn(); } finally { await cmd("Marionette:SetContext", { value: "chrome" }); }
}

// The popup in a tab of its own, since a real one closes as soon as something else has focus.
export async function openPopup() {
  await inContent(async () => {
    popupTab = (await cmd("WebDriver:NewWindow", { type: "tab", focus: true })).handle;
    await cmd("WebDriver:SwitchToWindow", { handle: popupTab, focus: true });
    await cmd("WebDriver:Navigate", { url: `moz-extension://${extensionHost}/popup/popup.html` });
  });
}
const onPopup = (fn) => inContent(async () => {
  await cmd("WebDriver:SwitchToWindow", { handle: popupTab, focus: false });
  return fn();
});
// Code can use the page, but not the extension's APIs. For those, see popup-hook.js.
export const popup = (code) => onPopup(async () => (await cmd("WebDriver:ExecuteScript", { script: code, args: [] })).value);
export async function click(id) {
  await popup(`document.getElementById(${JSON.stringify(id)}).click()`);
  await sleep(400);
}
export const asPopup = (...request) => onPopup(async () => {
  const script = `
    const [request, done] = arguments, data = document.body.dataset;
    delete data.reply;
    data.request = request;
    document.dispatchEvent(new Event("zen-test"));
    const timer = setInterval(() => { if (data.reply) { clearInterval(timer); done(data.reply); } }, 50);`;
  const { value, error } = JSON.parse((await cmd("WebDriver:ExecuteAsyncScript", { script, args: [JSON.stringify(request)] })).value);
  if (error) throw new Error(error);
  return value;
});

// ---------- spaces ----------

// Turns on "Keep Claude in its own space" and creates that space.
export async function giveClaudeASpace() {
  await click("own-space");
  await sleep(600);
  const container = Number((await asPopup("container")).split("-").pop());
  await chrome(`
    const spaces = window.gZenWorkspaces, back = spaces.getActiveWorkspaceFromCache().uuid;
    await spaces.createAndSaveWorkspace("Claude", undefined, true, ${container});
    await spaces.changeWorkspaceWithID(back);`);
}
export const spaceName = () => chrome("return window.gZenWorkspaces.getActiveWorkspaceFromCache().name");
export const selectedTab = () => chrome("return window.gBrowser.selectedTab.label");
export const allTabs = () => chrome(`return window.gZenWorkspaces.allStoredTabs.map((t) => ({
  title: t.label, space: window.gZenWorkspaces.getWorkspaceFromId(t.getAttribute("zen-workspace-id"))?.name }))`);
export async function until(check, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await check()) return true;
  return false;
}

// ---------- Claude Code ----------

// A session like Claude Code's own: call() returns the text, and call.content everything.
const sessions = [];
export async function connect() {
  const client = new Client({ name: "zen-test", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(dir, "server/index.js")], cwd: dir,
    env: { ...process.env, ZEN_CLAUDE_KEY_FILE: path.join(dir, "key") }, stderr: "ignore",
  }));
  sessions.push(client);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    call.content = res.content;
    return (res.isError ? "ERROR " : "") + (res.content.find((c) => c.type === "text")?.text ?? "");
  };
  return call;
}
// The ref of the first line that matches, in the result of read_page or find.
export const refIn = (text, pattern) => text.split("\n").find((l) => pattern.test(l))?.match(/\[(ref_[\d_]+)\]/)?.[1];

// ---------- running ----------

let failures = 0;
export function check(what, passed, details = "") {
  if (!passed) failures++;
  console.log(passed ? `  ok    ${what}` : `  FAIL  ${what}\n        ${typeof details === "string" ? details : JSON.stringify(details)}`);
}

export async function suite(test, { prefs } = {}) {
  const giveUp = setTimeout(() => { console.log("  FAIL  took longer than 4 minutes"); zen?.kill("SIGKILL"); process.exit(1); }, 240_000);
  try {
    prepare(prefs);
    await new Promise((resolve, reject) => web.once("error", reject).listen(WEB_PORT, "127.0.0.1", resolve));
    await launch();
    await openPopup();
    await test(await connect());
  } catch (err) {
    failures++;
    console.log(`  FAIL  ${err.stack}`);
  } finally {
    clearTimeout(giveUp);
    await Promise.all(sessions.map((s) => s.close()));
    if (zen && zen.exitCode === null) {
      const gone = new Promise((r) => zen.once("exit", r));
      zen.kill();
      await Promise.race([gone, sleep(5000).then(() => zen.kill("SIGKILL"))]);
    }
    if (process.env.ZEN_TEST_KEEP) console.log(`  files are in ${dir}`);
    else if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    process.exit(failures ? 1 : 0);
  }
}
export const saveFile = (name, base64) => process.env.ZEN_TEST_KEEP && fs.writeFileSync(path.join(dir, name), Buffer.from(base64, "base64"));
export const popupImage = (name) => onPopup(async () => saveFile(name, (await cmd("WebDriver:TakeScreenshot", { full: true })).value));
