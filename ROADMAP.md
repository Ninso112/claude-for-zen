# Roadmap

Ideas for later releases, roughly in the order they should happen. Nothing here is promised. Other ideas are welcome as [issues](https://github.com/Ninso112/claude-for-zen/issues).

## 1.7.0: Easier installation

- **Signed extension.** Have Mozilla sign it without listing it in the store. Then `xpinstall.signatures.required` can stay on, and regular Firefox works too. First check whether Mozilla accepts the extension's ID and what it does.
- **Bridge as an npm package.** Install it with `npx` instead of `git clone`, and update it without `npm run update`.
