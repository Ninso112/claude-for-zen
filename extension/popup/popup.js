const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_FOR = {
  navigate: "navigate", computer: "computer", screenshot: "screenshot", read_page: "read", get_page_text: "read", wait_for: "read",
  find: "find", tabs_context: "tabs", tabs_create: "tabs", tabs_close: "tabs", tabs_select: "tabs", resize_window: "tabs",
  javascript: "code", read_console_messages: "code", read_network_requests: "code", form_input: "form", file_upload: "form",
};
const t = (key, ...values) => browser.i18n.getMessage(key, values.map(String));

// Fills in the texts from _locales. {0} in a message stands for the element's first child.
document.documentElement.lang = t("lang");
for (const node of document.querySelectorAll("[data-i18n]")) {
  const children = [...node.children];
  node.replaceChildren(...t(node.dataset.i18n).split(/(\{\d\})/).map((part) => (/^\{\d\}$/.test(part) ? children[part[1]] : part)));
}
for (const attr of ["title", "placeholder", "aria-label"]) {
  for (const node of document.querySelectorAll(`[data-i18n-${attr}]`)) node.setAttribute(attr, t(node.getAttribute(`data-i18n-${attr}`)));
}

function ago(time) {
  const s = Math.round((Date.now() - time) / 1000);
  if (s < 5) return t("now");
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

const VERSION = browser.runtime.getManifest().version;
$("version").textContent = t("version", VERSION);

let current = null;

function render(state) {
  current = state;
  const n = state.sessions.length;
  // Pairing only matters when nothing is connected; a rejected extra bridge shouldn't nag.
  const pairing = state.needsPairing && !n;
  const status = $("status");
  status.className = "status " + (state.paused ? "paused" : n ? "live" : pairing ? "pairing" : "searching");
  $("status-text").textContent = state.paused
    ? t("statusPaused")
    : n ? t(n > 1 ? "statusMany" : "statusOne", n)
    : t(pairing ? "statusPairing" : "statusSearching");
  $("allow").checked = !state.paused;

  $("sessions").replaceChildren(...state.sessions.map((s) => {
    const row = el("div", "session");
    row.title = s.cwd ?? "";
    const icon = el("div", "icon");
    icon.append(svgIcon("terminal"));
    const meta = el("div", "meta");
    meta.append(el("div", "name ellipsis", s.session), el("div", "path ellipsis", shortPath(s.cwd)));
    row.append(icon, meta, el("div", "live-pill", t("live")));
    return row;
  }));

  // The extension updates itself, the bridge doesn't, so the two can drift apart.
  const other = state.sessions.find((s) => s.version !== VERSION);
  $("outdated").hidden = !other;
  if (other) {
    $("outdated").textContent = t("outdated", other.version, VERSION);
  }

  $("own-space").checked = state.ownSpace;
  $("space-info").hidden = !state.ownSpace;
  $("read-only").checked = state.readOnly;
  $("read-only-info").hidden = !state.readOnly;
  renderShare(state);
  $("blocked-title").textContent = state.blocked.length ? t("blockedCount", state.blocked.length) : t("blocked");
  $("blocked-list").replaceChildren(...state.blocked.map((host) => {
    const li = el("li");
    const remove = el("button", "link", t("unblock"));
    remove.type = "button";
    remove.setAttribute("aria-label", t("unblockSite", host));
    remove.addEventListener("click", async () => {
      render(await browser.runtime.sendMessage({ type: "setBlocked", site: host, on: false }));
    });
    li.append(el("span", "ellipsis", host), remove);
    return li;
  }));

  const log = $("log");
  log.replaceChildren(...state.log.map((e) => {
    const li = el("li", e.ok ? "" : "failed");
    li.title = e.error ?? e.summary ?? "";
    const icon = el("div", "tool-icon");
    icon.append(svgIcon(ICON_FOR[e.tool] ?? "computer"));
    const what = el("div", "what");
    what.append(el("div", "tool ellipsis", t(`tool_${e.tool}`) || e.tool), el("div", "detail ellipsis", e.ok ? (e.summary || "") : e.error));
    li.append(icon, what, el("div", "when", ago(e.t)));
    return li;
  }));
  $("empty").hidden = state.log.length > 0;
  $("clear").hidden = state.log.length === 0;
  if (!manualPair) $("pair").hidden = !pairing;
  // Only choose the initial state; after that the user controls it.
  if (first) $("setup").open = n === 0 && state.log.length === 0 && !pairing;
  first = false;
}
let first = true, manualPair = false;

// Offers to share the tab the popup was opened on, unless it's one of Claude's own.
let shareTab = null;
async function renderShare(state) {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const [claude] = await browser.contextualIdentities.query({ name: "Claude" });
  shareTab = tab && tab.cookieStoreId !== claude?.cookieStoreId ? tab.id : null;
  const shared = new Map(state.shared); // tab id -> read-only?
  $("share-read").hidden = $("share-full").hidden = shareTab == null || shared.has(shareTab);
  $("unshare").hidden = !shared.has(shareTab);
  $("unshare").textContent = t(shared.get(shareTab) ? "unshareRead" : "unshare");
}

function svgIcon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

// "C:\Users\me\code\project" -> "…\code\project"; full path stays in the tooltip.
function shortPath(p) {
  if (!p || p.length <= 34) return p ?? "";
  const sep = p.includes("\\") ? "\\" : "/";
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length <= 3 ? p : `…${sep}${parts.slice(-2).join(sep)}`;
}

$("pair-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("pair-error");
  err.textContent = "";
  if (!/^[0-9a-f]{64}$/i.test($("pair-key").value.trim())) {
    err.textContent = t("pairInvalid");
    return;
  }
  try {
    render(await browser.runtime.sendMessage({ type: "setPairingKey", key: $("pair-key").value }));
    $("pair-key").value = "";
    manualPair = false;
    $("pair").hidden = true;
  } catch (ex) {
    err.textContent = String(ex?.message ?? ex).replace(/^Error: /, "");
  }
});
$("show-pair").addEventListener("click", () => {
  manualPair = true;
  $("pair").hidden = false;
  $("pair-key").focus();
});

$("allow").addEventListener("change", async (e) => {
  render(await browser.runtime.sendMessage({ type: "setPaused", paused: !e.target.checked }));
});
$("own-space").addEventListener("change", async (e) => {
  $("space-error").textContent = "";
  try {
    render(await browser.runtime.sendMessage({ type: "setOwnSpace", on: e.target.checked }));
  } catch (ex) {
    $("space-error").textContent = String(ex?.message ?? ex);
    render(current);
  }
});
$("read-only").addEventListener("change", async (e) => {
  render(await browser.runtime.sendMessage({ type: "setReadOnly", on: e.target.checked }));
});
$("close-tabs").addEventListener("click", async () => {
  const n = await browser.runtime.sendMessage({ type: "closeClaudeTabs" });
  $("closed").textContent = t(n > 1 ? "closedMany" : n ? "closedOne" : "closedNone", n);
});
for (const [id, choice] of [["share-read", { on: true, readOnly: true }], ["share-full", { on: true, readOnly: false }], ["unshare", { on: false }]]) {
  $(id).addEventListener("click", async () => {
    render(await browser.runtime.sendMessage({ type: "shareTab", tabId: shareTab, ...choice }));
  });
}
$("block-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("block-error").textContent = "";
  try {
    render(await browser.runtime.sendMessage({ type: "setBlocked", site: $("block-site").value, on: true }));
    $("block-site").value = "";
  } catch (ex) {
    $("block-error").textContent = String(ex?.message ?? ex).replace(/^Error: /, "");
  }
});
// Blocking the site the user is on takes just one more click.
browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (/^https?:/.test(tab?.url)) $("block-site").value = new URL(tab.url).hostname.replace(/^www\./, "");
});
$("clear").addEventListener("click", async () => {
  render(await browser.runtime.sendMessage({ type: "clearLog" }));
});
browser.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "state") render(msg.state);
});
setInterval(() => current && render(current), 15000);

browser.runtime.sendMessage({ type: "getState" }).then(render);
