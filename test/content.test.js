import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { i18n, readExtension } from "./helpers.js";

function loadPage(t, html) {
  const { window } = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => window.close());
  let listener;
  window.browser = { i18n, runtime: { onMessage: { addListener: (fn) => (listener = fn) }, sendMessage() {} } };
  window.eval(readExtension("content.js"));
  return { document: window.document, send: (msg) => listener({ zen: true, ...msg }) };
}

test("find looks inside open shadow roots, nested ones too", async (t) => {
  const { document, send } = loadPage(t, "<button>Save page</button><div id=host></div>");
  const outer = document.getElementById("host").attachShadow({ mode: "open" });
  outer.innerHTML = "<button>Save draft</button><div></div>";
  outer.querySelector("div").attachShadow({ mode: "open" }).innerHTML = "<input placeholder='Save as'>";

  const { text } = await send({ cmd: "find", query: "save" });
  assert.match(text, /button "Save page" \[ref_\d+\]/);
  assert.match(text, /button "Save draft" \[ref_\d+\]/);
  assert.match(text, /textbox "Save as" \[ref_\d+\]/);
});

test("find reports when nothing matches", async (t) => {
  const { send } = loadPage(t, "<button>Save</button>");
  assert.equal((await send({ cmd: "find", query: "delete" })).text, 'No elements matching "delete".');
});

test("find lists a hidden file input once", async (t) => {
  const { send } = loadPage(t, "<div aria-hidden=true><input type=file name=resume accept=.pdf></div>");
  const { text } = await send({ cmd: "find", query: "file" });
  assert.equal(text.match(/type=file/g)?.length, 1, text);
});

test("form_input points to file_upload for file inputs", async (t) => {
  const { send, document } = loadPage(t, "<input type=file name=resume>");
  document.querySelector("input").scrollIntoView = () => {};
  const ref = (await send({ cmd: "find", query: "resume" })).text.match(/ref_\d+/)[0];
  assert.match((await send({ cmd: "form_input", ref, value: "x" })).error, /file_upload/);
});

test("present finds visible text and elements, in shadow roots too", async (t) => {
  const { document, send } = loadPage(t, "<p>All   Saved</p><p class=busy hidden></p><div id=host></div>");
  // jsdom has neither of these.
  Object.defineProperty(document.defaultView.HTMLElement.prototype, "innerText", { get() { return this.textContent; } });
  document.defaultView.Element.prototype.checkVisibility = function () { return !this.closest("[hidden]"); };
  document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<style>.secret{}</style><button>Done</button>";
  const found = async (msg) => (await send({ cmd: "present", ...msg })).found;

  assert.equal(await found({ text: "all saved" }), true);
  assert.equal(await found({ text: "done" }), true);
  assert.equal(await found({ text: "secret" }), false);
  assert.equal(await found({ selector: ".busy" }), false);
  assert.match((await send({ cmd: "present", selector: "button" })).line, /button "Done" \[ref_\d+\]/);
  assert.ok((await send({ cmd: "present", selector: "((" })).error);
});

test("left_click_drag moves a slider", async (t) => {
  const { document, send } = loadPage(t, "<input type=range min=0 max=50 step=5 aria-label=Volume>");
  const slider = document.querySelector("input");
  slider.getBoundingClientRect = () => ({ left: 100, right: 300, top: 0, bottom: 20, width: 200, height: 20 });
  const ref = (await send({ cmd: "find", query: "volume" })).text.match(/ref_\d+/)[0];
  assert.match((await send({ cmd: "computer", action: "left_click_drag", ref, to: [220, 10] })).text, /to 30\./);
  assert.match((await send({ cmd: "computer", action: "left_click_drag", ref, to: [900, 10] })).text, /to 50\./);
});
