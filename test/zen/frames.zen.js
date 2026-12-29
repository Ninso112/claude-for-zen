// Iframes, and drag and drop.
import { WEB, check, pages, refIn, site, suite } from "./harness.js";

const OTHER = site("localhost"); // another site, so its frames run in another process
pages["/frames"] = `<title>frames</title><h1>Outer</h1><div style="height:30px"></div>
  <iframe name=pay src="${OTHER}/pay" style="width:500px;height:300px;border:7px solid;padding:5px"></iframe>
  <iframe title=doc srcdoc="<button onclick='this.textContent=&quot;clicked&quot;'>In srcdoc</button>"></iframe>
  <iframe src="${OTHER}/pixel" style="width:1px;height:1px"></iframe>
  <div style="height:3000px"></div>`;
pages["/pay"] = `<body style="margin:0"><label>Card <input id=c></label>
  <button style="position:absolute;left:200px;top:40px;width:80px;height:30px" onclick="this.textContent = 'Paid ' + document.getElementById('c').value">Pay</button>
  <iframe name=inner src="${WEB}/inner" style="position:absolute;top:100px;left:0;width:300px;height:120px"></iframe>`;
pages["/inner"] = "<p>Deep text</p><input placeholder=Deep><select aria-label=Pick><option>a<option>b</select>";
pages["/pixel"] = "tracker";
pages["/drag"] = `<title>drag</title><style>div { width: 120px; height: 40px; border: 1px solid; margin: 5px }</style>
  <div id=card draggable=true role=button>card</div><div id=zone role=button>zone</div><div role=button>wall</div>
  <div id=pointer role=button>pointer</div><div id=goal role=button style="margin-left:300px">goal</div>
  <input type=range aria-label=volume min=0 max=100 value=0 oninput="log('range ' + this.value)">
  <script>
    const events = [], $ = (id) => document.getElementById(id);
    window.log = (s) => { events.push(s); document.title = events.join("|"); };
    $("card").ondragstart = (e) => e.dataTransfer.setData("text/plain", "card-1");
    $("card").ondragend = () => log("end");
    $("zone").ondragover = (e) => e.preventDefault();
    $("zone").ondrop = (e) => { e.preventDefault(); log("drop " + e.dataTransfer.getData("text/plain")); };
    let moves = null;
    $("pointer").onpointerdown = () => (moves = 0);
    document.addEventListener("pointermove", () => { if (moves != null) moves++; });
    document.addEventListener("pointerup", (e) => { if (moves) log("pointer to " + e.target.id); moves = null; });
  </script>`;

await suite(async (call) => {
  await call("tabs_create", { url: `${WEB}/frames` });
  let res = await call("wait_for", { text: "deep text" });
  check("wait_for looks into nested iframes", /is there/.test(res), res);
  const page = await call("read_page");
  check("read_page includes all frames", /Outer[^]*Inside iframe[^]*Card[^]*Inside iframe[^]*Deep/.test(page) && /In srcdoc/.test(page), page);
  check("but no tracking pixels", !/tracker/.test(page), page);
  const [card, deep, srcdoc, pick] = [/textbox "Card/, /textbox "Deep"/, /button "In srcdoc"/, /combobox "Pick"/].map((p) => refIn(page, p));

  res = await call("form_input", { ref: card, value: "42" });
  check("form_input in an iframe of another site", /Set/.test(res), res);
  res = await call("form_input", { ref: pick, value: "b" });
  check("selects in a nested iframe", /Selected/.test(res), res);
  await call("computer", { action: "left_click", ref: srcdoc });
  res = await call("find", { query: "clicked" });
  check("clicks in a srcdoc iframe", /button "clicked"/.test(res), res);

  const [left, top, width] = JSON.parse(await call("javascript", { code: 'const r = document.querySelector("[name=pay]").getBoundingClientRect(); JSON.stringify([r.left + 12, r.top + 12, innerWidth])' }));
  const scale = Number((await call("screenshot")).match(/\((\d+)x/)[1]) / width;
  const at = (x, y) => [(left + x) * scale, (top + y) * scale];
  await call("computer", { action: "left_click", coordinate: at(240, 55) });
  res = await call("find", { query: "Paid" });
  check("clicks by coordinate land in the iframe", /Paid 42/.test(res), res);
  await call("computer", { action: "left_click", ref: deep });
  res = await call("computer", { action: "type", text: "hello" });
  check("typing follows the focus into a nested iframe", /Typed 5.*Deep/.test(res), res);
  await call("computer", { action: "key", text: "Backspace" });
  res = await call("find", { query: "deep" });
  check("so do keys", /value="hell"/.test(res), res);
  res = await call("computer", { action: "scroll", coordinate: at(250, 250) });
  check("over an iframe that can't scroll, the page does", / [1-9]\d*\/\d+px/.test(res), res);
  res = await call("read_page", { ref_id: card });
  check("ref_id works inside an iframe", /Card/.test(res) && !/Outer/.test(res), res);

  await call("navigate", { url: `${WEB}/drag` });
  const board = await call("read_page");
  const drag = (from, to) => call("computer", { action: "left_click_drag", ref: refIn(board, new RegExp(`"${from}"`)), to_ref: refIn(board, new RegExp(`"${to}"`)) });
  const title = () => call("javascript", { code: "document.title" });
  await drag("card", "zone");
  check("drag and drop", /drop card-1\|end/.test(await title()), await title());
  res = await drag("card", "wall");
  check("says if a target doesn't take the drop", /doesn't accept/.test(res), res);
  await drag("pointer", "goal");
  check("dragging with pointer events", /pointer to goal/.test(await title()), await title());
  await drag("volume", "volume");
  check("sliders", /range 50/.test(await title()), await title());
});
