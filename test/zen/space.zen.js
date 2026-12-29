// Claude's own space: which tabs it gets, and that the user stays where they are.
import { WEB, allTabs, asPopup, check, chrome, click, giveClaudeASpace, pages, popup, refIn, selectedTab, sleep, spaceName, suite, until } from "./harness.js";

pages["/user"] = (_req, res) => {
  res.setHeader("content-type", "text/html");
  res.setHeader("set-cookie", "login=user; Path=/");
  res.end("<title>/user</title>User's page");
};
pages["/page"] = '<title>/page</title><a target=_blank href=/child>new tab link</a><input placeholder=Name><div style="height:3000px"></div>';

await suite(async (call) => {
  await giveClaudeASpace();
  const user = await asPopup("open", `${WEB}/user`);
  await sleep(1200);
  const withUser = async () => (await spaceName()) !== "Claude" && (await selectedTab()) === "/user";
  check("the user is in their own space", await withUser(), await spaceName());
  check("Claude sees no tabs", JSON.parse(await call("tabs_context", { all_windows: true })).tabs.length === 0);
  check("and has none to start with", /no tab yet/.test(await call("get_page_text")));
  for (const [tool, args] of Object.entries({ get_page_text: {}, screenshot: {}, tabs_close: {}, tabs_select: {}, navigate: { url: `${WEB}/x` }, javascript: { code: "1" } })) {
    const res = await call(tool, { tabId: user, ...args });
    check(`${tool} refuses the user's tab`, /isn't available/.test(res), res);
  }

  const { tabId } = JSON.parse(await call("tabs_create", { url: `${WEB}/page` }));
  check("opening a tab returns to the user's", await until(withUser), await spaceName());
  await sleep(1500);
  check("and stays there", await withUser(), await spaceName());
  check("Claude's tab is in its space", (await allTabs()).some((t) => t.title === "/page" && t.space === "Claude"), await allTabs());
  check("it has its own cookies", (await call("javascript", { code: "'cookie:' + document.cookie" })) === "cookie:");
  const found = await call("find", { query: "name" });
  check("find works in the background", /textbox "Name"/.test(found), found);
  check("form_input too", /Set/.test(await call("form_input", { ref: refIn(found, /Name/), value: "x" })));
  check("scrolling too", /Scrolled/.test(await call("computer", { action: "scroll", scroll_amount: 6 })));
  await call("screenshot");
  check("screenshots too", call.content.some((c) => c.type === "image"));

  await call("computer", { action: "left_click", ref: refIn(await call("find", { query: "new tab link" }), /link/) });
  await sleep(2500);
  const tabs = await call("tabs_context");
  check("a tab opened by a link belongs to Claude", /\/child/.test(tabs), tabs);
  check("the user is back after that", await until(withUser), await spaceName());

  await asPopup("share", user, true, false);
  check("a shared tab can be read", /User's page/.test(await call("get_page_text", { tabId: user })));
  await asPopup("share", user, false);
  check("until it isn't shared any more", /isn't available/.test(await call("get_page_text", { tabId: user })));

  await call("javascript", { tabId, code: "await browser.storage.local.set({ ownSpace: false, paused: false }); 1" });
  await call("tabs_select", { tabId });
  check("tabs_select shows Claude's space", await until(async () => (await spaceName()) === "Claude"), await spaceName());
  await chrome(`const back = window.gZenWorkspaces.getWorkspaces().find((s) => s.name !== "Claude"); await window.gZenWorkspaces.changeWorkspaceWithID(back.uuid);`);
  await sleep(1000);
  await asPopup("share", user, true, false);
  await click("close-tabs");
  await sleep(1000);
  check("closing Claude's tabs leaves shared ones", (await allTabs()).every((t) => !["/page", "/child"].includes(t.title)) && (await allTabs()).some((t) => t.title === "/user"), await allTabs());
  check("the popup says how many", /Closed 2 tabs/.test(await popup("return document.getElementById('closed').textContent")));
  await asPopup("share", user, false);
  await chrome(`
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const addon = await AddonManager.getAddonByID("claude-for-zen@local");
    await addon.disable();
    await addon.enable();`);
  await sleep(3500);
  const after = await call("get_page_text", { tabId: user });
  check("code that tampers with the settings can't lift the limit", /isn't available/.test(after), after);
});
