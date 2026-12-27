import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadBackground } from "./helpers.js";

// Runs code the way tabs.executeScript does: rejects if it doesn't parse, or if the
// result can't be cloned.
function setup() {
  const page = vm.createContext({ runs: 0 });
  const { context } = loadBackground({
    executeScript: async (_tab, { code }) => {
      const result = await vm.runInContext(code, page);
      if (typeof result === "function") throw new Error("Script '<anonymous code>' result is non-structured-clonable data");
      return [result];
    },
  });
  return { page, run: (code) => context.runUserCode(1, code) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

for (const [name, code, expected] of [
  ["no await", "1 + 1", 2],
  ["single-line last expression", "const a = await 2;\na * 2;", 4],
  ["multi-line call", "const a = await [1, 2];\na.map((x) => {\n  return x * 2;\n});", [2, 4]],
  ["multi-line object", "const a = await 1;\n({\n  a,\n  b: 2,\n})", { a: 1, b: 2 }],
  ["method chain", "await 0;\n[3, 1, 2]\n  .sort()\n  .join('-')", "1-2-3"],
  ["whole code is one expression", "await Promise.all([\n  1,\n  2,\n])", [1, 2]],
  ["trailing comment", "await 0;\n7 // seven", 7],
  ["explicit return", "const a = await 5;\nreturn a;", 5],
]) {
  test(`returns the last expression: ${name}`, async () => {
    assert.deepEqual(plain(await setup().run(code)), expected);
  });
}

test("code ending in a statement runs once and returns undefined", async () => {
  const { page, run } = setup();
  assert.equal(await run("await 0;\nif (true) {\n  runs++;\n}"), undefined);
  assert.equal(page.runs, 1);
});

test("runtime errors are reported without running the code again", async () => {
  const { page, run } = setup();
  await assert.rejects(run("await 0;\nruns++;\nnope()"), /nope is not defined/);
  assert.equal(page.runs, 1);
});

test("a result that can't be cloned doesn't run the code again", async () => {
  const { page, run } = setup();
  await assert.rejects(run("await 0;\nruns++;\n() => 1"), /non-structured-clonable/);
  assert.equal(page.runs, 1);
});
