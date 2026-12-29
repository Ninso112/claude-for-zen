// What pages do besides showing text: dialogs, code and logs in iframes, areas that scroll,
// content that loads late, and requests.
import { WEB, asPopup, check, chrome, pages, refIn, saveFile, site, sleep, suite } from "./harness.js";

const OTHER = site("localhost");
pages["/ask"] = `<title>ask</title><p>Body</p>
  <button onclick="alert('Hello'); done('alert')">tell</button>
  <button onclick="done(confirm('Delete it?'))">delete</button>
  <button onclick="done(prompt('Your name?', 'nobody'))">name</button>
  <button onclick="setTimeout(() => done(confirm('Late?')), 1500)">late</button>
  <button onclick="let n = 0; while (!confirm('Again?')) n++; done('left ' + n)">loop</button>
  <iframe title=inner src="${OTHER}/ask-inner"></iframe>
  <script>function done(v) { document.title = "result: " + v; }</script>`;
pages["/ask-inner"] = "<button onclick=\"this.textContent = 'inner ' + confirm('From the frame?')\">inside</button>";
pages["/greet"] = '<title>greet</title><script>alert("Welcome")</script><p>After';
pages["/logs"] = `<title>logs</title><script>console.log("outer log")</script><iframe title=child src="${OTHER}/logs-inner"></iframe><iframe title=doc srcdoc="<p id=x>srcdoc text</p><script>console.warn('srcdoc log')</script>"></iframe>`;
pages["/logs-inner"] = "<title>inner page</title><p>Inner</p><script>console.error('inner log'); window.answer = 42</script>";
const row = (i) => `<div style="height:100px;box-sizing:border-box;border-bottom:1px solid;background:hsl(${i * 9} 90% 60%)">Row ${i}</div>`;
pages["/app"] = `<title>app</title><body style="margin:0;height:100vh;display:flex;overflow:hidden"><nav style="width:200px;background:#000;color:#fff">Menu</nav>
  <main style="flex:1;overflow-y:auto">${Array.from({ length: 40 }, (_, i) => row(i)).join("")}</main>`;
let served = 0;
pages["/dot.svg"] = (_req, res) => setTimeout(() => { served++; res.setHeader("content-type", "image/svg+xml"); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="#f00"/></svg>'); }, 150);
pages["/feed"] = `<title>feed</title><body style="margin:0"><div style="height:3000px">Top</div><img src="/dot.svg?lazy" loading=lazy width=50 height=50 style="display:block"><div id=more style="height:400px"></div>
  <script>new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); more.innerHTML = '<div style="height:400px;background:#00f">Loaded late</div>'; } }).observe(more)</script>`;
pages["/requests"] = `<title>requests</title><script>fetch("/data?page=1&access_token=SECRET1", { headers: { Authorization: "Bearer SECRET2", "X-Plain": "visible" } })</script>`;
pages["/data"] = (_req, res) => setTimeout(() => { res.setHeader("set-cookie", "sid=SECRET3"); res.setHeader("x-answer", "forty-two"); res.end("x".repeat(3000)); }, 300);

await suite(async (call) => {
  // ---------- dialogs ----------
  await call("tabs_create", { url: `${WEB}/ask` });
  const page = await call("read_page");
  const click = async (name, args = {}) => {
    const start = Date.now();
    const res = [await call("computer", { action: "left_click", ref: refIn(page, new RegExp(`"${name}"`)), ...args }), ...call.content.slice(1).map((c) => c.text)].join("\n");
    return { res, ms: Date.now() - start, title: await call("javascript", { code: "document.title" }) };
  };
  let r = await click("tell");
  check("an alert is closed and reported", /an alert: "Hello"/.test(r.res) && r.title === "result: alert" && r.ms < 3000, r);
  r = await click("delete");
  check("confirm is answered with Cancel", /confirm: "Delete it\?".*Cancel/.test(r.res) && r.title === "result: false", r);
  r = await click("delete", { accept_dialogs: true });
  check("or with OK if asked", /answered with OK/.test(r.res) && r.title === "result: true", r);
  r = await click("name");
  check("prompt is answered with Cancel", r.title === "result: null", r);
  r = await click("name", { accept_dialogs: true, prompt_text: "Ada" });
  check("or with a text", r.title === "result: Ada", r);
  r = await click("inside");
  check("dialogs in iframes too", /From the frame\?/.test(r.res) && /inner false/.test(await call("read_page")), r);
  await click("late");
  await sleep(1800);
  await call("get_page_text");
  check("a late one is reported with the next call", /Late\?/.test(call.content.at(-1).text), call.content);
  let res = [await call("javascript", { code: "confirm('From code?')" }), call.content.at(-1).text].join("\n");
  check("code can use them", /^false[^]*From code\?/.test(res), res);

  // Zen's own dialog, which only the user can answer.
  const answer = () => chrome(`
    await new Promise((r) => setTimeout(r, 800)); // it's still being set up when the page asks
    const texts = [];
    for (const browser of window.gBrowser.browsers) for (const d of window.gBrowser.getTabDialogBox(browser).getContentDialogManager().dialogs) {
      texts.push(d.frameContentWindow?.Dialog?.args?.text);
      d.frameContentWindow?.document?.querySelector("dialog")?.acceptDialog();
    }
    return texts;`);
  let user;
  r = await click("loop");
  check("a page that keeps asking doesn't hang", /is showing a confirm: "Again\?"/.test(r.res) && r.ms < 5000, r);
  check("the user gets the real dialog then", String(user = await answer()) === "Again?", user);
  await sleep(500);
  check("and can end it", (await call("javascript", { code: "document.title" })) === "result: left 10");
  let start = Date.now();
  res = [await call("navigate", { url: `${WEB}/greet` }), ...call.content.slice(1).map((c) => c.text)].join("\n");
  check("a dialog while a page loads is reported right away", /is showing an alert: "Welcome"/.test(res) && Date.now() - start < 5000, res);
  check("it's left to the user", String(user = await answer()) === "Welcome", user);
  await sleep(500);
  res = await call("get_page_text");
  check("afterwards it isn't mentioned any more", /After/.test(res) && call.content.length === 1, call.content);

  // ---------- iframes ----------
  await call("navigate", { url: `${WEB}/logs` });
  await sleep(500);
  const logs = await call("read_page");
  res = await call("read_console_messages");
  check("console output of all frames", /outer log[^]*Inside iframe "child"[^]*\[error\].*inner log/.test(res) && /srcdoc log/.test(res), res);
  const child = refIn(logs, /iframe "child"/);
  res = await call("javascript", { code: "document.title + window.wrappedJSObject.answer", ref: child });
  check("code runs in an iframe of another site", res === "inner page42", res);
  res = await call("javascript", { code: "await 0;\ndocument.getElementById('x').textContent", ref: refIn(logs, /iframe "doc"/) });
  check("and in a srcdoc iframe", res === "srcdoc text", res);
  check("without a ref, in the page", (await call("javascript", { code: "document.title" })) === "logs");
  await asPopup("block", "localhost", true);
  res = await call("javascript", { code: "document.title", ref: child });
  check("but not in one of a blocked site", /ERROR.*blocked/.test(res), res);
  res = await call("read_console_messages");
  check("whose output isn't shown either", /outer log/.test(res) && !/inner log/.test(res), res);
  await asPopup("block", "localhost", false);

  // ---------- full page ----------
  const { tabId: app } = JSON.parse(await call("tabs_create", { url: `${WEB}/app` }));
  await call("computer", { action: "scroll", coordinate: [600, 300], scroll_amount: 5 });
  const position = () => call("javascript", { tabId: app, code: "String(document.querySelector('main').scrollTop)" });
  const before = await position();
  res = await call("screenshot", { full_page: true, tabId: app });
  let images = call.content.filter((c) => c.type === "image");
  images.forEach((img, i) => saveFile(`app-${i}.jpg`, img.data));
  check("an app's scrolling area is captured in full", images.length === 4 && /area that scrolls/.test(res) && !/Only the first/.test(res), res);
  // Every row must be there exactly once, so check its colour in the middle of each.
  const wrong = JSON.parse(await call("javascript", { tabId: app, code: `
    const wrong = [];
    const pages = await Promise.all(${JSON.stringify(images.slice(1).map((i) => i.data))}.map(async (data) => createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]))));
    const main = document.querySelector("main"), k = pages[0].width / main.clientWidth, ctx = document.createElement("canvas").getContext("2d");
    ctx.canvas.width = pages[0].width; ctx.canvas.height = Math.round(4000 * k);
    let y = 0;
    for (const p of pages) { ctx.drawImage(p, 0, y); y += p.height; }
    for (let i = 0; i < 40; i++) {
      const [r, g, b] = ctx.getImageData(300 * k, (i * 100 + 50) * k, 1, 1).data, want = getComputedStyle(main.children[i]).backgroundColor.match(/\\d+/g).map(Number);
      if (Math.abs(r - want[0]) + Math.abs(g - want[1]) + Math.abs(b - want[2]) > 40) wrong.push([i, r, g, b, ...want]);
    }
    // No line where two shots meet, which is inside a row.
    const { data } = ctx.getImageData(300 * k, 0, 1, Math.round(4000 * k));
    for (let y = 0; y * 4 < data.length; y++) {
      const inRow = (y / k) % 100;
      if (inRow > 4 && inRow < 96 && data[y * 4] + data[y * 4 + 1] + data[y * 4 + 2] < 200) wrong.push("line at " + y / k);
    }
    JSON.stringify(wrong)` }));
  check("with every row in its place", wrong.length === 0, wrong);
  check("and scrolled back afterwards", Number(before) > 0 && (await position()) === before, [before, await position()]);

  await call("tabs_create", { url: `${WEB}/feed` });
  served = 0;
  await call("screenshot", { full_page: true });
  images = call.content.filter((c) => c.type === "image");
  images.forEach((img, i) => saveFile(`feed-${i}.jpg`, img.data));
  res = await call("javascript", { code: "scrollY + ' ' + document.getElementById('more').textContent + ' ' + document.images[0].complete" });
  check("content that loads on scrolling is there", res === "0 Loaded late true" && served > 0, [res, served]);

  // ---------- requests ----------
  await call("navigate", { url: `${WEB}/requests` });
  await sleep(800);
  res = await call("read_network_requests");
  const line = res.split("\n").find((l) => /\/data/.test(l)) ?? "";
  check("requests come with duration and size", /^\[\d+\] GET 200 xmlhttprequest [3-9]\d\dms 3\.\d KB/.test(line), res);
  const details = await call("read_network_requests", { id: Number(line.match(/^\[(\d+)\]/)?.[1]) });
  check("and headers", /x-plain: visible/i.test(details) && /x-answer: forty-two/i.test(details), details);
  check("but no logins", !/SECRET/.test(res + details) && /authorization: \(hidden\)/i.test(details) && /set-cookie: \(hidden\)/i.test(details), res + details);
});
