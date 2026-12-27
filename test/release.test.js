import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { readExtension } from "./helpers.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const manifest = JSON.parse(readExtension("manifest.json"));

test("all version numbers match", () => {
  assert.equal(JSON.parse(read("package.json")).version, manifest.version);
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[""].version, manifest.version);
  assert.equal(read("server/index.js").match(/const VERSION = "(.+)"/)[1], manifest.version);
});

test("update manifest describes the built file", () => {
  const file = new URL("../LICENSE", import.meta.url); // any file will do
  const out = execFileSync(process.execPath, ["scripts/update-manifest.mjs", "LICENSE"], { cwd: new URL("..", import.meta.url) });
  const [update] = JSON.parse(out).addons["claude-for-zen@local"].updates;
  assert.equal(update.version, manifest.version);
  assert.equal(update.update_link, `https://github.com/Ninso112/claude-for-zen/releases/download/v${manifest.version}/claude-for-zen.xpi`);
  assert.equal(update.update_hash, `sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`);
});
