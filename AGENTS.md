# AGENTS.md

OpenCode plugins monorepo. Root has test scripts only; each plugin under `plugins/<id>/` is
self-contained with its own `package.json`, lockfile, tests, and runtime dependencies.

## Commands

- Run all plugin test suites: `npm test`
- Run the `/tr` tests only: `npm test --prefix plugins/tr`
- Run one test file from a plugin folder: `cd plugins/tr && node --test test/dashboard.test.mjs`
- Node.js 20+ is required (`plugins/tr` depends on `shiki@4.8.2`).

## Plugin install / sync

- Install a plugin by copying its folder, e.g. `cp -r plugins/tr ~/.config/opencode/plugins/tm`.
- The local installed copy of `/tr` is `~/.config/opencode/plugins/tm` and is separate from this
  repo. Editing repo files does not update the installed plugin until the changed files are copied
  there, then `/reload` is run in OpenCode.
- Dashboard HTML/JS is served from the plugin process. An already-open browser tab only receives
  state updates over SSE; after changing dashboard HTML/JS, reload the plugin and open a fresh
  dashboard tab.
- Root and plugin `node_modules/` are ignored; do not add shared runtime dependencies at root.

## `/tr` architecture (`plugins/tr/`)

- `tui.tsx`: OpenCode TUI commands `/tr` (aliases `/tm`, `/ar`, `arguments: true`), `/open-vs`,
  and `/open-android`. `/tr` accepts an optional reply number counted from the end (`/tr 2` =
  second-last assistant reply with text) and routes to reply translation (records the current
  session id and title), inline Markdown text translation (`/tr <text>`, tagged `clipboard`), skill
  translation, Markdown file translation (`/tr AGENTS.md`), or shows a usage error for invalid
  arguments; starts the local dashboard lazily and opens the browser only when
  `dashboard.clientCount === 0`. `/open-vs` and `/open-android` are local commands that open the
  current session's project folder in VS Code or Android Studio without adding messages to the
  chat history.
- `lib.js`: Markdown renderer, Shiki highlighting (`github-dark-default`), rainbow brackets and
  variables, variable click highlighting, `buildHtml` single-page output, copy-icon SVG constants,
  `jsonForScript`, prose/inline-code file-reference links, image rendering (Markdown `![alt](url)`,
  sanitized `<picture>`/`<source>`/`<img>` HTML blocks and inline images, `data:image/...` base64
  sources; Freedium `/img/medium/<size>/<id>` paths map to
  `https://miro.medium.com/v2/resize:fit:<size>/<id>` and other root-relative/relative image URLs
  resolve against the frontmatter `freedium_url`/`source_url` URL; local file/skill relative images
  are read from the Markdown directory within `assetRoot` and inlined as data URLs), Mermaid diagram block
  rendering (`mermaidScriptBlock` embeds `node_modules/mermaid/dist/mermaid.min.js` only when a
  page has a `mermaid` fence; dark/strict theme with visible-node rendering, per-diagram
  zoom-out/reset/zoom-in controls, horizontal flowchart `LR`/`RL` directions normalized to `TD`
  while preserving the original source in `<details>`, and source `<details>` fallback), and shared scroll UI
  (`SCROLL_UI_SCRIPT`/`PAGE_STYLE`: top progress bar and bottom-right scroll-to-top button in all
  reader pages).
- `readerThemes.js`: reader theme catalog (`READER_THEMES`), default `obsidian-dark`, normalization,
  and CSS variable/override generator (`readerThemeCss`) for the 10 dark reading themes consumed by
  `buildHtml`/`buildSkillHtml`.
- `fileLinks.js`: project file index (`buildProjectFileIndex`, skipping `.git`/`node_modules`/build
  folders), file-reference resolution (absolute, relative, unique bare names), editor template
  normalization and `{file}`/`{relativePath}`/`{project}`/`{line}`/`{column}` substitution.
- `prompts.js`: saved prompt storage/CRUD under `~/.local/share/opencode/tr-prompts/prompts.json`
  (override `OPENCODE_TR_PROMPTS_ROOT`), Markdown/body validation, and title derivation from the
  first non-empty body line.
- `editorOpen.js`: opens file links via detected Android Studio CLI (`android-studio`/`studio` or
  Toolbox script, args `<projectDir> --line N --column N <file>`) for the default template, or via
  OS URI handler for custom templates; `/api/open-file` exposes this to rendered pages. Also
  provides `chooseExistingDirectory`, `collectSessionDirectoryCandidates`, `findVSCodeCommand`,
  `openFolderInVSCode`, and `openFolderInAndroidStudio` for the `/open-vs` and `/open-android`
  commands.
- `skill.js`: argument parsing, skill discovery/collection, Markdown chunking, protected-code
  masking/restoration, skill archive manifest/version, `buildSkillHtml` multi-page viewer,
  `writeSkillHtmlFile`.
- `file.js`: resolves `.md` paths against OpenCode location/project base directories, archives
  translated Markdown files under `tr-files/`, preview callback support, file history.
- `reply.js`: reply translation cache/history, `source.md` archival, preview callback support,
  additive history `types` (`reply`/`clipboard`) and `sessions` (`{id,title}`) tracking; legacy
  untagged entries count as replies without a session. Dashboard state exposes `originalPreview`
  from `source.md` with fallback to the stored preview.
- `dashboard.js`: embedded dashboard HTML/CSS/JS and local HTTP server on `127.0.0.1` ephemeral port.
  Routes include `/`, `/events` (SSE state), `/api/state`, `/api/settings`, `/api/preview` (confirm/
  cancel), `/api/preview/page`, `/api/preview/markdown`, `/api/active/original`, `/api/open-file`,
  `/api/prompts` (`GET`/`POST` and `PUT`/`DELETE /api/prompts/<id>`),
  `/content/skill/<id>[/original]`, `/content/reply/<hash>[/original]`, and
  `/content/file/<hash>[/original]`. State exposes `sessions` grouped from reply history and a
  separate `clipboard` list; the dashboard has `sessions`, `prompts`, and `clipboard` tabs (clips use
  the reply content route). Session translation rows render in the left sidebar with a back arrow
  returning to the sessions list; clicking a row opens its document in the main pane. The
  **Translation / Original** toggle preserves the relative iframe scroll position across the
  switch. The dashboard
  UI is English LTR (`<html lang="en" dir="ltr">`) with a
  shadcn/ui-inspired vanilla CSS token system (no React/build step, offline assets only); rendered
  translation content stays direction-aware (Arabic RTL, English LTR, code LTR).
- `TRANSLATION_MODEL` in `lib.js` is `providerID: "opencode-go"`, `id: "deepseek-v4.1-flash"`;
  update README requirements if changed.

## Important invariants

- **Never send code to the translation model.** Fenced code blocks, inline code, and code comments
  are masked with `<!--TR_CODE_BLOCK_n-->` / `<!--TR_INLINE_CODE_n-->` placeholders before chunking
  and restored exactly afterward. Placeholder count/order is validated; cache reuse also checks
  `protectedBlocksPreserved`. Reuse these helpers for any new translation path; never translate raw
  code blocks.
- **Preview before model calls.** New reply/skill translations call `confirmPreview` when settings
  `previewBeforeTranslate` is true. Cache hits skip preview. Preview pages are rendered Markdown,
  never raw `<pre>` text, and expose `Copy Markdown` copy support.
- **Direction:** translated pages are RTL Arabic; original and pre-translation previews detect source
  direction (`detectMarkdownDirection`) and render English as LTR. Code blocks stay LTR.
- **Loading preview:** while a `/tr` job is active, the dashboard shows the job's original Markdown
  (or original skill files) in the content pane under the loading strip, then selects the translated
  page on completion. `begin()` stores this original separately and `/api/state`/SSE only exposes
  `active.hasOriginal`; never broadcast original markdown in state.
- **Archives:** skill archives live in `~/.local/share/opencode/tr-skills/`, reply archives in
  `~/.local/share/opencode/tr-replies/`, Markdown file archives in
  `~/.local/share/opencode/tr-files/`, dashboard settings in
  `~/.local/share/opencode/tr-dashboard/settings.json`. Env overrides:
  `OPENCODE_TR_ARCHIVE_ROOT`, `OPENCODE_TR_REPLY_ARCHIVE_ROOT`, `OPENCODE_TR_FILE_ARCHIVE_ROOT`,
  `OPENCODE_TR_DASHBOARD_SETTINGS`. Settings persist server-side because dashboard ports are random;
  do not move them to `localStorage`. Changing archive manifest semantics requires bumping
  `ARCHIVE_VERSION`/`REPLY_ARCHIVE_VERSION` (and `FILE_ARCHIVE_VERSION` in `file.js`).
- **Reply categories & sessions:** reply history entries keep `types` (`reply`/`clipboard`) and
  `sessions` (`{id,title}` snapshots). Legacy entries without `types` are replies without a session
  (shown under `No session`); reopening a cached entry adds the current session without duplicating
  the archive. Session grouping is derived from the existing 50-entry reply history, not a separate
  archive. Inline text has no session and lives under **Clipboard**.
- **Completion notification:** `/tr` passes `translated` (true only for a newly run translation,
  never cache hits/cancellations/failures) and a job `title` to `dashboard.finish()`. The dashboard
  tab uses browser `Notification` and `speechSynthesis` for **Translate is done** when the persisted
  `notifyOnFinish` setting is enabled (default true); no native OS notification tools are required.
  Skip the initial `completed` state on dashboard load so old results don't re-notify. Clicking the
  notification focuses the dashboard window and opens the finished translation (`select` helper).
- **Code file links:** rendered Markdown pages linkify file references (`File.kt:63`,
  `dir/File.kt:63:4`, absolute paths) in prose and inline code only, never fenced code blocks or
  inside existing links. Resolution uses the translation's stored `projectDirectory` (reply/file
  history entries and skill manifest, version bumped for the manifest field); bare/relative names
  resolve only when unique, otherwise stay plain text; old archives without a project directory only
  resolve absolute paths or direct fallback paths. Link targets come from the persisted
  `editorLinkTemplate` setting (default
  `jetbrains://studio/navigate/reference?project={project}&path={relativePath}:{line}:{column}`);
  reject `javascript:`/`data:`/`vbscript:` templates and clear render caches when settings change.
  Rendered pages intercept `.file-link` clicks with `FILE_LINK_SCRIPT` and POST `/api/open-file`;
  for the default template the server runs the detected Android Studio CLI (not the Toolbox URI,
  which fails when a project is not registered in Toolbox), and for custom templates uses the OS
  URI handler with fallback to the anchor href. Linkification is display-only and must never
  modify translation sources or protected code.
- **Saved prompts:** prompts live in `~/.local/share/opencode/tr-prompts/prompts.json` (override
  `OPENCODE_TR_PROMPTS_ROOT`), atomic writes, schema `{version, prompts:[{id,title,body,createdAt,
  updatedAt}]}`. Bodies are required/trimmed; blank titles derive from the first non-empty body
  line. `getState()` includes `prompts` sorted by `updatedAt` desc; CRUD broadcasts SSE state and
  `/content/prompt/<id>` renders Markdown. Keep unsaved editor drafts intact across unrelated SSE
  updates and do not auto-select a translation while the prompt editor is open.
- **Offline output:** generated pages must not load CDN/network assets for the reader UI, scripts,
  styles, or fonts; remote Markdown/HTML content images may load from their referenced image URLs
  (lazy loaded), while local relative images are inlined as base64 data URLs. Skill archives store original
  Markdown under `sources/`; replies and Markdown files store `source.md` so the **Translation / Original**
  toggle works offline. Mermaid diagrams inline the local `mermaid@11.12.0` bundle only on pages with
  a `mermaid` fenced block (never a CDN), and Mermaid source remains protected/untranslated code.
  Older archives without saved sources fall back to the installed skill or
  disable original for replies/files.
- **Settings:** dashboard server settings are in `state.settings`; UI changes are persisted via
  `POST /api/settings` and TUI reads `dashboard.settings` for preview behavior. `settings.readerTheme`
  selects the reader page theme (default `obsidian-dark`; validated by `normalizeReaderTheme`) and
  changing it clears reader caches and reloads open reader iframes.
- When adding another plugin, keep it self-contained under `plugins/<id>/` with its own `test` script
  and README; root `npm test` discovers all `plugins/*/package.json` automatically.

## Git

- Remote is `git@github.com:BrahimOubbad/opencode-plugins.git`; install/README URLs must use
  `opencode-plugins` (not the old `opencode-tr-plugin` name).
- Do not commit, amend, or push without explicit permission from the user. Make and verify changes,
  then stop and wait for the user to say they are ready to commit/push.
- When the user does ask to commit, use a focused conventional commit message.
