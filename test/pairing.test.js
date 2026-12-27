import assert from "node:assert/strict";
import test from "node:test";
import { loadBackground } from "./helpers.js";

const OLD = "a".repeat(64), NEW = "b".repeat(64);
const sign = (bg) => bg.run("pairingKey().then((key) => key && hmac(key, 'x'))");
const signature = async (key) => sign(loadBackground({ key }));

test("a key from storage.local is moved out of reach and still works after a restart", async () => {
  const stored = {}, keys = new Map();
  const before = await sign(loadBackground({ key: OLD, stored, keys }));
  assert.ok(!("pairingKey" in stored));
  assert.equal(keys.get("pairing").extractable, false);
  assert.equal(await sign(loadBackground({ stored, keys })), before);
});

test("a key planted in storage.local doesn't replace the real one", async () => {
  const stored = {}, keys = new Map();
  await sign(loadBackground({ key: OLD, stored, keys }));
  assert.equal(await sign(loadBackground({ key: NEW, stored, keys })), await signature(OLD));
  assert.ok(!("pairingKey" in stored));
});

test("pairing again replaces the key and leaves nothing in storage.local", async () => {
  const stored = {}, keys = new Map();
  const bg = loadBackground({ key: OLD, stored, keys });
  await bg.run(`setPairingKey(" ${NEW.toUpperCase()} ")`);
  assert.equal(await sign(bg), await signature(NEW));
  assert.equal(await sign(loadBackground({ stored, keys })), await signature(NEW));
  assert.deepEqual(stored, {});
  await assert.rejects(bg.run("setPairingKey('nope')"), /doesn't look like a pairing key/);
});

test("without a key there is nothing to sign with", async () => {
  assert.equal(await sign(loadBackground()), null);
});
