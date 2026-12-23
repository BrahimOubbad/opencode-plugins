import { createServer } from "node:http"
import { readFile, readdir, stat } from "node:fs/promises"
import { join, resolve } from "node:path"
import { buildHtml } from "./lib.js"
import { defaultArchiveRoot } from "./skill.js"
import { defaultReplyArchiveRoot } from "./reply.js"

const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SOURCE_HASH_PATTERN = /^[a-f0-9]{64}$/

const DASHBOARD_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>مركز ترجمات /tr</title>
<style>
:root {
  color-scheme: dark;
  --bg: #0d1117;
  --panel: #161b22;
  --panel-2: #1c2128;
  --border: #30363d;
  --text: #e6edf3;
  --soft: #c9d1d9;
  --muted: #9da7b3;
  --accent: #6cb6ff;
  --accent-strong: #79c0ff;
  --ok: #7ee787;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); }
body {
  font-family: "Noto Naskh Arabic", "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif;
  font-size: 15px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}
button { font: inherit; }
.app {
  display: grid;
  grid-template-columns: 330px minmax(0, 1fr);
  height: 100vh;
  min-height: 0;
}
.sidebar {
  min-height: 0;
  overflow: auto;
  background: var(--panel);
  border-inline-end: 1px solid var(--border);
  padding: 20px 16px 32px;
}
.brand {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 2px 4px 14px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--border);
}
.brand-title { color: #f0f6fc; font-size: 24px; font-weight: 800; direction: ltr; }
.brand-sub { color: var(--muted); font-size: 12.5px; }
.side-section + .side-section { margin-top: 22px; }
.side-section h2 {
  margin: 0 4px 8px;
  color: var(--soft);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.list { display: flex; flex-direction: column; gap: 6px; }
.item {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: start;
  cursor: pointer;
  color: var(--text);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 9px;
  padding: 9px 10px;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.item:hover { background: rgba(121, 192, 255, 0.1); border-color: rgba(121, 192, 255, 0.18); }
.item.active {
  background: rgba(121, 192, 255, 0.16);
  border-color: rgba(121, 192, 255, 0.4);
}
.item-title {
  font-size: 13.5px;
  font-weight: 650;
  color: #f0f6fc;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.item-meta { font-size: 11.5px; color: var(--muted); direction: ltr; text-align: start; }
.empty-list { margin: 4px; color: var(--muted); font-size: 12.5px; }
.main {
  position: relative;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}
.loading-panel {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 20px;
  background: linear-gradient(90deg, rgba(121,192,255,0.11), rgba(22,27,34,0.96));
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.loading-panel[hidden] { display: none; }
.spinner {
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  border: 3px solid rgba(121, 192, 255, 0.22);
  border-top-color: var(--accent-strong);
  border-radius: 50%;
  animation: tr-spin 0.75s linear infinite;
}
@keyframes tr-spin { to { transform: rotate(360deg); } }
.loading-content { flex: 1; min-width: 0; }
.loading-title { color: #f0f6fc; font-weight: 700; font-size: 14px; direction: ltr; unicode-bidi: plaintext; }
.loading-message {
  color: var(--soft);
  font-size: 12.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.progress-track {
  height: 4px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 999px;
  overflow: hidden;
  margin-top: 6px;
}
.progress-fill {
  width: 0;
  height: 100%;
  background: linear-gradient(90deg, var(--accent), var(--ok));
  border-radius: inherit;
  transition: width 160ms ease;
}
.progress-track.indeterminate .progress-fill {
  width: 35% !important;
  animation: tr-progress 1.15s ease-in-out infinite;
}
@keyframes tr-progress {
  0% { transform: translateX(0); }
  50% { transform: translateX(180%); }
  100% { transform: translateX(0); }
}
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
.empty-state h1 { margin: 0 0 8px; color: #f0f6fc; font-size: 26px; }
.empty-state p { margin: 0; max-width: 460px; }
#content-frame {
  flex: 1;
  width: 100%;
  min-height: 0;
  border: 0;
  background: var(--bg);
}
#content-frame[hidden] { display: none; }
@media (max-width: 820px) {
  .app { grid-template-columns: 1fr; grid-template-rows: minmax(0, 38vh) minmax(0, 1fr); }
  .sidebar { border-inline-end: 0; border-bottom: 1px solid var(--border); }
}
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-title">/tr</div>
      <div class="brand-sub">الترجمات المحفوظة</div>
    </div>
    <section class="side-section">
      <h2>المهارات المترجمة</h2>
      <div id="skills-list" class="list"></div>
    </section>
    <section class="side-section">
      <h2>سجل الردود</h2>
      <div id="replies-list" class="list"></div>
    </section>
  </aside>
  <main class="main">
    <div id="loading-panel" class="loading-panel" hidden>
      <div class="spinner" aria-hidden="true"></div>
      <div class="loading-content">
        <div id="loading-title" class="loading-title"></div>
        <div id="loading-message" class="loading-message"></div>
        <div id="loading-progress-track" class="progress-track">
          <div id="loading-progress" class="progress-fill"></div>
        </div>
      </div>
    </div>
    <div id="empty-state" class="empty-state">
      <h1>مركز ترجمات /tr</h1>
      <p>اختر ترجمة من القائمة لعرضها هنا. ستظهر حالة الترجمة الجارية في هذه النافذة أيضاً.</p>
    </div>
    <iframe id="content-frame" title="محتوى الترجمة" hidden></iframe>
  </main>
</div>
<script>
(() => {
  const skillsList = document.getElementById("skills-list");
  const repliesList = document.getElementById("replies-list");
  const loadingPanel = document.getElementById("loading-panel");
  const loadingTitle = document.getElementById("loading-title");
  const loadingMessage = document.getElementById("loading-message");
  const progressTrack = document.getElementById("loading-progress-track");
  const progressFill = document.getElementById("loading-progress");
  const emptyState = document.getElementById("empty-state");
  const frame = document.getElementById("content-frame");

  const state = { skills: [], replies: [], active: null, completed: null };
  let selected = null;
  let lastCompletedKey = null;
  let initialized = false;

  const hashSelection = () => {
    const match = window.location.hash.match(/^#(skill|reply)=(.+)$/);
    if (!match) return null;
    try {
      return { kind: match[1], id: decodeURIComponent(match[2]) };
    } catch {
      return null;
    }
  };

  const formatDate = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" });
  };

  const has = (kind, id) => {
    if (kind === "skill") return state.skills.some((skill) => skill.id === id);
    return state.replies.some((reply) => reply.sourceHash === id);
  };

  const renderLists = () => {
    skillsList.replaceChildren();
    if (state.skills.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = "لا توجد مهارات مترجمة بعد";
      skillsList.append(empty);
    } else {
      for (const skill of state.skills) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "item" + (selected && selected.kind === "skill" && selected.id === skill.id ? " active" : "");
        const title = document.createElement("span");
        title.className = "item-title";
        title.dir = "ltr";
        title.textContent = "@" + skill.id;
        const meta = document.createElement("span");
        meta.className = "item-meta";
        meta.textContent = (skill.fileCount || 0) + " ملف" + (skill.updatedAt ? " · " + formatDate(skill.updatedAt) : "");
        button.append(title, meta);
        button.addEventListener("click", () => select("skill", skill.id));
        skillsList.append(button);
      }
    }

    repliesList.replaceChildren();
    if (state.replies.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = "لا توجد ردود مترجمة بعد";
      repliesList.append(empty);
    } else {
      for (const reply of state.replies) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "item" + (selected && selected.kind === "reply" && selected.id === reply.sourceHash ? " active" : "");
        const title = document.createElement("span");
        title.className = "item-title";
        title.dir = "auto";
        title.textContent = reply.preview || reply.sourceHash.slice(0, 12);
        const meta = document.createElement("span");
        meta.className = "item-meta";
        meta.textContent = formatDate(reply.lastOpenedAt || reply.translatedAt);
        button.append(title, meta);
        button.addEventListener("click", () => select("reply", reply.sourceHash));
        repliesList.append(button);
      }
    }
  };

  const select = (kind, id) => {
    if (!has(kind, id)) return;
    selected = { kind, id };
    frame.src = "/content/" + kind + "/" + encodeURIComponent(id);
    frame.hidden = false;
    emptyState.hidden = true;
    window.history.replaceState(null, "", "#" + kind + "=" + encodeURIComponent(id));
    renderLists();
  };

  const renderLoading = () => {
    const active = state.active;
    if (!active) {
      loadingPanel.hidden = true;
      progressTrack.classList.remove("indeterminate");
      return;
    }
    loadingPanel.hidden = false;
    loadingTitle.textContent = active.title || "/tr";
    loadingMessage.textContent = active.message || "";
    const progress =
      typeof active.progress === "number" && Number.isFinite(active.progress)
        ? Math.max(0, Math.min(1, active.progress))
        : null;
    if (progress === null) {
      progressTrack.classList.add("indeterminate");
      progressFill.style.width = "35%";
    } else {
      progressTrack.classList.remove("indeterminate");
      progressFill.style.width = (progress * 100).toFixed(1) + "%";
    }
  };

  const mostRecent = () => {
    let best = null;
    for (const skill of state.skills) {
      const time = Date.parse(skill.updatedAt || "") || 0;
      if (!best || time > best.time) best = { time, kind: "skill", id: skill.id };
    }
    for (const reply of state.replies) {
      const time = Date.parse(reply.lastOpenedAt || reply.translatedAt || "") || 0;
      if (!best || time > best.time) best = { time, kind: "reply", id: reply.sourceHash };
    }
    return best;
  };

  const applyState = (next) => {
    state.skills = Array.isArray(next.skills) ? next.skills : [];
    state.replies = Array.isArray(next.replies) ? next.replies : [];
    state.active = next.active || null;
    state.completed = next.completed || null;

    if (!initialized) {
      initialized = true;
      const fromHash = hashSelection();
      if (fromHash && has(fromHash.kind, fromHash.id)) selected = fromHash;
    }

    renderLoading();

    if (state.completed && state.completed.key !== lastCompletedKey) {
      lastCompletedKey = state.completed.key;
      if (has(state.completed.kind, state.completed.id)) select(state.completed.kind, state.completed.id);
    } else if (!selected) {
      const recent = mostRecent();
      if (recent && has(recent.kind, recent.id)) select(recent.kind, recent.id);
    }

    if (selected && !has(selected.kind, selected.id)) {
      selected = null;
      frame.hidden = true;
      frame.src = "about:blank";
      emptyState.hidden = false;
    }
    renderLists();
  };

  const events = new EventSource("/events");
  events.onmessage = (event) => {
    try {
      applyState(JSON.parse(event.data));
    } catch {
      // Ignore malformed events and wait for the next state update.
    }
  };

  window.addEventListener("hashchange", () => {
    const fromHash = hashSelection();
    if (fromHash && has(fromHash.kind, fromHash.id)) select(fromHash.kind, fromHash.id);
  });
})();
</script>
</body>
</html>
`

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
    this.clients = new Set()
    this.active = null
    this.completed = null
    this.server = null
    this.url = null
    this.replyHtmlCache = new Map()
    this.broadcastChain = Promise.resolve()
    this.heartbeat = null
  }

  async start() {
    if (this.server) return this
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

  async close() {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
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
    this.active = { ...job, startedAt: new Date().toISOString() }
    this.broadcast()
  }

  update(patch) {
    if (!this.active) return
    this.active = { ...this.active, ...patch }
    this.broadcast()
  }

  finish(result) {
    this.active = null
    if (result?.kind === "reply" && result.id) this.replyHtmlCache.delete(result.id)
    this.completed = {
      ...result,
      at: new Date().toISOString(),
      key: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    }
    this.broadcast()
  }

  fail() {
    this.active = null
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
      })
    }
    skills.sort((left, right) => {
      const leftTime = Date.parse(left.updatedAt || "") || 0
      const rightTime = Date.parse(right.updatedAt || "") || 0
      return rightTime - leftTime || left.id.localeCompare(right.id)
    })
    return skills
  }

  async listReplies() {
    let history
    try {
      history = JSON.parse(await readFile(join(this.repliesRoot, "history.json"), "utf8"))
    } catch {
      return []
    }
    const entries = Array.isArray(history?.entries) ? history.entries : []
    const replies = []
    for (const entry of entries) {
      if (!entry || !SOURCE_HASH_PATTERN.test(entry.sourceHash || "")) continue
      try {
        const info = await stat(join(this.repliesRoot, entry.sourceHash, "translation.md"))
        if (!info.isFile()) continue
      } catch {
        continue
      }
      replies.push({
        sourceHash: entry.sourceHash,
        preview: typeof entry.preview === "string" ? entry.preview : "",
        translatedAt: typeof entry.translatedAt === "string" ? entry.translatedAt : null,
        lastOpenedAt: typeof entry.lastOpenedAt === "string" ? entry.lastOpenedAt : null,
      })
    }
    return replies
  }

  async getState() {
    const [skills, replies] = await Promise.all([this.listSkills(), this.listReplies()])
    return { skills, replies, active: this.active, completed: this.completed }
  }

  async handle(request, response) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" })
      response.end("Method Not Allowed")
      return
    }
    const url = new URL(request.url || "/", "http://127.0.0.1")
    if (url.pathname === "/" || url.pathname === "/index.html") {
      sendHtml(response, 200, DASHBOARD_HTML)
      return
    }
    if (url.pathname === "/favicon.ico") {
      response.writeHead(204)
      response.end()
      return
    }
    if (url.pathname === "/api/state") {
      sendJson(response, 200, await this.getState())
      return
    }
    if (url.pathname === "/events") {
      await this.handleEvents(request, response)
      return
    }
    if (url.pathname.startsWith("/content/skill/")) {
      const skillId = decodeURIComponent(url.pathname.slice("/content/skill/".length))
      if (!SKILL_ID_PATTERN.test(skillId)) {
        sendNotFound(response)
        return
      }
      try {
        const html = await readFile(join(this.skillsRoot, skillId, "html", "latest.html"), "utf8")
        sendHtml(response, 200, html)
      } catch {
        sendNotFound(response)
      }
      return
    }
    if (url.pathname.startsWith("/content/reply/")) {
      const hash = decodeURIComponent(url.pathname.slice("/content/reply/".length))
      if (!SOURCE_HASH_PATTERN.test(hash)) {
        sendNotFound(response)
        return
      }
      let html = this.replyHtmlCache.get(hash)
      if (!html) {
        try {
          const markdown = await readFile(join(this.repliesRoot, hash, "translation.md"), "utf8")
          html = await buildHtml(markdown)
          this.replyHtmlCache.set(hash, html)
        } catch {
          sendNotFound(response)
          return
        }
      }
      sendHtml(response, 200, html)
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
