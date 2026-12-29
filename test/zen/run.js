// npm run test:zen [suite…] — runs the suites in a real, headless Zen, each with its own
// throwaway profile, bridge and ports. Your own Zen, its profile and your pairing key aren't touched.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findZen } from "./harness.js";

const dir = import.meta.dirname;
const all = fs.readdirSync(dir).filter((f) => f.endsWith(".zen.js")).map((f) => f.replace(".zen.js", ""));
const wanted = process.argv.slice(2);
const unknown = wanted.filter((s) => !all.includes(s));
if (unknown.length) {
  console.error(`No such suite: ${unknown.join(", ")}. There are: ${all.join(", ")}`);
  process.exit(1);
}
console.log(`Testing with ${findZen()}`);

const runSuite = (suite) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(dir, `${suite}.zen.js`)], { env: { ...process.env, ZEN_TEST_SLOT: String(all.indexOf(suite)) } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  child.on("close", (code) => {
    console.log(`\n${code ? "FAILED" : "passed"}: ${suite}\n${out.trimEnd()}`);
    resolve(code === 0);
  });
});

const results = await Promise.all((wanted.length ? wanted : all).map(runSuite));
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} of ${results.length} suites failed.` : `\nAll ${results.length} suites passed.`);
process.exit(failed ? 1 : 0);
