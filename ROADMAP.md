# Roadmap

Ideas for later releases, roughly in the order they should happen. Nothing here is promised.

## Next

- **Better protected pairing key.** Code from the `javascript` tool can reach the extension's `storage.local`, which holds the key. Web pages can't, but a page could try to talk Claude into it. Move the key out of reach and correct the "Page scripts can't change settings" point in the README, which promises too much here.
- **`wait_for` tool.** Wait until a text or element appears or disappears, instead of fixed pauses.
- **Claude's own space after a restart.** Test whether Claude finds its earlier tabs again after Zen restarts, without the user opening its space first. Fix it if not.

## Later

- **Iframes.** Read and act inside embedded frames, such as payment, login and comment forms. Every tool only sees the top-level frame today, so this touches almost all of them.
- **Full-page screenshots.** Capture the whole page, not only the visible part.
- **Clean up Claude's space.** A popup button that closes all of Claude's tabs, but not the ones the user shared.
- **Read-only mode.** Claude can read pages but not click, type, fill in forms, upload files or run JavaScript. Useful for shared tabs where the user is signed in.

## Maybe

- **Translated popup.** Starting with German, through the browser's built-in `_locales`.
- **Drag and drop.** For boards, sliders and sortable lists. Input is synthesized, so some sites will ignore it.
