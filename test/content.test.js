import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { readExtension } from "./helpers.js";

function loadPage(t, html) {
  const { window } = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => window.close());
  let listener;
  window.browser = { runtime: { onMessage: { addListener: (fn) => (listener = fn) }, sendMessage() {} } };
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
