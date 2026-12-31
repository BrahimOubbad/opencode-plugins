import { createServer } from "node:http"
import { readFile, readdir, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import {
  BACK_ICON_SVG,
  buildHtml,
  CHECK_ICON_SVG,
  CLIPBOARD_ICON_SVG,
  COPY_ICON_SVG,
  DASHBOARD_WINDOW_TITLE,
  detectMarkdownDirection,
  FILES_ICON_SVG,
  jsonForScript,
  PROMPT_ICON_SVG,
  REPLY_ICON_SVG,
  SEARCH_ICON_SVG,
  SESSIONS_ICON_SVG,
  SETTINGS_ICON_SVG,
  SKILLS_ICON_SVG,
} from "./lib.js"
import {
  atomicWrite,
  buildSkillHtml,
  collectSkillFiles,
  defaultArchiveRoot,
  resolveSkillDirectory,
} from "./skill.js"
import { defaultReplyArchiveRoot } from "./reply.js"
import { defaultFileArchiveRoot } from "./file.js"
import {
  DEFAULT_EDITOR_LINK_TEMPLATE,
  normalizeEditorLinkTemplate,
  normalizeProjectDirectory,
} from "./fileLinks.js"
import { openFileInEditor } from "./editorOpen.js"
import {
  createPrompt,
  defaultPromptsRoot,
  deletePrompt,
  listPrompts,
  updatePrompt,
} from "./prompts.js"
import {
  DEFAULT_READER_THEME,
  normalizeReaderTheme,
  readerThemeOptions,
} from "./readerThemes.js"

const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SOURCE_HASH_PATTERN = /^[a-f0-9]{64}$/
const THEMES = new Set(["dark", "light", "system"])
const TABS = new Set(["all", "sessions", "skills", "files", "replies", "clipboard", "prompts"])
const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
  readerTheme: DEFAULT_READER_THEME,
  defaultTab: "all",
  autoSelectLatest: true,
  previewBeforeTranslate: true,
  focusBrowserOnRun: true,
  notifyOnFinish: true,
  editorLinkTemplate: DEFAULT_EDITOR_LINK_TEMPLATE,
})

function normalizeSettings(value) {
  return {
    theme: THEMES.has(value?.theme) ? value.theme : DEFAULT_SETTINGS.theme,
    readerTheme: normalizeReaderTheme(value?.readerTheme),
    defaultTab: TABS.has(value?.defaultTab) ? value.defaultTab : DEFAULT_SETTINGS.defaultTab,
    autoSelectLatest:
      typeof value?.autoSelectLatest === "boolean"
        ? value.autoSelectLatest
        : DEFAULT_SETTINGS.autoSelectLatest,
    previewBeforeTranslate:
      typeof value?.previewBeforeTranslate === "boolean"
        ? value.previewBeforeTranslate
        : DEFAULT_SETTINGS.previewBeforeTranslate,
    focusBrowserOnRun:
      typeof value?.focusBrowserOnRun === "boolean"
        ? value.focusBrowserOnRun
        : DEFAULT_SETTINGS.focusBrowserOnRun,
    notifyOnFinish:
      typeof value?.notifyOnFinish === "boolean"
        ? value.notifyOnFinish
        : DEFAULT_SETTINGS.notifyOnFinish,
    editorLinkTemplate: normalizeEditorLinkTemplate(value?.editorLinkTemplate),
  }
}

async function readJsonBody(request, limit = 16 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    let data = ""
    request.setEncoding("utf8")
    request.on("data", (chunk) => {
      data += chunk
      if (data.length > limit) {
        rejectBody(new Error("Request body too large"))
        request.destroy()
      }
    })
    request.on("end", () => {
      try {
        resolveBody(data ? JSON.parse(data) : {})
      } catch {
        rejectBody(new Error("Invalid JSON body"))
      }
    })
    request.on("error", rejectBody)
  })
}

const READER_THEME_OPTIONS_HTML = readerThemeOptions()
  .map((theme) => {
    const label = theme.id === DEFAULT_READER_THEME ? `${theme.name} (default)` : theme.name
    return `<option value="${theme.id}">${label}</option>`
  })
  .join("")

const DASHBOARD_HTML = `<!doctype html>
<html lang="en" dir="ltr" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${DASHBOARD_WINDOW_TITLE}</title>
<style>
:root {
  color-scheme: dark;
  --background: #09090b;
  --foreground: #fafafa;
  --card: #111113;
  --card-foreground: #fafafa;
  --popover: #111113;
  --popover-foreground: #fafafa;
  --primary: #fafafa;
  --primary-foreground: #18181b;
  --secondary: #27272a;
  --secondary-foreground: #fafafa;
  --muted: #27272a;
  --muted-foreground: #a1a1aa;
  --accent: #27272a;
  --accent-foreground: #fafafa;
  --destructive: #f87171;
  --destructive-foreground: #fafafa;
  --border: #27272a;
  --input: #27272a;
  --ring: #d4d4d8;
  --radius: 0.5rem;
}
html[data-theme="light"] {
  color-scheme: light;
  --background: #ffffff;
  --foreground: #09090b;
  --card: #ffffff;
  --card-foreground: #09090b;
  --popover: #ffffff;
  --popover-foreground: #09090b;
  --primary: #18181b;
  --primary-foreground: #fafafa;
  --secondary: #f4f4f5;
  --secondary-foreground: #18181b;
  --muted: #f4f4f5;
  --muted-foreground: #71717a;
  --accent: #f4f4f5;
  --accent-foreground: #18181b;
  --destructive: #dc2626;
  --destructive-foreground: #fafafa;
  --border: #e4e4e7;
  --input: #e4e4e7;
  --ring: #18181b;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { margin: 0; height: 100%; background: var(--background); color: var(--foreground); }
body {
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
button, input, textarea, select { font: inherit; }
button:focus-visible, input:focus-visible, textarea:focus-visible, [tabindex]:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
.app { display: grid; grid-template-rows: 56px minmax(0, 1fr); height: 100vh; }
.topbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 20px;
  background: var(--card);
  border-bottom: 1px solid var(--border);
}
.brand { display: flex; align-items: center; gap: 10px; font-weight: 600; font-size: 15px; color: var(--foreground); }
.brand-sub { color: var(--muted-foreground); font-size: 12px; font-weight: 500; white-space: nowrap; }
.brand-mark {
  width: 28px;
  height: 28px;
  border-radius: calc(var(--radius) - 2px);
  display: grid;
  place-items: center;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 12px;
  font-weight: 800;
  direction: ltr;
}
.tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  background: var(--muted);
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 2px);
  padding: 3px;
}
.tab {
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  padding: 5px 11px;
  border-radius: calc(var(--radius) - 2px);
  cursor: pointer;
  font-weight: 500;
  font-size: 12.5px;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}
.tab:hover { color: var(--foreground); }
.tab.active { background: var(--background); color: var(--foreground); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18); }
.top-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 250px;
  background: var(--background);
  border: 1px solid var(--input);
  border-radius: var(--radius);
  padding: 6px 10px;
  color: var(--muted-foreground);
}
.search:focus-within { border-color: var(--ring); box-shadow: 0 0 0 1px var(--ring); }
.search input { width: 100%; border: 0; outline: 0; background: transparent; color: var(--foreground); font: inherit; font-size: 13px; }
.search input::placeholder { color: var(--muted-foreground); }
.search-icon { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }
.search-icon svg { width: 15px; height: 15px; display: block; }
.icon-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--input);
  background: var(--background);
  color: var(--foreground);
  border-radius: var(--radius);
  padding: 6px 11px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.icon-btn:hover { background: var(--accent); }
.icon-btn svg { width: 15px; height: 15px; display: block; }
.workspace { display: grid; grid-template-columns: 280px minmax(0, 1fr); min-height: 0; }
.sidebar {
  min-height: 0;
  overflow: auto;
  background: var(--card);
  border-right: 1px solid var(--border);
  padding: 14px 10px 24px;
}
.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
  margin: 6px 8px 8px;
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.section-title .title-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.side-back {
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  display: grid;
  place-items: center;
  border: 1px solid var(--input);
  background: var(--background);
  color: var(--foreground);
  border-radius: 6px;
  cursor: pointer;
  padding: 0;
}
.side-back:hover { background: var(--accent); }
.side-back[hidden] { display: none; }
.side-back svg { width: 13px; height: 13px; display: block; }
.count {
  background: var(--secondary);
  color: var(--muted-foreground);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 0 7px;
  font-size: 10.5px;
  line-height: 17px;
  letter-spacing: 0;
}
.side-group + .side-group { margin-top: 18px; }
.side-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--foreground);
  text-align: left;
  padding: 7px 9px;
  border-radius: var(--radius);
  cursor: pointer;
  transition: background-color 100ms ease;
}
.side-item:hover { background: var(--accent); }
.side-item.active { background: var(--secondary); border-color: var(--border); }
.side-item.active .side-icon { color: var(--foreground); }
.side-icon {
  width: 26px;
  height: 26px;
  border-radius: calc(var(--radius) - 2px);
  flex: 0 0 26px;
  display: grid;
  place-items: center;
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 13px;
}
.side-icon svg { width: 16px; height: 16px; display: block; }
.side-main { min-width: 0; flex: 1; }
.side-name {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
  font-weight: 500;
  direction: ltr;
  text-align: left;
}
.side-name.reply { direction: auto; }
.side-meta {
  display: block;
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.date-label { margin: 12px 8px 4px; color: var(--muted-foreground); font-size: 11px; font-weight: 500; }
.empty-list { margin: 8px; color: var(--muted-foreground); font-size: 12px; }
.session-rows { display: flex; flex-direction: column; gap: 4px; }
.session-rows[hidden] { display: none; }
.session-row {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  border: 1px solid transparent;
  background: transparent;
  color: var(--foreground);
  border-radius: var(--radius);
  padding: 8px 9px;
  cursor: pointer;
  transition: background-color 100ms ease;
}
.session-row:hover { background: var(--accent); }
.session-row.active { background: var(--secondary); border-color: var(--border); }
.session-row-preview {
  font-size: 12px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  direction: auto;
}
.session-row-meta { font-size: 10.5px; color: var(--muted-foreground); }
.main { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--background); }
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--border);
  background: var(--background);
}
.crumb { color: var(--muted-foreground); font-size: 12.5px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crumb strong { color: var(--foreground); font-weight: 500; }
.crumb-link { border: 0; background: transparent; color: var(--foreground); padding: 0; cursor: pointer; font: inherit; text-decoration: underline; text-underline-offset: 2px; }
.crumb-link:hover { color: var(--muted-foreground); }
.toolbar-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; }
.toolbar .segment { padding: 2px; }
.toolbar .segment button { padding: 4px 10px; font-size: 12px; }
.toolbar .segment button:disabled { opacity: 0.4; cursor: default; }
.nav-controls { display: flex; align-items: center; gap: 6px; }
.nav-position { color: var(--muted-foreground); font-size: 11.5px; min-width: 42px; text-align: center; font-variant-numeric: tabular-nums; }
.nav-controls .btn { padding: 5px 10px; font-size: 12px; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--input);
  background: var(--background);
  color: var(--foreground);
  border-radius: var(--radius);
  padding: 6px 12px;
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 500;
  transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.btn:hover { background: var(--accent); }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn.primary { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground); }
.btn.primary:hover { opacity: 0.9; }
.btn.danger { color: var(--destructive); border-color: rgba(248, 113, 113, 0.45); background: transparent; }
.btn.danger:hover { background: rgba(248, 113, 113, 0.12); }
.preview-panel {
  position: absolute;
  inset: 0;
  z-index: 12;
  display: flex;
  flex-direction: column;
  background: var(--background);
  padding: 20px 24px 22px;
}
.preview-head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.preview-head-copy { min-width: 0; flex: 1; }
.preview-title { color: var(--foreground); font-size: 17px; font-weight: 600; direction: ltr; text-align: left; }
.preview-subtitle { color: var(--muted-foreground); font-size: 12px; margin-top: 2px; }
.preview-badge {
  flex: 0 0 auto;
  border: 1px solid var(--border);
  background: var(--secondary);
  color: var(--secondary-foreground);
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 11px;
  font-weight: 500;
}
.preview-files { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.preview-file {
  border: 1px solid var(--input);
  background: var(--background);
  color: var(--muted-foreground);
  border-radius: calc(var(--radius) - 2px);
  padding: 4px 9px;
  cursor: pointer;
  font-size: 11.5px;
  direction: ltr;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-file:hover { background: var(--accent); color: var(--foreground); }
.preview-file.active { background: var(--secondary); border-color: var(--ring); color: var(--foreground); }
.preview-frame {
  flex: 1;
  width: 100%;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
}
.preview-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.preview-foot .preview-status { flex: 1; min-width: 0; color: var(--muted-foreground); font-size: 11.5px; }
.preview-foot .btn { min-width: 96px; }
.preview-foot .btn.copy-icon-btn {
  min-width: 34px;
  width: 34px;
  height: 34px;
  padding: 0;
  display: inline-grid;
  place-items: center;
}
.copy-icon-btn svg { display: block; }
.loading-strip {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 20px;
  background: var(--card);
  border-bottom: 1px solid var(--border);
}
.spinner {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid var(--muted);
  border-top-color: var(--foreground);
  animation: spin 0.8s linear infinite;
  flex: 0 0 16px;
}
@keyframes spin { to { transform: rotate(360deg); } }
.loading-copy { flex: 1; min-width: 0; }
.loading-copy strong { display: block; font-size: 12.5px; direction: ltr; text-align: left; color: var(--foreground); font-weight: 500; }
.loading-copy span { display: block; color: var(--muted-foreground); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.loading-track { height: 4px; width: 180px; flex: 0 0 180px; background: var(--muted); border-radius: 999px; overflow: hidden; }
.loading-track i { display: block; height: 100%; width: 0; background: var(--foreground); transition: width 160ms ease; }
.loading-track.indeterminate i { width: 38% !important; animation: slide 1.15s ease-in-out infinite; }
@keyframes slide { 0% { transform: translateX(0); } 50% { transform: translateX(160%); } 100% { transform: translateX(0); } }
.content { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--background); }
.empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px;
  text-align: center;
  color: var(--muted-foreground);
}
.empty-state h1 { margin: 0 0 8px; color: var(--foreground); font-size: 24px; font-weight: 600; letter-spacing: -0.01em; }
.empty-state p { margin: 0; max-width: 470px; font-size: 13px; }
.prompt-editor { flex: 1; min-height: 0; overflow: auto; padding: 22px 24px; display: flex; flex-direction: column; gap: 16px; }
.prompt-editor-head h2 { margin: 0; color: var(--foreground); font-size: 19px; font-weight: 600; }
.prompt-field { display: flex; flex-direction: column; gap: 6px; color: var(--muted-foreground); font-size: 12px; font-weight: 500; }
.prompt-body-input {
  width: 100%;
  min-height: 260px;
  flex: 1;
  resize: vertical;
  border: 1px solid var(--input);
  background: var(--background);
  color: var(--foreground);
  border-radius: var(--radius);
  padding: 10px 12px;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.65;
}
.prompt-body-input:focus, .template-input:focus { outline: none; border-color: var(--ring); box-shadow: 0 0 0 1px var(--ring); }
.prompt-editor-foot { display: flex; align-items: center; gap: 8px; }
.prompt-editor-error { flex: 1; color: var(--destructive); font-size: 12px; }
.prompt-actions { display: flex; align-items: center; gap: 6px; }
.prompt-new-btn { width: 100%; margin-bottom: 8px; }
#content-frame { flex: 1; width: 100%; min-height: 0; border: 0; background: var(--background); }
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 22px;
  background: rgba(0, 0, 0, 0.58);
  backdrop-filter: blur(3px);
}
.modal {
  width: min(560px, 100%);
  max-height: min(760px, 90vh);
  overflow: auto;
  background: var(--popover);
  color: var(--popover-foreground);
  border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
  padding: 22px 24px 24px;
}
.modal-head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.modal-head h2 { margin: 0; font-size: 18px; font-weight: 600; color: var(--foreground); }
.modal-head .close { margin-left: auto; }
.modal-sub { margin: 0 0 18px; color: var(--muted-foreground); font-size: 12.5px; }
.setting { padding: 14px 0; border-top: 1px solid var(--border); }
.setting:first-of-type { border-top: 0; padding-top: 4px; }
.setting-title { display: block; color: var(--foreground); font-size: 13px; font-weight: 500; margin-bottom: 7px; }
.setting-help { margin: 5px 0 0; color: var(--muted-foreground); font-size: 11.5px; }
.notify-permission { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; color: var(--muted-foreground); font-size: 11.5px; }
.notify-permission .btn { padding: 4px 10px; font-size: 11.5px; }
.segment { display: inline-flex; gap: 2px; background: var(--muted); border: 1px solid var(--border); border-radius: var(--radius); padding: 3px; }
.segment button {
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  border-radius: calc(var(--radius) - 2px);
  padding: 5px 12px;
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 500;
}
.segment button:hover { color: var(--foreground); }
.segment button.active { background: var(--background); color: var(--foreground); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18); }
.checkbox-row { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.checkbox-row input { margin-top: 4px; accent-color: var(--primary); }
.checkbox-row strong { display: block; font-size: 13px; font-weight: 500; color: var(--foreground); }
.checkbox-row span { display: block; color: var(--muted-foreground); font-size: 11.5px; }
.template-input {
  width: 100%;
  border: 1px solid var(--input);
  background: var(--background);
  color: var(--foreground);
  border-radius: var(--radius);
  padding: 7px 10px;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11.5px;
  direction: ltr;
  text-align: left;
}
.reader-theme-row { display: flex; align-items: center; gap: 10px; }
.reader-theme-select {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--input);
  background: var(--background);
  color: var(--foreground);
  border-radius: var(--radius);
  padding: 7px 10px;
  font: inherit;
  font-size: 12.5px;
}
.reader-theme-select:focus { outline: none; border-color: var(--ring); box-shadow: 0 0 0 1px var(--ring); }
.reader-theme-preview { display: flex; gap: 4px; flex: 0 0 auto; }
.reader-theme-swatch { width: 18px; height: 18px; border-radius: 999px; border: 1px solid var(--border); }
.modal-foot { display: flex; align-items: center; gap: 10px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); color: var(--muted-foreground); font-size: 11.5px; }
.modal-foot .btn { margin-left: auto; }
@media (max-width: 980px) {
  .search { width: 170px; }
  .brand-sub { display: none; }
}
@media (max-width: 820px) {
  .workspace { grid-template-columns: 1fr; grid-template-rows: minmax(0, 34vh) minmax(0, 1fr); }
  .sidebar { border-right: 0; border-bottom: 1px solid var(--border); }
  .topbar { padding: 0 12px; gap: 8px; }
  .tab { padding: 5px 8px; font-size: 12px; }
  .search { width: 130px; }
  .icon-btn .label { display: none; }
}
</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="brand"><span class="brand-mark">/tr</span><span class="brand-sub">Translation Center</span></div>
    <nav class="tabs" aria-label="Filter content">
      <button class="tab active" data-tab="all" type="button">All</button>
      <button class="tab" data-tab="sessions" type="button">Sessions</button>
      <button class="tab" data-tab="replies" type="button">Reply history</button>
      <button class="tab" data-tab="clipboard" type="button">Clipboard</button>
      <button class="tab" data-tab="prompts" type="button">Prompts</button>
      <button class="tab" data-tab="skills" type="button">Skills</button>
      <button class="tab" data-tab="files" type="button">Files</button>
    </nav>
    <div class="top-actions">
      <label class="search"><span class="search-icon">${SEARCH_ICON_SVG}</span><input id="search-input" placeholder="Search translations…"></label>
      <button class="icon-btn" id="settings-open" type="button">${SETTINGS_ICON_SVG}<span class="label">Settings</span></button>
    </div>
  </header>

  <div class="workspace">
    <aside class="sidebar">
      <div class="side-group" id="sessions-group" hidden>
        <div class="section-title">
          <button class="side-back" id="session-back" type="button" title="Back to sessions" aria-label="Back to sessions" hidden>${BACK_ICON_SVG}</button>
          <span class="title-text" id="sessions-heading">Sessions</span>
          <span class="count" id="sessions-count">0</span>
        </div>
        <div id="sessions-list"></div>
        <div class="session-rows" id="session-rows" hidden></div>
      </div>
      <div class="side-group" id="skills-group">
        <div class="section-title"><span>Translated skills</span><span class="count" id="skills-count">0</span></div>
        <div id="skills-list"></div>
      </div>
      <div class="side-group" id="files-group">
        <div class="section-title"><span>Translated files</span><span class="count" id="files-count">0</span></div>
        <div id="files-list"></div>
      </div>
      <div class="side-group" id="replies-group">
        <div class="section-title"><span>Reply history</span><span class="count" id="replies-count">0</span></div>
        <div id="replies-list"></div>
      </div>
      <div class="side-group" id="clipboard-group">
        <div class="section-title"><span>Clipboard</span><span class="count" id="clipboard-count">0</span></div>
        <div id="clipboard-list"></div>
      </div>
      <div class="side-group" id="prompts-group" hidden>
        <div class="section-title"><span>Prompts</span><span class="count" id="prompts-count">0</span></div>
        <button class="btn prompt-new-btn" id="prompt-new" type="button">+ New prompt</button>
        <div id="prompts-list"></div>
      </div>
    </aside>

    <main class="main">
      <div class="toolbar">
        <div class="crumb">Home / <strong id="crumb">Select a translation</strong></div>
        <div class="toolbar-actions">
          <div class="nav-controls" id="nav-controls" hidden>
            <button class="btn" id="nav-prev" type="button" disabled>Prev</button>
            <span class="nav-position" id="nav-position"></span>
            <button class="btn" id="nav-next" type="button" disabled>Next</button>
          </div>
          <div class="segment" id="mode-toggle" hidden>
            <button type="button" data-view-mode="translated" class="active">Translation</button>
            <button type="button" data-view-mode="original">Original</button>
          </div>
          <div class="prompt-actions" id="prompt-actions" hidden>
            <button class="btn" id="prompt-copy" type="button">Copy</button>
            <button class="btn" id="prompt-edit" type="button">Edit</button>
            <button class="btn danger" id="prompt-delete" type="button">Delete</button>
          </div>
          <button class="btn" id="open-full" type="button" disabled>Open full page</button>
        </div>
      </div>

      <div class="loading-strip" id="loading-strip" hidden>
        <div class="spinner" aria-hidden="true"></div>
        <div class="loading-copy">
          <strong id="loading-title">/tr</strong>
          <span id="loading-message"></span>
        </div>
        <div class="loading-track" id="loading-track"><i id="loading-fill"></i></div>
      </div>

      <div class="content">
        <section class="preview-panel" id="preview-panel" hidden aria-label="Preview before translation">
          <div class="preview-head">
            <div class="preview-head-copy">
              <div class="preview-title" id="preview-title" dir="auto"></div>
              <div class="preview-subtitle" id="preview-subtitle"></div>
            </div>
            <span class="preview-badge">Preview before translation</span>
          </div>
          <div class="preview-files" id="preview-files" hidden></div>
          <iframe class="preview-frame" id="preview-frame" title="Preview before translation"></iframe>
          <div class="preview-foot">
            <span class="preview-status" id="preview-status">Review the original text before sending it to the model.</span>
            <button class="btn copy-icon-btn" id="preview-copy" type="button" title="Copy Markdown" aria-label="Copy Markdown">${COPY_ICON_SVG}</button>
            <button class="btn" id="preview-cancel" type="button">Cancel</button>
            <button class="btn primary" id="preview-confirm" type="button">Translate now</button>
          </div>
        </section>
        <div class="empty-state" id="empty-state">
          <h1>/tr Translation Center</h1>
          <p>Select a session from the sidebar to see its translations there, then choose a row to view the document here.</p>
        </div>
        <section class="prompt-editor" id="prompt-editor" hidden aria-label="Prompt editor">
          <div class="prompt-editor-head">
            <h2 id="prompt-editor-title">New prompt</h2>
          </div>
          <label class="prompt-field">
            <span>Title (optional)</span>
            <input class="template-input" id="prompt-title-input" type="text" dir="auto" placeholder="Leave empty to use the first line of the prompt">
          </label>
          <label class="prompt-field">
            <span>Prompt body (Markdown)</span>
            <textarea class="prompt-body-input" id="prompt-body-input" dir="auto" rows="14" spellcheck="false"></textarea>
          </label>
          <div class="prompt-editor-foot">
            <span class="prompt-editor-error" id="prompt-editor-error"></span>
            <button class="btn" id="prompt-cancel" type="button">Cancel</button>
            <button class="btn primary" id="prompt-save" type="button">Save</button>
          </div>
        </section>
        <iframe id="content-frame" title="Translation content" hidden></iframe>
      </div>
    </main>
  </div>
</div>

<div class="modal-backdrop" id="settings-modal" hidden>
  <section class="modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
    <div class="modal-head">
      <h2 id="settings-title">Translation Center Settings</h2>
      <button class="btn close" id="settings-close" type="button">Close</button>
    </div>
    <p class="modal-sub">Settings are saved locally and applied to the dashboard.</p>

    <div class="setting">
      <span class="setting-title">Dashboard theme</span>
      <div class="segment" id="theme-options">
        <button type="button" data-theme-value="dark">Dark</button>
        <button type="button" data-theme-value="light">Light</button>
        <button type="button" data-theme-value="system">System</button>
      </div>
      <p class="setting-help">Dashboard appearance. “System” follows the operating system setting.</p>
    </div>

    <div class="setting">
      <label class="setting-title" for="reader-theme">Reader theme</label>
      <div class="reader-theme-row">
        <select class="reader-theme-select" id="reader-theme">${READER_THEME_OPTIONS_HTML}</select>
        <div class="reader-theme-preview" id="reader-theme-preview" aria-hidden="true"></div>
      </div>
      <p class="setting-help" id="reader-theme-help">Theme used for translated and original Markdown pages. Default: Obsidian Dark.</p>
    </div>

    <div class="setting">
      <span class="setting-title">Default tab</span>
      <div class="segment" id="tab-options">
        <button type="button" data-tab-value="all">All</button>
        <button type="button" data-tab-value="sessions">Sessions</button>
        <button type="button" data-tab-value="replies">Reply history</button>
        <button type="button" data-tab-value="clipboard">Clipboard</button>
        <button type="button" data-tab-value="prompts">Prompts</button>
        <button type="button" data-tab-value="skills">Skills</button>
        <button type="button" data-tab-value="files">Files</button>
      </div>
      <p class="setting-help">The tab shown when opening the dashboard.</p>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="auto-select">
        <span>
          <strong>Auto-select latest translation</strong>
          <span>When a new translation completes, open it directly in the content pane.</span>
        </span>
      </label>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="preview-toggle">
        <span>
          <strong>Preview text before translation</strong>
          <span>Show the original text and ask for confirmation before sending it to the model.</span>
        </span>
      </label>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="focus-browser-toggle">
        <span>
          <strong>Focus browser on /tr</strong>
          <span>When running /tr, open the dashboard or bring the existing browser window to the front.</span>
        </span>
      </label>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="notify-toggle">
        <span>
          <strong>Notify when translation finishes</strong>
          <span>Show a browser notification and speak “Translate is done” when a new translation completes.</span>
        </span>
      </label>
      <div class="notify-permission" id="notify-permission" hidden>
        <span id="notify-permission-status"></span>
        <button class="btn" id="notify-permission-button" type="button">Enable browser notifications</button>
      </div>
    </div>

    <div class="setting">
      <label class="setting-title" for="editor-template">Editor file link template</label>
      <input class="template-input" id="editor-template" type="text" spellcheck="false" autocomplete="off" dir="ltr" placeholder="jetbrains://studio/navigate/reference?project={project}&amp;path={relativePath}:{line}:{column}">
      <p class="setting-help">Placeholders: {file}, {relativePath}, {project}, {line}, {column}. Files open in Android Studio via the editor command by default; custom templates open through the system URI handler.</p>
    </div>

    <div class="modal-foot">
      <span id="settings-status">Changes are saved automatically</span>
      <button class="btn" id="settings-done" type="button">Done</button>
    </div>
  </section>
</div>

<script>
(() => {
  const DEFAULT_SETTINGS = { theme: "dark", readerTheme: ${jsonForScript(DEFAULT_READER_THEME)}, defaultTab: "all", autoSelectLatest: true, previewBeforeTranslate: true, focusBrowserOnRun: true, notifyOnFinish: true, editorLinkTemplate: ${jsonForScript(DEFAULT_EDITOR_LINK_TEMPLATE)} };
  const READER_THEMES = ${jsonForScript(readerThemeOptions())};
  const sessionsGroup = document.getElementById("sessions-group");
  const skillsGroup = document.getElementById("skills-group");
  const filesGroup = document.getElementById("files-group");
  const repliesGroup = document.getElementById("replies-group");
  const clipboardGroup = document.getElementById("clipboard-group");
  const promptsGroup = document.getElementById("prompts-group");
  const sessionsList = document.getElementById("sessions-list");
  const sessionRowsEl = document.getElementById("session-rows");
  const sessionBack = document.getElementById("session-back");
  const sessionsHeading = document.getElementById("sessions-heading");
  const skillsList = document.getElementById("skills-list");
  const filesList = document.getElementById("files-list");
  const repliesList = document.getElementById("replies-list");
  const clipboardList = document.getElementById("clipboard-list");
  const promptsList = document.getElementById("prompts-list");
  const sessionsCount = document.getElementById("sessions-count");
  const skillsCount = document.getElementById("skills-count");
  const filesCount = document.getElementById("files-count");
  const repliesCount = document.getElementById("replies-count");
  const clipboardCount = document.getElementById("clipboard-count");
  const promptsCount = document.getElementById("prompts-count");
  const promptNew = document.getElementById("prompt-new");
  const searchInput = document.getElementById("search-input");
  const tabs = Array.from(document.querySelectorAll(".tab"));
  const crumb = document.getElementById("crumb");
  const openFull = document.getElementById("open-full");
  const modeToggle = document.getElementById("mode-toggle");
  const navControls = document.getElementById("nav-controls");
  const navPrev = document.getElementById("nav-prev");
  const navNext = document.getElementById("nav-next");
  const navPosition = document.getElementById("nav-position");
  const promptActions = document.getElementById("prompt-actions");
  const promptCopy = document.getElementById("prompt-copy");
  const promptEdit = document.getElementById("prompt-edit");
  const promptDelete = document.getElementById("prompt-delete");
  const promptEditorPanel = document.getElementById("prompt-editor");
  const promptEditorTitle = document.getElementById("prompt-editor-title");
  const promptTitleInput = document.getElementById("prompt-title-input");
  const promptBodyInput = document.getElementById("prompt-body-input");
  const promptEditorError = document.getElementById("prompt-editor-error");
  const promptCancel = document.getElementById("prompt-cancel");
  const promptSave = document.getElementById("prompt-save");
  const loadingStrip = document.getElementById("loading-strip");
  const loadingTitle = document.getElementById("loading-title");
  const loadingMessage = document.getElementById("loading-message");
  const loadingTrack = document.getElementById("loading-track");
  const loadingFill = document.getElementById("loading-fill");
  const emptyState = document.getElementById("empty-state");
  const frame = document.getElementById("content-frame");
  const previewPanel = document.getElementById("preview-panel");
  const previewTitle = document.getElementById("preview-title");
  const previewSubtitle = document.getElementById("preview-subtitle");
  const previewFiles = document.getElementById("preview-files");
  const previewFrame = document.getElementById("preview-frame");
  const previewStatus = document.getElementById("preview-status");
  const previewCopy = document.getElementById("preview-copy");
  const previewCopyIcon = ${jsonForScript(COPY_ICON_SVG)};
  const previewCheckIcon = ${jsonForScript(CHECK_ICON_SVG)};
  const sideIcons = {
    sessions: ${jsonForScript(SESSIONS_ICON_SVG)},
    skills: ${jsonForScript(SKILLS_ICON_SVG)},
    files: ${jsonForScript(FILES_ICON_SVG)},
    reply: ${jsonForScript(REPLY_ICON_SVG)},
    clipboard: ${jsonForScript(CLIPBOARD_ICON_SVG)},
    prompt: ${jsonForScript(PROMPT_ICON_SVG)},
  };
  const previewCancel = document.getElementById("preview-cancel");
  const previewConfirm = document.getElementById("preview-confirm");
  const settingsModal = document.getElementById("settings-modal");
  const settingsOpen = document.getElementById("settings-open");
  const settingsClose = document.getElementById("settings-close");
  const settingsDone = document.getElementById("settings-done");
  const settingsStatus = document.getElementById("settings-status");
  const themeOptions = document.getElementById("theme-options");
  const readerThemeSelect = document.getElementById("reader-theme");
  const readerThemePreview = document.getElementById("reader-theme-preview");
  const readerThemeHelp = document.getElementById("reader-theme-help");
  const tabOptions = document.getElementById("tab-options");
  const autoSelect = document.getElementById("auto-select");
  const previewToggle = document.getElementById("preview-toggle");
  const focusBrowserToggle = document.getElementById("focus-browser-toggle");
  const notifyToggle = document.getElementById("notify-toggle");
  const notifyPermission = document.getElementById("notify-permission");
  const notifyPermissionStatus = document.getElementById("notify-permission-status");
  const notifyPermissionButton = document.getElementById("notify-permission-button");
  const editorTemplate = document.getElementById("editor-template");

  const state = { skills: [], files: [], replies: [], clipboard: [], sessions: [], prompts: [], active: null, completed: null, preview: null, settings: { ...DEFAULT_SETTINGS } };
  let settings = { ...DEFAULT_SETTINGS };
  let currentTab = DEFAULT_SETTINGS.defaultTab;
  let searchQuery = "";
  let selected = null;
  let selectedSessionKey = null;
  let selectedPromptId = null;
  let promptEditor = null;
  let promptSaving = false;
  let promptCopyResetTimer = null;
  let viewMode = "translated";
  let lastCompletedKey = null;
  let completedInitialized = false;
  let initialized = false;
  let settingsLoaded = false;
  let previewId = null;
  let previewFileIndex = 0;
  let previewBusy = false;
  let showingActiveOriginal = null;
  let pendingFrameScroll = null;

  const systemDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  const resolvedTheme = (theme) => {
    if (theme === "system") return systemDark && systemDark.matches ? "dark" : "light";
    return theme === "light" ? "light" : "dark";
  };

  const formatDate = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
  };

  const dayKey = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.getFullYear() + "-" + date.getMonth() + "-" + date.getDate();
  };

  const dayLabel = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const now = new Date();
    const key = dayKey(value);
    if (key === dayKey(now)) return "Today";
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (key === dayKey(yesterday)) return "Yesterday";
    return date.toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
  };

  const matchesSearch = (text) => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return true;
    return String(text).toLowerCase().includes(query);
  };

  const itemPreview = (item) => {
    if (!item) return "";
    return item.originalPreview || item.preview || item.sourceHash || "";
  };

  const matchesItem = (item, extra = "") =>
    matchesSearch(
      [item && item.originalPreview, item && item.preview, item && item.sourceHash, extra]
        .filter(Boolean)
        .join(" "),
    );

  const has = (kind, id) => {
    if (kind === "skill") return state.skills.some((skill) => skill.id === id);
    if (kind === "file") return state.files.some((file) => file.sourceHash === id);
    if (kind === "clipboard") return state.clipboard.some((item) => item.sourceHash === id);
    return state.replies.some((reply) => reply.sourceHash === id);
  };

  const hasOriginal = (kind, id) => {
    if (kind === "skill") return state.skills.some((skill) => skill.id === id && skill.hasOriginal);
    if (kind === "file") return state.files.some((file) => file.sourceHash === id && file.hasOriginal);
    if (kind === "clipboard") return state.clipboard.some((item) => item.sourceHash === id && item.hasOriginal);
    return state.replies.some((reply) => reply.sourceHash === id && reply.hasOriginal);
  };

  const LEGACY_SESSION_KEY = "__legacy__";
  const sessionKey = (session) =>
    session && typeof session.id === "string" && session.id ? session.id : LEGACY_SESSION_KEY;
  const sessionTitle = (session) => {
    if (!session) return "No session";
    if (typeof session.title === "string" && session.title.trim()) return session.title.trim();
    if (typeof session.id === "string" && session.id) return session.id.slice(0, 8);
    return "No session";
  };
  const replySessions = (reply) => (Array.isArray(reply && reply.sessions) ? reply.sessions : []);
  const replyInSession = (reply, session) => {
    const key = sessionKey(session);
    const sessions = replySessions(reply);
    if (key === LEGACY_SESSION_KEY) return sessions.length === 0;
    return sessions.some((item) => item && item.id === key);
  };
  const replySessionLabel = (reply) => {
    const sessions = replySessions(reply);
    if (sessions.length === 0) return "No session";
    return sessions
      .map((item) => {
        if (!item) return "";
        if (typeof item.title === "string" && item.title.trim()) return item.title.trim();
        return typeof item.id === "string" ? item.id.slice(0, 8) : "";
      })
      .filter(Boolean)
      .join(", ");
  };

  const visibleSkills = () =>
    state.skills.filter((skill) => matchesSearch(skill.id));
  const visibleFiles = () =>
    state.files.filter((file) =>
      matchesItem(file, [file.name || "", file.path || ""].join(" ")),
    );
  const visibleReplies = () => state.replies.filter((reply) => matchesItem(reply));
  const visibleClipboard = () => state.clipboard.filter((item) => matchesItem(item));
  const visibleSessions = () =>
    state.sessions.filter(
      (session) =>
        matchesSearch(sessionTitle(session)) ||
        state.replies.some((reply) => replyInSession(reply, session) && matchesItem(reply)),
    );
  const visibleSessionReplies = (session) => {
    const all = state.replies.filter((reply) => replyInSession(reply, session));
    if (!searchQuery.trim() || matchesSearch(sessionTitle(session))) return all;
    return all.filter((reply) => matchesItem(reply));
  };

  const notifySupported =
    typeof window !== "undefined" &&
    "Notification" in window &&
    typeof window.Notification === "function";
  let audioContext = null;

  const getAudioContext = () => {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return null;
    if (!audioContext) {
      try {
        audioContext = new AudioContextCtor();
      } catch {
        audioContext = null;
      }
    }
    return audioContext;
  };

  const unlockAudio = () => {
    const context = getAudioContext();
    if (context && context.state === "suspended") {
      try {
        context.resume().catch(() => {});
      } catch {}
    }
  };

  const refreshNotifyPermission = () => {
    if (!notifyPermission || !notifyPermissionStatus || !notifyPermissionButton) return;
    if (!notifySupported) {
      notifyPermission.hidden = false;
      notifyPermissionStatus.textContent = "This browser does not support desktop notifications; voice will still be used.";
      notifyPermissionButton.hidden = true;
      return;
    }
    const permission = Notification.permission;
    notifyPermission.hidden = false;
    if (permission === "granted") {
      notifyPermissionStatus.textContent = "Browser notifications are enabled.";
      notifyPermissionButton.hidden = true;
    } else if (permission === "denied") {
      notifyPermissionStatus.textContent = "Browser notifications are blocked in browser settings.";
      notifyPermissionButton.hidden = true;
    } else {
      notifyPermissionStatus.textContent = "Notification permission has not been granted yet.";
      notifyPermissionButton.hidden = false;
      notifyPermissionButton.disabled = false;
    }
  };

  const requestNotifyPermission = () => {
    if (!notifySupported || Notification.permission !== "default") {
      refreshNotifyPermission();
      return Promise.resolve(notifySupported ? Notification.permission : "unsupported");
    }
    try {
      return Promise.resolve(Notification.requestPermission()).then(
        () => {
          refreshNotifyPermission();
          return Notification.permission;
        },
        () => {
          refreshNotifyPermission();
          return Notification.permission;
        },
      );
    } catch {
      refreshNotifyPermission();
      return Promise.resolve(Notification.permission);
    }
  };

  const playFallbackChime = () => {
    const context = getAudioContext();
    if (!context) return;
    try {
      if (context.state === "suspended") context.resume().catch(() => {});
      const now = context.currentTime;
      [0, 0.2].forEach((offset, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = index === 0 ? 880 : 1320;
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.2, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.18);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now + offset);
        oscillator.stop(now + offset + 0.2);
      });
    } catch {}
  };

  const speakTranslateDone = () => {
    const phrase = "Translate is done";
    if (
      typeof window.speechSynthesis !== "undefined" &&
      typeof window.SpeechSynthesisUtterance === "function"
    ) {
      try {
        window.speechSynthesis.cancel();
        const utterance = new window.SpeechSynthesisUtterance(phrase);
        utterance.lang = "en-US";
        utterance.rate = 1;
        utterance.pitch = 1;
        const voices =
          typeof window.speechSynthesis.getVoices === "function"
            ? window.speechSynthesis.getVoices()
            : [];
        const englishVoice = voices.find((voice) => /^en([-_]|$)/i.test(voice.lang || ""));
        if (englishVoice) utterance.voice = englishVoice;
        window.speechSynthesis.speak(utterance);
        return;
      } catch {
        // Fall back to a short chime below.
      }
    }
    playFallbackChime();
  };

  const openCompletedTranslation = (completed) => {
    if (!completed || !completed.id) return;
    let kind = completed.kind || "reply";
    const id = completed.id;
    if (!has(kind, id) && kind === "reply" && has("clipboard", id)) {
      kind = "clipboard";
    }
    if (!has(kind, id)) return;
    select(kind, id, null, { viewMode: "translated" });
  };

  const notifyTranslationDone = (completed) => {
    if (!completed || settings.notifyOnFinish === false) return;
    const title = typeof completed.title === "string" && completed.title ? completed.title : "/tr";
    if (notifySupported && Notification.permission === "granted") {
      try {
        const notification = new Notification("Translate is done", {
          body: title,
          tag: "tr-translate-done",
        });
        notification.onclick = () => {
          try {
            window.focus();
          } catch {}
          openCompletedTranslation(completed);
          try {
            notification.close();
          } catch {}
        };
      } catch {}
    }
    speakTranslateDone();
  };

  let appliedReaderTheme = null;
  const reloadOpenReaderFrames = () => {
    if (!frame.hidden && frame.dataset.src && frame.dataset.src !== "about:blank") {
      const source = frame.dataset.src;
      const position = captureFrameScroll();
      frame.dataset.src = "";
      if (position) beginFrameScrollRestore(position);
      frame.src = source;
    }
    if (!previewPanel.hidden && previewFrame.dataset.src && previewFrame.dataset.src !== "about:blank") {
      const pageUrl = previewFrame.dataset.src;
      previewFrame.dataset.src = "";
      previewFrame.src = pageUrl;
    }
  };

  const updateReaderThemePreview = () => {
    if (!readerThemeSelect || !readerThemePreview) return;
    const selected = READER_THEMES.find((theme) => theme.id === settings.readerTheme) || READER_THEMES[0];
    readerThemeSelect.value = selected.id;
    readerThemePreview.replaceChildren();
    for (const color of selected.swatches || []) {
      const swatch = document.createElement("span");
      swatch.className = "reader-theme-swatch";
      swatch.style.background = color;
      swatch.title = color;
      readerThemePreview.append(swatch);
    }
    if (readerThemeHelp) {
      readerThemeHelp.textContent =
        (selected.description || "Theme used for translated and original Markdown pages.") +
        (selected.id === DEFAULT_SETTINGS.readerTheme ? " (Default)" : "");
    }
  };

  const applySettings = (next, { reloadReader = true } = {}) => {
    settings = { ...DEFAULT_SETTINGS, ...(next || {}) };
    document.documentElement.dataset.theme = resolvedTheme(settings.theme);
    for (const button of themeOptions.querySelectorAll("[data-theme-value]")) {
      const active = button.dataset.themeValue === settings.theme;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }
    if (readerThemeSelect && document.activeElement !== readerThemeSelect) {
      readerThemeSelect.value = settings.readerTheme;
    }
    updateReaderThemePreview();
    if (reloadReader) {
      if (appliedReaderTheme && appliedReaderTheme !== settings.readerTheme) {
        reloadOpenReaderFrames();
      }
      appliedReaderTheme = settings.readerTheme;
    }
    for (const button of tabOptions.querySelectorAll("[data-tab-value]")) {
      const active = button.dataset.tabValue === settings.defaultTab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }
    autoSelect.checked = settings.autoSelectLatest !== false;
    previewToggle.checked = settings.previewBeforeTranslate !== false;
    focusBrowserToggle.checked = settings.focusBrowserOnRun !== false;
    notifyToggle.checked = settings.notifyOnFinish !== false;
    if (document.activeElement !== editorTemplate) {
      editorTemplate.value = settings.editorLinkTemplate || DEFAULT_SETTINGS.editorLinkTemplate;
    }
    refreshNotifyPermission();
  };

  const renderTabs = () => {
    for (const tab of tabs) tab.classList.toggle("active", tab.dataset.tab === currentTab);
  };

  const makeSideItem = (icon, name, meta, active, onClick, reply) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "side-item" + (active ? " active" : "");
    const iconEl = document.createElement("span");
    iconEl.className = "side-icon";
    iconEl.innerHTML = icon;
    const main = document.createElement("span");
    main.className = "side-main";
    const nameEl = document.createElement("span");
    nameEl.className = "side-name" + (reply ? " reply" : "");
    if (reply) nameEl.dir = "auto";
    else nameEl.dir = "ltr";
    nameEl.textContent = name;
    const metaEl = document.createElement("span");
    metaEl.className = "side-meta";
    metaEl.textContent = meta;
    main.append(nameEl, metaEl);
    button.append(iconEl, main);
    button.addEventListener("click", onClick);
    return button;
  };

  const renderDatedList = ({
    container,
    countEl,
    allItems,
    visibleItems,
    emptyWhenNone,
    icon,
    kind,
    metaFor,
  }) => {
    countEl.textContent = String(visibleItems.length);
    container.replaceChildren();
    if (visibleItems.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = allItems.length === 0 ? emptyWhenNone : "No matching results";
      container.append(empty);
      return;
    }
    let lastDay = null;
    for (const item of visibleItems) {
      const stamp = item.lastOpenedAt || item.translatedAt;
      const key = dayKey(stamp);
      if (key !== lastDay) {
        lastDay = key;
        const label = document.createElement("div");
        label.className = "date-label";
        label.textContent = dayLabel(stamp);
        container.append(label);
      }
      const active = Boolean(selected && selected.kind === kind && selected.id === item.sourceHash);
      const title = itemPreview(item) || item.sourceHash.slice(0, 12);
      container.append(
        makeSideItem(icon, title, metaFor(item), active, () => select(kind, item.sourceHash), true),
      );
    }
  };

  const renderLists = () => {
    renderTabs();
    const showSessions = currentTab === "sessions";
    const showSkills = currentTab === "all" || currentTab === "skills";
    const showFiles = currentTab === "all" || currentTab === "files";
    const showReplies = currentTab === "all" || currentTab === "replies";
    const showClipboard = currentTab === "all" || currentTab === "clipboard";
    const showPrompts = currentTab === "prompts";
    sessionsGroup.hidden = !showSessions;
    skillsGroup.hidden = !showSkills;
    filesGroup.hidden = !showFiles;
    repliesGroup.hidden = !showReplies;
    clipboardGroup.hidden = !showClipboard;
    promptsGroup.hidden = !showPrompts;

    const filteredSessions = visibleSessions();
    const activeSession =
      selectedSessionKey && !selectedPromptId && !promptEditor
        ? state.sessions.find((session) => sessionKey(session) === selectedSessionKey)
        : null;
    if (activeSession) {
      const allReplies = state.replies.filter((reply) => replyInSession(reply, activeSession));
      const visibleReplies = visibleSessionReplies(activeSession);
      sessionsHeading.textContent = sessionTitle(activeSession);
      sessionsCount.textContent = String(visibleReplies.length);
      sessionBack.hidden = false;
      sessionsList.hidden = true;
      sessionRowsEl.hidden = false;
      sessionRowsEl.replaceChildren();
      if (visibleReplies.length === 0) {
        const empty = document.createElement("p");
        empty.className = "empty-list";
        empty.textContent =
          allReplies.length === 0 ? "No translated replies in this session" : "No matching results";
        sessionRowsEl.append(empty);
      } else {
        for (const reply of visibleReplies) {
          const row = document.createElement("button");
          row.type = "button";
          row.className =
            "session-row" +
            (selected && selected.kind === "reply" && selected.id === reply.sourceHash
              ? " active"
              : "");
          const preview = document.createElement("span");
          preview.className = "session-row-preview";
          preview.dir = "auto";
          preview.textContent = itemPreview(reply) || reply.sourceHash.slice(0, 12);
          const meta = document.createElement("span");
          meta.className = "session-row-meta";
          meta.textContent = formatDate(reply.lastOpenedAt || reply.translatedAt);
          row.append(preview, meta);
          row.addEventListener("click", () =>
            select("reply", reply.sourceHash, sessionKey(activeSession)),
          );
          sessionRowsEl.append(row);
        }
      }
    } else {
      sessionsHeading.textContent = "Sessions";
      sessionsCount.textContent = String(filteredSessions.length);
      sessionBack.hidden = true;
      sessionRowsEl.hidden = true;
      sessionRowsEl.replaceChildren();
      sessionsList.hidden = false;
      sessionsList.replaceChildren();
      if (filteredSessions.length === 0) {
        const empty = document.createElement("p");
        empty.className = "empty-list";
        empty.textContent =
          state.sessions.length === 0 ? "No translated sessions yet" : "No matching results";
        sessionsList.append(empty);
      } else {
        for (const session of filteredSessions) {
          const key = sessionKey(session);
          const replyCount = Number(session.count || 0);
          const meta =
            String(replyCount) +
            (replyCount === 1 ? " reply" : " replies") +
            (session.lastActivity ? " · " + formatDate(session.lastActivity) : "");
          sessionsList.append(
            makeSideItem(sideIcons.sessions, sessionTitle(session), meta, false, () => openSession(key), true),
          );
        }
      }
    }

    const filteredSkills = visibleSkills();
    skillsCount.textContent = String(filteredSkills.length);
    skillsList.replaceChildren();
    if (filteredSkills.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = state.skills.length === 0 ? "No translated skills yet" : "No matching results";
      skillsList.append(empty);
    } else {
      for (const skill of filteredSkills) {
        const active = Boolean(selected && selected.kind === "skill" && selected.id === skill.id);
        const fileCount = Number(skill.fileCount || 0);
        const meta =
          fileCount +
          (fileCount === 1 ? " file" : " files") +
          (skill.updatedAt ? " · " + formatDate(skill.updatedAt) : "");
        skillsList.append(makeSideItem(sideIcons.skills, "@" + skill.id, meta, active, () => select("skill", skill.id), false));
      }
    }

    const filteredFiles = visibleFiles();
    filesCount.textContent = String(filteredFiles.length);
    filesList.replaceChildren();
    if (filteredFiles.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = state.files.length === 0 ? "No translated files yet" : "No matching results";
      filesList.append(empty);
    } else {
      for (const file of filteredFiles) {
        const active = Boolean(selected && selected.kind === "file" && selected.id === file.sourceHash);
        const meta = (file.path || "") + (file.lastOpenedAt || file.translatedAt ? " · " + formatDate(file.lastOpenedAt || file.translatedAt) : "");
        filesList.append(makeSideItem(sideIcons.files, file.name || file.sourceHash.slice(0, 12), meta, active, () => select("file", file.sourceHash), false));
      }
    }

    const filteredReplies = visibleReplies();
    renderDatedList({
      container: repliesList,
      countEl: repliesCount,
      allItems: state.replies,
      visibleItems: filteredReplies,
      emptyWhenNone: "No translated replies yet",
      icon: sideIcons.reply,
      kind: "reply",
      metaFor: (reply) => {
        const date = formatDate(reply.lastOpenedAt || reply.translatedAt);
        const sessionLabel = replySessionLabel(reply);
        return (date ? date + " · " : "") + sessionLabel;
      },
    });

    const filteredClipboard = visibleClipboard();
    renderDatedList({
      container: clipboardList,
      countEl: clipboardCount,
      allItems: state.clipboard,
      visibleItems: filteredClipboard,
      emptyWhenNone: "No translated text yet",
      icon: sideIcons.clipboard,
      kind: "clipboard",
      metaFor: (item) => formatDate(item.lastOpenedAt || item.translatedAt),
    });

    const visiblePrompts = state.prompts.filter((prompt) =>
      matchesSearch((prompt.title || "") + " " + (prompt.body || "")),
    );
    promptsCount.textContent = String(visiblePrompts.length);
    promptsList.replaceChildren();
    if (visiblePrompts.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent =
        state.prompts.length === 0 ? "No saved prompts yet" : "No matching results";
      promptsList.append(empty);
    } else {
      for (const prompt of visiblePrompts) {
        const active = Boolean(
          selectedPromptId === prompt.id ||
            (promptEditor &&
              promptEditor.mode === "edit" &&
              promptEditor.id === prompt.id),
        );
        promptsList.append(
          makeSideItem(
            sideIcons.prompt,
            prompt.title || "Prompt",
            formatDate(prompt.updatedAt),
            active,
            () => selectPrompt(prompt.id),
            true,
          ),
        );
      }
    }
    updateNavControls();
  };

  const clearFrameScrollRestore = () => {
    const pending = pendingFrameScroll;
    if (!pending) return;
    pending.cancelled = true;
    pendingFrameScroll = null;
    for (const timer of pending.timers) clearTimeout(timer);
    pending.timers.length = 0;
    if (pending.cleanup) {
      try {
        pending.cleanup();
      } catch {}
      pending.cleanup = null;
    }
  };

  const captureFrameScroll = () => {
    try {
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc) return null;
      const scrolling = doc.scrollingElement || doc.documentElement || doc.body;
      if (!scrolling) return null;
      const scrollTop =
        typeof win.scrollY === "number" ? win.scrollY : scrolling.scrollTop || 0;
      const viewportHeight =
        win.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 0;
      const scrollHeight = Math.max(
        scrolling.scrollHeight || 0,
        (doc.documentElement && doc.documentElement.scrollHeight) || 0,
        (doc.body && doc.body.scrollHeight) || 0,
      );
      const maxScroll = Math.max(0, scrollHeight - viewportHeight);
      return {
        ratio: maxScroll > 0 ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 0,
      };
    } catch {
      return null;
    }
  };

  const applyFrameScrollRestore = (position) => {
    try {
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc) return false;
      const scrolling = doc.scrollingElement || doc.documentElement || doc.body;
      if (!scrolling) return false;
      const viewportHeight =
        win.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 0;
      const scrollHeight = Math.max(
        scrolling.scrollHeight || 0,
        (doc.documentElement && doc.documentElement.scrollHeight) || 0,
        (doc.body && doc.body.scrollHeight) || 0,
      );
      const maxScroll = Math.max(0, scrollHeight - viewportHeight);
      if (maxScroll <= 0) return false;
      win.scrollTo(0, position.ratio * maxScroll);
      return true;
    } catch {
      return false;
    }
  };

  const finishFrameScrollRestore = (pending) => {
    if (pending.cleanup) {
      try {
        pending.cleanup();
      } catch {}
      pending.cleanup = null;
    }
    if (pendingFrameScroll === pending) pendingFrameScroll = null;
  };

  const restorePendingFrameScroll = () => {
    const pending = pendingFrameScroll;
    if (!pending || pending.cancelled) return;
    const apply = () => {
      if (pending.cancelled || pendingFrameScroll !== pending) return;
      applyFrameScrollRestore(pending.position);
    };
    apply();
    try {
      const win = frame.contentWindow;
      if (win && !pending.cleanup) {
        const cancel = () => clearFrameScrollRestore();
        const events = ["pointerdown", "wheel", "touchstart", "keydown"];
        for (const name of events) {
          win.addEventListener(name, cancel, { once: true, passive: true });
        }
        pending.cleanup = () => {
          for (const name of events) win.removeEventListener(name, cancel);
        };
      }
    } catch {}
    const delays = [60, 200, 500, 1000];
    let remaining = delays.length;
    for (const delay of delays) {
      const timer = setTimeout(() => {
        if (pending.cancelled || pendingFrameScroll !== pending) return;
        apply();
        remaining -= 1;
        if (remaining === 0) finishFrameScrollRestore(pending);
      }, delay);
      pending.timers.push(timer);
    }
  };

  const beginFrameScrollRestore = (position) => {
    clearFrameScrollRestore();
    if (!position) return;
    pendingFrameScroll = {
      position,
      cancelled: false,
      timers: [],
      cleanup: null,
    };
  };

  const setFrameSource = (source, options = {}) => {
    if (frame.dataset.src === source) {
      if (!options.preserveScroll) clearFrameScrollRestore();
      return;
    }
    if (options.preserveScroll) {
      beginFrameScrollRestore(captureFrameScroll());
    } else {
      clearFrameScrollRestore();
    }
    frame.dataset.src = source;
    frame.src = source;
  };

  const updateFrameSource = (options = {}) => {
    if (!selected) return;
    const contentKind = selected.kind === "clipboard" ? "reply" : selected.kind;
    const base = "/content/" + contentKind + "/" + encodeURIComponent(selected.id);
    setFrameSource(viewMode === "original" ? base + "/original" : base, options);
  };

  const renderCrumb = () => {
    crumb.replaceChildren();
    if (selected) {
      const { kind, id } = selected;
      const session = selectedSessionKey
        ? state.sessions.find((item) => sessionKey(item) === selectedSessionKey)
        : null;
      if (session) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "crumb-link";
        link.textContent = sessionTitle(session);
        link.addEventListener("click", () => openSession(selectedSessionKey));
        crumb.append(link, document.createTextNode(" / "));
      }
      if (kind === "skill") {
        crumb.append(document.createTextNode("@" + id));
      } else if (kind === "file") {
        const file = state.files.find((item) => item.sourceHash === id);
        crumb.append(
          document.createTextNode(
            "File · " + (file && (file.path || file.name) ? file.path || file.name : id.slice(0, 12)),
          ),
        );
      } else if (kind === "clipboard") {
        const item = state.clipboard.find((entry) => entry.sourceHash === id);
        const preview = itemPreview(item);
        crumb.append(
          document.createTextNode(
            "Clipboard · " + (preview ? preview.slice(0, 58) : id.slice(0, 12)),
          ),
        );
      } else {
        const reply =
          state.replies.find((item) => item.sourceHash === id) ||
          state.clipboard.find((item) => item.sourceHash === id);
        const preview = itemPreview(reply);
        const prefix = session ? "" : "Reply history · ";
        crumb.append(
          document.createTextNode(
            prefix + (preview ? preview.slice(0, 58) : id.slice(0, 12)),
          ),
        );
      }
      return;
    }
    if (promptEditor) {
      crumb.textContent =
        "Prompts / " + (promptEditor.mode === "edit" ? "Edit prompt" : "New prompt");
      return;
    }
    if (selectedPromptId) {
      const prompt = promptById(selectedPromptId);
      crumb.textContent = "Prompts / " + (prompt ? prompt.title : selectedPromptId);
      return;
    }
    if (selectedSessionKey) {
      const session = state.sessions.find((item) => sessionKey(item) === selectedSessionKey);
      crumb.textContent = "Sessions / " + (session ? sessionTitle(session) : selectedSessionKey);
      return;
    }
    crumb.textContent = "Select a translation";
  };

  const navigationItems = () => {
    if (selectedSessionKey) {
      const session = state.sessions.find((item) => sessionKey(item) === selectedSessionKey);
      if (!session) return [];
      return visibleSessionReplies(session).map((reply) => ({
        kind: "reply",
        id: reply.sourceHash,
      }));
    }
    if (!selected) return [];
    if (selected.kind === "file") {
      return visibleFiles().map((file) => ({ kind: "file", id: file.sourceHash }));
    }
    if (selected.kind === "skill") {
      return visibleSkills().map((skill) => ({ kind: "skill", id: skill.id }));
    }
    if (selected.kind === "clipboard") {
      return visibleClipboard().map((item) => ({ kind: "clipboard", id: item.sourceHash }));
    }
    return visibleReplies().map((reply) => ({ kind: "reply", id: reply.sourceHash }));
  };

  const navigationState = () => {
    const items = navigationItems();
    if (!selected) return { items, index: -1 };
    const index = items.findIndex(
      (item) => item.kind === selected.kind && item.id === selected.id,
    );
    return { items, index };
  };

  const updateNavControls = () => {
    if (!navControls) return;
    if (
      !selected ||
      showingActiveOriginal ||
      selectedPromptId ||
      promptEditor
    ) {
      navControls.hidden = true;
      return;
    }
    const { items, index } = navigationState();
    if (index < 0) {
      navControls.hidden = true;
      return;
    }
    navControls.hidden = false;
    navPrev.disabled = index <= 0;
    navNext.disabled = index >= items.length - 1;
    navPosition.textContent = index + 1 + " / " + items.length;
  };

  const navigateSelected = (delta) => {
    const { items, index } = navigationState();
    if (index < 0) return;
    const target = items[index + delta];
    if (!target) return;
    const mode = viewMode;
    select(target.kind, target.id, selectedSessionKey, { viewMode: mode });
  };

  const updateModeToggle = () => {
    if (!selected || showingActiveOriginal) {
      modeToggle.hidden = true;
      return;
    }
    const originalAvailable = hasOriginal(selected.kind, selected.id);
    if (viewMode === "original" && !originalAvailable) {
      viewMode = "translated";
      updateFrameSource();
    }
    modeToggle.hidden = false;
    for (const button of modeToggle.querySelectorAll("[data-view-mode]")) {
      const isOriginal = button.dataset.viewMode === "original";
      button.classList.toggle("active", button.dataset.viewMode === viewMode);
      button.disabled = isOriginal && !originalAvailable;
      button.title = isOriginal && !originalAvailable ? "Original source is not saved for this translation" : "";
    }
  };

  const select = (kind, id, fromSessionKey = null, options = {}) => {
    if (!has(kind, id)) return;
    const changed = !selected || selected.kind !== kind || selected.id !== id;
    selected = { kind, id };
    selectedSessionKey = fromSessionKey || null;
    selectedPromptId = null;
    promptEditor = null;
    promptEditorPanel.hidden = true;
    promptActions.hidden = true;
    if (changed) {
      if (options.viewMode === "original" || options.viewMode === "translated") {
        viewMode =
          options.viewMode === "original" && !hasOriginal(kind, id)
            ? "translated"
            : options.viewMode;
      } else {
        viewMode = hasOriginal(kind, id) ? "original" : "translated";
      }
    }
    showingActiveOriginal = null;
    updateFrameSource();
    frame.hidden = false;
    emptyState.hidden = true;
    openFull.disabled = false;
    renderCrumb();
    window.history.replaceState(null, "", "#" + kind + "=" + encodeURIComponent(id));
    renderLists();
    updateModeToggle();
    renderPromptView();
  };

  const clearSelection = () => {
    selected = null;
    selectedSessionKey = null;
    selectedPromptId = null;
    promptEditor = null;
    viewMode = "translated";
    showingActiveOriginal = null;
    promptEditorPanel.hidden = true;
    promptActions.hidden = true;
    frame.hidden = true;
    setFrameSource("about:blank");
    emptyState.hidden = false;
    openFull.disabled = true;
    modeToggle.hidden = true;
    navControls.hidden = true;
    renderCrumb();
    renderLists();
    renderPromptView();
  };

  const closeSession = () => {
    clearSelection();
    window.history.replaceState(null, "", window.location.pathname);
  };

  const openSession = (key) => {
    if (!state.sessions.some((session) => sessionKey(session) === key)) return;
    selected = null;
    selectedPromptId = null;
    promptEditor = null;
    selectedSessionKey = key;
    currentTab = "sessions";
    viewMode = "translated";
    showingActiveOriginal = null;
    promptEditorPanel.hidden = true;
    promptActions.hidden = true;
    frame.hidden = true;
    setFrameSource("about:blank");
    emptyState.hidden = false;
    openFull.disabled = true;
    modeToggle.hidden = true;
    navControls.hidden = true;
    window.history.replaceState(null, "", "#session=" + encodeURIComponent(key));
    renderCrumb();
    renderLists();
    renderPromptView();
  };

  const promptById = (id) => state.prompts.find((prompt) => prompt.id === id);

  const renderPromptView = () => {
    if (showingActiveOriginal) {
      promptEditorPanel.hidden = true;
      promptActions.hidden = true;
      return;
    }
    if (promptEditor) {
      promptEditorPanel.hidden = false;
      promptActions.hidden = true;
      frame.hidden = true;
      emptyState.hidden = true;
      openFull.disabled = true;
      modeToggle.hidden = true;
      promptEditorTitle.textContent =
        promptEditor.mode === "edit" ? "Edit prompt" : "New prompt";
      promptSave.disabled = promptSaving;
      promptCancel.disabled = promptSaving;
      promptEditorError.textContent = promptEditor.error || "";
      return;
    }
    promptEditorPanel.hidden = true;
    if (!selectedPromptId) {
      promptActions.hidden = true;
      return;
    }
    const prompt = promptById(selectedPromptId);
    if (!prompt) {
      promptActions.hidden = true;
      return;
    }
    promptActions.hidden = false;
    emptyState.hidden = true;
    frame.hidden = false;
    openFull.disabled = false;
    modeToggle.hidden = true;
    const url =
      "/content/prompt/" +
      encodeURIComponent(prompt.id) +
      "?v=" +
      encodeURIComponent(prompt.updatedAt || "");
    setFrameSource(url);
  };

  const selectPrompt = (id) => {
    if (!promptById(id)) return;
    selected = null;
    selectedSessionKey = null;
    selectedPromptId = id;
    promptEditor = null;
    promptSaving = false;
    viewMode = "translated";
    showingActiveOriginal = null;
    window.history.replaceState(null, "", "#prompt=" + encodeURIComponent(id));
    renderCrumb();
    renderLists();
    updateModeToggle();
    renderPromptView();
  };

  const openNewPrompt = () => {
    selected = null;
    selectedSessionKey = null;
    selectedPromptId = null;
    promptEditor = { mode: "new", id: null, title: "", body: "", error: "" };
    promptSaving = false;
    showingActiveOriginal = null;
    promptTitleInput.value = "";
    promptBodyInput.value = "";
    promptEditorError.textContent = "";
    window.history.replaceState(null, "", "#prompt=new");
    renderCrumb();
    renderLists();
    updateModeToggle();
    renderPromptView();
    promptTitleInput.focus();
  };

  const openEditPrompt = () => {
    if (!selectedPromptId) return;
    const prompt = promptById(selectedPromptId);
    if (!prompt) return;
    promptEditor = {
      mode: "edit",
      id: prompt.id,
      title: prompt.title || "",
      body: prompt.body || "",
      error: "",
    };
    promptSaving = false;
    promptTitleInput.value = promptEditor.title;
    promptBodyInput.value = promptEditor.body;
    promptEditorError.textContent = "";
    renderCrumb();
    renderLists();
    renderPromptView();
    promptBodyInput.focus();
  };

  const cancelPromptEditor = () => {
    if (promptSaving || !promptEditor) return;
    const editingId = promptEditor.mode === "edit" ? promptEditor.id : null;
    promptEditor = null;
    promptEditorError.textContent = "";
    if (editingId && promptById(editingId)) {
      selectPrompt(editingId);
      return;
    }
    clearSelection();
    window.history.replaceState(null, "", window.location.pathname);
  };

  const savePromptEditor = async () => {
    if (!promptEditor || promptSaving) return;
    const title = promptTitleInput.value.trim();
    const body = promptBodyInput.value;
    if (!body.trim()) {
      promptEditor.error = "Prompt body is required";
      renderPromptView();
      promptBodyInput.focus();
      return;
    }
    promptSaving = true;
    promptEditor.error = "";
    renderPromptView();
    try {
      const editing = promptEditor.mode === "edit" && promptEditor.id;
      const url = editing
        ? "/api/prompts/" + encodeURIComponent(promptEditor.id)
        : "/api/prompts";
      const response = await fetch(url, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Failed to save prompt");
      if (Array.isArray(result.prompts)) state.prompts = result.prompts;
      const savedId =
        result.prompt && result.prompt.id
          ? result.prompt.id
          : editing
            ? promptEditor.id
            : null;
      promptSaving = false;
      promptEditor = null;
      if (savedId && promptById(savedId)) {
        selectPrompt(savedId);
      } else {
        renderLists();
        renderPromptView();
      }
    } catch (error) {
      promptSaving = false;
      if (promptEditor) {
        promptEditor.error = error instanceof Error ? error.message : String(error);
        renderPromptView();
      }
    }
  };

  const deleteSelectedPrompt = async () => {
    if (!selectedPromptId || promptSaving) return;
    if (!window.confirm("Delete this prompt?")) return;
    promptSaving = true;
    try {
      const response = await fetch(
        "/api/prompts/" + encodeURIComponent(selectedPromptId),
        { method: "DELETE" },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Failed to delete prompt");
      if (Array.isArray(result.prompts)) state.prompts = result.prompts;
      promptSaving = false;
      clearSelection();
    } catch (error) {
      promptSaving = false;
      window.alert(error instanceof Error ? error.message : String(error));
    }
  };

  const copySelectedPrompt = async () => {
    if (!selectedPromptId) return;
    const prompt = promptById(selectedPromptId);
    if (!prompt) return;
    const copied = await copyMarkdownText(prompt.body || "");
    if (promptCopyResetTimer) clearTimeout(promptCopyResetTimer);
    promptCopy.textContent = copied ? "Copied" : "Copy failed";
    promptCopyResetTimer = setTimeout(() => {
      promptCopy.textContent = "Copy";
    }, 1800);
  };

  const renderLoading = () => {
    const active = state.active;
    if (!active) {
      loadingStrip.hidden = true;
      loadingTrack.classList.remove("indeterminate");
      return;
    }
    loadingStrip.hidden = false;
    loadingTitle.textContent = active.title || "/tr";
    loadingMessage.textContent = active.message || "";
    const progress =
      typeof active.progress === "number" && Number.isFinite(active.progress)
        ? Math.max(0, Math.min(1, active.progress))
        : null;
    if (progress === null) {
      loadingTrack.classList.add("indeterminate");
    } else {
      loadingTrack.classList.remove("indeterminate");
      loadingFill.style.width = (progress * 100).toFixed(1) + "%";
    }
  };

  const renderPreview = () => {
    const preview = state.preview;
    if (!preview) {
      previewPanel.hidden = true;
      delete previewFrame.dataset.src;
      previewFrame.src = "about:blank";
      previewId = null;
      previewFileIndex = 0;
      previewBusy = false;
      return;
    }
    previewPanel.hidden = false;
    if (preview.id !== previewId) {
      previewId = preview.id;
      previewFileIndex = 0;
      previewBusy = false;
      previewStatus.textContent = "Review the original text before sending it to the model.";
    }
    previewTitle.textContent = preview.title || "/tr";
    previewSubtitle.textContent = preview.subtitle || "";
    const files = Array.isArray(preview.files) ? preview.files : [];
    const pageUrl =
      "/api/preview/page?id=" + encodeURIComponent(preview.id) + "&index=" + previewFileIndex;
    if (files.length > 0) {
      previewFiles.hidden = false;
      previewFiles.replaceChildren();
      files.forEach((file, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "preview-file" + (index === previewFileIndex ? " active" : "");
        button.textContent = file.path;
        button.title = file.meta || file.path;
        button.addEventListener("click", () => {
          previewFileIndex = index;
          renderPreview();
        });
        previewFiles.append(button);
      });
      const selectedFile = files[Math.min(previewFileIndex, files.length - 1)] || files[0];
      if (selectedFile.meta) {
        previewSubtitle.textContent = (preview.subtitle ? preview.subtitle + " · " : "") + selectedFile.meta;
      }
    } else {
      previewFiles.hidden = true;
      previewFiles.replaceChildren();
    }
    if (previewFrame.dataset.src !== pageUrl) {
      previewFrame.dataset.src = pageUrl;
      previewFrame.src = pageUrl;
    }
    previewConfirm.disabled = previewBusy;
    previewCancel.disabled = previewBusy;
    previewCopy.disabled = previewBusy;
  };

  const copyMarkdownText = async (text) => {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall back to execCommand below.
      }
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    textarea.remove();
    return copied;
  };

  const copyPreviewMarkdown = async () => {
    if (!state.preview || previewBusy) return;
    const preview = state.preview;
    try {
      const response = await fetch(
        "/api/preview/markdown?id=" +
          encodeURIComponent(preview.id) +
          "&index=" +
          previewFileIndex,
      );
      if (!response.ok) throw new Error("Failed to load markdown");
      const text = await response.text();
      const copied = await copyMarkdownText(text);
      previewStatus.textContent = copied ? "Copied Markdown" : "Failed to copy Markdown";
      previewCopy.innerHTML = copied ? previewCheckIcon : previewCopyIcon;
      previewCopy.title = copied ? "Copied" : "Copy failed";
      previewCopy.setAttribute("aria-label", previewCopy.title);
      setTimeout(() => {
        previewCopy.innerHTML = previewCopyIcon;
        previewCopy.title = "Copy Markdown";
        previewCopy.setAttribute("aria-label", "Copy Markdown");
        if (state.preview && state.preview.id === preview.id) {
          previewStatus.textContent = "Review the original text before sending it to the model.";
        }
      }, 2000);
    } catch {
      previewStatus.textContent = "Failed to copy Markdown";
    }
  };

  const respondPreview = (action) => {
    if (!state.preview || previewBusy) return;
    previewBusy = true;
    previewConfirm.disabled = previewBusy;
    previewCancel.disabled = previewBusy;
    previewCopy.disabled = previewBusy;
    previewStatus.textContent = action === "translate" ? "Starting translation…" : "Cancelling…";
    fetch("/api/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.preview.id, action }),
    })
      .then((response) => {
        if (!response.ok) throw new Error("Failed to respond to preview");
      })
      .catch(() => {
        previewBusy = false;
        previewConfirm.disabled = false;
        previewCancel.disabled = false;
        previewCopy.disabled = false;
        previewStatus.textContent = "Request failed, please try again.";
      });
  };

  const mostRecent = () => {
    let best = null;
    for (const skill of state.skills) {
      const time = Date.parse(skill.updatedAt || "") || 0;
      if (!best || time > best.time) best = { time, kind: "skill", id: skill.id };
    }
    for (const file of state.files) {
      const time = Date.parse(file.lastOpenedAt || file.translatedAt || "") || 0;
      if (!best || time > best.time) best = { time, kind: "file", id: file.sourceHash };
    }
    for (const reply of state.replies) {
      const time = Date.parse(reply.lastOpenedAt || reply.translatedAt || "") || 0;
      if (!best || time > best.time) best = { time, kind: "reply", id: reply.sourceHash };
    }
    for (const item of state.clipboard) {
      const time = Date.parse(item.lastOpenedAt || item.translatedAt || "") || 0;
      if (!best || time > best.time) best = { time, kind: "clipboard", id: item.sourceHash };
    }
    return best;
  };

  const hashSelection = () => {
    const raw = window.location.hash.slice(1);
    if (raw.indexOf("session=") === 0) {
      try {
        return { kind: "session", id: decodeURIComponent(raw.slice("session=".length)) };
      } catch {
        return null;
      }
    }
    if (raw.indexOf("prompt=") === 0) {
      try {
        return { kind: "prompt", id: decodeURIComponent(raw.slice("prompt=".length)) };
      } catch {
        return null;
      }
    }
    const match = window.location.hash.match(/^#(skill|reply|file|clipboard)=(.+)$/);
    if (!match) return null;
    try {
      return { kind: match[1], id: decodeURIComponent(match[2]) };
    } catch {
      return null;
    }
  };

  const applyState = (next) => {
    state.skills = Array.isArray(next.skills) ? next.skills : [];
    state.files = Array.isArray(next.files) ? next.files : [];
    state.replies = Array.isArray(next.replies) ? next.replies : [];
    state.clipboard = Array.isArray(next.clipboard) ? next.clipboard : [];
    state.sessions = Array.isArray(next.sessions) ? next.sessions : [];
    state.prompts = Array.isArray(next.prompts) ? next.prompts : [];
    state.active = next.active || null;
    state.completed = next.completed || null;
    state.preview = next.preview || null;
    state.settings = next.settings && typeof next.settings === "object" ? next.settings : { ...DEFAULT_SETTINGS };

    const settingsChanged = JSON.stringify(settings) !== JSON.stringify(state.settings);
    if (!settingsLoaded || settingsChanged) {
      applySettings(state.settings);
      settingsLoaded = true;
    }
    let initialExplicitHash = false;
    if (!initialized) {
      initialized = true;
      currentTab = settings.defaultTab || "all";
      const fromHash = hashSelection();
      if (fromHash && fromHash.kind === "session") {
        if (state.sessions.some((session) => sessionKey(session) === fromHash.id)) {
          selectedSessionKey = fromHash.id;
          currentTab = "sessions";
          initialExplicitHash = true;
        }
      } else if (fromHash && fromHash.kind === "prompt") {
        if (fromHash.id === "new") {
          promptEditor = { mode: "new", id: null, title: "", body: "", error: "" };
          initialExplicitHash = true;
        } else if (promptById(fromHash.id)) {
          selectedPromptId = fromHash.id;
          initialExplicitHash = true;
        }
      } else if (fromHash && has(fromHash.kind, fromHash.id)) {
        selected = fromHash;
        initialExplicitHash = true;
      }
      if (settings.notifyOnFinish !== false) requestNotifyPermission();
    }

    renderLoading();
    renderPreview();

    const completedIsInitial = !completedInitialized;
    if (state.completed && state.completed.key !== lastCompletedKey) {
      const completed = state.completed;
      lastCompletedKey = completed.key;
      if (settings.autoSelectLatest !== false && !promptEditor && !initialExplicitHash) {
        openCompletedTranslation(completed);
      }
      if (!completedIsInitial && completed.translated === true) {
        notifyTranslationDone(completed);
      }
    }
    completedInitialized = true;
    if (!selected) {
      if (!selectedSessionKey && !selectedPromptId && !promptEditor) {
        const recent = mostRecent();
        if (recent && has(recent.kind, recent.id)) {
          select(recent.kind, recent.id, null, { viewMode: "translated" });
        }
      }
    } else if (!has(selected.kind, selected.id)) {
      clearSelection();
    }
    if (
      selectedSessionKey &&
      !state.sessions.some((session) => sessionKey(session) === selectedSessionKey)
    ) {
      selectedSessionKey = null;
      if (!selected) renderCrumb();
    }
    if (selectedPromptId && !promptById(selectedPromptId)) {
      selectedPromptId = null;
      if (!selected) renderCrumb();
    }

    const active = state.active;
    const activeKey =
      active && active.hasOriginal && !state.preview
        ? [active.kind || "", active.id || "", active.startedAt || "", active.title || ""].join(":")
        : null;
    if (activeKey) {
      if (showingActiveOriginal !== activeKey) {
        showingActiveOriginal = activeKey;
        setFrameSource("/api/active/original?job=" + encodeURIComponent(activeKey));
        frame.hidden = false;
        emptyState.hidden = true;
        openFull.disabled = false;
        crumb.textContent = (active.title || "/tr") + " · Original source";
      }
      renderLists();
      updateModeToggle();
      renderPromptView();
      return;
    }
    if (showingActiveOriginal) {
      showingActiveOriginal = null;
      if (selected) {
        updateFrameSource();
        frame.hidden = false;
        emptyState.hidden = true;
        renderCrumb();
      } else if (selectedPromptId || promptEditor) {
        renderCrumb();
      } else {
        setFrameSource("about:blank");
        frame.hidden = true;
        emptyState.hidden = false;
        openFull.disabled = true;
        renderCrumb();
      }
    }
    renderLists();
    updateModeToggle();
    renderPromptView();
  };

  const saveSettings = (patch) => {
    const next = { ...settings, ...patch };
    applySettings(next, { reloadReader: false });
    settingsStatus.textContent = "Saving…";
    return fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    })
      .then((response) => {
        if (!response.ok) throw new Error("Failed to save settings");
        return response.json();
      })
      .then((saved) => {
        state.settings = saved;
        applySettings(saved);
        settingsStatus.textContent = "Saved";
        return saved;
      })
      .catch(() => {
        settingsStatus.textContent = "Failed to save settings";
        applySettings(state.settings);
        return null;
      });
  };

  const openSettings = () => {
    settingsModal.hidden = false;
    settingsStatus.textContent = "Changes are saved automatically";
    refreshNotifyPermission();
  };
  const closeSettings = () => {
    settingsModal.hidden = true;
  };

  settingsOpen.addEventListener("click", openSettings);
  settingsClose.addEventListener("click", closeSettings);
  settingsDone.addEventListener("click", closeSettings);
  settingsModal.addEventListener("click", (event) => {
    if (event.target === settingsModal) closeSettings();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !settingsModal.hidden) closeSettings();
  });

  themeOptions.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-theme-value]") : null;
    if (button) saveSettings({ theme: button.dataset.themeValue });
  });
  if (readerThemeSelect) {
    readerThemeSelect.addEventListener("change", () => {
      saveSettings({ readerTheme: readerThemeSelect.value });
    });
  }
  tabOptions.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-tab-value]") : null;
    if (button) {
      saveSettings({ defaultTab: button.dataset.tabValue });
      currentTab = button.dataset.tabValue;
      renderLists();
    }
  });
  autoSelect.addEventListener("change", () => saveSettings({ autoSelectLatest: autoSelect.checked }));
  previewToggle.addEventListener("change", () =>
    saveSettings({ previewBeforeTranslate: previewToggle.checked }),
  );
  focusBrowserToggle.addEventListener("change", () =>
    saveSettings({ focusBrowserOnRun: focusBrowserToggle.checked }),
  );
  notifyToggle.addEventListener("change", () => {
    saveSettings({ notifyOnFinish: notifyToggle.checked });
    if (notifyToggle.checked) requestNotifyPermission();
  });
  notifyPermissionButton.addEventListener("click", () => {
    requestNotifyPermission();
  });
  editorTemplate.addEventListener("change", () => {
    saveSettings({ editorLinkTemplate: editorTemplate.value.trim() });
  });
  editorTemplate.addEventListener("keydown", (event) => {
    if (event.key === "Enter") editorTemplate.blur();
  });
  promptNew.addEventListener("click", openNewPrompt);
  promptCopy.addEventListener("click", copySelectedPrompt);
  promptEdit.addEventListener("click", openEditPrompt);
  promptDelete.addEventListener("click", deleteSelectedPrompt);
  promptCancel.addEventListener("click", cancelPromptEditor);
  promptSave.addEventListener("click", savePromptEditor);
  promptTitleInput.addEventListener("input", () => {
    if (promptEditor) promptEditor.title = promptTitleInput.value;
  });
  promptBodyInput.addEventListener("input", () => {
    if (promptEditor) promptEditor.body = promptBodyInput.value;
  });
  previewConfirm.addEventListener("click", () => respondPreview("translate"));
  previewCancel.addEventListener("click", () => respondPreview("cancel"));
  previewCopy.addEventListener("click", copyPreviewMarkdown);

  if (systemDark) {
    systemDark.addEventListener("change", () => {
      if (settings.theme === "system") document.documentElement.dataset.theme = resolvedTheme("system");
    });
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      currentTab = tab.dataset.tab || "all";
      renderLists();
      renderPromptView();
    });
  }
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    renderLists();
    renderPromptView();
  });
  sessionBack.addEventListener("click", closeSession);
  openFull.addEventListener("click", () => {
    if (!frame.hidden && frame.src && frame.src !== "about:blank") {
      window.open(frame.src, "_blank", "noopener");
    }
  });
  frame.addEventListener("load", restorePendingFrameScroll);
  modeToggle.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-view-mode]") : null;
    if (!button || button.disabled) return;
    const nextMode = button.dataset.viewMode === "original" ? "original" : "translated";
    if (nextMode === viewMode) return;
    viewMode = nextMode;
    updateFrameSource({ preserveScroll: true });
    updateModeToggle();
  });
  navPrev.addEventListener("click", () => navigateSelected(-1));
  navNext.addEventListener("click", () => navigateSelected(1));
  window.addEventListener("hashchange", () => {
    const fromHash = hashSelection();
    if (!fromHash) return;
    if (fromHash.kind === "session") {
      openSession(fromHash.id);
    } else if (fromHash.kind === "prompt") {
      if (fromHash.id === "new") openNewPrompt();
      else selectPrompt(fromHash.id);
    } else if (has(fromHash.kind, fromHash.id)) {
      select(fromHash.kind, fromHash.id);
    }
  });

  let interactionHandled = false;
  const handleFirstInteraction = () => {
    if (interactionHandled) return;
    interactionHandled = true;
    unlockAudio();
    if (settings.notifyOnFinish !== false) requestNotifyPermission();
  };
  window.addEventListener("pointerdown", handleFirstInteraction);
  window.addEventListener("keydown", handleFirstInteraction);

  applySettings(settings);
  const events = new EventSource("/events");
  events.onmessage = (event) => {
    try {
      applyState(JSON.parse(event.data));
    } catch {
      // Ignore malformed events and wait for the next state update.
    }
  };
  events.addEventListener("focus", (event) => {
    let id = null;
    try {
      id = JSON.parse(event.data).id;
    } catch {
      // Ignore malformed focus requests.
    }
    if (!id) return;
    try {
      window.focus();
    } catch {
      // Browser refused to focus the window.
    }
    const report = () => {
      fetch("/api/focus-ack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, focused: document.hasFocus() }),
        keepalive: true,
      }).catch(() => {});
    };
    const first = document.hasFocus();
    setTimeout(() => {
      try {
        window.focus();
      } catch {
        // Browser refused to focus the window.
      }
      const focused = document.hasFocus() || first;
      if (focused) report();
      else setTimeout(report, 120);
    }, 60);
  });
})();
</script>
</body>
</html>
`

function previewOf(markdown) {
  return String(markdown)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180)
}

function originalPreviewOf(markdown) {
  const plain = previewOf(markdown)
  if (plain) return plain
  return String(markdown)
    .replace(/```[^\n]*/g, " ")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180)
}

function normalizeHistoryTypes(entry) {
  const raw = Array.isArray(entry?.types) ? entry.types : []
  const types = [...new Set(raw.filter((type) => type === "reply" || type === "clipboard"))]
  return types.length > 0 ? types : ["reply"]
}

function normalizeHistorySessions(entry) {
  const raw = Array.isArray(entry?.sessions) ? entry.sessions : []
  const sessions = new Map()
  for (const item of raw) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) continue
    const id = item.id.trim()
    const title =
      typeof item.title === "string" && item.title.trim() ? item.title.trim() : id.slice(0, 8)
    sessions.set(id, { id, title })
  }
  return [...sessions.values()]
}

function buildSessionSummaries(replies) {
  const sessions = new Map()
  let legacy = null
  for (const reply of replies) {
    const stamp = reply.lastOpenedAt || reply.translatedAt || null
    const time = Date.parse(stamp || "") || 0
    const replySessions = Array.isArray(reply.sessions) ? reply.sessions : []
    if (replySessions.length === 0) {
      if (!legacy) legacy = { id: null, title: "No session", count: 0, lastActivity: null, time: 0 }
      legacy.count += 1
      if (stamp && time > legacy.time) {
        legacy.time = time
        legacy.lastActivity = stamp
      }
      continue
    }
    for (const session of replySessions) {
      const existing = sessions.get(session.id)
      if (!existing) {
        sessions.set(session.id, {
          id: session.id,
          title: session.title || session.id.slice(0, 8),
          count: 1,
          lastActivity: stamp,
          time,
        })
        continue
      }
      existing.count += 1
      if (stamp && time > existing.time) {
        existing.time = time
        existing.lastActivity = stamp
        if (session.title) existing.title = session.title
      }
    }
  }
  const result = [...sessions.values()]
    .sort((left, right) => right.time - left.time || left.id.localeCompare(right.id))
    .map(({ time: _time, ...session }) => session)
  if (legacy) {
    const { time: _time, ...session } = legacy
    result.push(session)
  }
  return result
}

async function readHistoryEntry(archiveRoot, hash) {
  try {
    const history = JSON.parse(await readFile(join(archiveRoot, "history.json"), "utf8"))
    const entries = Array.isArray(history?.entries) ? history.entries : []
    return entries.find((entry) => entry?.sourceHash === hash) ?? null
  } catch {
    return null
  }
}

async function replyProjectDirectory(archiveRoot, hash) {
  const entry = await readHistoryEntry(archiveRoot, hash)
  return normalizeProjectDirectory(entry?.projectDirectory)
}

async function fileProjectDirectory(archiveRoot, hash) {
  const entry = await readHistoryEntry(archiveRoot, hash)
  return (
    normalizeProjectDirectory(entry?.projectDirectory) ||
    (typeof entry?.sourcePath === "string" && entry.sourcePath
      ? normalizeProjectDirectory(dirname(entry.sourcePath))
      : null)
  )
}

async function fileSourcePath(archiveRoot, hash) {
  const entry = await readHistoryEntry(archiveRoot, hash)
  if (typeof entry?.sourcePath === "string" && entry.sourcePath) return entry.sourcePath
  try {
    const meta = JSON.parse(await readFile(join(archiveRoot, hash, "meta.json"), "utf8"))
    if (typeof meta?.sourcePath === "string" && meta.sourcePath) return meta.sourcePath
  } catch {
    // Older archives may not have a metadata file.
  }
  return null
}

function isPathInside(root, target) {
  const path = relative(root, target)
  return path === "" || (!path.startsWith("..") && !isAbsolute(path))
}

function imageRenderOptions({ sourcePath, sourceDirectory, projectDirectory, assetRoot } = {}) {
  const directory =
    typeof sourceDirectory === "string" && sourceDirectory.trim()
      ? resolve(sourceDirectory)
      : typeof sourcePath === "string" && sourcePath.trim()
        ? dirname(resolve(sourcePath))
        : ""
  if (!directory) return {}
  let root = directory
  if (typeof assetRoot === "string" && assetRoot.trim()) {
    root = resolve(assetRoot)
  } else if (typeof projectDirectory === "string" && projectDirectory.trim()) {
    const project = resolve(projectDirectory)
    if (isPathInside(project, directory)) root = project
  }
  return { sourceDirectory: directory, assetRoot: root }
}

async function manifestProjectDirectory(archiveRoot, skillId) {
  try {
    const manifest = JSON.parse(
      await readFile(join(archiveRoot, skillId, "manifest.json"), "utf8"),
    )
    return normalizeProjectDirectory(manifest?.projectDirectory)
  } catch {
    return null
  }
}

function sendHtml(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  })
  response.end(body)
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  })
  response.end(JSON.stringify(value))
}

function sendNotFound(response) {
  sendHtml(response, 404, "<!doctype html><html lang=\"ar\" dir=\"rtl\"><body>Not found</body></html>")
}

export class TrDashboard {
  constructor(options = {}) {
    this.skillsRoot = resolve(options.skillsRoot ?? options.skillArchiveRoot ?? defaultArchiveRoot())
    this.repliesRoot = resolve(options.repliesRoot ?? options.replyArchiveRoot ?? defaultReplyArchiveRoot())
    this.filesRoot = resolve(options.filesRoot ?? options.fileArchiveRoot ?? defaultFileArchiveRoot())
    this.promptsRoot = resolve(options.promptsRoot ?? defaultPromptsRoot())
    this.settingsFile = resolve(
      options.settingsFile ??
        process.env.OPENCODE_TR_DASHBOARD_SETTINGS ??
        join(homedir(), ".local", "share", "opencode", "tr-dashboard", "settings.json"),
    )
    this.clients = new Set()
    this.settings = { ...DEFAULT_SETTINGS }
    this.active = null
    this.activeOriginal = null
    this.activeOriginalHtml = null
    this.completed = null
    this.preview = null
    this.previewResolver = null
    this.server = null
    this.url = null
    this.replyHtmlCache = new Map()
    this.fileHtmlCache = new Map()
    this.originalFileHtmlCache = new Map()
    this.originalSkillCache = new Map()
    this.originalReplyCache = new Map()
    this.skillHtmlCache = new Map()
    this.previewHtmlCache = new Map()
    this.skillSourceOptions = Array.isArray(options.skillSourceRoots) ? { roots: options.skillSourceRoots } : {}
    this.openFile = typeof options.openFile === "function" ? options.openFile : openFileInEditor
    this.broadcastChain = Promise.resolve()
    this.heartbeat = null
    this.focusRequests = new Map()
    this.focusCounter = 0
  }

  async loadSettings() {
    try {
      return normalizeSettings(JSON.parse(await readFile(this.settingsFile, "utf8")))
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  async saveSettings(settings) {
    const normalized = normalizeSettings(settings)
    await atomicWrite(this.settingsFile, `${JSON.stringify(normalized, null, 2)}\n`)
    this.clearRenderCaches()
    return normalized
  }

  clearRenderCaches() {
    this.replyHtmlCache.clear()
    this.fileHtmlCache.clear()
    this.originalFileHtmlCache.clear()
    this.originalSkillCache.clear()
    this.originalReplyCache.clear()
    this.skillHtmlCache.clear()
    this.previewHtmlCache.clear()
    this.activeOriginalHtml = null
  }

  async start() {
    if (this.server) return this
    this.settings = await this.loadSettings()
    this.server = createServer((request, response) => {
      this.handle(request, response).catch(() => {
        if (!response.headersSent) sendHtml(response, 500, "<!doctype html><body>Internal error</body>")
        else response.end()
      })
    })
    await new Promise((resolveStart, rejectStart) => {
      this.server.once("error", rejectStart)
      this.server.listen(0, "127.0.0.1", () => {
        this.server.off("error", rejectStart)
        const address = this.server.address()
        const port = address && typeof address === "object" ? address.port : 0
        this.url = `http://127.0.0.1:${port}/`
        resolveStart()
      })
    })
    this.heartbeat = setInterval(() => {
      for (const client of this.clients) {
        try {
          client.write(": ping\n\n")
        } catch {
          this.clients.delete(client)
        }
      }
    }, 15000)
    this.heartbeat.unref?.()
    return this
  }

  get clientCount() {
    return this.clients.size
  }

  focusClients(timeoutMs = 700) {
    const targets = [...this.clients]
    if (targets.length === 0) return Promise.resolve(false)
    const id = `focus-${Date.now()}-${++this.focusCounter}`
    const payload = `event: focus\ndata: ${JSON.stringify({ id })}\n\n`
    let sent = 0
    for (const client of targets) {
      try {
        client.write(payload)
        sent++
      } catch {
        this.clients.delete(client)
      }
    }
    if (sent === 0) return Promise.resolve(false)
    return new Promise((resolve) => {
      const pending = { resolve, timer: null, remaining: sent, settled: false }
      pending.settle = (focused) => {
        if (pending.settled) return
        pending.settled = true
        clearTimeout(pending.timer)
        this.focusRequests.delete(id)
        resolve(focused)
      }
      pending.timer = setTimeout(() => pending.settle(false), timeoutMs)
      pending.timer.unref?.()
      this.focusRequests.set(id, pending)
    })
  }

  settleFocusRequest(id, focused) {
    const pending = this.focusRequests.get(id)
    if (!pending) return false
    if (focused) {
      pending.settle(true)
      return true
    }
    pending.remaining -= 1
    if (pending.remaining <= 0) pending.settle(false)
    return true
  }

  async close() {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    for (const pending of [...this.focusRequests.values()]) pending.settle(false)
    for (const client of this.clients) {
      try {
        client.end()
      } catch {
        // Client already closed.
      }
    }
    this.clients.clear()
    if (!this.server) return
    const server = this.server
    this.server = null
    await new Promise((resolveClose) => server.close(() => resolveClose()))
  }

  begin(job) {
    const { original = null, ...active } = job || {}
    this.activeOriginal = null
    this.activeOriginalHtml = null
    if (original && typeof original === "object") {
      const projectDirectory = normalizeProjectDirectory(original.projectDirectory)
      const sourcePath = typeof original.sourcePath === "string" ? original.sourcePath : ""
      const sourceDirectory =
        typeof original.sourceDirectory === "string" ? original.sourceDirectory : ""
      if (typeof original.markdown === "string" && original.markdown.trim()) {
        this.activeOriginal = {
          markdown: original.markdown,
          projectDirectory,
          sourcePath,
          sourceDirectory,
        }
      } else if (Array.isArray(original.files)) {
        const files = original.files
          .filter(
            (file) =>
              file && typeof file.path === "string" && typeof file.markdown === "string",
          )
          .map((file) => ({ path: file.path, markdown: file.markdown }))
        if (files.length > 0) {
          this.activeOriginal = {
            skillId: typeof original.skillId === "string" ? original.skillId : active.id || "",
            files,
            projectDirectory,
            sourceDirectory,
          }
        }
      }
    }
    this.active = { ...active, startedAt: new Date().toISOString() }
    this.broadcast()
  }

  async activeOriginalPage() {
    if (!this.activeOriginal) return null
    if (this.activeOriginalHtml) return this.activeOriginalHtml
    const renderOptions = {
      projectDirectory: this.activeOriginal.projectDirectory,
      editorLinkTemplate: this.settings.editorLinkTemplate,
      readerTheme: this.settings.readerTheme,
      ...imageRenderOptions({
        sourcePath: this.activeOriginal.sourcePath,
        sourceDirectory: this.activeOriginal.sourceDirectory,
        projectDirectory: this.activeOriginal.projectDirectory,
      }),
    }
    if (typeof this.activeOriginal.markdown === "string") {
      const markdown = this.activeOriginal.markdown
      const dir = detectMarkdownDirection(markdown)
      const html = await buildHtml(markdown, {
        ...renderOptions,
        dir,
        lang: dir === "ltr" ? "en" : "ar",
        title: "Original source",
      })
      this.activeOriginalHtml = html
      return html
    }
    const skillId = this.activeOriginal.skillId || "skill"
    const files = this.activeOriginal.files.map((file) => {
      const dir = detectMarkdownDirection(file.markdown)
      return { ...file, dir, lang: dir === "ltr" ? "en" : "ar" }
    })
    const skillSourceDirectory =
      this.activeOriginal.sourceDirectory || (await this.skillSourceDirectory(skillId))
    const html = (
      await buildSkillHtml({
        skillId,
        files,
        projectDirectory: renderOptions.projectDirectory,
        editorLinkTemplate: renderOptions.editorLinkTemplate,
        sourceDirectory: skillSourceDirectory || undefined,
        readerTheme: renderOptions.readerTheme,
      })
    ).replace(" — Translation</title>", " — Original</title>")
    this.activeOriginalHtml = html
    return html
  }

  requestPreview(job) {
    if (this.previewResolver) {
      const previous = this.previewResolver
      this.previewResolver = null
      this.preview = null
      previous(false)
    }
    return new Promise((resolvePreview) => {
      this.previewHtmlCache.clear()
      this.preview = {
        ...job,
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        createdAt: new Date().toISOString(),
      }
      this.previewResolver = resolvePreview
      this.broadcast()
    })
  }

  respondPreview(id, action) {
    if (!this.preview || !this.previewResolver || this.preview.id !== id) return false
    if (action !== "translate" && action !== "cancel") return false
    const resolvePreview = this.previewResolver
    this.previewResolver = null
    this.preview = null
    this.broadcast()
    resolvePreview(action === "translate")
    return true
  }

  update(patch) {
    if (!this.active) return
    const { original: _original, ...rest } = patch || {}
    this.active = { ...this.active, ...rest }
    this.broadcast()
  }

  finish(result) {
    this.active = null
    this.activeOriginal = null
    this.activeOriginalHtml = null
    if ((result?.kind === "reply" || result?.kind === "clipboard") && result.id) {
      this.replyHtmlCache.delete(result.id)
    }
    if (result?.kind === "file" && result.id) {
      this.fileHtmlCache.delete(result.id)
      this.originalFileHtmlCache.delete(result.id)
    }
    if (result?.kind === "skill" && result.id) {
      this.skillHtmlCache.delete(result.id)
      this.originalSkillCache.delete(result.id)
    }
    this.completed = {
      ...result,
      at: new Date().toISOString(),
      key: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    }
    this.broadcast()
  }

  fail() {
    this.active = null
    this.activeOriginal = null
    this.activeOriginalHtml = null
    if (this.previewResolver) {
      const resolvePreview = this.previewResolver
      this.previewResolver = null
      this.preview = null
      resolvePreview(false)
    }
    this.broadcast()
  }

  broadcast() {
    this.broadcastChain = this.broadcastChain
      .then(() => this.pushState())
      .catch(() => {})
  }

  async pushState() {
    if (this.clients.size === 0) return
    const payload = `data: ${JSON.stringify(await this.getState())}\n\n`
    for (const client of this.clients) {
      try {
        client.write(payload)
      } catch {
        this.clients.delete(client)
      }
    }
  }

  previewMarkdown(id, index) {
    if (!this.preview || this.preview.id !== id) return null
    if (this.preview.kind === "reply" || this.preview.kind === "file") {
      return typeof this.preview.source === "string" ? this.preview.source : null
    }
    if (Number.isInteger(index) && Array.isArray(this.preview.files)) {
      const text = this.preview.files[index]?.text
      return typeof text === "string" ? text : null
    }
    return null
  }

  async skillSourceDirectory(skillId) {
    try {
      const resolved = await resolveSkillDirectory(skillId, this.skillSourceOptions)
      return resolved.skillDir
    } catch {
      return null
    }
  }

  async previewImageOptions(index) {
    const preview = this.preview
    if (!preview) return {}
    if (preview.kind === "file") {
      return imageRenderOptions({
        sourcePath: preview.sourcePath,
        projectDirectory: preview.projectDirectory,
      })
    }
    if (preview.kind === "skill") {
      const root =
        typeof preview.sourceDirectory === "string" && preview.sourceDirectory.trim()
          ? preview.sourceDirectory
          : await this.skillSourceDirectory(preview.skillId)
      const file = Array.isArray(preview.files) ? preview.files[index] : null
      if (!root || !file || typeof file.path !== "string") return {}
      return {
        sourceDirectory: dirname(join(root, file.path)),
        assetRoot: resolve(root),
      }
    }
    return {}
  }

  async hasOriginalSkill(skillId) {
    try {
      const archived = await stat(join(this.skillsRoot, skillId, "sources", "SKILL.md"))
      if (archived.isFile()) return true
    } catch {
      // Fall back to the installed skill source.
    }
    try {
      await resolveSkillDirectory(skillId, this.skillSourceOptions)
      return true
    } catch {
      return false
    }
  }

  async loadOriginalSkillFiles(skillId) {
    try {
      const archivedFiles = await collectSkillFiles(join(this.skillsRoot, skillId, "sources"))
      if (archivedFiles.length > 0) {
        return await Promise.all(
          archivedFiles.map(async (file) => ({
            path: file.path,
            markdown: await readFile(file.absolutePath, "utf8"),
          })),
        )
      }
    } catch {
      // Fall back to the installed skill source.
    }
    const resolved = await resolveSkillDirectory(skillId, this.skillSourceOptions)
    const sourceFiles = await collectSkillFiles(resolved.skillDir)
    return Promise.all(
      sourceFiles.map(async (file) => ({
        path: file.path,
        markdown: await readFile(file.absolutePath, "utf8"),
      })),
    )
  }

  async originalSkillHtml(skillId) {
    if (this.originalSkillCache.has(skillId)) return this.originalSkillCache.get(skillId)
    const projectDirectory = await manifestProjectDirectory(this.skillsRoot, skillId)
    const sourceDirectory = await this.skillSourceDirectory(skillId)
    const files = (await this.loadOriginalSkillFiles(skillId)).map((file) => {
      const dir = detectMarkdownDirection(file.markdown)
      return { ...file, dir, lang: dir === "ltr" ? "en" : "ar" }
    })
    const html = (
      await buildSkillHtml({
        skillId,
        files,
        projectDirectory,
        editorLinkTemplate: this.settings.editorLinkTemplate,
        sourceDirectory: sourceDirectory || undefined,
        readerTheme: this.settings.readerTheme,
      })
    ).replace(
      `<title>@${skillId} — Translation</title>`,
      `<title>@${skillId} — Original</title>`,
    )
    this.originalSkillCache.set(skillId, html)
    return html
  }

  async archivedSkillHtml(skillId) {
    if (this.skillHtmlCache.has(skillId)) return this.skillHtmlCache.get(skillId)
    try {
      const projectDirectory = await manifestProjectDirectory(this.skillsRoot, skillId)
      const sourceDirectory = await this.skillSourceDirectory(skillId)
      const files = await collectSkillFiles(join(this.skillsRoot, skillId, "translations"))
      if (files.length > 0) {
        const pages = await Promise.all(
          files.map(async (file) => ({
            path: file.path,
            markdown: await readFile(file.absolutePath, "utf8"),
          })),
        )
        const html = await buildSkillHtml({
          skillId,
          files: pages,
          projectDirectory,
          editorLinkTemplate: this.settings.editorLinkTemplate,
          sourceDirectory: sourceDirectory || undefined,
          readerTheme: this.settings.readerTheme,
        })
        this.skillHtmlCache.set(skillId, html)
        return html
      }
    } catch {
      // Fall back to the prebuilt page below.
    }
    const html = await readFile(join(this.skillsRoot, skillId, "html", "latest.html"), "utf8")
    this.skillHtmlCache.set(skillId, html)
    return html
  }

  async originalReplyHtml(hash) {
    if (this.originalReplyCache.has(hash)) return this.originalReplyCache.get(hash)
    const source = await readFile(join(this.repliesRoot, hash, "source.md"), "utf8")
    const dir = detectMarkdownDirection(source)
    const projectDirectory = await replyProjectDirectory(this.repliesRoot, hash)
    const html = await buildHtml(source, {
      dir,
      lang: dir === "ltr" ? "en" : "ar",
      title: "Original source",
      projectDirectory,
      editorLinkTemplate: this.settings.editorLinkTemplate,
      readerTheme: this.settings.readerTheme,
    })
    this.originalReplyCache.set(hash, html)
    return html
  }

  async listSkills() {
    let entries
    try {
      entries = await readdir(this.skillsRoot, { withFileTypes: true })
    } catch {
      return []
    }
    const skills = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !SKILL_ID_PATTERN.test(entry.name)) continue
      const directory = join(this.skillsRoot, entry.name)
      let manifest
      try {
        manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"))
        const info = await stat(join(directory, "html", "latest.html"))
        if (!info.isFile()) continue
      } catch {
        continue
      }
      skills.push({
        id: entry.name,
        fileCount: manifest?.files && typeof manifest.files === "object" ? Object.keys(manifest.files).length : 0,
        updatedAt: typeof manifest?.updatedAt === "string" ? manifest.updatedAt : null,
        hasOriginal: await this.hasOriginalSkill(entry.name),
      })
    }
    skills.sort((left, right) => {
      const leftTime = Date.parse(left.updatedAt || "") || 0
      const rightTime = Date.parse(right.updatedAt || "") || 0
      return rightTime - leftTime || left.id.localeCompare(right.id)
    })
    return skills
  }

  async listReplyHistory() {
    let history
    try {
      history = JSON.parse(await readFile(join(this.repliesRoot, "history.json"), "utf8"))
    } catch {
      return { replies: [], clipboard: [], sessions: [] }
    }
    const entries = Array.isArray(history?.entries) ? history.entries : []
    const replies = []
    const clipboard = []
    for (const entry of entries) {
      if (!entry || !SOURCE_HASH_PATTERN.test(entry.sourceHash || "")) continue
      let translatedMarkdown
      try {
        const info = await stat(join(this.repliesRoot, entry.sourceHash, "translation.md"))
        if (!info.isFile()) continue
      } catch {
        continue
      }
      let preview = typeof entry.preview === "string" ? entry.preview : ""
      if (!/[\u0600-\u06FF]/.test(preview)) {
        try {
          translatedMarkdown = await readFile(join(this.repliesRoot, entry.sourceHash, "translation.md"), "utf8")
          preview = previewOf(translatedMarkdown)
        } catch {
          // Keep the stored preview if the archived translation cannot be read.
        }
      }
      let hasOriginal = false
      try {
        const sourceInfo = await stat(join(this.repliesRoot, entry.sourceHash, "source.md"))
        hasOriginal = sourceInfo.isFile()
      } catch {
        hasOriginal = false
      }
      let originalPreview = preview
      if (hasOriginal) {
        try {
          originalPreview =
            originalPreviewOf(await readFile(join(this.repliesRoot, entry.sourceHash, "source.md"), "utf8")) ||
            preview
        } catch {
          originalPreview = preview
        }
      }
      const types = normalizeHistoryTypes(entry)
      const base = {
        sourceHash: entry.sourceHash,
        preview,
        originalPreview,
        translatedAt: typeof entry.translatedAt === "string" ? entry.translatedAt : null,
        lastOpenedAt: typeof entry.lastOpenedAt === "string" ? entry.lastOpenedAt : null,
        hasOriginal,
        types,
      }
      if (types.includes("reply")) {
        replies.push({ ...base, sessions: normalizeHistorySessions(entry) })
      }
      if (types.includes("clipboard")) {
        clipboard.push(base)
      }
    }
    return { replies, clipboard, sessions: buildSessionSummaries(replies) }
  }

  async listFiles() {
    let history
    try {
      history = JSON.parse(await readFile(join(this.filesRoot, "history.json"), "utf8"))
    } catch {
      return []
    }
    const entries = Array.isArray(history?.entries) ? history.entries : []
    const files = []
    for (const entry of entries) {
      if (!entry || !SOURCE_HASH_PATTERN.test(entry.sourceHash || "")) continue
      let translatedMarkdown
      try {
        const info = await stat(join(this.filesRoot, entry.sourceHash, "translation.md"))
        if (!info.isFile()) continue
      } catch {
        continue
      }
      let preview = typeof entry.preview === "string" ? entry.preview : ""
      if (!/[\u0600-\u06FF]/.test(preview)) {
        try {
          translatedMarkdown = await readFile(join(this.filesRoot, entry.sourceHash, "translation.md"), "utf8")
          preview = previewOf(translatedMarkdown)
        } catch {
          // Keep the stored preview if the archived translation cannot be read.
        }
      }
      let hasOriginal = false
      try {
        const sourceInfo = await stat(join(this.filesRoot, entry.sourceHash, "source.md"))
        hasOriginal = sourceInfo.isFile()
      } catch {
        hasOriginal = false
      }
      let originalPreview = preview
      if (hasOriginal) {
        try {
          originalPreview =
            originalPreviewOf(await readFile(join(this.filesRoot, entry.sourceHash, "source.md"), "utf8")) ||
            preview
        } catch {
          originalPreview = preview
        }
      }
      const sourcePath = typeof entry.sourcePath === "string" ? entry.sourcePath : ""
      files.push({
        sourceHash: entry.sourceHash,
        name: typeof entry.fileName === "string" && entry.fileName ? entry.fileName : basename(sourcePath) || entry.sourceHash.slice(0, 12),
        path: sourcePath,
        preview,
        originalPreview,
        translatedAt: typeof entry.translatedAt === "string" ? entry.translatedAt : null,
        lastOpenedAt: typeof entry.lastOpenedAt === "string" ? entry.lastOpenedAt : null,
        hasOriginal,
      })
    }
    return files
  }

  async getState() {
    const [skills, files, replyHistory, prompts] = await Promise.all([
      this.listSkills(),
      this.listFiles(),
      this.listReplyHistory(),
      listPrompts({ root: this.promptsRoot }),
    ])
    const preview = this.preview
      ? {
          ...this.preview,
          projectDirectory: undefined,
          source: undefined,
          files: Array.isArray(this.preview.files)
            ? this.preview.files.map((file) => ({ path: file.path, meta: file.meta }))
            : undefined,
        }
      : null
    return {
      skills,
      files,
      replies: replyHistory.replies,
      clipboard: replyHistory.clipboard,
      sessions: replyHistory.sessions,
      prompts,
      active: this.active
        ? { ...this.active, hasOriginal: Boolean(this.activeOriginal) }
        : null,
      completed: this.completed,
      preview,
      settings: this.settings,
    }
  }

  async handle(request, response) {
    const url = new URL(request.url || "/", "http://127.0.0.1")
    if (request.method === "POST" && url.pathname === "/api/preview") {
      try {
        const body = await readJsonBody(request)
        if (!this.respondPreview(body.id, body.action)) {
          sendJson(response, 409, { error: "Preview is no longer active" })
        } else {
          sendJson(response, 200, { ok: true })
        }
      } catch (error) {
        sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid preview response" })
      }
      return
    }
    if (url.pathname === "/api/prompts" && request.method === "GET") {
      sendJson(response, 200, { prompts: await listPrompts({ root: this.promptsRoot }) })
      return
    }
    if (url.pathname === "/api/prompts" && request.method === "POST") {
      try {
        const body = await readJsonBody(request, 1024 * 1024)
        const result = await createPrompt(body, { root: this.promptsRoot })
        sendJson(response, 201, { ok: true, ...result })
        this.broadcast()
      } catch (error) {
        sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid prompt" })
      }
      return
    }
    if (
      url.pathname.startsWith("/api/prompts/") &&
      (request.method === "PUT" || request.method === "DELETE")
    ) {
      let promptId = ""
      try {
        promptId = decodeURIComponent(url.pathname.slice("/api/prompts/".length))
      } catch {
        sendJson(response, 400, { error: "Invalid prompt id" })
        return
      }
      try {
        if (request.method === "PUT") {
          const body = await readJsonBody(request, 1024 * 1024)
          const result = await updatePrompt(promptId, body, { root: this.promptsRoot })
          sendJson(response, 200, { ok: true, ...result })
        } else {
          const result = await deletePrompt(promptId, { root: this.promptsRoot })
          sendJson(response, 200, { ok: true, ...result })
        }
        this.broadcast()
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid prompt"
        sendJson(response, message === "Prompt not found" ? 404 : 400, { error: message })
      }
      return
    }
    if (request.method === "POST" && url.pathname === "/api/open-file") {
      try {
        const body = await readJsonBody(request)
        const file = typeof body.file === "string" ? body.file.trim() : ""
        if (!file) {
          sendJson(response, 400, { error: "Missing file path" })
          return
        }
        const result = await this.openFile({
          file,
          line: Number.parseInt(body.line, 10) || 1,
          column: Number.parseInt(body.column, 10) || 1,
          projectDirectory:
            typeof body.projectDirectory === "string" ? body.projectDirectory : "",
          href: typeof body.href === "string" ? body.href : "",
          editorLinkTemplate: this.settings.editorLinkTemplate,
        })
        if (!result || result.opened === false) {
          sendJson(response, 502, { ok: false, ...(result || {}) })
        } else {
          sendJson(response, 200, { ok: true, ...result })
        }
      } catch (error) {
        sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid request" })
      }
      return
    }
    if (request.method === "POST" && url.pathname === "/api/settings") {
      try {
        const body = await readJsonBody(request)
        this.settings = await this.saveSettings({ ...this.settings, ...body })
        sendJson(response, 200, this.settings)
        this.broadcast()
      } catch (error) {
        sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid settings" })
      }
      return
    }
    if (request.method === "POST" && url.pathname === "/api/focus-ack") {
      try {
        const body = await readJsonBody(request)
        const id = typeof body.id === "string" ? body.id : ""
        const focused = body.focused === true
        if (id) this.settleFocusRequest(id, focused)
        sendJson(response, 200, { ok: true })
      } catch (error) {
        sendJson(response, 400, { error: error instanceof Error ? error.message : "Invalid focus response" })
      }
      return
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" })
      response.end("Method Not Allowed")
      return
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      sendHtml(response, 200, DASHBOARD_HTML)
      return
    }
    if (url.pathname === "/favicon.ico") {
      response.writeHead(204)
      response.end()
      return
    }
    if (url.pathname === "/api/active/original") {
      try {
        const html = await this.activeOriginalPage()
        if (!html) sendNotFound(response)
        else sendHtml(response, 200, html)
      } catch {
        sendNotFound(response)
      }
      return
    }
    if (request.method === "GET" && url.pathname === "/api/preview/markdown") {
      const id = url.searchParams.get("id")
      const index = Number.parseInt(url.searchParams.get("index") || "0", 10)
      const markdown = this.previewMarkdown(id, index)
      if (markdown === null) {
        sendNotFound(response)
        return
      }
      response.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      })
      response.end(markdown)
      return
    }
    if (request.method === "GET" && url.pathname === "/api/preview/page") {
      const id = url.searchParams.get("id")
      const index = Number.parseInt(url.searchParams.get("index") || "0", 10)
      const markdown = this.previewMarkdown(id, index)
      if (markdown === null) {
        sendNotFound(response)
        return
      }
      try {
        const cacheKey = `${this.preview.id}:${index}`
        let html = this.previewHtmlCache.get(cacheKey)
        if (!html) {
          const dir = detectMarkdownDirection(markdown)
          html = await buildHtml(markdown, {
            dir,
            lang: dir === "ltr" ? "en" : "ar",
            title: "Original preview",
            projectDirectory: this.preview?.projectDirectory,
            editorLinkTemplate: this.settings.editorLinkTemplate,
            readerTheme: this.settings.readerTheme,
            ...(await this.previewImageOptions(index)),
          })
          this.previewHtmlCache.set(cacheKey, html)
        }
        sendHtml(response, 200, html)
      } catch {
        sendHtml(response, 500, "<!doctype html><body>Preview failed</body>")
      }
      return
    }
    if (url.pathname === "/api/state") {
      sendJson(response, 200, await this.getState())
      return
    }
    if (url.pathname === "/api/settings") {
      sendJson(response, 200, this.settings)
      return
    }
    if (url.pathname === "/events") {
      await this.handleEvents(request, response)
      return
    }
    if (url.pathname.startsWith("/content/prompt/")) {
      let promptId = ""
      try {
        promptId = decodeURIComponent(url.pathname.slice("/content/prompt/".length))
      } catch {
        sendNotFound(response)
        return
      }
      try {
        const prompts = await listPrompts({ root: this.promptsRoot })
        const prompt = prompts.find((entry) => entry.id === promptId)
        if (!prompt) {
          sendNotFound(response)
          return
        }
        const dir = detectMarkdownDirection(prompt.body)
        const html = await buildHtml(prompt.body, {
          dir,
          lang: dir === "ltr" ? "en" : "ar",
          title: prompt.title,
          readerTheme: this.settings.readerTheme,
        })
        sendHtml(response, 200, html)
      } catch {
        sendNotFound(response)
      }
      return
    }
    if (url.pathname.startsWith("/content/skill/")) {
      const rest = url.pathname.slice("/content/skill/".length)
      const original = rest.endsWith("/original")
      const skillId = decodeURIComponent(original ? rest.slice(0, -"/original".length) : rest)
      if (!SKILL_ID_PATTERN.test(skillId)) {
        sendNotFound(response)
        return
      }
      try {
        if (original) {
          sendHtml(response, 200, await this.originalSkillHtml(skillId))
        } else {
          sendHtml(response, 200, await this.archivedSkillHtml(skillId))
        }
      } catch {
        sendNotFound(response)
      }
      return
    }
    if (url.pathname.startsWith("/content/reply/")) {
      const rest = url.pathname.slice("/content/reply/".length)
      const original = rest.endsWith("/original")
      const hash = decodeURIComponent(original ? rest.slice(0, -"/original".length) : rest)
      if (!SOURCE_HASH_PATTERN.test(hash)) {
        sendNotFound(response)
        return
      }
      try {
        if (original) {
          sendHtml(response, 200, await this.originalReplyHtml(hash))
        } else {
          let html = this.replyHtmlCache.get(hash)
          if (!html) {
            const markdown = await readFile(join(this.repliesRoot, hash, "translation.md"), "utf8")
            const projectDirectory = await replyProjectDirectory(this.repliesRoot, hash)
            html = await buildHtml(markdown, {
              projectDirectory,
              editorLinkTemplate: this.settings.editorLinkTemplate,
              readerTheme: this.settings.readerTheme,
            })
            this.replyHtmlCache.set(hash, html)
          }
          sendHtml(response, 200, html)
        }
      } catch {
        sendNotFound(response)
      }
      return
    }
    if (url.pathname.startsWith("/content/file/")) {
      const rest = url.pathname.slice("/content/file/".length)
      const original = rest.endsWith("/original")
      const hash = decodeURIComponent(original ? rest.slice(0, -"/original".length) : rest)
      if (!SOURCE_HASH_PATTERN.test(hash)) {
        sendNotFound(response)
        return
      }
      try {
        const projectDirectory = await fileProjectDirectory(this.filesRoot, hash)
        const sourcePath = await fileSourcePath(this.filesRoot, hash)
        const imageOptions = imageRenderOptions({ sourcePath, projectDirectory })
        if (original) {
          let html = this.originalFileHtmlCache.get(hash)
          if (!html) {
            const source = await readFile(join(this.filesRoot, hash, "source.md"), "utf8")
            const dir = detectMarkdownDirection(source)
            html = await buildHtml(source, {
              dir,
              lang: dir === "ltr" ? "en" : "ar",
              title: "Original source",
              projectDirectory,
              editorLinkTemplate: this.settings.editorLinkTemplate,
              readerTheme: this.settings.readerTheme,
              ...imageOptions,
            })
            this.originalFileHtmlCache.set(hash, html)
          }
          sendHtml(response, 200, html)
        } else {
          let html = this.fileHtmlCache.get(hash)
          if (!html) {
            const markdown = await readFile(join(this.filesRoot, hash, "translation.md"), "utf8")
            html = await buildHtml(markdown, {
              projectDirectory,
              editorLinkTemplate: this.settings.editorLinkTemplate,
              readerTheme: this.settings.readerTheme,
              ...imageOptions,
            })
            this.fileHtmlCache.set(hash, html)
          }
          sendHtml(response, 200, html)
        }
      } catch {
        sendNotFound(response)
      }
      return
    }
    sendNotFound(response)
  }

  async handleEvents(request, response) {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    })
    response.write("retry: 1500\n\n")
    this.clients.add(response)
    request.on("close", () => {
      this.clients.delete(response)
    })
    try {
      const state = await this.getState()
      if (!response.writableEnded) response.write(`data: ${JSON.stringify(state)}\n\n`)
    } catch {
      // The connection will retry if the state cannot be read.
    }
  }
}

export async function startDashboardServer(options = {}) {
  return new TrDashboard(options).start()
}
