# OpenCode `/tr` Plugin

OpenCode plugin that translates the last assistant reply in the current session to Modern Standard
Arabic and opens the translation as a standalone RTL HTML page with syntax-highlighted code.

## Features

- Slash commands `/tr`, `/tm`, and `/ar` translate the last assistant reply to Arabic.
- Preserves Markdown structure while keeping code blocks unchanged.
- Code highlighting with [Shiki](https://shiki.style/) using the `github-dark-default` theme, including full Kotlin support.
- Rainbow brackets colored by nesting depth, with matching open/close brackets sharing a color.
- Rainbow variables colored consistently within each code block.
- Click a variable to highlight all of its occurrences in the code block; the declaration gets a distinct background highlight.
- Opens the generated HTML file in the default browser. The page is fully offline and needs no network access.
- Works on Linux, macOS, and Windows.

## Requirements

- OpenCode 2.x with local plugin support
- Node.js 20+ and npm
- Access to the configured translation model in OpenCode: provider `opencode-go`, model `deepseek-v4.1-flash`

If you use a different model, edit `TRANSLATION_MODEL` in `lib.js`.

## Install

Clone this repository directly into the OpenCode plugins directory:

```bash
mkdir -p ~/.config/opencode/plugins
git clone https://github.com/BrahimOubbad/opencode-tr-plugin.git ~/.config/opencode/plugins/tm
cd ~/.config/opencode/plugins/tm
npm install --omit=dev
```

If you copied the folder instead of cloning it, install dependencies after copying:

```bash
cp -r opencode-tr-plugin ~/.config/opencode/plugins/tm
cd ~/.config/opencode/plugins/tm
npm install --omit=dev
```

Then reload OpenCode (`/reload`) or restart the OpenCode client.

## Usage

Open a session, then run:

```text
/tr
```

Aliases `/tm` and `/ar` do the same thing. The plugin translates the last assistant reply containing
text, writes `tm-ar-*.html` to the system temporary directory (`/tmp/opencode` on Linux), and opens it
in the browser.

## Update

```bash
cd ~/.config/opencode/plugins/tm
git pull
npm install --omit=dev
```

Then run `/reload` in OpenCode.

## Verify installation

```bash
cd ~/.config/opencode/plugins/tm
npm test
```

## Uninstall

```bash
rm -rf ~/.config/opencode/plugins/tm
```

Then reload OpenCode.
