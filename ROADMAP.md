# Roadmap

Ideas for later releases, roughly in the order they should happen. Nothing here is promised. Other ideas are welcome as [issues](https://github.com/Ninso112/claude-for-zen/issues).

## 1.6.0: Easier installation

- **Signed extension.** Have Mozilla sign it without listing it in the store. Then `xpinstall.signatures.required` can stay on, and regular Firefox works too. First check whether Mozilla accepts the extension's ID and what it does.
- **Bridge as an npm package.** Install it with `npx` instead of `git clone`, and update it without `npm run update`.

## 1.7.0: Gaps in the tools

- **`javascript` and the console in iframes.** The last two tools that only see the top-level frame.
- **Page dialogs.** Test what happens on `alert`, `confirm` and `prompt`, then show Claude the text and let it answer.
- **Full-page screenshots of apps.** Include areas that scroll inside the page, and load content that only appears while scrolling.
- **More network details.** Timing and headers of a request, with cookies and tokens hidden.
