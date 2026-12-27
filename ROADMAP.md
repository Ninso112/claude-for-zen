# Roadmap

Ideas for later releases, roughly in the order they should happen. Nothing here is promised. Other ideas are welcome as [issues](https://github.com/Ninso112/claude-for-zen/issues).

## 1.5.0: Safety and parallel sessions

- **Blocked sites.** A list in the popup of sites, such as your bank or mail, where Claude can't read or do anything. It also covers iframes and redirects.
- **Read-only per tab.** When sharing a tab, choose whether Claude may only read it or also act on it. Today the switch applies to all tabs.
- **Separate sessions.** Without a tab id, all Claude Code sessions use the same tab and can get in each other's way. Each session should remember its own.
- **Tests in a real Zen.** An `npm run test:zen` that anyone can run before a release. The tests in the repository don't start a browser yet.

## 1.6.0: Easier installation

- **Signed extension.** Have Mozilla sign it without listing it in the store. Then `xpinstall.signatures.required` can stay on, and regular Firefox works too. First check whether Mozilla accepts the extension's ID and what it does.
- **Bridge as an npm package.** Install it with `npx` instead of `git clone`, and update it without `npm run update`.

## 1.7.0: Gaps in the tools

- **`javascript` and the console in iframes.** The last two tools that only see the top-level frame.
- **Page dialogs.** Test what happens on `alert`, `confirm` and `prompt`, then show Claude the text and let it answer.
- **Full-page screenshots of apps.** Include areas that scroll inside the page, and load content that only appears while scrolling.
- **More network details.** Timing and headers of a request, with cookies and tokens hidden.
