# OpenCode `/tr` Plugin

OpenCode plugin that translates the last assistant reply in the current session or an installed
skill's documentation to Modern Standard Arabic and opens the translation as a standalone RTL HTML
page with syntax-highlighted code.

## Features

- `/tr` translates the last assistant reply to Arabic.
- `/tr @skill-name` translates an installed skill folder (for example `/tr @jetpack-compose-performance`) into a multi-page Arabic HTML viewer.
- The skill viewer has a collapsible folder sidebar, internal Markdown link navigation, and browser Back/Forward support.
- Translated skills are archived locally and reused on later runs without calling the translation model again.
- `/tr @skill-name --force` re-translates every file and replaces the archived translation.
- Preserves Markdown structure while keeping code blocks unchanged; long files are translated in safe chunks that never split fenced code blocks.
- Code highlighting with [Shiki](https://shiki.style/) using the `github-dark-default` theme, including full Kotlin support.
- Rainbow brackets colored by nesting depth, with matching open/close brackets sharing a color.
- Rainbow variables colored consistently within each code block.
- Click a variable to highlight all of its occurrences in the code block; the declaration gets a distinct background highlight.
- Opens the generated HTML file in the default browser. The pages are fully offline and need no network access.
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

### Translate the last reply

Open a session, then run:

```text
/tr
```

The plugin translates the last assistant reply containing text, writes `tm-ar-*.html` to the system
temporary directory (`/tmp/opencode` on Linux), and opens it in the browser.

Aliases `/tm` and `/ar` do the same thing.

### Translate a skill folder

Pass a skill ID with `@`:

```text
/tr @jetpack-compose-performance
```

The plugin resolves the skill from OpenCode's skill directories (starting with
`~/.config/opencode/skills/<skill-id>`), translates every Markdown file in the skill folder, and opens
a multi-page viewer. Use the folder sidebar to switch files; links between skill Markdown files
navigate inside the viewer, and external links open in a new tab.

Force a full re-translation:

```text
/tr @jetpack-compose-performance --force
```

or:

```text
/tr --force @jetpack-compose-performance
```

## Skill archive

Translated skills are stored under:

```text
~/.local/share/opencode/tr-skills/<skill-id>/
├── manifest.json
├── html/latest.html
└── translations/...
```

The manifest records source content hashes and the translation model. On later runs:

- unchanged skills reopen from the archived translations without model calls;
- changed or newly added Markdown files are translated and the rest are reused;
- removed Markdown files are pruned from the archive;
- `--force` retranslates every file;
- a missing or corrupt archive is rebuilt automatically.

Override the archive root with `OPENCODE_TR_ARCHIVE_ROOT` if needed.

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
