// Blocked sites, tabs shared for reading only, and several sessions at once.
import { WEB, asPopup, check, click, connect, giveClaudeASpace, pages, popup, popupImage, refIn, saveFile, site, sleep, suite } from "./harness.js";

const BANK = site("bank.localhost");
const green = '<body style="margin:0;background:#0f0">';
let hits = [];
const bank = (html) => (req, res) => {
  hits.push(`${req.url} ${req.headers.cookie ?? ""}`);
  res.setHeader("content-type", "text/html");
  res.setHeader("set-cookie", "login=secret; Path=/");
  res.end(html);
};
pages["/account"] = bank("<title>Balance 5000</title><p>Balance: 5000</p><button>Send money</button>");
pages["/badge"] = bank(`${green}<p>Balance: 5000</p><button>Send money</button><iframe srcdoc="<p>Nested balance</p>"></iframe>`);
pages["/redirect"] = (_req, res) => { res.statusCode = 302; res.setHeader("location", `${BANK}/account`); res.end(); };
pages["/shop"] = `<title>shop</title>${green}<p>Shop</p><a href="${BANK}/account">To the bank</a><input placeholder=Search>
  <iframe name=bank src="${BANK}/badge" style="display:block;width:300px;height:200px;border:0"></iframe>
  <iframe name=ad src="${site("localhost")}/ad" style="display:block;width:300px;height:100px;border:0"></iframe>`;
pages["/ad"] = `${green}<p>Harmless ad</p>`;
pages["/form"] = "<title>form</title><p>My form</p><input placeholder=Name>";

await suite(async (call) => {
  const blocked = (what, res) => check(what, /ERROR.*blocked this site/.test(res) && !/5000/.test(res), res);
  const { tabId } = JSON.parse(await call("tabs_create", { url: `${WEB}/shop` }));
  let page = await call("read_page");
  const send = refIn(page, /Send money/);
  check("nothing is blocked at first", /Balance: 5000/.test(page) && send, page);
  const cookies = await call("javascript", { code: `await (await fetch("${BANK}/account", { credentials: "include" })).text()` });
  check("code could read another site (so there's something to stop)", /5000/.test(cookies), cookies);

  // ---------- blocked sites ----------
  await popup(`document.getElementById("blocked").open = true; document.getElementById("block-site").value = "${BANK}/some/page"`);
  await popup("document.querySelector('#block-form button').click()");
  await sleep(400);
  const list = await popup("return document.getElementById('blocked').innerText");
  check("the popup lists the site", /Blocked sites \(1\)[^]*bank\.localhost/.test(list), list);
  await popupImage("popup-blocked.png");

  page = await call("read_page");
  check("its iframe can't be read", /Shop/.test(page) && /Harmless ad/.test(page) && !/5000|Nested/.test(page), page);
  check("not by searching either", !/Balance/.test(await call("find", { query: "balance" })));
  let res = await call("computer", { action: "left_click", ref: send });
  check("or clicked by ref", /ERROR.*blocked/.test(res), res);
  const [x, y] = JSON.parse(await call("javascript", { code: 'const r = document.querySelector("[name=bank]").getBoundingClientRect(); JSON.stringify([r.left + 40, r.top + 60])' }));
  res = await call("computer", { action: "left_click", coordinate: [x, y] });
  check("or by coordinate", /ERROR.*blocked/.test(res), res);

  // Everything is green, so where the iframe is hidden, the shop shows through with no text.
  for (const args of [{}, { full_page: true }]) {
    res = await call("screenshot", args);
    const image = call.content.find((c) => c.type === "image");
    saveFile(`shop${args.full_page ? "-full" : ""}.jpg`, image.data);
    const dark = await darkPixels(call, image.data);
    check(`it's hidden in a ${args.full_page ? "full-page " : ""}screenshot, other iframes aren't`, dark.bank === 0 && dark.ad > 20, dark);
  }
  await sleep(300);
  check("and visible again afterwards", (await call("javascript", { code: 'getComputedStyle(document.querySelector("[name=bank]")).visibility + document.querySelector("[name=bank]").getAttribute("style")' })).startsWith("visibledisplay"), "still hidden");

  hits = [];
  await asPopup("block", "127.0.0.1", true); // where the bridge is, too
  const late = await connect();
  res = await late("tabs_context");
  check("blocking this computer doesn't cut off the bridge", /"tabs"/.test(res), res);
  await asPopup("block", "127.0.0.1", false);
  for (const code of [
    `await (await fetch("${BANK}/account", { credentials: "include" })).text()`,
    `await (await fetch("/redirect", { credentials: "include" })).text()`,
    `await new Promise((done, fail) => { const x = new XMLHttpRequest(); x.open("GET", "${BANK}/account"); x.withCredentials = true; x.onload = () => done(x.responseText); x.onerror = () => fail(new Error("failed")); x.send(); })`,
  ]) {
    res = await call("javascript", { code });
    check(`code can't fetch it: ${code.slice(6, 40)}…`, /ERROR/.test(res) && !/5000/.test(res), res);
  }
  check("not one request arrived", hits.length === 0, hits);
  res = await call("read_network_requests");
  check("requests to it aren't listed", /\/shop/.test(res) && !/bank\.localhost/.test(res), res);

  blocked("it can't be opened in a new tab", await call("tabs_create", { url: `${BANK}/account` }));
  blocked("or in this one", await call("navigate", { url: `${BANK}/account` }));
  blocked("or through a redirect", await call("navigate", { url: `${WEB}/redirect` }));
  for (const [tool, args] of [["read_page", {}], ["screenshot", {}], ["javascript", { code: "document.title" }], ["read_console_messages", {}], ["navigate", { url: "back" }]]) blocked(`once there, ${tool} is refused`, await call(tool, args));
  res = await call("tabs_context");
  check("the tab list keeps its title and address to itself", !/5000|bank\.localhost/.test(res) && /blocked/.test(res), res);

  // The user's own browsing isn't affected.
  hits = [];
  const own = await asPopup("open", `${BANK}/account`);
  await sleep(800);
  check("the user can still go there", hits.length === 1, hits);
  blocked("Claude can't look at that tab", await call("read_page", { tabId: own }));

  await call("tabs_close", { tabId });
  const other = JSON.parse(await call("tabs_create", { url: `${WEB}/shop` })).tabId;
  await call("computer", { action: "left_click", ref: refIn(await call("find", { query: "To the bank" }), /link/) });
  await sleep(800);
  blocked("a link leads nowhere", await call("read_page", { tabId: other }));
  await asPopup("block", "bank.localhost", false);
  res = await call("read_page", { tabId: other });
  check("after unblocking, it can be read", /5000/.test(res), res);

  // ---------- sessions ----------
  const second = await connect();
  await call("tabs_create", { url: `${WEB}/first` });
  res = await second("read_page");
  check("a second session doesn't slip into the first one's tab", /Another Claude Code session/.test(res), res);
  await second("tabs_create", { url: `${WEB}/second` });
  const both = await Promise.all([call("read_page"), second("read_page")]);
  check("each goes on in its own", /\/first/.test(both[0]) && /\/second/.test(both[1]), both);
  await Promise.all([call("navigate", { url: `${WEB}/first2` }), second("navigate", { url: `${WEB}/second2` })]);
  const shots = await Promise.all([call("screenshot"), second("screenshot")]);
  check("also when both act at once", /\/first2/.test(shots[0]) && /\/second2/.test(shots[1]), shots);

  // ---------- shared for reading ----------
  await giveClaudeASpace();
  const form = await asPopup("open", `${WEB}/form`);
  await sleep(1000);
  await asPopup("share", form, true, true);
  res = await call("read_page", { tabId: form });
  check("a tab shared for reading can be read", /My form/.test(res), res);
  const name = refIn(res, /Name/);
  for (const [tool, args] of [["form_input", { ref: name, value: "x" }], ["computer", { action: "left_click", ref: name }], ["javascript", { code: "1" }], ["navigate", { url: `${WEB}/x` }], ["tabs_close", {}]]) {
    res = await call(tool, { tabId: form, ...args });
    check(`but not used: ${args.action ?? tool}`, /for reading only/.test(res), res);
  }
  await asPopup("share", form, true, false);
  res = await call("form_input", { tabId: form, ref: name, value: "x" });
  check("shared with full control, it can", /Set/.test(res), res);
  await click("own-space");
});

// How many dark pixels (text) there are where each iframe is. Needs a page Claude may use.
async function darkPixels(call, base64) {
  const res = await call("javascript", { code: `
    const img = new Image();
    await new Promise((done, fail) => { img.onload = done; img.onerror = () => fail(new Error("no image")); img.src = URL.createObjectURL(new Blob([Uint8Array.from(atob("${base64}"), (c) => c.charCodeAt(0))])); });
    const canvas = document.createElement("canvas"), k = img.width / document.documentElement.clientWidth, count = {};
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    for (const name of ["bank", "ad"]) {
      const r = document.querySelector("[name=" + name + "]").getBoundingClientRect();
      const { data } = ctx.getImageData(r.left * k + 2, (r.top + scrollY) * k + 2, r.width * k - 4, r.height * k - 4);
      count[name] = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 1] < 100) count[name]++;
    }
    JSON.stringify(count)` });
  return res.startsWith("{") ? JSON.parse(res) : { error: res };
}
