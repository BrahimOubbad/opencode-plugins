import { createServer } from "node:http"
import { readFile, readdir, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve, basename } from "node:path"
import {
  buildHtml,
  CHECK_ICON_SVG,
  COPY_ICON_SVG,
  detectMarkdownDirection,
  jsonForScript,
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

const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SOURCE_HASH_PATTERN = /^[a-f0-9]{64}$/
const THEMES = new Set(["dark", "light", "system"])
const TABS = new Set(["all", "sessions", "skills", "files", "replies", "clipboard", "prompts"])
const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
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

const DASHBOARD_HTML = `<!doctype html>
<html lang="ar" dir="rtl" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>مركز ترجمات /tr</title>
<style>
:root {
  color-scheme: dark;
  --bg: #0b1017;
  --panel: #111821;
  --panel-2: #17212d;
  --border: #263342;
  --text: #e6edf3;
  --text-strong: #f0f6fc;
  --soft: #c9d1d9;
  --muted: #8b98a9;
  --accent: #6cb6ff;
  --accent-bg: rgba(108, 182, 255, 0.14);
  --accent-border: rgba(108, 182, 255, 0.3);
  --green: #7ee787;
  --subtle-bg: rgba(255, 255, 255, 0.06);
  --hover: rgba(255, 255, 255, 0.035);
  --panel-overlay: rgba(11, 16, 23, 0.78);
}
html[data-theme="light"] {
  color-scheme: light;
  --bg: #f6f8fa;
  --panel: #ffffff;
  --panel-2: #f3f6f9;
  --border: #d0d7de;
  --text: #1f2328;
  --text-strong: #1f2328;
  --soft: #4d5560;
  --muted: #6e7781;
  --accent: #0969da;
  --accent-bg: rgba(9, 105, 218, 0.1);
  --accent-border: rgba(9, 105, 218, 0.3);
  --green: #1a7f37;
  --subtle-bg: rgba(31, 35, 40, 0.06);
  --hover: rgba(9, 105, 218, 0.06);
  --panel-overlay: rgba(246, 248, 250, 0.86);
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); }
body {
  font-family: "Noto Naskh Arabic", "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif;
  font-size: 14px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}
button, input, select { font: inherit; }
.app { display: grid; grid-template-rows: 56px minmax(0, 1fr); height: 100vh; }
.topbar {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 0 22px;
  background: var(--panel);
  border-bottom: 1px solid var(--border);
}
.brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 18px; color: var(--text-strong); }
.brand-ar { white-space: nowrap; }
.brand-mark {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  background: linear-gradient(135deg, #2f81f7, #7ee787);
  color: #0b1017;
  font-size: 13px;
  font-weight: 900;
  direction: ltr;
}
.tabs { display: flex; gap: 6px; }
.tab {
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 7px 14px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 600;
}
.tab:hover { background: var(--hover); color: var(--text); }
.tab.active { background: var(--accent-bg); color: var(--text-strong); }
.top-actions { margin-inline-start: auto; display: flex; align-items: center; gap: 8px; }
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 260px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 9px;
  padding: 7px 11px;
  color: var(--muted);
}
.search input { width: 100%; border: 0; outline: 0; background: transparent; color: var(--text); font: inherit; }
.icon-btn {
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--soft);
  border-radius: 9px;
  padding: 7px 11px;
  cursor: pointer;
  white-space: nowrap;
}
.icon-btn:hover { border-color: var(--accent-border); color: var(--text-strong); }
.workspace { display: grid; grid-template-columns: 300px minmax(0, 1fr); min-height: 0; }
.sidebar {
  min-height: 0;
  overflow: auto;
  background: var(--panel);
  border-inline-end: 1px solid var(--border);
  padding: 16px 12px 28px;
}
.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 4px 6px 8px;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.count { background: var(--subtle-bg); border-radius: 999px; padding: 0 7px; font-size: 11px; direction: ltr; }
.side-group + .side-group { margin-top: 18px; }
.side-group[hidden] { display: none; }
.side-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--soft);
  text-align: start;
  padding: 8px 9px;
  border-radius: 8px;
  cursor: pointer;
}
.side-item:hover { background: var(--hover); }
.side-item.active { background: var(--accent-bg); border-color: var(--accent-border); color: var(--text-strong); }
.side-icon {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  flex: 0 0 26px;
  display: grid;
  place-items: center;
  background: var(--subtle-bg);
  font-size: 13px;
}
.side-main { min-width: 0; flex: 1; }
.side-name {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
  font-weight: 650;
  direction: ltr;
  text-align: start;
}
.side-name.reply { direction: auto; }
.side-meta {
  display: block;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.date-label { margin: 10px 8px 5px; color: var(--muted); font-size: 11px; }
.empty-list { margin: 6px 8px; color: var(--muted); font-size: 12px; }
.main { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 22px;
  border-bottom: 1px solid var(--border);
  background: var(--panel-overlay);
}
.crumb { color: var(--muted); font-size: 12px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crumb strong { color: var(--soft); }
.crumb-link { border: 0; background: transparent; color: var(--accent); padding: 0; cursor: pointer; font: inherit; }
.crumb-link:hover { text-decoration: underline; }
.toolbar-actions { margin-inline-start: auto; display: flex; align-items: center; gap: 8px; }
.toolbar .segment { padding: 2px; }
.toolbar .segment button { padding: 4px 10px; font-size: 12px; }
.toolbar .segment button:disabled { opacity: 0.4; cursor: default; }
.btn {
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--soft);
  border-radius: 7px;
  padding: 6px 12px;
  cursor: pointer;
  font-size: 12.5px;
}
.btn:hover { border-color: var(--accent-border); color: var(--text-strong); }
.btn:disabled { opacity: 0.45; cursor: default; }
.btn.primary { background: #1f6feb; border-color: #388bfd; color: #ffffff; }
.btn.primary:hover { border-color: #58a6ff; color: #ffffff; }
.preview-panel {
  position: absolute;
  inset: 0;
  z-index: 12;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  padding: 20px 24px 22px;
}
.preview-panel[hidden] { display: none; }
.preview-head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.preview-head-copy { min-width: 0; flex: 1; }
.preview-title { color: var(--text-strong); font-size: 18px; font-weight: 750; direction: ltr; text-align: start; }
.preview-subtitle { color: var(--muted); font-size: 12px; margin-top: 2px; }
.preview-badge {
  flex: 0 0 auto;
  border: 1px solid var(--accent-border);
  background: var(--accent-bg);
  color: var(--accent);
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 11.5px;
  font-weight: 650;
}
.preview-files { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.preview-files[hidden] { display: none; }
.preview-file {
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--muted);
  border-radius: 7px;
  padding: 4px 9px;
  cursor: pointer;
  font-size: 11.5px;
  direction: ltr;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-file:hover { border-color: var(--accent-border); color: var(--text); }
.preview-file.active { background: var(--accent-bg); border-color: var(--accent-border); color: var(--text-strong); }
.preview-frame {
  flex: 1;
  width: 100%;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel);
}
.preview-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.preview-foot .preview-status { flex: 1; min-width: 0; color: var(--muted); font-size: 11.5px; }
.preview-foot .btn { min-width: 100px; }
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
  padding: 10px 22px;
  background: linear-gradient(90deg, var(--accent-bg), var(--panel));
  border-bottom: 1px solid var(--accent-border);
}
.loading-strip[hidden] { display: none; }
.spinner {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid var(--accent-bg);
  border-top-color: var(--accent);
  animation: spin 0.8s linear infinite;
  flex: 0 0 18px;
}
@keyframes spin { to { transform: rotate(360deg); } }
.loading-copy { flex: 1; min-width: 0; }
.loading-copy strong { display: block; font-size: 12.5px; direction: ltr; text-align: start; color: var(--text-strong); }
.loading-copy span { display: block; color: var(--soft); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.loading-track { height: 4px; width: 180px; flex: 0 0 180px; background: var(--subtle-bg); border-radius: 999px; overflow: hidden; }
.loading-track i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, var(--accent), var(--green)); transition: width 160ms ease; }
.loading-track.indeterminate i { width: 38% !important; animation: slide 1.15s ease-in-out infinite; }
@keyframes slide { 0% { transform: translateX(0); } 50% { transform: translateX(160%); } 100% { transform: translateX(0); } }
.content { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
.empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px;
  text-align: center;
  color: var(--muted);
}
.empty-state[hidden] { display: none; }
.empty-state h1 { margin: 0 0 8px; color: var(--text-strong); font-size: 26px; }
.empty-state p { margin: 0; max-width: 470px; }
.session-panel { flex: 1; min-height: 0; overflow: auto; padding: 22px 24px; }
.session-panel[hidden] { display: none; }
.session-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 14px; flex-wrap: wrap; }
.session-head h2 { margin: 0; color: var(--text-strong); font-size: 20px; direction: auto; }
.session-head span { color: var(--muted); font-size: 12px; }
.session-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
.session-card { display: flex; flex-direction: column; gap: 6px; text-align: start; border: 1px solid var(--border); background: var(--panel); color: var(--soft); border-radius: 10px; padding: 12px 13px; cursor: pointer; }
.session-card:hover { border-color: var(--accent-border); background: var(--hover); color: var(--text-strong); }
.session-card-preview { font-size: 13px; line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; direction: auto; }
.session-card-meta { font-size: 11px; color: var(--muted); }
#content-frame { flex: 1; width: 100%; min-height: 0; border: 0; background: var(--bg); }
#content-frame[hidden] { display: none; }
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 22px;
  background: rgba(0, 0, 0, 0.42);
  backdrop-filter: blur(2px);
}
.modal-backdrop[hidden] { display: none; }
.modal {
  width: min(520px, 100%);
  max-height: min(680px, 90vh);
  overflow: auto;
  background: var(--panel);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.32);
  padding: 20px 22px 22px;
}
.modal-head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.modal-head h2 { margin: 0; font-size: 18px; color: var(--text-strong); }
.modal-head .close { margin-inline-start: auto; }
.modal-sub { margin: 0 0 18px; color: var(--muted); font-size: 12.5px; }
.setting { padding: 13px 0; border-top: 1px solid var(--border); }
.setting:first-of-type { border-top: 0; padding-top: 4px; }
.setting-title { display: block; color: var(--text-strong); font-size: 13px; font-weight: 650; margin-bottom: 7px; }
.setting-help { margin: 5px 0 0; color: var(--muted); font-size: 11.5px; }
.notify-permission { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; color: var(--muted); font-size: 11.5px; }
.notify-permission[hidden] { display: none; }
.notify-permission .btn { padding: 4px 10px; font-size: 11.5px; }
.template-input {
  width: 100%;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  border-radius: 8px;
  padding: 7px 10px;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11.5px;
  direction: ltr;
  text-align: left;
}
.template-input:focus { outline: none; border-color: var(--accent-border); }
.btn.danger { border-color: rgba(248, 81, 73, 0.45); color: #ff7b72; }
.btn.danger:hover { border-color: #ff7b72; color: #ffb4ae; }
.prompt-actions { display: flex; align-items: center; gap: 6px; }
.prompt-actions[hidden] { display: none; }
.prompt-new-btn { width: 100%; margin-bottom: 8px; }
.prompt-editor { flex: 1; min-height: 0; overflow: auto; padding: 22px 24px; display: flex; flex-direction: column; gap: 14px; }
.prompt-editor[hidden] { display: none; }
.prompt-editor-head h2 { margin: 0; color: var(--text-strong); font-size: 20px; }
.prompt-field { display: flex; flex-direction: column; gap: 6px; color: var(--muted); font-size: 12px; }
.prompt-body-input {
  width: 100%;
  min-height: 260px;
  flex: 1;
  resize: vertical;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  border-radius: 9px;
  padding: 11px 12px;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.7;
}
.prompt-body-input:focus { outline: none; border-color: var(--accent-border); }
.prompt-editor-foot { display: flex; align-items: center; gap: 8px; }
.prompt-editor-error { flex: 1; color: #ff7b72; font-size: 12px; }
.segment { display: inline-flex; gap: 4px; background: var(--bg); border: 1px solid var(--border); border-radius: 9px; padding: 3px; }
.segment button {
  border: 0;
  background: transparent;
  color: var(--muted);
  border-radius: 6px;
  padding: 5px 12px;
  cursor: pointer;
  font-size: 12.5px;
}
.segment button.active { background: var(--accent-bg); color: var(--text-strong); font-weight: 650; }
.checkbox-row { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.checkbox-row input { margin-top: 4px; accent-color: var(--accent); }
.checkbox-row strong { display: block; font-size: 13px; color: var(--text-strong); }
.checkbox-row span { display: block; color: var(--muted); font-size: 11.5px; }
.modal-foot { display: flex; align-items: center; gap: 10px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); color: var(--muted); font-size: 11.5px; }
.modal-foot .btn { margin-inline-start: auto; }
@media (max-width: 900px) { .search { width: 170px; } .brand-ar { display: none; } }
@media (max-width: 760px) {
  .workspace { grid-template-columns: 1fr; grid-template-rows: minmax(0, 34vh) minmax(0, 1fr); }
  .sidebar { border-inline-end: 0; border-bottom: 1px solid var(--border); }
  .topbar { padding: 0 12px; gap: 8px; }
  .tab { padding: 6px 9px; font-size: 12px; }
  .search { width: 130px; }
  .icon-btn .label { display: none; }
}
</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="brand"><span class="brand-mark">/tr</span><span class="brand-ar">مركز الترجمات</span></div>
    <nav class="tabs" aria-label="تصفية المحتوى">
      <button class="tab active" data-tab="all" type="button">الكل</button>
      <button class="tab" data-tab="sessions" type="button">الجلسات</button>
      <button class="tab" data-tab="replies" type="button">سجل الردود</button>
      <button class="tab" data-tab="clipboard" type="button">الحافظة</button>
      <button class="tab" data-tab="prompts" type="button">المطالبات</button>
      <button class="tab" data-tab="skills" type="button">المهارات</button>
      <button class="tab" data-tab="files" type="button">الملفات</button>
    </nav>
    <div class="top-actions">
      <label class="search"><span>⌕</span><input id="search-input" placeholder="ابحث في الترجمات…"></label>
      <button class="icon-btn" id="settings-open" type="button">⚙ <span class="label">الإعدادات</span></button>
    </div>
  </header>

  <div class="workspace">
    <aside class="sidebar">
      <div class="side-group" id="sessions-group" hidden>
        <div class="section-title"><span>الجلسات</span><span class="count" id="sessions-count">0</span></div>
        <div id="sessions-list"></div>
      </div>
      <div class="side-group" id="skills-group">
        <div class="section-title"><span>المهارات المترجمة</span><span class="count" id="skills-count">0</span></div>
        <div id="skills-list"></div>
      </div>
      <div class="side-group" id="files-group">
        <div class="section-title"><span>الملفات المترجمة</span><span class="count" id="files-count">0</span></div>
        <div id="files-list"></div>
      </div>
      <div class="side-group" id="replies-group">
        <div class="section-title"><span>سجل الردود</span><span class="count" id="replies-count">0</span></div>
        <div id="replies-list"></div>
      </div>
      <div class="side-group" id="clipboard-group">
        <div class="section-title"><span>الحافظة</span><span class="count" id="clipboard-count">0</span></div>
        <div id="clipboard-list"></div>
      </div>
      <div class="side-group" id="prompts-group" hidden>
        <div class="section-title"><span>المطالبات</span><span class="count" id="prompts-count">0</span></div>
        <button class="btn prompt-new-btn" id="prompt-new" type="button">+ مطالبة جديدة</button>
        <div id="prompts-list"></div>
      </div>
    </aside>

    <main class="main">
      <div class="toolbar">
        <div class="crumb">الرئيسية / <strong id="crumb">اختر ترجمة</strong></div>
        <div class="toolbar-actions">
          <div class="segment" id="mode-toggle" hidden>
            <button type="button" data-view-mode="translated" class="active">الترجمة</button>
            <button type="button" data-view-mode="original">الأصل</button>
          </div>
          <div class="prompt-actions" id="prompt-actions" hidden>
            <button class="btn" id="prompt-copy" type="button">نسخ</button>
            <button class="btn" id="prompt-edit" type="button">تعديل</button>
            <button class="btn danger" id="prompt-delete" type="button">حذف</button>
          </div>
          <button class="btn" id="open-full" type="button" disabled>فتح الصفحة كاملة</button>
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
        <section class="preview-panel" id="preview-panel" hidden aria-label="معاينة النص قبل الترجمة">
          <div class="preview-head">
            <div class="preview-head-copy">
              <div class="preview-title" id="preview-title" dir="auto"></div>
              <div class="preview-subtitle" id="preview-subtitle"></div>
            </div>
            <span class="preview-badge">معاينة قبل الترجمة</span>
          </div>
          <div class="preview-files" id="preview-files" hidden></div>
          <iframe class="preview-frame" id="preview-frame" title="معاينة النص قبل الترجمة"></iframe>
          <div class="preview-foot">
            <span class="preview-status" id="preview-status">راجع النص الأصلي قبل إرساله إلى الترجمة.</span>
            <button class="btn copy-icon-btn" id="preview-copy" type="button" title="نسخ Markdown" aria-label="نسخ Markdown">${COPY_ICON_SVG}</button>
            <button class="btn" id="preview-cancel" type="button">إلغاء</button>
            <button class="btn primary" id="preview-confirm" type="button">ترجمة الآن</button>
          </div>
        </section>
        <div class="empty-state" id="empty-state">
          <h1>مركز ترجمات /tr</h1>
          <p>اختر مهارة أو رداً مترجماً من القائمة لعرضه هنا. تظهر حالة الترجمة الجارية في هذه النافذة أيضاً.</p>
        </div>
        <section class="session-panel" id="session-panel" hidden aria-label="ترجمات الجلسة">
          <div class="session-head">
            <h2 id="session-title"></h2>
            <span id="session-meta"></span>
          </div>
          <div class="session-cards" id="session-cards"></div>
        </section>
        <section class="prompt-editor" id="prompt-editor" hidden aria-label="محرر المطالبة">
          <div class="prompt-editor-head">
            <h2 id="prompt-editor-title">مطالبة جديدة</h2>
          </div>
          <label class="prompt-field">
            <span>العنوان (اختياري)</span>
            <input class="template-input" id="prompt-title-input" type="text" dir="auto" placeholder="اتركه فارغاً لاستخدام أول سطر من المطالبة">
          </label>
          <label class="prompt-field">
            <span>نص المطالبة (Markdown)</span>
            <textarea class="prompt-body-input" id="prompt-body-input" dir="auto" rows="14" spellcheck="false"></textarea>
          </label>
          <div class="prompt-editor-foot">
            <span class="prompt-editor-error" id="prompt-editor-error"></span>
            <button class="btn" id="prompt-cancel" type="button">إلغاء</button>
            <button class="btn primary" id="prompt-save" type="button">حفظ</button>
          </div>
        </section>
        <iframe id="content-frame" title="محتوى الترجمة" hidden></iframe>
      </div>
    </main>
  </div>
</div>

<div class="modal-backdrop" id="settings-modal" hidden>
  <section class="modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
    <div class="modal-head">
      <h2 id="settings-title">إعدادات مركز الترجمات</h2>
      <button class="btn close" id="settings-close" type="button">إغلاق</button>
    </div>
    <p class="modal-sub">تُحفظ الإعدادات محلياً وتُطبّق على واجهة لوحة التحكم.</p>

    <div class="setting">
      <span class="setting-title">المظهر</span>
      <div class="segment" id="theme-options">
        <button type="button" data-theme-value="dark">داكن</button>
        <button type="button" data-theme-value="light">فاتح</button>
        <button type="button" data-theme-value="system">تلقائي</button>
      </div>
      <p class="setting-help">مظهر واجهة لوحة التحكم. «تلقائي» يتبع إعداد نظام التشغيل.</p>
    </div>

    <div class="setting">
      <span class="setting-title">التبويب الافتراضي</span>
      <div class="segment" id="tab-options">
        <button type="button" data-tab-value="all">الكل</button>
        <button type="button" data-tab-value="sessions">الجلسات</button>
        <button type="button" data-tab-value="replies">سجل الردود</button>
        <button type="button" data-tab-value="clipboard">الحافظة</button>
        <button type="button" data-tab-value="prompts">المطالبات</button>
        <button type="button" data-tab-value="skills">المهارات</button>
        <button type="button" data-tab-value="files">الملفات</button>
      </div>
      <p class="setting-help">التصنيف الذي يظهر عند فتح لوحة التحكم.</p>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="auto-select">
        <span>
          <strong>تحديد أحدث ترجمة تلقائياً</strong>
          <span>عند اكتمال ترجمة جديدة، اعرضها مباشرة في منطقة المحتوى.</span>
        </span>
      </label>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="preview-toggle">
        <span>
          <strong>معاينة النص قبل الترجمة</strong>
          <span>اعرض النص الأصلي واطلب التأكيد قبل إرساله إلى النموذج.</span>
        </span>
      </label>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="focus-browser-toggle">
        <span>
          <strong>إحضار نافذة المتصفح إلى الأمام عند تشغيل /tr</strong>
          <span>عند تشغيل /tr، افتح لوحة التحكم أو أحضر نافذة المتصفح المفتوحة إلى الأمام.</span>
        </span>
      </label>
    </div>

    <div class="setting">
      <label class="checkbox-row">
        <input type="checkbox" id="notify-toggle">
        <span>
          <strong>التنبيه عند انتهاء الترجمة</strong>
          <span>اعرض إشعار المتصفح وشغّل صوت «Translate is done» عند اكتمال ترجمة جديدة.</span>
        </span>
      </label>
      <div class="notify-permission" id="notify-permission" hidden>
        <span id="notify-permission-status"></span>
        <button class="btn" id="notify-permission-button" type="button">تفعيل إشعارات المتصفح</button>
      </div>
    </div>

    <div class="setting">
      <label class="setting-title" for="editor-template">رابط فتح الملف في المحرر</label>
      <input class="template-input" id="editor-template" type="text" spellcheck="false" autocomplete="off" dir="ltr" placeholder="jetbrains://studio/navigate/reference?project={project}&amp;path={relativePath}:{line}:{column}">
      <p class="setting-help">المتغيرات: {file}، {relativePath}، {project}، {line}، {column}. يُفتح الملف افتراضياً في Android Studio عبر أداة المحرر، وعند تخصيص القالب يُفتح عبر مخطط النظام.</p>
    </div>

    <div class="modal-foot">
      <span id="settings-status">تُحفظ التغييرات تلقائياً</span>
      <button class="btn" id="settings-done" type="button">تم</button>
    </div>
  </section>
</div>

<script>
(() => {
  const DEFAULT_SETTINGS = { theme: "dark", defaultTab: "all", autoSelectLatest: true, previewBeforeTranslate: true, focusBrowserOnRun: true, notifyOnFinish: true, editorLinkTemplate: ${jsonForScript(DEFAULT_EDITOR_LINK_TEMPLATE)} };
  const sessionsGroup = document.getElementById("sessions-group");
  const skillsGroup = document.getElementById("skills-group");
  const filesGroup = document.getElementById("files-group");
  const repliesGroup = document.getElementById("replies-group");
  const clipboardGroup = document.getElementById("clipboard-group");
  const promptsGroup = document.getElementById("prompts-group");
  const sessionsList = document.getElementById("sessions-list");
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
  const sessionPanel = document.getElementById("session-panel");
  const sessionTitleEl = document.getElementById("session-title");
  const sessionMetaEl = document.getElementById("session-meta");
  const sessionCardsEl = document.getElementById("session-cards");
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
  const previewCancel = document.getElementById("preview-cancel");
  const previewConfirm = document.getElementById("preview-confirm");
  const settingsModal = document.getElementById("settings-modal");
  const settingsOpen = document.getElementById("settings-open");
  const settingsClose = document.getElementById("settings-close");
  const settingsDone = document.getElementById("settings-done");
  const settingsStatus = document.getElementById("settings-status");
  const themeOptions = document.getElementById("theme-options");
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

  const systemDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  const resolvedTheme = (theme) => {
    if (theme === "system") return systemDark && systemDark.matches ? "dark" : "light";
    return theme === "light" ? "light" : "dark";
  };

  const formatDate = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" });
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
    if (key === dayKey(now)) return "اليوم";
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (key === dayKey(yesterday)) return "أمس";
    return date.toLocaleDateString("ar", { day: "numeric", month: "short", year: "numeric" });
  };

  const matchesSearch = (text) => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return true;
    return String(text).toLowerCase().includes(query);
  };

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
    if (!session) return "بدون جلسة";
    if (typeof session.title === "string" && session.title.trim()) return session.title.trim();
    if (typeof session.id === "string" && session.id) return session.id.slice(0, 8);
    return "بدون جلسة";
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
    if (sessions.length === 0) return "بدون جلسة";
    return sessions
      .map((item) => {
        if (!item) return "";
        if (typeof item.title === "string" && item.title.trim()) return item.title.trim();
        return typeof item.id === "string" ? item.id.slice(0, 8) : "";
      })
      .filter(Boolean)
      .join("، ");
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
      notifyPermissionStatus.textContent = "المتصفح لا يدعم إشعارات سطح المكتب؛ سيُستخدم الصوت فقط.";
      notifyPermissionButton.hidden = true;
      return;
    }
    const permission = Notification.permission;
    notifyPermission.hidden = false;
    if (permission === "granted") {
      notifyPermissionStatus.textContent = "إشعارات المتصفح مفعّلة.";
      notifyPermissionButton.hidden = true;
    } else if (permission === "denied") {
      notifyPermissionStatus.textContent = "إشعارات المتصفح محظورة من إعدادات المتصفح.";
      notifyPermissionButton.hidden = true;
    } else {
      notifyPermissionStatus.textContent = "لم يتم منح إذن الإشعارات بعد.";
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
    select(kind, id);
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

  const applySettings = (next) => {
    settings = { ...DEFAULT_SETTINGS, ...(next || {}) };
    document.documentElement.dataset.theme = resolvedTheme(settings.theme);
    for (const button of themeOptions.querySelectorAll("[data-theme-value]")) {
      const active = button.dataset.themeValue === settings.theme;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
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
    iconEl.textContent = icon;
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
      empty.textContent = allItems.length === 0 ? emptyWhenNone : "لا توجد نتائج مطابقة";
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
      const title = item.preview || item.sourceHash.slice(0, 12);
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

    const visibleSessions = state.sessions.filter(
      (session) =>
        matchesSearch(sessionTitle(session)) ||
        state.replies.some(
          (reply) =>
            replyInSession(reply, session) &&
            matchesSearch((reply.preview || "") + " " + reply.sourceHash),
        ),
    );
    sessionsCount.textContent = String(visibleSessions.length);
    sessionsList.replaceChildren();
    if (visibleSessions.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent =
        state.sessions.length === 0 ? "لا توجد جلسات مترجمة بعد" : "لا توجد نتائج مطابقة";
      sessionsList.append(empty);
    } else {
      for (const session of visibleSessions) {
        const key = sessionKey(session);
        const active = Boolean(selectedSessionKey === key);
        const meta =
          String(session.count || 0) +
          " رد" +
          (session.lastActivity ? " · " + formatDate(session.lastActivity) : "");
        sessionsList.append(
          makeSideItem("🗂", sessionTitle(session), meta, active, () => openSession(key), true),
        );
      }
    }

    const visibleSkills = state.skills.filter((skill) => matchesSearch(skill.id));
    skillsCount.textContent = String(visibleSkills.length);
    skillsList.replaceChildren();
    if (visibleSkills.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = state.skills.length === 0 ? "لا توجد مهارات مترجمة بعد" : "لا توجد نتائج مطابقة";
      skillsList.append(empty);
    } else {
      for (const skill of visibleSkills) {
        const active = Boolean(selected && selected.kind === "skill" && selected.id === skill.id);
        const meta = (skill.fileCount || 0) + " ملف" + (skill.updatedAt ? " · " + formatDate(skill.updatedAt) : "");
        skillsList.append(makeSideItem("⚡", "@" + skill.id, meta, active, () => select("skill", skill.id), false));
      }
    }

    const visibleFiles = state.files.filter((file) => matchesSearch((file.name || "") + " " + (file.path || "")));
    filesCount.textContent = String(visibleFiles.length);
    filesList.replaceChildren();
    if (visibleFiles.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = state.files.length === 0 ? "لا توجد ملفات مترجمة بعد" : "لا توجد نتائج مطابقة";
      filesList.append(empty);
    } else {
      for (const file of visibleFiles) {
        const active = Boolean(selected && selected.kind === "file" && selected.id === file.sourceHash);
        const meta = (file.path || "") + (file.lastOpenedAt || file.translatedAt ? " · " + formatDate(file.lastOpenedAt || file.translatedAt) : "");
        filesList.append(makeSideItem("📄", file.name || file.sourceHash.slice(0, 12), meta, active, () => select("file", file.sourceHash), false));
      }
    }

    const visibleReplies = state.replies.filter((reply) => matchesSearch(reply.preview || reply.sourceHash));
    renderDatedList({
      container: repliesList,
      countEl: repliesCount,
      allItems: state.replies,
      visibleItems: visibleReplies,
      emptyWhenNone: "لا توجد ردود مترجمة بعد",
      icon: "💬",
      kind: "reply",
      metaFor: (reply) => {
        const date = formatDate(reply.lastOpenedAt || reply.translatedAt);
        const sessionLabel = replySessionLabel(reply);
        return (date ? date + " · " : "") + sessionLabel;
      },
    });

    const visibleClipboard = state.clipboard.filter((item) => matchesSearch(item.preview || item.sourceHash));
    renderDatedList({
      container: clipboardList,
      countEl: clipboardCount,
      allItems: state.clipboard,
      visibleItems: visibleClipboard,
      emptyWhenNone: "لا توجد نصوص مترجمة بعد",
      icon: "📋",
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
        state.prompts.length === 0 ? "لا توجد مطالبات محفوظة بعد" : "لا توجد نتائج مطابقة";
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
            "📝",
            prompt.title || "مطالبة",
            formatDate(prompt.updatedAt),
            active,
            () => selectPrompt(prompt.id),
            true,
          ),
        );
      }
    }
  };

  const setFrameSource = (source) => {
    if (frame.dataset.src === source) return;
    frame.dataset.src = source;
    frame.src = source;
  };

  const updateFrameSource = () => {
    if (!selected) return;
    const contentKind = selected.kind === "clipboard" ? "reply" : selected.kind;
    const base = "/content/" + contentKind + "/" + encodeURIComponent(selected.id);
    setFrameSource(viewMode === "original" ? base + "/original" : base);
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
            "ملف · " + (file && (file.path || file.name) ? file.path || file.name : id.slice(0, 12)),
          ),
        );
      } else if (kind === "clipboard") {
        const item = state.clipboard.find((entry) => entry.sourceHash === id);
        crumb.append(
          document.createTextNode(
            "الحافظة · " + (item && item.preview ? item.preview.slice(0, 58) : id.slice(0, 12)),
          ),
        );
      } else {
        const reply =
          state.replies.find((item) => item.sourceHash === id) ||
          state.clipboard.find((item) => item.sourceHash === id);
        const prefix = session ? "" : "سجل الردود · ";
        crumb.append(
          document.createTextNode(
            prefix + (reply && reply.preview ? reply.preview.slice(0, 58) : id.slice(0, 12)),
          ),
        );
      }
      return;
    }
    if (promptEditor) {
      crumb.textContent =
        "المطالبات / " + (promptEditor.mode === "edit" ? "تعديل مطالبة" : "مطالبة جديدة");
      return;
    }
    if (selectedPromptId) {
      const prompt = promptById(selectedPromptId);
      crumb.textContent = "المطالبات / " + (prompt ? prompt.title : selectedPromptId);
      return;
    }
    if (selectedSessionKey) {
      const session = state.sessions.find((item) => sessionKey(item) === selectedSessionKey);
      crumb.textContent = "الجلسات / " + (session ? sessionTitle(session) : selectedSessionKey);
      return;
    }
    crumb.textContent = "اختر ترجمة";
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
      button.title = isOriginal && !originalAvailable ? "النص الأصلي غير محفوظ لهذه الترجمة" : "";
    }
  };

  const select = (kind, id, fromSessionKey = null) => {
    if (!has(kind, id)) return;
    const changed = !selected || selected.kind !== kind || selected.id !== id;
    selected = { kind, id };
    selectedSessionKey = fromSessionKey || null;
    selectedPromptId = null;
    promptEditor = null;
    promptEditorPanel.hidden = true;
    promptActions.hidden = true;
    if (changed) viewMode = "translated";
    showingActiveOriginal = null;
    sessionPanel.hidden = true;
    updateFrameSource();
    frame.hidden = false;
    emptyState.hidden = true;
    openFull.disabled = false;
    renderCrumb();
    window.history.replaceState(null, "", "#" + kind + "=" + encodeURIComponent(id));
    renderLists();
    updateModeToggle();
    renderSessionPanel();
    renderPromptView();
  };

  const clearSelection = () => {
    selected = null;
    selectedSessionKey = null;
    selectedPromptId = null;
    promptEditor = null;
    viewMode = "translated";
    showingActiveOriginal = null;
    sessionPanel.hidden = true;
    promptEditorPanel.hidden = true;
    promptActions.hidden = true;
    frame.hidden = true;
    setFrameSource("about:blank");
    emptyState.hidden = false;
    openFull.disabled = true;
    modeToggle.hidden = true;
    renderCrumb();
    renderLists();
    renderPromptView();
  };

  const renderSessionPanel = () => {
    const activeKey =
      !selected && !selectedPromptId && !promptEditor && !showingActiveOriginal
        ? selectedSessionKey
        : null;
    if (!activeKey) {
      sessionPanel.hidden = true;
      return;
    }
    const session = state.sessions.find((item) => sessionKey(item) === activeKey);
    if (!session) {
      sessionPanel.hidden = true;
      return;
    }
    const allReplies = state.replies.filter((reply) => replyInSession(reply, session));
    const titleMatched = matchesSearch(sessionTitle(session));
    const visibleReplies =
      !searchQuery.trim() || titleMatched
        ? allReplies
        : allReplies.filter((reply) =>
            matchesSearch((reply.preview || "") + " " + reply.sourceHash),
          );
    sessionPanel.hidden = false;
    frame.hidden = true;
    emptyState.hidden = true;
    sessionTitleEl.textContent = sessionTitle(session);
    sessionMetaEl.textContent =
      String(allReplies.length) +
      " ترجمة" +
      (session.lastActivity ? " · " + formatDate(session.lastActivity) : "");
    sessionCardsEl.replaceChildren();
    if (visibleReplies.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent =
        allReplies.length === 0 ? "لا توجد ردود مترجمة في هذه الجلسة" : "لا توجد نتائج مطابقة";
      sessionCardsEl.append(empty);
      return;
    }
    for (const reply of visibleReplies) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "session-card";
      const preview = document.createElement("span");
      preview.className = "session-card-preview";
      preview.dir = "auto";
      preview.textContent = reply.preview || reply.sourceHash.slice(0, 12);
      const meta = document.createElement("span");
      meta.className = "session-card-meta";
      meta.textContent = formatDate(reply.lastOpenedAt || reply.translatedAt);
      card.append(preview, meta);
      card.addEventListener("click", () => select("reply", reply.sourceHash, activeKey));
      sessionCardsEl.append(card);
    }
  };

  const openSession = (key) => {
    if (!state.sessions.some((session) => sessionKey(session) === key)) return;
    selected = null;
    selectedPromptId = null;
    promptEditor = null;
    selectedSessionKey = key;
    viewMode = "translated";
    showingActiveOriginal = null;
    frame.hidden = true;
    promptEditorPanel.hidden = true;
    promptActions.hidden = true;
    setFrameSource("about:blank");
    emptyState.hidden = true;
    openFull.disabled = true;
    modeToggle.hidden = true;
    window.history.replaceState(null, "", "#session=" + encodeURIComponent(key));
    renderCrumb();
    renderLists();
    renderSessionPanel();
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
      sessionPanel.hidden = true;
      frame.hidden = true;
      emptyState.hidden = true;
      openFull.disabled = true;
      modeToggle.hidden = true;
      promptEditorTitle.textContent =
        promptEditor.mode === "edit" ? "تعديل المطالبة" : "مطالبة جديدة";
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
    sessionPanel.hidden = true;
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
    renderSessionPanel();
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
    renderSessionPanel();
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
      promptEditor.error = "نص المطالبة مطلوب";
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
      if (!response.ok) throw new Error(result.error || "فشل حفظ المطالبة");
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
    if (!window.confirm("حذف هذه المطالبة؟")) return;
    promptSaving = true;
    try {
      const response = await fetch(
        "/api/prompts/" + encodeURIComponent(selectedPromptId),
        { method: "DELETE" },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "فشل حذف المطالبة");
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
    promptCopy.textContent = copied ? "تم النسخ" : "تعذر النسخ";
    promptCopyResetTimer = setTimeout(() => {
      promptCopy.textContent = "نسخ";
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
      previewStatus.textContent = "راجع النص الأصلي قبل إرساله إلى الترجمة.";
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
      previewStatus.textContent = copied ? "تم نسخ Markdown" : "تعذر نسخ Markdown";
      previewCopy.innerHTML = copied ? previewCheckIcon : previewCopyIcon;
      previewCopy.title = copied ? "تم النسخ" : "تعذر النسخ";
      previewCopy.setAttribute("aria-label", previewCopy.title);
      setTimeout(() => {
        previewCopy.innerHTML = previewCopyIcon;
        previewCopy.title = "نسخ Markdown";
        previewCopy.setAttribute("aria-label", "نسخ Markdown");
        if (state.preview && state.preview.id === preview.id) {
          previewStatus.textContent = "راجع النص الأصلي قبل إرساله إلى الترجمة.";
        }
      }, 2000);
    } catch {
      previewStatus.textContent = "تعذر نسخ Markdown";
    }
  };

  const respondPreview = (action) => {
    if (!state.preview || previewBusy) return;
    previewBusy = true;
    previewConfirm.disabled = previewBusy;
    previewCancel.disabled = previewBusy;
    previewCopy.disabled = previewBusy;
    previewStatus.textContent = action === "translate" ? "جاري بدء الترجمة…" : "جاري الإلغاء…";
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
        previewStatus.textContent = "تعذر تنفيذ الطلب، حاول مرة أخرى.";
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
    if (!initialized) {
      initialized = true;
      currentTab = settings.defaultTab || "all";
      const fromHash = hashSelection();
      if (fromHash && fromHash.kind === "session") {
        if (state.sessions.some((session) => sessionKey(session) === fromHash.id)) {
          selectedSessionKey = fromHash.id;
        }
      } else if (fromHash && fromHash.kind === "prompt") {
        if (fromHash.id === "new") {
          promptEditor = { mode: "new", id: null, title: "", body: "", error: "" };
        } else if (promptById(fromHash.id)) {
          selectedPromptId = fromHash.id;
        }
      } else if (fromHash && has(fromHash.kind, fromHash.id)) {
        selected = fromHash;
      }
      if (settings.notifyOnFinish !== false) requestNotifyPermission();
    }

    renderLoading();
    renderPreview();

    const completedIsInitial = !completedInitialized;
    if (state.completed && state.completed.key !== lastCompletedKey) {
      const completed = state.completed;
      lastCompletedKey = completed.key;
      if (settings.autoSelectLatest !== false && !promptEditor) {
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
        if (recent && has(recent.kind, recent.id)) select(recent.kind, recent.id);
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
        sessionPanel.hidden = true;
        setFrameSource("/api/active/original?job=" + encodeURIComponent(activeKey));
        frame.hidden = false;
        emptyState.hidden = true;
        openFull.disabled = false;
        crumb.textContent = (active.title || "/tr") + " · النص الأصلي";
      }
      renderLists();
      updateModeToggle();
      renderSessionPanel();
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
      } else if (selectedSessionKey || selectedPromptId || promptEditor) {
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
    renderSessionPanel();
    renderPromptView();
  };

  const saveSettings = (patch) => {
    const next = { ...settings, ...patch };
    applySettings(next);
    settingsStatus.textContent = "جاري الحفظ…";
    fetch("/api/settings", {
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
        settingsStatus.textContent = "تم الحفظ";
      })
      .catch(() => {
        settingsStatus.textContent = "فشل حفظ الإعدادات";
        applySettings(state.settings);
      });
  };

  const openSettings = () => {
    settingsModal.hidden = false;
    settingsStatus.textContent = "تُحفظ التغييرات تلقائياً";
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
      renderSessionPanel();
      renderPromptView();
    });
  }
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    renderLists();
    renderSessionPanel();
    renderPromptView();
  });
  openFull.addEventListener("click", () => {
    if (!frame.hidden && frame.src && frame.src !== "about:blank") {
      window.open(frame.src, "_blank", "noopener");
    }
  });
  modeToggle.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-view-mode]") : null;
    if (!button || button.disabled) return;
    viewMode = button.dataset.viewMode === "original" ? "original" : "translated";
    updateFrameSource();
    updateModeToggle();
  });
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
      if (!legacy) legacy = { id: null, title: "بدون جلسة", count: 0, lastActivity: null, time: 0 }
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
      if (typeof original.markdown === "string" && original.markdown.trim()) {
        this.activeOriginal = { markdown: original.markdown, projectDirectory }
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
    }
    if (typeof this.activeOriginal.markdown === "string") {
      const markdown = this.activeOriginal.markdown
      const dir = detectMarkdownDirection(markdown)
      const html = await buildHtml(markdown, {
        ...renderOptions,
        dir,
        lang: dir === "ltr" ? "en" : "ar",
        title: "النص الأصلي",
      })
      this.activeOriginalHtml = html
      return html
    }
    const skillId = this.activeOriginal.skillId || "skill"
    const files = this.activeOriginal.files.map((file) => {
      const dir = detectMarkdownDirection(file.markdown)
      return { ...file, dir, lang: dir === "ltr" ? "en" : "ar" }
    })
    const html = (
      await buildSkillHtml({
        skillId,
        files,
        projectDirectory: renderOptions.projectDirectory,
        editorLinkTemplate: renderOptions.editorLinkTemplate,
      })
    ).replace(" — الترجمة العربية</title>", " — النص الأصلي</title>")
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
    if (this.preview.kind === "reply") {
      return typeof this.preview.source === "string" ? this.preview.source : null
    }
    if (Number.isInteger(index) && Array.isArray(this.preview.files)) {
      const text = this.preview.files[index]?.text
      return typeof text === "string" ? text : null
    }
    return null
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
      })
    ).replace(
      `<title>@${skillId} — الترجمة العربية</title>`,
      `<title>@${skillId} — النص الأصلي</title>`,
    )
    this.originalSkillCache.set(skillId, html)
    return html
  }

  async archivedSkillHtml(skillId) {
    if (this.skillHtmlCache.has(skillId)) return this.skillHtmlCache.get(skillId)
    try {
      const projectDirectory = await manifestProjectDirectory(this.skillsRoot, skillId)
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
      title: "النص الأصلي",
      projectDirectory,
      editorLinkTemplate: this.settings.editorLinkTemplate,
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
      const types = normalizeHistoryTypes(entry)
      const base = {
        sourceHash: entry.sourceHash,
        preview,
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
      const sourcePath = typeof entry.sourcePath === "string" ? entry.sourcePath : ""
      files.push({
        sourceHash: entry.sourceHash,
        name: typeof entry.fileName === "string" && entry.fileName ? entry.fileName : basename(sourcePath) || entry.sourceHash.slice(0, 12),
        path: sourcePath,
        preview,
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
            title: "معاينة النص الأصلي",
            projectDirectory: this.preview?.projectDirectory,
            editorLinkTemplate: this.settings.editorLinkTemplate,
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
        if (original) {
          let html = this.originalFileHtmlCache.get(hash)
          if (!html) {
            const source = await readFile(join(this.filesRoot, hash, "source.md"), "utf8")
            const dir = detectMarkdownDirection(source)
            html = await buildHtml(source, {
              dir,
              lang: dir === "ltr" ? "en" : "ar",
              title: "النص الأصلي",
              projectDirectory,
              editorLinkTemplate: this.settings.editorLinkTemplate,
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
