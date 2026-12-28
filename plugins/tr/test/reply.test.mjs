import assert from "node:assert/strict"
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  extractAssistantMarkdown,
  extractAssistantReplies,
  extractAssistantReply,
  extractLastAssistantMarkdown,
} from "../lib.js"
import { translateReplyWithCache } from "../reply.js"

async function createTempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), "opencode-tr-reply-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

function fakeTranslator() {
  const calls = []
  const translate = async (chunk) => {
    calls.push(chunk)
    return `ARABIC ${chunk}`
  }
  translate.calls = calls
  return translate
}

const markdown = [
  "# Reply title",
  "",
  "Use `Modifier.Node` for the implementation.",
  "",
  "```kotlin",
  "// keep this code comment untouched",
  "val answer = 42 // trailing comment",
  "```",
  "",
  "Closing paragraph.",
].join("\n")

test("caches the last reply translation and reuses it without model calls", async (t) => {
  const archiveRoot = await createTempDir(t)
  const translate = fakeTranslator()
  const progress = []
  const options = {
    markdown,
    archiveRoot,
    translate,
    retryDelayMs: 0,
    projectDirectory: archiveRoot,
    onProgress: (event) => progress.push(event),
  }

  const first = await translateReplyWithCache(options)
  assert.equal(first.cached, false)
  assert.equal(translate.calls.length, 1)
  assert.ok(
    progress.some((event) => event.phase === "translating" && event.source === markdown),
  )
  assert.ok(!translate.calls[0].includes("Modifier.Node"))
  assert.ok(!translate.calls[0].includes("keep this code comment untouched"))
  assert.ok(!translate.calls[0].includes("val answer = 42"))
  assert.match(
    first.translated,
    /```kotlin\n\/\/ keep this code comment untouched\nval answer = 42 \/\/ trailing comment\n```/,
  )
  assert.match(first.translated, /`Modifier\.Node`/)
  assert.match(first.html, /class="shiki-code language-kotlin"/)
  assert.ok(first.html.includes('data-variable="answer" data-declaration="true"'))
  await access(join(first.archiveDir, "translation.md"))
  await access(join(first.archiveDir, "meta.json"))
  assert.equal(await readFile(join(first.archiveDir, "source.md"), "utf8"), markdown)

  const history = JSON.parse(await readFile(first.historyFile, "utf8"))
  assert.equal(history.entries.length, 1)
  assert.equal(history.entries[0].sourceHash, first.sourceHash)
  assert.equal(history.entries[0].cached, false)
  assert.equal(history.entries[0].projectDirectory, archiveRoot)
  assert.match(history.entries[0].preview, /^ARABIC/)
  assert.match(history.entries[0].preview, /Reply title/)

  const second = await translateReplyWithCache(options)
  assert.equal(second.cached, true)
  assert.equal(translate.calls.length, 1)
  assert.equal(second.translated, first.translated)
  assert.equal(second.html, first.html)
  const updatedHistory = JSON.parse(await readFile(second.historyFile, "utf8"))
  assert.equal(updatedHistory.entries.length, 1)
  assert.equal(updatedHistory.entries[0].cached, true)
  assert.equal(updatedHistory.entries[0].translatedAt, first.meta.translatedAt)
})

test("keeps reply history, deduplicates it, and supports force re-translation", async (t) => {
  const archiveRoot = await createTempDir(t)
  const translate = fakeTranslator()
  const first = await translateReplyWithCache({ markdown, archiveRoot, translate, retryDelayMs: 0 })

  const changedMarkdown = `${markdown}\n\nAnother paragraph in a new reply.`
  const second = await translateReplyWithCache({
    markdown: changedMarkdown,
    archiveRoot,
    translate,
    retryDelayMs: 0,
  })
  assert.equal(second.cached, false)
  assert.notEqual(second.sourceHash, first.sourceHash)
  const callsAfterSecond = translate.calls.length

  const history = JSON.parse(await readFile(second.historyFile, "utf8"))
  assert.equal(history.entries.length, 2)
  assert.equal(history.entries[0].sourceHash, second.sourceHash)
  assert.equal(history.entries[1].sourceHash, first.sourceHash)

  const repeated = await translateReplyWithCache({
    markdown: changedMarkdown,
    archiveRoot,
    translate,
    retryDelayMs: 0,
  })
  assert.equal(repeated.cached, true)
  assert.equal(translate.calls.length, callsAfterSecond)
  const dedupedHistory = JSON.parse(await readFile(repeated.historyFile, "utf8"))
  assert.equal(dedupedHistory.entries.length, 2)
  assert.equal(dedupedHistory.entries[0].sourceHash, second.sourceHash)

  const forced = await translateReplyWithCache({
    markdown: changedMarkdown,
    archiveRoot,
    translate,
    force: true,
    retryDelayMs: 0,
  })
  assert.equal(forced.cached, false)
  assert.ok(translate.calls.length > callsAfterSecond)
  const forcedHistory = JSON.parse(await readFile(forced.historyFile, "utf8"))
  assert.equal(forcedHistory.entries.length, 2)
  assert.equal(forcedHistory.entries[0].sourceHash, second.sourceHash)
})

test("previews a new reply before translating and skips preview on cache hits", async (t) => {
  const archiveRoot = await createTempDir(t)
  const translate = fakeTranslator()
  const previews = []
  const cancelled = await translateReplyWithCache({
    markdown,
    archiveRoot,
    translate,
    retryDelayMs: 0,
    confirmPreview: async (preview) => {
      previews.push(preview)
      return false
    },
  })
  assert.equal(cancelled.cancelled, true)
  assert.equal(translate.calls.length, 0)
  assert.equal(previews.length, 1)
  assert.equal(previews[0].source, markdown)
  assert.ok(previews[0].chars > 0)

  const translated = await translateReplyWithCache({
    markdown,
    archiveRoot,
    translate,
    retryDelayMs: 0,
    confirmPreview: async (preview) => {
      previews.push(preview)
      return true
    },
  })
  assert.equal(translated.cancelled, undefined)
  assert.equal(translated.cached, false)
  assert.equal(translate.calls.length, 1)
  assert.equal(previews.length, 2)

  const cached = await translateReplyWithCache({
    markdown,
    archiveRoot,
    translate,
    retryDelayMs: 0,
    confirmPreview: async (preview) => {
      previews.push(preview)
      return true
    },
  })
  assert.equal(cached.cached, true)
  assert.equal(translate.calls.length, 1)
  assert.equal(previews.length, 2)
})

test("re-translates when the archived reply code block no longer matches the source", async (t) => {
  const archiveRoot = await createTempDir(t)
  const translate = fakeTranslator()
  const options = { markdown, archiveRoot, translate, retryDelayMs: 0 }
  const first = await translateReplyWithCache(options)
  const callsAfterFirst = translate.calls.length

  const translationPath = join(first.archiveDir, "translation.md")
  const cached = await readFile(translationPath, "utf8")
  await writeFile(translationPath, cached.replace("val answer = 42", "val answer = 99"), "utf8")

  const second = await translateReplyWithCache(options)
  assert.equal(second.cached, false)
  assert.ok(translate.calls.length > callsAfterFirst)
  assert.match(
    second.translated,
    /```kotlin\n\/\/ keep this code comment untouched\nval answer = 42 \/\/ trailing comment\n```/,
  )
  assert.ok(!second.translated.includes("val answer = 99"))
})

test("records reply and clipboard usage in one archive and accumulates sessions", async (t) => {
  const archiveRoot = await createTempDir(t)
  const translate = fakeTranslator()
  const options = { markdown, archiveRoot, translate, retryDelayMs: 0 }

  const first = await translateReplyWithCache({
    ...options,
    session: { id: "ses_first", title: "First session" },
  })
  let history = JSON.parse(await readFile(first.historyFile, "utf8"))
  assert.equal(history.entries.length, 1)
  assert.deepEqual(history.entries[0].types, ["reply"])
  assert.deepEqual(history.entries[0].sessions, [{ id: "ses_first", title: "First session" }])

  const second = await translateReplyWithCache({
    ...options,
    session: { id: "ses_second", title: "Second session" },
  })
  assert.equal(second.cached, true)
  assert.equal(translate.calls.length, 1)
  history = JSON.parse(await readFile(second.historyFile, "utf8"))
  assert.equal(history.entries.length, 1)
  assert.deepEqual(history.entries[0].types, ["reply"])
  assert.deepEqual(history.entries[0].sessions, [
    { id: "ses_first", title: "First session" },
    { id: "ses_second", title: "Second session" },
  ])

  const asClipboard = await translateReplyWithCache({
    ...options,
    type: "clipboard",
    session: { id: "ses_ignored", title: "Ignored" },
  })
  assert.equal(asClipboard.cached, true)
  assert.equal(translate.calls.length, 1)
  history = JSON.parse(await readFile(asClipboard.historyFile, "utf8"))
  assert.equal(history.entries.length, 1)
  assert.deepEqual(history.entries[0].types, ["reply", "clipboard"])
  assert.deepEqual(history.entries[0].sessions, [
    { id: "ses_first", title: "First session" },
    { id: "ses_second", title: "Second session" },
  ])

  const clipboardOnly = await translateReplyWithCache({
    markdown: "# Clipboard note\n\nTranslate **this** text.",
    archiveRoot,
    translate,
    type: "clipboard",
    session: { id: "ses_ignored", title: "Ignored" },
    retryDelayMs: 0,
  })
  history = JSON.parse(await readFile(clipboardOnly.historyFile, "utf8"))
  assert.equal(history.entries.length, 2)
  assert.deepEqual(history.entries[0].types, ["clipboard"])
  assert.deepEqual(history.entries[0].sessions, [])
})

test("treats legacy history entries as replies and adds sessions when reopened", async (t) => {
  const archiveRoot = await createTempDir(t)
  const translate = fakeTranslator()
  const first = await translateReplyWithCache({ markdown, archiveRoot, translate, retryDelayMs: 0 })
  const history = JSON.parse(await readFile(first.historyFile, "utf8"))
  delete history.entries[0].types
  delete history.entries[0].sessions
  await writeFile(first.historyFile, `${JSON.stringify(history, null, 2)}\n`, "utf8")

  const reopened = await translateReplyWithCache({
    markdown,
    archiveRoot,
    translate,
    session: { id: "abcdef123456", title: "" },
    projectDirectory: archiveRoot,
    retryDelayMs: 0,
  })
  assert.equal(reopened.cached, true)
  let updated = JSON.parse(await readFile(reopened.historyFile, "utf8"))
  assert.deepEqual(updated.entries[0].types, ["reply"])
  assert.deepEqual(updated.entries[0].sessions, [{ id: "abcdef123456", title: "abcdef12" }])
  assert.equal(updated.entries[0].projectDirectory, archiveRoot)

  const titled = await translateReplyWithCache({
    markdown,
    archiveRoot,
    translate,
    session: { id: "abcdef123456", title: "Real title" },
    retryDelayMs: 0,
  })
  updated = JSON.parse(await readFile(titled.historyFile, "utf8"))
  assert.deepEqual(updated.entries[0].sessions, [{ id: "abcdef123456", title: "Real title" }])

  const titleUnavailable = await translateReplyWithCache({
    markdown,
    archiveRoot,
    translate,
    session: { id: "abcdef123456", title: "" },
    retryDelayMs: 0,
  })
  updated = JSON.parse(await readFile(titleUnavailable.historyFile, "utf8"))
  assert.deepEqual(updated.entries[0].sessions, [{ id: "abcdef123456", title: "Real title" }])
})

test("extracts assistant replies by number from the end", () => {
  const messages = [
    { type: "user", content: [{ type: "text", text: "First prompt" }] },
    { type: "assistant", content: [{ type: "text", text: "First reply" }] },
    { type: "assistant", content: [{ type: "tool_use", name: "read" }] },
    { info: { role: "assistant" }, parts: [{ type: "output_text", content: "Second reply" }] },
    { type: "user", content: [{ type: "text", text: "Second prompt" }] },
    { type: "assistant", content: [{ type: "text", text: "Third reply" }] },
  ]

  assert.deepEqual(extractAssistantReplies(messages), [
    "Third reply",
    "Second reply",
    "First reply",
  ])
  assert.equal(extractAssistantMarkdown(messages, 1), "Third reply")
  assert.equal(extractAssistantMarkdown(messages, 2), "Second reply")
  assert.equal(extractAssistantMarkdown(messages, 3), "First reply")
  assert.equal(extractAssistantMarkdown(messages, 4), "")
  assert.deepEqual(extractAssistantReply(messages, 2), { text: "Second reply", count: 2 })
  assert.deepEqual(extractAssistantReply(messages, 4), { text: "", count: 3 })
  assert.deepEqual(extractAssistantReply(null, 1), { text: "", count: 0 })
  assert.equal(extractLastAssistantMarkdown(messages), "Third reply")
  assert.deepEqual(extractAssistantReplies(null), [])
})
