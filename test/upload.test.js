import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadBackground, startBridge } from "./helpers.js";

// A home folder with a project in it. Returns upload(file), which resolves to the message
// that reached the page, or to the error text.
async function setup(t, { cwd = "home/project", dirs = [] } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "zen-upload-test-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const at = (p) => path.join(base, p);
  for (const d of ["home/project/.git", "home/project/sub", "home/project2", "home/other"]) fs.mkdirSync(at(d), { recursive: true });
  for (const f of ["home/notes.txt", "home/project/cv.pdf", "home/project/.env", "home/project/.git/config", "home/project/sub/a.txt",
    "home/project2/b.txt", "home/other/c.txt"]) fs.writeFileSync(at(f), `content of ${f}`);
  fs.symlinkSync(at("home/notes.txt"), at("home/project/link.txt"));
  fs.symlinkSync(at("home/project/.env"), at("home/project/env.txt"));
  fs.writeFileSync(at("home/project/big.bin"), Buffer.alloc(10 * 1024 * 1024 + 1));

  const { client, port, key } = await startBridge(t, {
    cwd: at(cwd),
    env: { HOME: at("home"), USERPROFILE: at("home"), ZEN_CLAUDE_UPLOAD_DIRS: dirs.map(at).join(path.delimiter) },
  });
  let received;
  const bg = loadBackground({ port, key, sendMessage: async (_tab, msg) => ((received = msg), { text: "ok" }) });
  t.after(bg.close);
  const upload = async (...files) => {
    received = null;
    const paths = files.map((f) => (f.startsWith("./") ? f : base + path.sep + f));
    const res = await client.callTool({ name: "file_upload", arguments: { ref: "ref_1", paths, tabId: 1 } });
    if (res.isError) assert.equal(received, null);
    return res.isError ? res.content[0].text : received;
  };
  return Object.assign(upload, { at });
}

test("uploads files from the working folder", async (t) => {
  const upload = await setup(t);
  const { files } = await upload("home/project/cv.pdf", "home/project/sub/a.txt");
  assert.deepEqual(Array.from(files, (f) => [f.name, f.type, Buffer.from(f.data, "base64").toString()]), [
    ["cv.pdf", "application/pdf", "content of home/project/cv.pdf"],
    ["a.txt", "text/plain", "content of home/project/sub/a.txt"],
  ]);
});

test("refuses everything else", async (t) => {
  const upload = await setup(t);
  for (const file of ["home/notes.txt", "home/project2/b.txt", "home/project/../notes.txt", "home/project/link.txt",
    "home/project/.env", "home/project/.git/config", "home/project/env.txt"]) {
    assert.match(await upload(file), /Not allowed/, file);
  }
  assert.match(await upload("home/project/cv.pdf", "home/notes.txt"), /Not allowed/);
  assert.match(await upload("./cv.pdf"), /absolute path/);
  assert.match(await upload("home/project/missing"), /not found/);
  assert.match(await upload("home/project/sub"), /Not a file/);
  assert.match(await upload("home/project/big.bin"), /too large/);
});

test("refuses files that look like keys or passwords", async (t) => {
  const upload = await setup(t);
  const secret = ["credentials.json", "Credentials.json.bak", "id_rsa", "id_ed25519.pub", "server.pem", "prod.env", "Passwörter.txt",
    "Passwo\u0308rter.txt", "client_secret_123.json", "service-account-prod.json", "vault.kdbx"];
  const fine = ["secret-santa.pdf", "password reset guide.pdf", "keynote.pdf", "environment.txt", "passport.pdf"];
  for (const name of [...secret, ...fine]) fs.writeFileSync(upload.at(`home/project/${name}`), "x");
  fs.symlinkSync(upload.at("home/project/id_rsa"), upload.at("home/project/holiday.jpg"));
  for (const name of [...secret, "holiday.jpg"]) assert.match(await upload(`home/project/${name}`), /keys or passwords/, name);
  for (const name of fine) assert.equal((await upload(`home/project/${name}`)).files?.[0].name, name);
});

for (const cwd of ["home", ""]) {
  test(`working folder "${cwd || "above home"}" is too broad, listed folders still work`, async (t) => {
    const upload = await setup(t, { cwd, dirs: ["home/other"] });
    assert.match(await upload("home/notes.txt"), /Not allowed/);
    assert.match(await upload("home/project/cv.pdf"), /Not allowed/);
    assert.equal((await upload("home/other/c.txt")).files[0].name, "c.txt");
  });
}
