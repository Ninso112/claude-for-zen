// The popup in German, read-only mode, and full-page screenshots.
import { WEB, check, click, giveClaudeASpace, pages, popup, popupImage, refIn, saveFile, sleep, spaceName, suite, until } from "./harness.js";

pages["/long"] = `<title>long</title><body style="margin:0"><div style="height:3000px;background:linear-gradient(red,blue)">Top</div>
  <p>The very end</p><button onclick="document.title = 'clicked'">Go</button>`;

await suite(async (call) => {
  const text = () => popup("return document.body.innerText");
  check("the popup is in German", /Claude in eigenem Space halten/.test(await text()) && !/\{0\}|undefined/.test(await text()), await text());

  await call("tabs_create", { url: `${WEB}/long` });
  let res = await call("screenshot", { full_page: true });
  const images = call.content.filter((c) => c.type === "image");
  images.forEach((img, i) => saveFile(`full-${i}.jpg`, img.data));
  check("full-page screenshots come in slices", images.length === 3 && /in 3 image/.test(res), res);

  const go = refIn(await call("find", { query: "go" }), /"Go"/);
  await click("read-only");
  check("the popup explains read-only", /nicht klicken/.test(await text()), await text());
  for (const [tool, args] of [["computer", { action: "left_click", ref: go }], ["computer", { action: "type", text: "x" }], ["javascript", { code: "1" }], ["form_input", { ref: go, value: "x" }]]) {
    res = await call(tool, args);
    check(`read-only refuses ${args.action ?? tool}`, /ERROR.*read-only/.test(res), res);
  }
  res = await call("navigate", { url: "javascript:document.title='hacked'" });
  check("and javascript: addresses", /ERROR/.test(res) && !/hacked/.test(await call("tabs_context")), res);
  check("but not reading", /very end/.test(await call("get_page_text")));
  check("or scrolling", /Scrolled/.test(await call("computer", { action: "scroll" })));
  await click("read-only");
  res = await call("computer", { action: "left_click", ref: go });
  check("clicking works again afterwards", /Clicked/.test(res), res);

  await giveClaudeASpace();
  await call("tabs_create", { url: `${WEB}/long` });
  res = await call("screenshot", { full_page: true });
  check("full-page screenshots of a background tab", /Full page/.test(res), res);
  await until(async () => (await spaceName()) !== "Claude");
  await sleep(1000);
  const log = await popup("return document.getElementById('log').innerText");
  check("the log is in German", /Neuer Tab/.test(log) && /Klick/.test(log), log);
  await popupImage("popup-de.png");
}, { prefs: { "intl.locale.requested": "de" } });
