import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { loadBackground, readExtension } from "./helpers.js";

const load = (lang) => JSON.parse(readExtension(`_locales/${lang}/messages.json`));
const en = load("en");

test("all languages have the same messages with the same placeholders", () => {
  const marks = (m) => (m.message.match(/\$\d|\{\d\}/g) ?? []).sort();
  for (const lang of fs.readdirSync(new URL("../extension/_locales", import.meta.url))) {
    const other = load(lang);
    assert.deepEqual(Object.keys(other).sort(), Object.keys(en).sort(), lang);
    for (const key of Object.keys(en)) assert.deepEqual(marks(other[key]), marks(en[key]), `${lang}: ${key}`);
  }
});

test("every message that's used exists", () => {
  const html = readExtension("popup/popup.html");
  const used = [...html.matchAll(/data-i18n(?:-[a-z-]+)?="(\w+)"/g)].map((m) => m[1]);
  const js = readExtension("background.js") + readExtension("popup/popup.js") + readExtension("content.js");
  for (const [, args] of js.matchAll(/(?:\bt|getMessage)\(([^`)]*?)[,)]/g)) used.push(...[...args.matchAll(/"(\w+)"/g)].map((m) => m[1]).filter((k) => k !== "interactive"));
  assert.ok(used.length > 40, String(used.length));
  for (const key of used) assert.ok(en[key], key);
});

test("every tool and action has a name", () => {
  for (const tool of loadBackground().run("Object.keys(TOOLS)")) assert.ok(en[`tool_${tool}`], tool);
  const server = fs.readFileSync(new URL("../server/index.js", import.meta.url), "utf8");
  const actions = server.match(/action: z\.enum\(\[([^\]]+)\]/)[1].match(/\w+/g);
  for (const action of actions) assert.ok(en[`action_${action}`], action);
});
