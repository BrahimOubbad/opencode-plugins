# OpenCode `/tr` Plugin

OpenCode plugin that translates the last assistant reply in the current session or an installed
skill's documentation to Modern Standard Arabic and opens the translation as a standalone RTL HTML
page with syntax-highlighted code.

## Features

- `/tr` translates the last assistant reply to Arabic, records the originating OpenCode session, caches the translation, and appends it to local reply history.
- `/tr <number>` selects an earlier assistant reply counted from the end: `/tr 2` translates the second-last reply with text.
- `/tr <text>` translates inline Markdown text (single or multi-line) directly and files it under **Clipboard**; `/tr --force <text>` forces re-translation.
- `/tr path/to/file.md` (for example `/tr AGENTS.md`) translates a Markdown file relative to the current project directory or by absolute/quoted path; `/tr --force file.md` forces re-translation.
- `/tr @skill-name` translates an installed skill folder (for example `/tr @jetpack-compose-performance`) into a multi-page Arabic HTML viewer.
- `/open-vs` and `/open-android` open the current session's project folder in VS Code or Android Studio without adding anything to the chat history.
- A single browser translation center lists all translated skills, Markdown files, replies, sessions, clipboard text, and saved prompts in one page; selecting an item shows it in the main pane.
- A global **Prompts** section saves reusable Markdown prompts with title/body/timestamps, add/edit/delete, copy-to-clipboard, and search.
- English LTR dashboard UI with a shadcn/ui-inspired design system (CSS variables, light/dark/system themes, tabs, cards, inputs, dialogs, buttons); offline single-page implementation with no frontend build step.
- Each translation has a **Translation / Original** toggle in the toolbar to preview either the translated page or the original Markdown source while preserving the relative scroll position.
- File and line references such as `MediaSelectionGraph.kt:63` or `shared/src/Foo.kt:63:4` in rendered pages (prose and inline code) become links that open the file at that line in Android Studio. Relative and bare file names resolve against the translation's project directory when unique; fenced code blocks are left untouched.
- Translation loading progress appears in the same open browser dashboard window, keeping the original Markdown preview visible while the model translates. While the dashboard is connected, later translations update it without opening new windows.
- Before a new translation is sent to the model, the dashboard shows a preview of the original reply text or the skill files that still need translation, with **Translate now** and **Cancel** actions. Cached content skips the preview step.
- When a newly translated job finishes (not cached opens, cancellations, or failures), the open dashboard tab shows a browser notification titled **Translate is done** with the job name and speaks **"Translate is done"** (falling back to a short chime if speech synthesis is unavailable). Notification permission is requested by the browser. Clicking the notification focuses the dashboard tab and opens that translation.
- The skill viewer has a collapsible folder sidebar, internal Markdown link navigation, and browser Back/Forward support.
- Translated replies and skills are archived locally and reused on later runs without calling the translation model again.
- `/tr --force` re-translates the last reply; `/tr @skill-name --force` re-translates every skill file and replaces the archived translation.
- Preserves Markdown structure while keeping code blocks unchanged; long files are translated in safe chunks that never split fenced code blocks.
- Fenced `mermaid` code blocks render as Mermaid diagram previews in all reader pages (replies, clipboard, files, skills, originals, and previews), with zoom out / reset / zoom in controls, a collapsible **Diagram source** fallback, and the Mermaid library bundled locally for offline use. Horizontal flowchart layouts (`flowchart`/`graph` `LR`/`RL` and `direction LR`/`RL`) render top-to-bottom (`TD`) for readability while the original source stays available in **Diagram source**.
- Markdown reader pages show a scroll-progress bar at the top and a floating **scroll to top** button in the bottom-right corner once scrolled.
- Markdown previews render images across replies, clipboard, files, skills, prompts, previews, and both translation/original pages: standard `![alt](url)` syntax, Freedium-style `<picture>`/`<source>`/`<img>` HTML blocks, safe inline `<img>` tags, and base64 `data:image/...` sources. Freedium `/img/medium/<size>/<id>` paths resolve to `https://miro.medium.com/v2/resize:fit:<size>/<id>`, other root-relative/relative image URLs resolve against the frontmatter `freedium_url`/`source_url` URL when present, and HTML image attributes are sanitized (scripts, event handlers, styles, and arbitrary tags are dropped). Relative image paths in local Markdown files and skill pages resolve from the Markdown file's directory within the source/project root and are inlined as base64 data URLs (up to 5 MB per image). Remote images load lazily from their image URLs.
- Code blocks, inline code, and code comments are masked before translation and restored exactly so they are never translated.
- Code highlighting with [Shiki](https://shiki.style/) using the `github-dark-default` theme, including full Kotlin support.
- Rainbow brackets colored by nesting depth, with matching open/close brackets sharing a color.
- Rainbow variables colored consistently within each code block.
- Click a variable to highlight all of its occurrences in the code block; the declaration gets a distinct background highlight.
- Opens the generated HTML file in the default browser. Page scripts and styles are bundled locally with no CDN, so the reader UI works offline; images referenced by Markdown content still load from their image URLs.
- Works on Linux, macOS, and Windows.

## Requirements

- OpenCode 2.x with local plugin support
- Node.js 20+ and npm
- Access to the configured translation model in OpenCode: provider `opencode-go`, model `deepseek-v4.1-flash`
- Plugin dependencies include `shiki@4.8.2` and `mermaid@11.12.0` (installed via `npm install`; no CDN is used at runtime)

If you use a different model, edit `TRANSLATION_MODEL` in `lib.js`.

## Install

Clone the plugins repository somewhere stable, then copy only this plugin into OpenCode's plugins
directory and install its dependencies:

```bash
git clone https://github.com/BrahimOubbad/opencode-plugins.git ~/opencode-plugins
mkdir -p ~/.config/opencode/plugins
cp -r ~/opencode-plugins/plugins/tr ~/.config/opencode/plugins/tm
cd ~/.config/opencode/plugins/tm
npm install --omit=dev
```

If you already have this repository locally, copy `plugins/tr` from it instead:

```bash
cp -r /path/to/opencode-plugins/plugins/tr ~/.config/opencode/plugins/tm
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

The plugin translates the last assistant reply containing text and shows it in the browser translation
center, caching the translation for later runs.

Running `/tr` again on the same unchanged last reply reuses the archived translation and shows the
page without calling the translation model. While the translation center tab is open, later
translations update that same page with a loading bar instead of opening another window. To force a
fresh translation:

```text
/tr --force
```

Aliases `/tm` and `/ar` do the same thing.

To translate an earlier assistant reply, count from the end (skipping assistant messages without
text):

```text
/tr 2
```

`/tr` and `/tr 1` both translate the latest reply, `/tr 2` the one before it, and so on.

### Translate a Markdown file

Pass a `.md` file path:

```text
/tr AGENTS.md
/tr docs/Guide.md
/tr "/path/with spaces/Notes.md"
```

Relative paths resolve against the current OpenCode location/project directory (and fall back to
the process working directory). The file is translated through the same preview, cache, archive,
and dashboard flow as replies and appears under **Files** / **Translated files** in the dashboard.
Use `/tr --force AGENTS.md` to re-translate it.

### Translate inline text

Pass text directly after `/tr`:

```text
/tr For this dashboard, "sign in" means **Google OAuth 2.0**, not a Google account password.
```

Multi-line Markdown also works, and `--force` can precede the text:

```text
/tr --force <text>
```

Use a leading `@` for skills (`/tr @skill-name`), a `.md` path or path with `/` for Markdown files,
and a single lowercase skill-id token for bare skill names. Inline text is translated through the
same preview, cache, archive, and dashboard flow as replies and appears under **Clipboard**
rather than in reply history or sessions. If the same Markdown is translated both as a
last reply and as inline text, it appears in both categories while sharing one archived
translation.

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

### Open the session folder in an editor

Open the current session's project folder directly in an editor without sending anything to the
model or adding messages to the chat history:

```text
/open-vs
/open-android
```

`/open-vs` runs the detected `code` command (override with `OPENCODE_TR_VSCODE_COMMAND`, with
common macOS/Windows app-install fallbacks), and
`/open-android` reuses the detected Android Studio command (`android-studio`, `studio`, or JetBrains
Toolbox). The folder is resolved from the current session's project directory, falling back to the
current OpenCode location and then the plugin process working directory.

## Translation center

`/tr` opens a single local dashboard page served on `127.0.0.1` by the plugin:

- IDE-style workspace with a top bar, **All / Sessions / Reply history / Clipboard / Prompts / Skills / Files**
  tabs, search, grouped reply and clipboard history by date, and breadcrumbs over the content pane.
- Sidebar with **Sessions** (sessions that have translated replies), **Translated skills**,
  **Translated files**, **Reply history**, **Clipboard** (inline text), and **Prompts** (saved
  prompts), showing English original previews first when available (falling back to the stored
  preview for older archives).
- The **Prompts** tab has **+ New prompt**, searchable prompt list (title + updated date, newest
  first), rendered Markdown preview with **Copy / Edit / Delete**, and an inline add/edit form
  with optional title (blank titles derive from the first non-empty body line) and required
  Markdown body.
- Opening a session URL (`#session=<id>`) or selecting a session opens its translated replies as
  rows inside the **Sessions** sidebar with English original previews and metadata; a back arrow in
  the sidebar header returns to the sessions list. Opening a row shows the English original first in
  the main pane with a breadcrumb back to the session. Replies translated before session tracking
  are grouped under **No session**.
- Main pane displays the selected skill viewer, reply page, or clipboard translation. All include a **Copy Markdown** copy-icon button that copies the current page's Markdown.
- Toolbar **Translation / Original** switch previews either the translated page or the original archived
  Markdown source. Opening a row defaults to **Original** when the source is saved; if an older
  archive has no saved source, the original button is disabled and Translation is shown.
- Toolbar **Prev / Next** buttons navigate through the current session's translations (or the active
  list context such as Reply history, Clipboard, Files, or Skills), respecting the search filter,
  showing the current position, and preserving the selected Translation/Original mode.
- New reply translations archive `source.md`; skill archives keep original Markdown under
  `sources/` (older skill archives fall back to the installed skill folder).
- Loading progress for the active `/tr` job appears at the top of the main pane in the same open
  dashboard window, while the content pane keeps showing the original Markdown preview until the
  translated page is ready.
- New translations first open a preview panel showing the original reply or pending skill files
  rendered as Markdown with file switching, **Copy Markdown** copy-icon button, **Translate now**, and **Cancel** before any
  model call starts.
- The dashboard connects to the plugin with server-sent events. If it is already open, the next
  `/tr` reuses that same dashboard tab and focuses its browser window when **Focus browser on run**
  is enabled; it never opens another tab while a dashboard tab is connected. If no dashboard tab is
  connected, `/tr` opens it. Completion alerts use browser APIs, so the dashboard tab must be open
  and notification permission granted; works on any Linux browser without OS-specific tools.
- The dashboard server lives only while the OpenCode plugin process is running; archived skills and
  replies remain in their archive folders.

### Settings

Open **Settings** from the top bar to manage dashboard settings:

- **Dashboard theme**: dark, light, or system.
- **Reader theme**: theme for rendered Markdown pages (default **Obsidian Dark**). Available themes:
  Obsidian Dark (default), Obsidian Slate, Warm Ember, Midnight Indigo, GitHub Dark, Notion Dark,
  Medium Dark, Substack Reader, Linear Dark, and Vercel Geist Dark. Changing the reader theme clears
  reader page caches and reloads the open preview.
- **Default tab**: All, Sessions, Reply history, Clipboard, Prompts, Skills, or Files.
- **Auto-select latest translation**: automatically open a newly completed translation in the content
  pane.
- **Preview before translation**: show the original text/files and wait for confirmation before
  sending them to the model (enabled by default).
- **Focus browser on run**: when running `/tr`, open the dashboard if no dashboard tab is
  connected, or focus the existing dashboard window without opening a new tab (enabled by default).
  Nothing is opened or focused when this setting is disabled.
- **Notify when translation finishes**: when newly translated content completes, show a browser
  notification **Translate is done** with the job name and speak **"Translate is done"** in the open
  dashboard tab (enabled by default). Requests notification permission in the browser; cached opens,
  cancellations, and failures stay silent. Clicking the notification focuses the dashboard tab and
  opens the finished translation.
- **Editor link template**: URI template used for file links. Placeholders: `{file}` (absolute
  path), `{relativePath}`, `{project}`, `{line}`, `{column}`. Default:
  `jetbrains://studio/navigate/reference?project={project}&path={relativePath}:{line}:{column}`.
  With the default template, clicking a file link calls the dashboard `/api/open-file` endpoint,
  which runs the detected Android Studio CLI (`android-studio`/`studio`/Toolbox script) with the
  project, `--line`, `--column`, and file path, falling back to the template URI. Changing the
  template opens it through the OS URI handler (`xdg-open` on Linux). Unsafe schemes fall back to
  the default.

Settings are saved on the plugin side in `~/.local/share/opencode/tr-dashboard/settings.json`
(override with `OPENCODE_TR_DASHBOARD_SETTINGS`) so they persist across random local dashboard ports
and browser restarts.

## Reply cache and history

Translated assistant replies are stored under:

```text
~/.local/share/opencode/tr-replies/
├── history.json
└── <source-hash>/
    ├── meta.json
    └── translation.md
```

Repeated `/tr` runs reuse the cached translation when the extracted reply markdown and translation
model match. `history.json` keeps up to 50 recent translations with a short source preview, source
hash, model, usage `types` (`reply` and/or `clipboard`), `sessions` (`{ id, title }` snapshots
accumulated for reply translations), `projectDirectory` (for resolving relative file links), and
first/last-opened timestamps. Legacy entries without those fields are treated as replies with no
session. If a cached translation's code block no longer matches the source, the reply is translated
again. Override the archive root with `OPENCODE_TR_REPLY_ARCHIVE_ROOT` if needed.

## Markdown file archive

Translated Markdown files are stored under:

```text
~/.local/share/opencode/tr-files/
├── history.json
└── <source-hash>/
    ├── meta.json
    ├── translation.md
    └── source.md
```

History is deduplicated by source path so editing a file replaces its history entry while keeping
the old content-hash cache directory. Override the archive root with
`OPENCODE_TR_FILE_ARCHIVE_ROOT` if needed.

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

## Saved prompts

Saved prompts are stored globally on the PC under:

```text
~/.local/share/opencode/tr-prompts/
└── prompts.json
```

Each prompt has `id`, `title`, `body` (Markdown), `createdAt`, and `updatedAt`. Override the
storage folder with `OPENCODE_TR_PROMPTS_ROOT` if needed. Prompts are managed from the
**Prompts** dashboard tab (create, edit, delete with confirmation, copy, search) and rendered
through the local dashboard server; nothing is synced to the cloud.

## Update

```bash
cd ~/opencode-plugins
git pull
rm -rf ~/.config/opencode/plugins/tm
cp -r plugins/tr ~/.config/opencode/plugins/tm
cd ~/.config/opencode/plugins/tm
npm install --omit=dev
```

Then run `/reload` in OpenCode.

## Verify installation

```bash
cd ~/.config/opencode/plugins/tm
npm test
```

Or test every plugin from the repository root:

```bash
cd ~/opencode-plugins
npm test
```

## Uninstall

```bash
rm -rf ~/.config/opencode/plugins/tm
```

Then reload OpenCode.
