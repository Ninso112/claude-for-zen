// Claude for Zen — page dialogs. alert, confirm and prompt stop the page until they're
// answered, and extensions can't answer Zen's own. So while Claude acts on a page, they are
// answered here right away and reported. At any other time the page gets the real ones.
// Runs in every frame, but only while a Claude Code session is connected.
(() => {
  if (window.__zenDialogs) return;
  window.__zenDialogs = true;

  const MAX_ANSWERS = 10; // a page that asks again and again would never get out of its loop
  let armed = { until: 0 };
  const report = (msg) => browser.runtime.sendMessage({ type: "dialog", ...msg }).catch(() => {});

  const page = window.wrappedJSObject;
  for (const kind of ["alert", "confirm", "prompt"]) {
    const original = page[kind];
    const dialog = function (...args) {
      let text = "";
      try { text = args.length ? String(args[0]).slice(0, 1000) : ""; } catch {}
      if (Date.now() < armed.until && armed.left-- > 0) {
        report({ kind, text, accepted: kind === "alert" || armed.accept });
        if (kind === "confirm") return armed.accept;
        if (kind === "prompt") return armed.accept ? armed.text ?? String(args[1] ?? "") : null;
        return undefined;
      }
      report({ kind, text, open: true });
      try { return original.call(page, ...args); } finally { report({ closed: true }); }
    };
    exportFunction(dialog, page, { defineAs: kind });
    window[kind] = dialog; // for code from the javascript tool
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg?.zen || msg.cmd !== "dialogs") return;
    const re = msg.blocked && new RegExp(msg.blocked, "i");
    if (re && [location.hostname, self.origin].some((h) => re.test(h))) return;
    armed = { until: Date.now() + msg.ms, left: MAX_ANSWERS, accept: !!msg.accept, text: msg.text };
  });
})();
