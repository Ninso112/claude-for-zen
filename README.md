<a id="readme-top"></a>

<div align="center">
  <img src="extension/icons/icon.svg" alt="Claude for Zen logo" width="80" height="80">

  <h1>Claude for Zen</h1>

  <p>
    Let <a href="https://claude.com/claude-code">Claude Code</a> see and drive your real <a href="https://zen-browser.app">Zen browser</a>:<br>
    tabs, clicks, typing, screenshots, page reading, forms, file uploads, console and network logs.
  </p>

  <p>
    <a href="https://github.com/Ninso112/claude-for-zen/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Ninso112/claude-for-zen?color=d97757"></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/Ninso112/claude-for-zen?color=d97757"></a>
    <img alt="Zen and Firefox" src="https://img.shields.io/badge/browser-Zen%20%7C%20Firefox-d97757">
    <img alt="MCP server" src="https://img.shields.io/badge/MCP-server-d97757">
  </p>

  <p>
    <a href="#installation"><strong>Install</strong></a> ·
    <a href="#usage">Usage</a> ·
    <a href="#troubleshooting">Troubleshooting</a> ·
    <a href="https://github.com/Ninso112/claude-for-zen/issues">Report a bug</a>
  </p>
</div>

> [!NOTE]
> This is a fork of [grapedjuice/claude-for-zen](https://github.com/grapedjuice/claude-for-zen). It adds automatic updates, a [separate space for Claude](#claudes-own-space), file uploads, iframes, drag and drop, a read-only mode, a German popup, several fixes, and tests.
>
> This is an unofficial community project. It is not made by, affiliated with, or endorsed by Anthropic.

<details>
  <summary>Table of contents</summary>
  <ol>
    <li><a href="#about">About</a></li>
    <li><a href="#features">Features</a></li>
    <li>
      <a href="#getting-started">Getting started</a>
      <ul>
        <li><a href="#prerequisites">Prerequisites</a></li>
        <li><a href="#installation">Installation</a></li>
        <li><a href="#updating">Updating</a></li>
        <li><a href="#uninstalling">Uninstalling</a></li>
      </ul>
    </li>
    <li>
      <a href="#usage">Usage</a>
      <ul>
        <li><a href="#claudes-own-space">Claude's own space</a></li>
        <li><a href="#uploading-files">Uploading files</a></li>
      </ul>
    </li>
    <li><a href="#tools">Tools</a></li>
    <li><a href="#how-it-works">How it works</a></li>
    <li><a href="#security">Security</a></li>
    <li><a href="#limitations">Limitations</a></li>
    <li><a href="#troubleshooting">Troubleshooting</a></li>
    <li><a href="#development">Development</a></li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contributing">Contributing</a></li>
    <li><a href="#license">License</a></li>
  </ol>
</details>

## About

Anthropic's Claude in Chrome extension only works in Chromium browsers. Zen is built on Firefox, so this project rebuilds the same idea for Firefox-based browsers. A small extension runs inside Zen, a local bridge connects it to Claude Code, and Claude Code gets a set of `zen-browser` tools that work on the tabs you're already signed in to. If you'd rather keep Claude away from those, give it [its own space](#claudes-own-space).

<p align="center">
  <img src="docs/overlay.png" alt="A sign-up page with an orange glow around it, an orange cursor dot on the Sign up button, and a 'Claude is working in this tab — Stop' bar at the bottom" width="720">
</p>

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Features

- **Full browser control.** Open and switch tabs, navigate, click, type, press keys, scroll, hover, drag and drop, and fill forms. It works with React and Vue apps, inside shadow DOM, and inside iframes.
- **A space of its own.** One switch limits Claude to its own tabs with separate logins, while you keep browsing in yours. You can share single tabs with it.
- **Read-only mode.** A second switch lets Claude open and read pages, but not act on them.
- **Blocked sites.** List sites such as your bank or mail, and Claude can't read them or do anything on them.
- **File uploads.** Claude can attach files from your project folder to upload fields.
- **Sees the page the way Claude needs it.** It gives Claude an accessibility-style page tree with element references, a text search, readable page text, screenshots that are scaled so the click coordinates line up, and captures of whole pages.
- **Developer tools.** It can run JavaScript in the page and its iframes, and read console output and network requests with their headers. Logins in them are hidden.
- **Handles page dialogs.** If a page asks something while Claude acts, the answer is Cancel until you want otherwise, and Claude is told the question.
- **You can see what it's doing.** While Claude works in a tab, the tab glows, a cursor dot shows each action, and a **Stop** button pauses Claude right away.
- **Live activity popup.** The popup shows your connected Claude Code sessions and every action as it happens, and has a switch that pauses everything.
- **Several sessions at once.** Each Claude Code session gets its own connection and works in its own tab, and all of them share the same browser.
- **Keeps itself up to date.** Zen installs new versions of the extension from this repository on its own.
- **Locked down.** Everything stays on your machine. The extension and the bridge both have to prove they hold your private pairing key before either side will trust the other.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/popup-dark.png">
    <img src="docs/popup-light.png" alt="The Claude for Zen popup listing two connected Claude Code sessions, the switches for Claude's own space and read-only mode, and recent actions" width="340">
  </picture>
</p>

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Getting started

### Prerequisites

- [Zen browser](https://zen-browser.app). It also works in Firefox Developer Edition, Nightly, or ESR (see [Limitations](#limitations)).
- [Claude Code](https://claude.com/claude-code)
- [Node.js](https://nodejs.org) 18 or newer
- [Git](https://git-scm.com)

### Installation

**1. Install the bridge and connect it to Claude Code**

```bash
git clone https://github.com/Ninso112/claude-for-zen.git
cd claude-for-zen
npm install
npm run setup
```

`npm run setup` registers the `zen-browser` MCP server with Claude Code for every project. It also prints your **pairing key**, which you'll need in step 3.

> [!TIP]
> Want it in one project only? Run `npm run setup -- --no-register`, then in that project run the `claude mcp add --scope local …` command it prints.

**2. Install the extension in Zen**

The extension isn't on the Mozilla add-ons store, so Zen has to be told to accept it:

1. Open `about:config` in Zen, accept the warning, and set `xpinstall.signatures.required` to **`false`**.
2. Download **[claude-for-zen.xpi](https://github.com/Ninso112/claude-for-zen/releases/latest/download/claude-for-zen.xpi)** from the latest release.
3. Open `about:addons`, click the gear icon, choose **Install Add-on From File…**, and pick the downloaded `.xpi`.
4. Optional: right-click the toolbar, choose **Customize Toolbar**, and pin the ✷ button.

**3. Pair them**

Click the ✷ button in Zen, paste the pairing key from step 1, and click **Pair**. To see the key again, run `npm run pair` in the `claude-for-zen` folder.

**4. Restart Claude Code**

Open a new Claude Code session. The popup should say **Connected to 1 Claude Code session**.

### Updating

**The extension updates itself.** Zen checks this repository's [latest release](https://github.com/Ninso112/claude-for-zen/releases/latest) about once a day. To check right away, open `about:addons`, click the gear icon, and choose **Check for Updates**. To turn this off, open the extension's page there and set **Allow automatic updates** to **Off**. Your pairing, a pause, and the own-space setting all carry over. Tabs you shared with Claude have to be shared again.

If you installed version 1.0.0, install the latest `.xpi` by hand once. Automatic updates start from there.

**The bridge doesn't.** The popup tells you when its version no longer matches the extension. Then run:

```bash
cd claude-for-zen
npm run update
```

and restart Claude Code.

### Uninstalling

```bash
claude mcp remove --scope user zen-browser
```

Remove the extension from `about:addons`, delete the `claude-for-zen` folder, and delete `~/.claude-for-zen` (which holds the pairing key). If you want signature checks back on, set `xpinstall.signatures.required` to `true` again.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Usage

Ask Claude Code to do things in the browser in plain language:

```text
> open my GitHub notifications in Zen and summarize what needs my attention
> fill out the sign-up form on localhost:3000 with test data and tell me what breaks
> check the console on the current tab for errors and find the cause in this repo
> compare the prices on these three open tabs
```

Claude starts by listing your tabs, then reads pages and acts on elements by reference. It takes screenshots when the layout matters.

- **Pause or stop.** Click **Stop** on the in-page bar, or turn off the switch in the popup. Claude gets a clear "paused" error until you turn it back on.
- **Limit it.** Give Claude [its own space](#claudes-own-space) to keep it away from your other tabs.
- **Let it only look.** Turn on **Read-only** in the popup, and Claude can open, read, scroll and capture pages, but not click, type, drag, fill in forms, upload files or run JavaScript. This is useful for tabs where you're signed in.
- **Block sites.** Open **Blocked sites** in the popup and add the ones Claude should never touch. The site you're on is already filled in. Subdomains are included, so `bank.com` also covers `login.bank.com`.
- **Choose the tab.** Claude acts on whatever tab you tell it to. If you don't name one, each session goes on in the tab it used last, and starts with the active tab in the focused window. A session doesn't use another session's tab unless you tell it to.

### Claude's own space

By default Claude can use every tab. Turn on **Keep Claude in its own space** in the popup, and it can only see and use tabs in a container called "Claude":

- **Your tabs are off-limits.** To let Claude use one of them, open the popup on that tab and share it, either **for reading only** or **with full control**. In a tab shared for reading, Claude can read, scroll and take screenshots, but not act on the page, leave it, or close the tab. It stays shared until you stop sharing it, close it, or restart Zen.
- **Easy to clean up.** **Close all of Claude's tabs** in the popup closes every tab in the container, including ones you opened there yourself. Tabs you shared stay open.
- **Separate logins.** The container has its own cookies, so Claude isn't signed in anywhere until you sign in inside one of its tabs.
- **It works in the background.** You can keep browsing in another space. When Claude opens a tab, Zen shows its space for about a second and then returns to your tab. The same happens once after you restart Zen, when Claude looks for the tabs it had before. If you were on Zen's empty start page, you end up on one of your tabs instead.

To also get a real Zen space for those tabs:

1. Turn on the switch in the popup. This creates the container.
2. Create a new space in Zen, call it what you like, and choose **Claude** as its profile.
3. In Zen's settings, under **Spaces**, turn on **Switch to the space where a container is set as default when opening container tabs**.

Without steps 2 and 3 the restriction works the same, but Claude's tabs open in your current space. In Firefox, which has no spaces, only step 1 applies.

### Uploading files

Claude can attach files from the folder you started Claude Code in, up to 10 MB per upload. To allow other folders, set `ZEN_CLAUDE_UPLOAD_DIRS` when you register the bridge. Separate several folders with `;` on Windows and `:` on macOS and Linux:

```bash
claude mcp remove --scope user zen-browser
claude mcp add --scope user zen-browser --env ZEN_CLAUDE_UPLOAD_DIRS=/path/to/folder -- node /path/to/claude-for-zen/server/index.js
```

Running `npm run setup` again removes this setting.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Tools

| Tool | What it does |
| --- | --- |
| `tabs_context` | List tabs (id, title, URL, active). Zen only reports tabs in the space that is open; in [its own space](#claudes-own-space) Claude always sees its tabs. |
| `tabs_create` · `tabs_select` · `tabs_close` | Open, focus, and close tabs. |
| `navigate` | Go to a URL, or `back` / `forward`, and wait for the page to load. |
| `screenshot` | Capture the visible tab as an image, or with `full_page` the whole page, or everything in the area that scrolls inside it, as up to 8 images. |
| `computer` | `left_click`, `right_click`, `double_click`, `triple_click`, `left_click_drag`, `hover`, `type`, `key`, `scroll`, `scroll_to`, `wait`, `screenshot`, `zoom`. Targets elements by `ref` or by coordinate. With `accept_dialogs`, answers OK if the page asks something; `form_input` and `javascript` can do that, too. |
| `read_page` | Accessibility-style tree. Interactive elements are tagged `[ref_N]`. Includes iframes, as do `find`, `get_page_text` and `wait_for`. |
| `find` | Find elements by role, name, or text. |
| `form_input` | Set text fields, selects, checkboxes, radios, and contenteditables by `ref`. |
| `file_upload` | Attach files from disk to a file input by `ref`, including inputs hidden behind an upload button. |
| `get_page_text` | Readable text of the page. |
| `wait_for` | Wait until text or an element (CSS selector) appears or disappears, up to 30 seconds. |
| `javascript` | Run JavaScript and return the last expression. Top-level `await` works. With a `ref`, runs inside that iframe. |
| `read_console_messages` | Console output and uncaught errors for a tab, including its iframes. |
| `read_network_requests` | Requests the tab made since it loaded, with status, duration and size. With an `id`, the headers of one request. |
| `resize_window` | Resize the browser window. |

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## How it works

```text
Claude Code ──MCP over stdio──▶ bridge (server/index.js) ◀──WebSocket on 127.0.0.1:47321–47330──▶ Zen extension ──▶ your tabs
```

- **The bridge.** Claude Code starts one bridge per session. Each bridge takes the first free port between 47321 and 47330.
- **The extension.** It checks those ports, connects to every bridge it finds, and carries out the tool calls.
- **Why not native messaging?** Chrome extensions normally talk to Claude through native messaging. Here, the bridge is the process Claude Code launches, so a localhost socket with mutual authentication is simpler and works the same way on Windows, macOS, and Linux.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Security

- **Mutual authentication.** The bridge and the extension each prove they hold the pairing key with an HMAC-SHA256 challenge–response that uses fresh nonces in both directions. The extension ignores commands from any bridge that can't prove the key. The bridge drops any extension that can't, within 5 seconds. Other extensions, other local programs, and other users on the same machine can't pose as either side.
- **The key stays private.** It lives in `~/.claude-for-zen/pairing-key`, inside your user profile. The extension keeps its copy in a form that can sign but not be read back, out of reach of web pages and of code from the `javascript` tool.
- **Websites can't reach it.** The bridge listens on `127.0.0.1` only. It accepts WebSocket connections only from `moz-extension://` origins with a loopback `Host` header, which blocks DNS-rebinding tricks. Its HTTP probe returns only `{bridge, version}`.
- **Page scripts can't loosen settings.** Pairing, resuming, and lifting the own-space limit, read-only mode or a blocked site only work from the popup. Web pages can't reach the extension's settings at all. Code from the `javascript` tool runs with some extension access, but the most it can do is restrict Claude further, for example by pausing it.
- **Claude can be kept away from your tabs.** With [its own space](#claudes-own-space) turned on, the extension refuses every tool call for a tab that is neither in Claude's container nor shared by you. Code from the `javascript` tool can't turn this off.
- **Claude can be limited to reading.** In read-only mode, the extension refuses every tool that acts on a page. Claude can still open links, and on a badly built site even that can change something.
- **Blocked sites stay closed.** The extension refuses every tool call for a tab on a blocked site, however it got there, and hides the site's title and address in the tab list. Inside other pages, its iframes can't be read or clicked and are left out of screenshots. Code from the `javascript` tool can't load anything from it either. What another site shows about it, such as a search result, isn't covered.
- **Passwords are masked.** `read_page` shows password fields as `••••`.
- **Logins in requests are hidden.** Cookies, authorization headers and tokens in addresses show up as `(hidden)` in the request list. This goes by name and format, so a site that puts a secret somewhere unusual can still reveal it. Headers are only recorded while a session is connected.
- **Uploads are limited to folders you choose.** `file_upload` can only read non-hidden files in the folder Claude Code was started in (unless that is your home folder, a folder above it, or a drive root), plus any [folders you add](#uploading-files). Symlinks that lead elsewhere are refused. Files whose names suggest keys or passwords, such as `credentials.json` or `*.pem`, are refused too. That goes by name only, so check the file names when Claude Code asks for permission.
- **Nothing leaves your machine except through Claude Code.** The extension only talks to localhost. What Claude reads is sent to Anthropic through Claude Code, as with any other tool output.
- **Updates come from GitHub.** The extension is unsigned, so automatic updates are only as trustworthy as this repository: whoever can publish a release here can change the code running in your browser. Turn them off (see [Updating](#updating)) if you want to review each version yourself.
- **Page content is untrusted.** A web page can contain text written to manipulate an AI (prompt injection). Claude is told to treat page content as data, not instructions. Still, keep an eye on what it does on sites you don't trust, and use **Stop** if anything looks off.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Limitations

- **Synthesized input.** Firefox has no `chrome.debugger` API, so clicks and keys are generated inside the page and have `event.isTrusted = false`. Most sites don't care, but some captchas and anti-bot checks ignore this kind of input.
- **Native dropdowns.** `<select>` dropdowns can't be opened by clicking. Claude uses `form_input` for them instead.
- **Iframes.** Dragging works inside an iframe, but not into or out of it.
- **Drag and drop.** Some boards and sliders only follow a real mouse, because Firefox doesn't let simulated ones capture the pointer. Sliders can often be moved with the arrow keys instead.
- **Full-page screenshots.** They end after about 11,600 pixels, or 10,200 for an area that scrolls inside the page. In a background tab, content that only loads while scrolling can be missing.
- **Page dialogs.** Claude can only answer dialogs that its own actions open, within a few seconds. Others, like one that opens while a page loads, are left to you.
- **Browser pages.** `about:` pages and addons.mozilla.org are off-limits to all extensions.
- **Background tabs.** In its own space Claude works on tabs that aren't visible. Pages that only load or animate while visible may need `tabs_select`, which brings the tab to the front.
- **Console capture.** Capture starts while a Claude Code session is connected. For tabs that were opened before that, reload the tab to capture its logs.
- **Firefox release builds.** Regular Firefox ignores `xpinstall.signatures.required`. In release Firefox, load the extension temporarily from `about:debugging` (it's removed when the browser restarts), or use Developer Edition, Nightly, or ESR.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Troubleshooting

<details>
<summary><strong>The popup says "Waiting for Claude Code…"</strong></summary>

- Restart Claude Code after running `npm run setup`.
- Run `claude mcp list` and check that `zen-browser` shows **Connected**.
- Make sure nothing else is using all of ports 47321–47330.
</details>

<details>
<summary><strong>The popup says "Needs pairing", or Claude reports the extension "isn't paired"</strong></summary>

Run `npm run pair` in the `claude-for-zen` folder and paste the key into the popup. If you deleted `~/.claude-for-zen`, a new key was created and you need to pair again.
</details>

<details>
<summary><strong>"This add-on could not be installed because it appears to be corrupt"</strong></summary>

`xpinstall.signatures.required` is still `true`. Set it to `false` in `about:config` and try again.
</details>

<details>
<summary><strong>Screenshots fail or time out</strong></summary>

The browser can't capture a minimized window. Claude brings the window forward and tries again, but if Zen stays minimized the capture fails.
</details>

<details>
<summary><strong>Claude can't see my tabs, or says a tab "isn't available"</strong></summary>

**Keep Claude in its own space** is turned on. Share the tab from the popup, or turn the switch off. If Claude can't find its own tabs after a restart of Zen, check the setting from step 3 of [Claude's own space](#claudes-own-space), or open its space once.
</details>

<details>
<summary><strong>Claude's tabs open in my space instead of its own</strong></summary>

Check that exactly one space uses the **Claude** profile, and that the setting from step 3 of [Claude's own space](#claudes-own-space) is on.
</details>

<details>
<summary><strong>The popup says the bridge and the extension have different versions</strong></summary>

Run `npm run update` in the `claude-for-zen` folder and restart Claude Code. Until then, tools that only one side knows return an error.
</details>

<details>
<summary><strong>A session I don't expect shows up in the popup</strong></summary>

`npm run setup` registers the bridge for every project, so each open Claude Code session connects. To limit it to certain projects, see the tip in [Installation](#installation).
</details>

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Development

```text
extension/        Firefox WebExtension (Manifest V2)
  background.js   connections, pairing, tool dispatch, screenshots, network log
  content.js      page reading, synthetic input, in-page overlay
  console-hook.js console capture, registered only while a session is connected
  dialogs.js      answers alert, confirm and prompt while Claude acts, registered likewise
  popup/          toolbar popup
  _locales/       texts of the popup and the in-page bar, English and German
server/index.js   MCP server + localhost WebSocket bridge
scripts/          one-time setup (register + pair), update manifest for releases
test/             automated tests, run with Node's built-in test runner
  zen/            tests in a real Zen
.github/          CI and release workflows
```

```bash
npm install
npm run lint           # web-ext lint
npm test               # needs Node.js 22 or newer
npm run test:zen       # the same in a real Zen, takes about half a minute
npm run build          # writes dist/claude-for-zen.xpi
```

`npm run test:zen` starts headless copies of Zen with throwaway profiles, so it doesn't touch your own. If it can't find Zen, set `ZEN_BIN` to the path of its executable. Add names to run only some suites, such as `npm run test:zen limits space`, and set `ZEN_TEST_KEEP=1` to keep the profiles and screenshots.

To release a version, run all tests, set its number in `package.json`, `package-lock.json`, `extension/manifest.json` and `server/index.js`, commit, then push a matching tag such as `v1.2.0`. The release workflow builds the `.xpi` and the `updates.json` that installed extensions check.

To add a language, copy `extension/_locales/en/messages.json` to a folder named after its code and translate the messages. The popup follows the language Zen is set to.

To try local changes, load `extension/manifest.json` from `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on**.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Roadmap

See [ROADMAP.md](ROADMAP.md) for planned improvements.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Contributing

Issues and pull requests are welcome.

1. Fork the repo and create a branch: `git checkout -b fix/something`
2. Make your change, run `npm run lint` and `npm test`, and try it in Zen.
3. Commit and open a pull request that describes what changed and how you tested it.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## License

Distributed under the MIT License. See [`LICENSE`](LICENSE) for details.

<p align="right">(<a href="#readme-top">back to top</a>)</p>
