import assert from "node:assert/strict"
import { get } from "node:http"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { TrDashboard } from "../dashboard.js"

const replyHash = "a".repeat(64)
const fileHash = "b".repeat(64)
const sessionReplyHash = "c".repeat(64)
const clipboardHash = "d".repeat(64)
const sharedHash = "e".repeat(64)
const defaultEditorLinkTemplate =
  "jetbrains://studio/navigate/reference?project={project}&path={relativePath}:{line}:{column}"

async function seedArchives() {
  const root = await mkdtemp(join(tmpdir(), "opencode-tr-dashboard-seed-"))
  const skillsRoot = join(root, "skills")
  const repliesRoot = join(root, "replies")
  const filesRoot = join(root, "files")
  const projectRoot = join(root, "project")
  await mkdir(join(projectRoot, "shared", "src"), { recursive: true })
  await writeFile(join(projectRoot, "shared", "src", "MediaSelectionGraph.kt"), "fun main() {}\n", "utf8")
  const skillDir = join(skillsRoot, "jetpack-compose-performance")
  await mkdir(join(skillDir, "html"), { recursive: true })
  await writeFile(
    join(skillDir, "manifest.json"),
    JSON.stringify({
      updatedAt: "2026-12-23T12:00:00.000Z",
      files: { "SKILL.md": {}, "references/layouts.md": {} },
    }),
    "utf8",
  )
  await writeFile(
    join(skillDir, "html", "latest.html"),
    "<html><body><h1>Skill viewer</h1></body></html>",
    "utf8",
  )
  await mkdir(join(skillDir, "sources", "references"), { recursive: true })
  await writeFile(join(skillDir, "sources", "SKILL.md"), "# Original skill\n\nOriginal skill body.\n", "utf8")
  await writeFile(join(skillDir, "sources", "references", "layouts.md"), "# Original layouts\n", "utf8")
  await mkdir(join(repliesRoot, replyHash), { recursive: true })
  await writeFile(
    join(repliesRoot, replyHash, "translation.md"),
    "# رد مترجم\n\n```kotlin\nval count = 1\n```\n",
    "utf8",
  )
  await writeFile(
    join(repliesRoot, replyHash, "source.md"),
    "# Original reply\n\nOriginal body with `code`.\n",
    "utf8",
  )
  await writeFile(
    join(repliesRoot, "history.json"),
    JSON.stringify({
      version: 1,
      entries: [
        {
          sourceHash: replyHash,
          preview: "Replies preview text",
          translatedAt: "2026-12-23T13:00:00.000Z",
          lastOpenedAt: "2026-12-23T13:05:00.000Z",
        },
        {
          sourceHash: sessionReplyHash,
          preview: "Session reply preview",
          translatedAt: "2026-12-23T15:00:00.000Z",
          lastOpenedAt: "2026-12-23T15:10:00.000Z",
          types: ["reply"],
          sessions: [{ id: "ses_video", title: "Video editor session" }],
          projectDirectory: projectRoot,
        },
        {
          sourceHash: sharedHash,
          preview: "Shared preview",
          translatedAt: "2026-12-23T16:00:00.000Z",
          lastOpenedAt: "2026-12-23T16:20:00.000Z",
          types: ["reply", "clipboard"],
          sessions: [{ id: "ses_shared", title: "Shared session" }],
        },
        {
          sourceHash: clipboardHash,
          preview: "Clipboard preview",
          translatedAt: "2026-12-23T17:00:00.000Z",
          lastOpenedAt: "2026-12-23T17:30:00.000Z",
          types: ["clipboard"],
        },
      ],
    }),
    "utf8",
  )
  for (const [hash, translated, source] of [
    [sessionReplyHash, "# رد الجلسة\n\nافتح `shared/src/MediaSelectionGraph.kt:63`.\n", "# Session reply\n\nOpen `shared/src/MediaSelectionGraph.kt:63`.\n"],
    [sharedHash, "# رد مشترك\n\nنص مشترك.\n", "# Shared reply\n"],
    [clipboardHash, "# نص الحافظة\n\nنص.\n", "# Clipboard text\n"],
  ]) {
    await mkdir(join(repliesRoot, hash), { recursive: true })
    await writeFile(join(repliesRoot, hash, "translation.md"), translated, "utf8")
    await writeFile(join(repliesRoot, hash, "source.md"), source, "utf8")
  }
  await mkdir(join(filesRoot, fileHash), { recursive: true })
  await writeFile(
    join(filesRoot, "history.json"),
    JSON.stringify({
      version: 1,
      entries: [
        {
          sourceHash: fileHash,
          sourcePath: "/tmp/AGENTS.md",
          fileName: "AGENTS.md",
          preview: "ملف مترجم",
          translatedAt: "2026-12-23T14:00:00.000Z",
          lastOpenedAt: "2026-12-23T14:01:00.000Z",
        },
      ],
    }),
    "utf8",
  )
  await writeFile(join(filesRoot, fileHash, "translation.md"), "# ملف مترجم\n\nنص عربي.\n", "utf8")
  await writeFile(join(filesRoot, fileHash, "source.md"), "# Original file\n\nEnglish file text.\n", "utf8")
  return {
    root,
    projectRoot,
    skillsRoot,
    repliesRoot,
    filesRoot,
    settingsFile: join(root, "settings.json"),
  }
}

function connectEvents(url) {
  return new Promise((resolve, reject) => {
    const messages = []
    const namedEvents = []
    const waiters = []
    const eventWaiters = []
    let buffer = ""
    let responseRef = null
    const matchesWaiter = (store, waiter) => store.slice(waiter.from).some(waiter.predicate)
    const notify = (waitersList, store) => {
      for (let index = waitersList.length - 1; index >= 0; index--) {
        const waiter = waitersList[index]
        if (!matchesWaiter(store, waiter)) continue
        clearTimeout(waiter.timer)
        waitersList.splice(index, 1)
        waiter.resolve()
      }
    }
    const request = get(new URL("/events", url), (response) => {
      responseRef = response
      response.setEncoding("utf8")
      response.on("data", (chunk) => {
        buffer += chunk
        let boundary
        while ((boundary = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          const eventLine = block.split("\n").find((line) => line.startsWith("event: "))
          const dataLine = block.split("\n").find((line) => line.startsWith("data: "))
          if (!dataLine) continue
          let parsed
          try {
            parsed = JSON.parse(dataLine.slice(6))
          } catch {
            continue
          }
          const eventName = eventLine ? eventLine.slice("event: ".length).trim() : "message"
          if (eventName === "message") {
            messages.push(parsed)
            notify(waiters, messages)
          } else {
            namedEvents.push({ event: eventName, data: parsed })
            notify(eventWaiters, namedEvents)
          }
        }
      })
      const makeWaiter = (waitersList, store, predicate, from, timeout) => {
        if (matchesWaiter(store, { from, predicate })) return Promise.resolve()
        return new Promise((resolveWait, rejectWait) => {
          const waiter = {
            from,
            predicate,
            resolve: resolveWait,
            timer: setTimeout(() => {
              const index = waitersList.indexOf(waiter)
              if (index >= 0) waitersList.splice(index, 1)
              rejectWait(new Error("Timed out waiting for dashboard SSE event"))
            }, timeout),
          }
          waitersList.push(waiter)
        })
      }
      resolve({
        messages,
        events: namedEvents,
        waitFor(predicate, from = 0, timeout = 3000) {
          return makeWaiter(waiters, messages, predicate, from, timeout)
        },
        waitForEvent(predicate, from = 0, timeout = 3000) {
          return makeWaiter(eventWaiters, namedEvents, predicate, from, timeout)
        },
        close() {
          request.destroy()
          responseRef?.destroy()
        },
      })
    })
    request.on("error", (error) => {
      if (error.code !== "ECONNRESET") reject(error)
    })
  })
}

test("serves the dashboard, state, and archived content pages", async (t) => {
  const { root, projectRoot, skillsRoot, repliesRoot, filesRoot, settingsFile } = await seedArchives()
  t.after(() => rm(root, { recursive: true, force: true }))
  const openedFiles = []
  const dashboard = await new TrDashboard({
    skillsRoot,
    repliesRoot,
    filesRoot,
    settingsFile,
    promptsRoot: join(root, "prompts"),
    openFile: async (request) => {
      openedFiles.push(request)
      return { opened: true, method: "test" }
    },
  }).start()
  t.after(() => dashboard.close())

  const homeResponse = await fetch(dashboard.url)
  assert.equal(homeResponse.status, 200)
  const html = await homeResponse.text()
  assert.match(html, /<html lang="en" dir="ltr" data-theme="dark">/)
  assert.match(html, /<title>\/tr Translation Center<\/title>/)
  assert.match(html, /--background: #09090b/)
  assert.match(html, /id="loading-strip"/)
  assert.match(html, /id="skills-list"/)
  assert.match(html, /id="files-list"/)
  assert.match(html, /id="replies-list"/)
  assert.match(html, /id="sessions-list"/)
  assert.match(html, /id="session-rows"/)
  assert.match(html, /id="session-back"/)
  assert.match(html, /id="sessions-heading"/)
  assert.match(html, /id="clipboard-list"/)
  assert.match(html, /data-tab="sessions"/)
  assert.match(html, /data-tab="clipboard"/)
  assert.match(html, /data-tab="prompts"[^>]*>Prompts/)
  assert.match(html, /data-tab="files"/)
  assert.match(html, /data-tab-value="sessions"/)
  assert.match(html, /data-tab-value="clipboard"/)
  assert.match(html, /data-tab-value="prompts"/)
  assert.match(html, /id="prompts-list"/)
  assert.match(html, /id="prompt-new"/)
  assert.match(html, /id="prompt-editor"/)
  assert.match(html, /id="prompt-title-input"/)
  assert.match(html, /id="prompt-body-input"/)
  assert.match(html, /id="prompt-actions"/)
  assert.match(html, /id="prompt-copy"/)
  assert.match(html, /id="prompt-edit"/)
  assert.match(html, /id="prompt-delete"/)
  assert.match(html, /data-tab-value="all">All/)
  assert.match(html, /data-tab="sessions"[^>]*>Sessions/)
  assert.match(html, /data-tab="clipboard"[^>]*>Clipboard/)
  assert.match(html, /id="settings-modal"/)
  assert.match(html, /id="theme-options"/)
  assert.match(html, /id="tab-options"/)
  assert.match(html, /id="preview-panel"/)
  assert.match(html, /id="preview-frame"/)
  assert.match(html, /id="preview-copy"/)
  assert.match(html, /id="preview-toggle"/)
  assert.match(html, /id="focus-browser-toggle"/)
  assert.match(html, /id="notify-toggle"/)
  assert.match(html, /id="notify-permission"/)
  assert.match(html, /id="notify-permission-button"/)
  assert.match(html, /id="editor-template"/)
  assert.match(html, /id="reader-theme"/)
  assert.match(html, /value="obsidian-dark"/)
  assert.match(html, /value="github-dark"/)
  assert.match(html, /READER_THEMES = /)
  assert.match(html, /Translate is done/)
  assert.match(html, /speechSynthesis/)
  assert.match(html, /Notification\.requestPermission/)
  assert.match(html, /notification\.onclick/)
  assert.match(html, /addEventListener\("focus"/)
  assert.match(html, /id="mode-toggle"/)
  assert.match(html, /data-view-mode="translated"/)
  assert.match(html, /data-view-mode="original"/)
  assert.match(html, /id="nav-controls"/)
  assert.match(html, /id="nav-prev"/)
  assert.match(html, /id="nav-next"/)
  assert.match(html, /id="nav-position"/)
  assert.match(html, /originalPreview/)
  assert.match(html, /sessionBack\.addEventListener\("click", closeSession\)/)
  assert.match(html, /navPrev\.addEventListener\("click"/)
  assert.match(html, /navNext\.addEventListener\("click"/)
  assert.match(html, /viewMode = hasOriginal\(kind, id\) \? "original" : "translated"/)
  assert.match(html, /const captureFrameScroll = \(\) =>/)
  assert.match(html, /const restorePendingFrameScroll = \(\) =>/)
  assert.match(html, /const setFrameSource = \(source, options = \{\}\) =>/)
  assert.match(html, /updateFrameSource\(\{ preserveScroll: true \}\)/)
  assert.match(html, /frame\.addEventListener\("load", restorePendingFrameScroll\)/)
  assert.match(html, /win\.scrollTo\(0, position\.ratio \* maxScroll\)/)
  assert.match(html, /data-theme="dark"/)
  assert.match(html, /new EventSource\("\/events"\)/)
  assert.match(html, /\/api\/active\/original/)
  assert.match(html, /content-frame/)
  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    assert.doesNotThrow(() => new Function(match[1]))
  }

  const state = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.equal(state.active, null)
  assert.deepEqual(state.prompts, [])
  assert.deepEqual(state.settings, {
    theme: "dark",
    readerTheme: "obsidian-dark",
    defaultTab: "all",
    autoSelectLatest: true,
    previewBeforeTranslate: true,
    focusBrowserOnRun: true,
    notifyOnFinish: true,
    editorLinkTemplate: defaultEditorLinkTemplate,
  })
  assert.deepEqual(state.skills, [
    {
      id: "jetpack-compose-performance",
      fileCount: 2,
      updatedAt: "2026-12-23T12:00:00.000Z",
      hasOriginal: true,
    },
  ])
  assert.equal(state.files.length, 1)
  assert.equal(state.files[0].sourceHash, fileHash)
  assert.equal(state.files[0].name, "AGENTS.md")
  assert.equal(state.files[0].hasOriginal, true)
  assert.match(state.files[0].preview, /ملف مترجم/)
  assert.match(state.files[0].originalPreview, /Original file/)
  assert.equal(state.replies.length, 3)
  assert.equal(state.replies[0].sourceHash, replyHash)
  assert.equal(state.replies[0].hasOriginal, true)
  assert.deepEqual(state.replies[0].types, ["reply"])
  assert.deepEqual(state.replies[0].sessions, [])
  assert.match(state.replies[0].preview, /رد مترجم/)
  assert.match(state.replies[0].originalPreview, /Original reply/)
  assert.equal(state.replies[1].sourceHash, sessionReplyHash)
  assert.match(state.replies[1].originalPreview, /Session reply/)
  assert.deepEqual(state.replies[1].sessions, [{ id: "ses_video", title: "Video editor session" }])
  assert.equal(state.replies[2].sourceHash, sharedHash)
  assert.match(state.replies[2].originalPreview, /Shared reply/)
  assert.deepEqual(state.replies[2].types, ["reply", "clipboard"])
  assert.deepEqual(state.replies[2].sessions, [{ id: "ses_shared", title: "Shared session" }])
  assert.equal(state.clipboard.length, 2)
  assert.equal(state.clipboard[0].sourceHash, sharedHash)
  assert.match(state.clipboard[0].originalPreview, /Shared reply/)
  assert.deepEqual(state.clipboard[0].types, ["reply", "clipboard"])
  assert.equal(state.clipboard[0].sessions, undefined)
  assert.equal(state.clipboard[1].sourceHash, clipboardHash)
  assert.match(state.clipboard[1].originalPreview, /Clipboard text/)
  assert.deepEqual(state.clipboard[1].types, ["clipboard"])
  assert.deepEqual(state.sessions, [
    {
      id: "ses_shared",
      title: "Shared session",
      count: 1,
      lastActivity: "2026-12-23T16:20:00.000Z",
    },
    {
      id: "ses_video",
      title: "Video editor session",
      count: 1,
      lastActivity: "2026-12-23T15:10:00.000Z",
    },
    {
      id: null,
      title: "No session",
      count: 1,
      lastActivity: "2026-12-23T13:05:00.000Z",
    },
  ])

  const fileResponse = await fetch(new URL(`/content/file/${fileHash}`, dashboard.url))
  assert.equal(fileResponse.status, 200)
  assert.match(await fileResponse.text(), /ملف مترجم/)
  const originalFileResponse = await fetch(new URL(`/content/file/${fileHash}/original`, dashboard.url))
  assert.equal(originalFileResponse.status, 200)
  const originalFileHtml = await originalFileResponse.text()
  assert.match(originalFileHtml, /<html lang="en" dir="ltr">/)
  assert.match(originalFileHtml, /Original file/)

  const skillResponse = await fetch(new URL("/content/skill/jetpack-compose-performance", dashboard.url))
  assert.equal(skillResponse.status, 200)
  assert.match(await skillResponse.text(), /Skill viewer/)
  assert.equal((await fetch(new URL("/content/skill/bad-id", dashboard.url))).status, 404)
  const originalSkillResponse = await fetch(
    new URL("/content/skill/jetpack-compose-performance/original", dashboard.url),
  )
  assert.equal(originalSkillResponse.status, 200)
  const originalSkillHtml = await originalSkillResponse.text()
  assert.match(originalSkillHtml, /Original skill/)
  assert.match(originalSkillHtml, /— Original<\/title>/)
  assert.match(originalSkillHtml, /data-skill-page="SKILL\.md" dir="ltr" lang="en"/)

  const replyResponse = await fetch(new URL(`/content/reply/${replyHash}`, dashboard.url))
  assert.equal(replyResponse.status, 200)
  const replyHtml = await replyResponse.text()
  assert.match(replyHtml, /class="shiki-code language-kotlin"/)
  assert.ok(replyHtml.includes('data-variable="count" data-declaration="true"'))
  assert.equal((await fetch(new URL("/content/reply/not-a-hash", dashboard.url))).status, 404)
  assert.equal((await fetch(new URL("/missing", dashboard.url))).status, 404)
  const originalReplyResponse = await fetch(
    new URL(`/content/reply/${replyHash}/original`, dashboard.url),
  )
  assert.equal(originalReplyResponse.status, 200)
  const originalReplyHtml = await originalReplyResponse.text()
  assert.match(originalReplyHtml, /<html lang="en" dir="ltr">/)
  assert.match(originalReplyHtml, /Original reply/)
  assert.match(originalReplyHtml, /Original source/)

  const sessionReplyResponse = await fetch(
    new URL(`/content/reply/${sessionReplyHash}`, dashboard.url),
  )
  assert.equal(sessionReplyResponse.status, 200)
  const sessionReplyHtml = await sessionReplyResponse.text()
  assert.match(sessionReplyHtml, /class="file-link"/)
  assert.match(sessionReplyHtml, /data-file="[^"]*shared\/src\/MediaSelectionGraph\.kt"/)
  assert.match(sessionReplyHtml, /\/api\/open-file/)
  assert.match(
    sessionReplyHtml,
    /jetbrains:\/\/studio\/navigate\/reference\?project=project&amp;path=shared\/src\/MediaSelectionGraph\.kt:63:1/,
  )
  const originalSessionReplyResponse = await fetch(
    new URL(`/content/reply/${sessionReplyHash}/original`, dashboard.url),
  )
  assert.equal(originalSessionReplyResponse.status, 200)
  assert.match(await originalSessionReplyResponse.text(), /class="file-link"/)

  const openFileResponse = await fetch(new URL("/api/open-file", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      file: join(projectRoot, "shared", "src", "MediaSelectionGraph.kt"),
      line: 63,
      column: 4,
      projectDirectory: projectRoot,
      href: "jetbrains://studio/navigate/reference?project=project&path=shared/src/MediaSelectionGraph.kt:63:4",
    }),
  })
  assert.equal(openFileResponse.status, 200)
  assert.deepEqual(await openFileResponse.json(), { ok: true, opened: true, method: "test" })
  assert.equal(openedFiles.length, 1)
  assert.equal(openedFiles[0].file, join(projectRoot, "shared", "src", "MediaSelectionGraph.kt"))
  assert.equal(openedFiles[0].line, 63)
  assert.equal(openedFiles[0].column, 4)
  assert.equal(openedFiles[0].projectDirectory, projectRoot)
  assert.equal(openedFiles[0].editorLinkTemplate, defaultEditorLinkTemplate)
  const invalidOpenFile = await fetch(new URL("/api/open-file", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  })
  assert.equal(invalidOpenFile.status, 400)

  const createPromptResponse = await fetch(new URL("/api/prompts", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "",
      body: "# Review checklist\n\nCheck the **details** before merging.",
    }),
  })
  assert.equal(createPromptResponse.status, 201)
  const createdPrompt = await createPromptResponse.json()
  assert.equal(createdPrompt.ok, true)
  assert.equal(createdPrompt.prompt.title, "Review checklist")
  assert.equal(createdPrompt.prompts.length, 1)
  const promptId = createdPrompt.prompt.id
  const stateWithPrompt = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.equal(stateWithPrompt.prompts.length, 1)
  assert.equal(stateWithPrompt.prompts[0].id, promptId)
  const promptResponse = await fetch(
    new URL(`/content/prompt/${encodeURIComponent(promptId)}`, dashboard.url),
  )
  assert.equal(promptResponse.status, 200)
  const promptHtml = await promptResponse.text()
  assert.match(promptHtml, /<title>Review checklist<\/title>/)
  assert.match(promptHtml, /<h1>Review checklist<\/h1>/)
  assert.match(promptHtml, /<strong>details<\/strong>/)

  const updatePromptResponse = await fetch(
    new URL(`/api/prompts/${encodeURIComponent(promptId)}`, dashboard.url),
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Updated prompt", body: "Updated **body**" }),
    },
  )
  assert.equal(updatePromptResponse.status, 200)
  const updatedPrompt = await updatePromptResponse.json()
  assert.equal(updatedPrompt.prompt.title, "Updated prompt")
  assert.equal(updatedPrompt.prompt.body, "Updated **body**")
  assert.equal(updatedPrompt.prompt.createdAt, createdPrompt.prompt.createdAt)

  const invalidPromptResponse = await fetch(new URL("/api/prompts", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Empty", body: "   " }),
  })
  assert.equal(invalidPromptResponse.status, 400)
  assert.equal(
    (
      await fetch(new URL("/api/prompts/missing-prompt", dashboard.url), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Body" }),
      })
    ).status,
    404,
  )
  const deletePromptResponse = await fetch(
    new URL(`/api/prompts/${encodeURIComponent(promptId)}`, dashboard.url),
    { method: "DELETE" },
  )
  assert.equal(deletePromptResponse.status, 200)
  assert.equal((await deletePromptResponse.json()).prompts.length, 0)
  assert.equal(
    (
      await fetch(new URL(`/content/prompt/${encodeURIComponent(promptId)}`, dashboard.url))
    ).status,
    404,
  )
  assert.deepEqual(
    (await (await fetch(new URL("/api/state", dashboard.url))).json()).prompts,
    [],
  )

  const savedResponse = await fetch(new URL("/api/settings", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      theme: "light",
      readerTheme: "github-dark",
      defaultTab: "skills",
      autoSelectLatest: false,
      focusBrowserOnRun: false,
      notifyOnFinish: false,
      editorLinkTemplate: "idea://open?file={file}&line={line}",
    }),
  })
  assert.equal(savedResponse.status, 200)
  assert.deepEqual(await savedResponse.json(), {
    theme: "light",
    readerTheme: "github-dark",
    defaultTab: "skills",
    autoSelectLatest: false,
    previewBeforeTranslate: true,
    focusBrowserOnRun: false,
    notifyOnFinish: false,
    editorLinkTemplate: "idea://open?file={file}&line={line}",
  })
  const updatedState = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.deepEqual(updatedState.settings, {
    theme: "light",
    readerTheme: "github-dark",
    defaultTab: "skills",
    autoSelectLatest: false,
    previewBeforeTranslate: true,
    focusBrowserOnRun: false,
    notifyOnFinish: false,
    editorLinkTemplate: "idea://open?file={file}&line={line}",
  })
  const updatedReplyResponse = await fetch(
    new URL(`/content/reply/${sessionReplyHash}`, dashboard.url),
  )
  const updatedReplyHtml = await updatedReplyResponse.text()
  assert.match(updatedReplyHtml, /idea:\/\/open\?file=/)
  assert.match(updatedReplyHtml, /--bg: #0d1117/)
  assert.match(updatedReplyHtml, /--content-width: 860px/)

  const persisted = await new TrDashboard({
    skillsRoot,
    repliesRoot,
    filesRoot,
    settingsFile,
    promptsRoot: join(root, "prompts"),
  }).start()
  t.after(() => persisted.close())
  const persistedState = await (await fetch(new URL("/api/state", persisted.url))).json()
  assert.deepEqual(persistedState.settings, {
    theme: "light",
    readerTheme: "github-dark",
    defaultTab: "skills",
    autoSelectLatest: false,
    previewBeforeTranslate: true,
    focusBrowserOnRun: false,
    notifyOnFinish: false,
    editorLinkTemplate: "idea://open?file={file}&line={line}",
  })

  const invalidResponse = await fetch(new URL("/api/settings", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      theme: "neon",
      readerTheme: "neon-reader",
      defaultTab: "bad",
      autoSelectLatest: "yes",
      focusBrowserOnRun: "yes",
      notifyOnFinish: "yes",
      editorLinkTemplate: "javascript:alert(1)",
    }),
  })
  assert.deepEqual(await invalidResponse.json(), {
    theme: "dark",
    readerTheme: "obsidian-dark",
    defaultTab: "all",
    autoSelectLatest: true,
    previewBeforeTranslate: true,
    focusBrowserOnRun: true,
    notifyOnFinish: true,
    editorLinkTemplate: defaultEditorLinkTemplate,
  })
  for (const tab of ["sessions", "clipboard", "prompts", "replies"]) {
    const tabResponse = await fetch(new URL("/api/settings", dashboard.url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ defaultTab: tab }),
    })
    assert.equal(tabResponse.status, 200)
    assert.equal((await tabResponse.json()).defaultTab, tab)
  }
})

test("streams loading and completion state over SSE to the open dashboard", async (t) => {
  const { root, skillsRoot, repliesRoot, filesRoot, settingsFile } = await seedArchives()
  t.after(() => rm(root, { recursive: true, force: true }))
  const dashboard = await new TrDashboard({ skillsRoot, repliesRoot, filesRoot, settingsFile, promptsRoot: join(root, "prompts") }).start()
  t.after(() => dashboard.close())

  const events = await connectEvents(dashboard.url)
  t.after(() => events.close())
  await events.waitFor((message) => Array.isArray(message.skills) && Array.isArray(message.replies))
  assert.equal(dashboard.clientCount, 1)

  let from = events.messages.length
  dashboard.begin({ kind: "reply", id: null, title: "/tr", message: "جاري ترجمة آخر رد…" })
  await events.waitFor((message) => message.active?.message === "جاري ترجمة آخر رد…", from)

  from = events.messages.length
  dashboard.update({ message: "نصف الطريق", progress: 0.5 })
  await events.waitFor((message) => message.active?.progress === 0.5, from)

  from = events.messages.length
  dashboard.finish({ kind: "reply", id: replyHash, translated: true, title: "/tr" })
  await events.waitFor(
    (message) =>
      message.active === null &&
      message.completed?.kind === "reply" &&
      message.completed?.id === replyHash &&
      message.completed?.translated === true &&
      message.completed?.title === "/tr",
    from,
  )

  from = events.messages.length
  dashboard.begin({ kind: "skill", id: "jetpack-compose-performance", title: "/tr @skill", message: "بدء" })
  await events.waitFor((message) => message.active?.kind === "skill", from)

  from = events.messages.length
  dashboard.fail()
  await events.waitFor((message) => message.active === null, from)
  assert.equal(dashboard.clientCount, 1)
})

test("asks the open dashboard to focus and handles acknowledgements", async (t) => {
  const { root, skillsRoot, repliesRoot, filesRoot, settingsFile } = await seedArchives()
  t.after(() => rm(root, { recursive: true, force: true }))
  const dashboard = await new TrDashboard({ skillsRoot, repliesRoot, filesRoot, settingsFile, promptsRoot: join(root, "prompts") }).start()
  t.after(() => dashboard.close())

  assert.equal(await dashboard.focusClients(20), false)

  const events = await connectEvents(dashboard.url)
  t.after(() => events.close())
  await events.waitFor((message) => Array.isArray(message.skills) && Array.isArray(message.replies))

  let from = events.events.length
  const focused = dashboard.focusClients(1000)
  await events.waitForEvent((entry) => entry.event === "focus", from)
  const first = events.events[from]
  assert.equal(typeof first.data.id, "string")
  const ack = await fetch(new URL("/api/focus-ack", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: first.data.id, focused: true }),
  })
  assert.equal(ack.status, 200)
  assert.equal(await focused, true)

  from = events.events.length
  const denied = dashboard.focusClients(1000)
  await events.waitForEvent((entry) => entry.event === "focus", from)
  const second = events.events[from]
  const deniedAck = await fetch(new URL("/api/focus-ack", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: second.data.id, focused: false }),
  })
  assert.equal(deniedAck.status, 200)
  assert.equal(await denied, false)

  assert.equal(await dashboard.focusClients(30), false)
})

test("shows the original preview while an active translation is loading", async (t) => {
  const { root, projectRoot, skillsRoot, repliesRoot, filesRoot, settingsFile } = await seedArchives()
  t.after(() => rm(root, { recursive: true, force: true }))
  const dashboard = await new TrDashboard({ skillsRoot, repliesRoot, filesRoot, settingsFile, promptsRoot: join(root, "prompts") }).start()
  t.after(() => dashboard.close())

  const events = await connectEvents(dashboard.url)
  t.after(() => events.close())
  await events.waitFor((message) => Array.isArray(message.skills) && Array.isArray(message.replies))

  let from = events.messages.length
  dashboard.begin({
    kind: "file",
    id: null,
    title: "/tr AGENTS.md",
    message: "جاري ترجمة الملف…",
    original: {
      markdown: "# Original loading text\n\nEnglish paragraph with `code`.\n\nOpen `shared/src/MediaSelectionGraph.kt:63`.\n",
      projectDirectory: projectRoot,
    },
  })
  await events.waitFor((message) => message.active?.hasOriginal === true, from)

  const state = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.equal(state.active.hasOriginal, true)
  assert.equal(state.active.original, undefined)
  assert.equal(state.active.markdown, undefined)
  assert.ok(!JSON.stringify(state).includes("Original loading text"))

  const originalResponse = await fetch(new URL("/api/active/original", dashboard.url))
  assert.equal(originalResponse.status, 200)
  const originalHtml = await originalResponse.text()
  assert.match(originalHtml, /<html lang="en" dir="ltr">/)
  assert.match(originalHtml, /<h1>Original loading text<\/h1>/)
  assert.match(originalHtml, /<code>code<\/code>/)
  assert.match(originalHtml, /class="file-link"[^>]*shared\/src\/MediaSelectionGraph\.kt:63/)
  assert.match(originalHtml, /Original source/)

  from = events.messages.length
  dashboard.update({ message: "نصف الطريق", progress: 0.5 })
  await events.waitFor((message) => message.active?.progress === 0.5, from)
  const duringResponse = await fetch(new URL("/api/active/original", dashboard.url))
  assert.equal(duringResponse.status, 200)
  assert.match(await duringResponse.text(), /Original loading text/)

  from = events.messages.length
  dashboard.finish({ kind: "file", id: fileHash })
  await events.waitFor((message) => message.active === null, from)
  assert.equal((await fetch(new URL("/api/active/original", dashboard.url))).status, 404)

  from = events.messages.length
  dashboard.begin({
    kind: "skill",
    id: "jetpack-compose-performance",
    title: "/tr @jetpack-compose-performance",
    message: "بدء ترجمة المهارة…",
    original: {
      skillId: "jetpack-compose-performance",
      files: [
        { path: "SKILL.md", markdown: "# Skill original\n\nEnglish skill body.\n" },
        { path: "references/guide.md", markdown: "# Guide original\n\nDetails.\n" },
      ],
    },
  })
  await events.waitFor((message) => message.active?.kind === "skill", from)
  const skillOriginalResponse = await fetch(new URL("/api/active/original", dashboard.url))
  assert.equal(skillOriginalResponse.status, 200)
  const skillOriginalHtml = await skillOriginalResponse.text()
  assert.match(skillOriginalHtml, /data-skill-page="SKILL\.md" dir="ltr" lang="en"/)
  assert.match(skillOriginalHtml, /Skill original/)
  assert.match(skillOriginalHtml, /data-skill-link="references\/guide\.md"/)
  assert.match(skillOriginalHtml, /— Original<\/title>/)

  dashboard.fail()
  assert.equal((await fetch(new URL("/api/active/original", dashboard.url))).status, 404)
})

test("waits for preview confirmation or cancellation before translation", async (t) => {
  const { root, skillsRoot, repliesRoot, filesRoot, settingsFile } = await seedArchives()
  t.after(() => rm(root, { recursive: true, force: true }))
  const dashboard = await new TrDashboard({ skillsRoot, repliesRoot, filesRoot, settingsFile, promptsRoot: join(root, "prompts") }).start()
  t.after(() => dashboard.close())

  const pending = dashboard.requestPreview({
    kind: "reply",
    id: null,
    title: "/tr",
    subtitle: "2 سطر",
    source: "Original text before translation",
  })
  const stateWithPreview = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.equal(stateWithPreview.preview.kind, "reply")
  assert.equal(stateWithPreview.preview.source, undefined)
  const previewPageResponse = await fetch(
    new URL(`/api/preview/page?id=${encodeURIComponent(stateWithPreview.preview.id)}&index=0`, dashboard.url),
  )
  assert.equal(previewPageResponse.status, 200)
  const previewHtml = await previewPageResponse.text()
  assert.match(previewHtml, /<html lang="en" dir="ltr">/)
  assert.match(previewHtml, /<p>Original text before translation<\/p>/)
  assert.match(previewHtml, /Original preview/)
  const previewMarkdownResponse = await fetch(
    new URL(`/api/preview/markdown?id=${encodeURIComponent(stateWithPreview.preview.id)}&index=0`, dashboard.url),
  )
  assert.equal(previewMarkdownResponse.status, 200)
  assert.match(previewMarkdownResponse.headers.get("content-type"), /text\/plain/)
  assert.equal(await previewMarkdownResponse.text(), "Original text before translation")
  const confirmResponse = await fetch(new URL("/api/preview", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: stateWithPreview.preview.id, action: "translate" }),
  })
  assert.equal(confirmResponse.status, 200)
  assert.equal(await pending, true)
  const afterConfirm = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.equal(afterConfirm.preview, null)
  assert.equal(
    (
      await fetch(
        new URL(`/api/preview/page?id=${encodeURIComponent(stateWithPreview.preview.id)}&index=0`, dashboard.url),
      )
    ).status,
    404,
  )

  const pendingCancel = dashboard.requestPreview({
    kind: "skill",
    id: "jetpack-compose-performance",
    title: "/tr @jetpack-compose-performance",
    files: [{ path: "SKILL.md", text: "# Skill source\n\n**Bold** text" }],
  })
  const stateWithFilePreview = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.equal(stateWithFilePreview.preview.files[0].path, "SKILL.md")
  assert.equal(stateWithFilePreview.preview.files[0].text, undefined)
  const skillPreviewResponse = await fetch(
    new URL(`/api/preview/page?id=${encodeURIComponent(stateWithFilePreview.preview.id)}&index=0`, dashboard.url),
  )
  assert.equal(skillPreviewResponse.status, 200)
  const skillPreviewHtml = await skillPreviewResponse.text()
  assert.match(skillPreviewHtml, /<html lang="en" dir="ltr">/)
  assert.match(skillPreviewHtml, /<h1>Skill source<\/h1>/)
  assert.match(skillPreviewHtml, /<strong>Bold<\/strong>/)
  const skillPreviewMarkdown = await fetch(
    new URL(`/api/preview/markdown?id=${encodeURIComponent(stateWithFilePreview.preview.id)}&index=0`, dashboard.url),
  )
  assert.equal(await skillPreviewMarkdown.text(), "# Skill source\n\n**Bold** text")
  const cancelResponse = await fetch(new URL("/api/preview", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: stateWithFilePreview.preview.id, action: "cancel" }),
  })
  assert.equal(cancelResponse.status, 200)
  assert.equal(await pendingCancel, false)
  assert.equal((await (await fetch(new URL("/api/state", dashboard.url))).json()).preview, null)

  const staleResponse = await fetch(new URL("/api/preview", dashboard.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "stale", action: "translate" }),
  })
  assert.equal(staleResponse.status, 409)
})

test("uses source text for original preview when the source has only code", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "opencode-tr-dashboard-code-preview-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const repliesRoot = join(root, "replies")
  const filesRoot = join(root, "files")
  const replyHash = "1".repeat(64)
  const fileHash = "2".repeat(64)
  const sourceMarkdown = "```kotlin\nval answer = 42\n```\n"

  await mkdir(join(repliesRoot, replyHash), { recursive: true })
  await writeFile(
    join(repliesRoot, "history.json"),
    JSON.stringify({
      version: 1,
      entries: [
        {
          sourceHash: replyHash,
          preview: "شرح عربي",
          translatedAt: "2026-12-26T10:00:00.000Z",
        },
      ],
    }),
    "utf8",
  )
  await writeFile(join(repliesRoot, replyHash, "translation.md"), "# شرح\n\nوصف عربي.\n", "utf8")
  await writeFile(join(repliesRoot, replyHash, "source.md"), sourceMarkdown, "utf8")

  await mkdir(join(filesRoot, fileHash), { recursive: true })
  await writeFile(
    join(filesRoot, "history.json"),
    JSON.stringify({
      version: 1,
      entries: [
        {
          sourceHash: fileHash,
          sourcePath: "/tmp/Snippet.md",
          fileName: "Snippet.md",
          preview: "ملف عربي",
          translatedAt: "2026-12-26T10:00:00.000Z",
        },
      ],
    }),
    "utf8",
  )
  await writeFile(join(filesRoot, fileHash, "translation.md"), "# ملف\n\nنص عربي.\n", "utf8")
  await writeFile(join(filesRoot, fileHash, "source.md"), sourceMarkdown, "utf8")

  const dashboard = await new TrDashboard({
    skillsRoot: join(root, "skills"),
    repliesRoot,
    filesRoot,
    settingsFile: join(root, "settings.json"),
    promptsRoot: join(root, "prompts"),
  }).start()
  t.after(() => dashboard.close())

  const state = await (await fetch(new URL("/api/state", dashboard.url))).json()
  assert.match(state.replies[0].originalPreview, /val answer = 42/)
  assert.doesNotMatch(state.replies[0].originalPreview, /[\u0600-\u06FF]/)
  assert.match(state.files[0].originalPreview, /val answer = 42/)
  assert.doesNotMatch(state.files[0].originalPreview, /[\u0600-\u06FF]/)
})

function createFrameScrollHarness(source) {
  const timers = new Map()
  let nextTimerId = 1
  const frame = {
    dataset: {},
    src: "",
    contentWindow: null,
    contentDocument: null,
  }

  const api = new Function(
    "frame",
    "setTimeout",
    "clearTimeout",
    `
      let pendingFrameScroll = null;
      let selected = null;
      let viewMode = "translated";
      ${source}
      return {
        restorePendingFrameScroll,
        setFrameSource,
        updateFrameSource,
        hasPending: () => pendingFrameScroll !== null,
        setSelected: (value) => { selected = value; },
        setViewMode: (value) => { viewMode = value; },
      };
    `,
  )(
    frame,
    (fn, delay) => {
      const id = nextTimerId++
      timers.set(id, { fn, delay })
      return id
    },
    (id) => {
      timers.delete(id)
    },
  )

  const setFrameDocument = ({ scrollTop = 0, scrollHeight, innerHeight = 200 }) => {
    let currentScrollHeight = scrollHeight
    const scrollingElement = { scrollTop, scrollHeight: currentScrollHeight }
    const documentElement = { scrollHeight: currentScrollHeight, clientHeight: innerHeight }
    const body = { scrollHeight: currentScrollHeight }
    const listeners = new Map()
    const win = {
      scrollY: scrollTop,
      innerHeight,
      scrollCalls: [],
      addEventListener(type, handler, options = {}) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push({ handler, once: Boolean(options && options.once) })
      },
      removeEventListener(type, handler) {
        const list = listeners.get(type) || []
        listeners.set(
          type,
          list.filter((entry) => entry.handler !== handler),
        )
      },
      dispatch(type) {
        const list = [...(listeners.get(type) || [])]
        for (const entry of list) {
          if (entry.once) {
            listeners.set(
              type,
              (listeners.get(type) || []).filter((candidate) => candidate !== entry),
            )
          }
          entry.handler({ type })
        }
      },
      scrollTo(x, y) {
        this.scrollY = y
        scrollingElement.scrollTop = y
        this.scrollCalls.push({ x, y })
      },
    }
    frame.contentWindow = win
    frame.contentDocument = { scrollingElement, documentElement, body }
    return {
      win,
      setScrollHeight(nextHeight) {
        currentScrollHeight = nextHeight
        scrollingElement.scrollHeight = nextHeight
        documentElement.scrollHeight = nextHeight
        body.scrollHeight = nextHeight
      },
    }
  }

  const runTimers = (maxDelay = Infinity) => {
    const due = [...timers.entries()]
      .filter(([, timer]) => timer.delay <= maxDelay)
      .sort((a, b) => a[1].delay - b[1].delay)
    for (const [id, timer] of due) {
      if (!timers.has(id)) continue
      timers.delete(id)
      timer.fn()
    }
  }

  return { api, frame, setFrameDocument, runTimers, pendingTimerCount: () => timers.size }
}

test("preserves relative iframe scroll across translation/original switches", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "opencode-tr-dashboard-scroll-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dashboard = await new TrDashboard({
    skillsRoot: join(root, "skills"),
    repliesRoot: join(root, "replies"),
    filesRoot: join(root, "files"),
    settingsFile: join(root, "settings.json"),
  }).start()
  t.after(() => dashboard.close())
  const html = await (await fetch(dashboard.url)).text()
  const start = html.indexOf("  const clearFrameScrollRestore = () => {")
  const updateStart = html.indexOf("  const updateFrameSource = (options = {}) => {", start)
  const end = html.indexOf("\n  };", updateStart)
  assert.ok(start >= 0 && updateStart > start && end > updateStart)
  const source = html.slice(start, end + "\n  };".length)
  const { api, frame, setFrameDocument, runTimers, pendingTimerCount } =
    createFrameScrollHarness(source)

  api.setSelected({ kind: "reply", id: replyHash })
  setFrameDocument({ scrollTop: 400, scrollHeight: 1200, innerHeight: 200 })
  api.setFrameSource("/content/reply/" + replyHash, {})

  api.setViewMode("original")
  api.updateFrameSource({ preserveScroll: true })
  assert.equal(frame.src, "/content/reply/" + replyHash + "/original")
  assert.equal(api.hasPending(), true)

  const original = setFrameDocument({ scrollTop: 0, scrollHeight: 2200, innerHeight: 200 })
  api.restorePendingFrameScroll()
  assert.deepEqual(original.win.scrollCalls, [{ x: 0, y: 800 }])

  original.setScrollHeight(3200)
  runTimers(60)
  assert.equal(original.win.scrollCalls.at(-1).y, 1200)

  original.win.dispatch("wheel")
  assert.equal(api.hasPending(), false)
  const callsAfterCancel = original.win.scrollCalls.length
  original.setScrollHeight(4200)
  runTimers()
  assert.equal(original.win.scrollCalls.length, callsAfterCancel)
  original.setScrollHeight(3200)

  api.setViewMode("translated")
  api.updateFrameSource({ preserveScroll: true })
  const translatedAgain = setFrameDocument({ scrollTop: 0, scrollHeight: 1200, innerHeight: 200 })
  api.restorePendingFrameScroll()
  assert.equal(translatedAgain.win.scrollY, 400)

  api.setViewMode("original")
  api.updateFrameSource({ preserveScroll: true })
  assert.equal(api.hasPending(), true)
  api.setFrameSource("/content/file/" + fileHash, {})
  assert.equal(api.hasPending(), false)
  assert.equal(pendingTimerCount(), 0)
  const callsBeforeNoopLoad = frame.contentWindow.scrollCalls.length
  api.restorePendingFrameScroll()
  assert.equal(frame.contentWindow.scrollCalls.length, callsBeforeNoopLoad)
})
