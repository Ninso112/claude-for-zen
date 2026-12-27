import assert from "node:assert/strict";
import test from "node:test";
import { loadBackground } from "./helpers.js";

const refused = async (bg, tool, args = {}) => /read-only/.test((await bg.run(`runTool(${JSON.stringify(tool)}, ${JSON.stringify({ tabId: 1, ...args })}, "test")`)).error ?? "");

test("read-only refuses everything that acts on a page", async () => {
  const bg = loadBackground({ stored: { readOnly: true } });
  for (const tool of ["form_input", "file_upload", "javascript"]) assert.ok(await refused(bg, tool, { code: "1", files: [] }), tool);
  for (const action of ["left_click", "right_click", "double_click", "triple_click", "left_click_drag", "hover", "type", "key", "something_new"]) {
    assert.ok(await refused(bg, "computer", { action }), action);
  }
  bg.run("TOOLS.new_tool = async () => {}");
  assert.ok(await refused(bg, "new_tool"));
  for (const action of ["scroll", "zoom"]) assert.ok(!(await refused(bg, "computer", { action })), action);
  assert.ok(!(await refused(bg, "read_page")));
});

for (const [name, options] of [["storage.local", { stored: { readOnly: true } }], ["localStorage", { stored: { readOnly: false }, local: { readOnly: "1" } }]]) {
  test(`read-only holds if only ${name} still has it`, async () => {
    assert.ok(await refused(loadBackground(options), "javascript", { code: "1" }));
  });
}
