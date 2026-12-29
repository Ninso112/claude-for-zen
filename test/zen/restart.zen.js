// What's left after Zen restarts. Also wait_for, and that code can't get at the pairing key.
import { WEB, allTabs, asPopup, check, giveClaudeASpace, launch, pages, quit, sleep, spaceName, suite, until } from "./harness.js";

pages["/slow"] = (_req, res) => setTimeout(() => { res.setHeader("content-type", "text/html"); res.end("<title>/slow</title><p>Arrived"); }, 1200);

pages["/one"] = "<title>/one</title><p>Page one";

await suite(async (call) => {
  await giveClaudeASpace();
  await asPopup("block", "blocked.localhost", true);
  const user = await asPopup("open", `${WEB}/user`);
  await sleep(1200);
  const listed = async () => JSON.parse(await call("tabs_context")).tabs;
  const withUser = async () => (await spaceName()) !== "Claude";
  for (const page of ["/one", "/two"]) {
    await call("tabs_create", { url: WEB + page });
    await sleep(2500);
  }

  const seen = await call("javascript", { code: "JSON.stringify({ storage: Object.keys(await browser.storage.local.get(null)), db: (await indexedDB.databases()).map((d) => d.name), local: Object.keys(localStorage) })" });
  check("code can't see the pairing key", /"storage"/.test(seen) && !/pairing|seeded/.test(seen), seen);

  let res = await call("wait_for", { text: "nothing", timeout: 0.5 });
  check("wait_for gives up", /ERROR.*didn't appear/.test(res), res);
  await call("javascript", { code: `setTimeout(() => {
    const b = document.createElement("button");
    b.textContent = "Ready now";
    document.body.append(b);
    setTimeout(() => (b.style.display = "none"), 1500);
  }, 800); 1` });
  res = await call("wait_for", { selector: "button" });
  check("wait_for sees an element appear", /is there[^]*Ready now.*ref_/.test(res), res);
  res = await call("wait_for", { text: "ready NOW", gone: true });
  check("and disappear", /is gone \([1-9]/.test(res), res);
  await call("javascript", { code: 'setTimeout(() => (location.href = "/slow"), 300); 1' });
  res = await call("wait_for", { text: "arrived" });
  check("wait_for carries on across a page load", /is there \([1-9]/.test(res), res);
  await call("navigate", { url: `${WEB}/two` });

  await asPopup("share", user, true, false);
  check("Claude has its two tabs and the shared one", (await listed()).length === 3, await listed());
  await quit();
  await launch();

  const tabs = await listed();
  check("after a restart, Claude finds its own tabs", tabs.map((t) => t.title || t.url).filter((t) => /\/(one|two)$/.test(t)).length === 2, tabs);
  check("and nothing else", tabs.length === 2, tabs);
  check("the user is back in their space", await until(withUser), await spaceName());
  await sleep(3500);
  check("the tab opened to look for them is gone", (await allTabs()).filter((t) => t.space === "Claude").length === 2, await allTabs());
  check("the user is still in their space", await withUser(), await spaceName());
  const one = tabs.find((t) => /\/one$/.test(t.url));
  res = one && (await call("get_page_text", { tabId: one.tabId }));
  check("a tab that isn't loaded yet can be read", /Page one/.test(res), res);
  check("the user is brought back if Zen switched to it", await until(withUser), await spaceName());
  await call("tabs_create", { url: `${WEB}/three` });
  check("opening a tab returns to the user's space", await until(withUser), await spaceName());
  res = await call("tabs_create", { url: "http://blocked.localhost/" });
  check("blocked sites are still blocked", /blocked this site/.test(res), res);
});
