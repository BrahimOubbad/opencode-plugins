import assert from "node:assert/strict"
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { resolveMarkdownFile, translateMarkdownFileWithCache } from "../file.js"
import { parseTrArguments } from "../skill.js"

async function createTempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), "opencode-tr-file-"))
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

test("parses Markdown file arguments including quoted paths and force", () => {
  assert.deepEqual(parseTrArguments("AGENTS.md"), { mode: "file", filePath: "AGENTS.md", force: false })
  assert.deepEqual(parseTrArguments("--force docs/Guide.md"), {
    mode: "file",
    filePath: "docs/Guide.md",
    force: true,
  })
  assert.deepEqual(parseTrArguments('"My Notes.md" --force'), {
    mode: "file",
    filePath: "My Notes.md",
    force: true,
  })
  assert.deepEqual(parseTrArguments("@jetpack-compose-performance"), {
    mode: "skill",
    skillId: "jetpack-compose-performance",
    force: false,
  })
  assert.throws(() => parseTrArguments("--force @my-skill extra"), /Usage: \/tr/)
})

test("resolves Markdown files relative to base directories and rejects invalid paths", async (t) => {
  const root = await createTempDir(t)
  const docs = join(root, "docs")
  await mkdir(docs, { recursive: true })
  await writeFile(join(docs, "Guide.md"), "# Guide\n", "utf8")
  await writeFile(join(docs, "notes.txt"), "not markdown\n", "utf8")

  const resolved = await resolveMarkdownFile("docs/Guide.md", [root])
  assert.equal(resolved.name, "Guide.md")
  assert.equal(resolved.content, "# Guide\n")

  const absolute = await resolveMarkdownFile(join(docs, "Guide.md"), [])
  assert.equal(absolute.name, "Guide.md")

  await assert.rejects(() => resolveMarkdownFile("docs/missing.md", [root]), /not found/)
  await assert.rejects(() => resolveMarkdownFile("docs/notes.txt", [root]), /Not a Markdown file/)
})

test("previews, translates, caches, and re-translates Markdown files", async (t) => {
  const root = await createTempDir(t)
  const archiveRoot = await createTempDir(t)
  const filePath = join(root, "AGENTS.md")
  const markdown = [
    "# Project rules",
    "",
    "Use `Modifier.Node` in Compose.",
    "",
    "```kotlin",
    "// keep this comment untouched",
    "val answer = 42",
    "```",
    "",
  ].join("\n")
  await writeFile(filePath, markdown, "utf8")

  const translate = fakeTranslator()
  const progress = []
  const baseOptions = {
    filePath,
    baseDirs: [root],
    archiveRoot,
    projectDirectory: root,
    translate,
    retryDelayMs: 0,
    onProgress: (event) => progress.push(event),
  }
  const previews = []
  const cancelled = await translateMarkdownFileWithCache({
    ...baseOptions,
    confirmPreview: async (preview) => {
      previews.push(preview)
      return false
    },
  })
  assert.equal(cancelled.cancelled, true)
  assert.equal(translate.calls.length, 0)
  assert.equal(previews.length, 1)
  assert.equal(previews[0].kind, "file")
  assert.equal(previews[0].fileName, "AGENTS.md")
  assert.equal(previews[0].source, markdown.trim())
  await assert.rejects(access(join(archiveRoot, "history.json")))

  const first = await translateMarkdownFileWithCache({
    ...baseOptions,
    confirmPreview: async (preview) => {
      previews.push(preview)
      return true
    },
  })
  assert.equal(first.cancelled, undefined)
  assert.equal(first.cached, false)
  assert.ok(translate.calls.length > 0)
  assert.ok(translate.calls.every((chunk) => !chunk.includes("keep this comment untouched")))
  assert.ok(translate.calls.every((chunk) => !chunk.includes("val answer = 42")))
  assert.ok(translate.calls.every((chunk) => !chunk.includes("Modifier.Node")))
  assert.match(first.translated, /```kotlin\n\/\/ keep this comment untouched\nval answer = 42\n```/)
  assert.equal(await readFile(join(first.archiveDir, "source.md"), "utf8"), markdown.trim())
  assert.ok(
    progress.some((event) => event.phase === "translating" && event.source === markdown.trim()),
  )

  const history = JSON.parse(await readFile(first.historyFile, "utf8"))
  assert.equal(history.entries.length, 1)
  assert.equal(history.entries[0].sourceHash, first.sourceHash)
  assert.equal(history.entries[0].fileName, "AGENTS.md")
  assert.equal(history.entries[0].sourcePath, filePath)
  assert.equal(history.entries[0].projectDirectory, root)

  const callsAfterFirst = translate.calls.length
  const cached = await translateMarkdownFileWithCache({
    ...baseOptions,
    translate: async () => {
      throw new Error("cache should prevent translation")
    },
    confirmPreview: async () => {
      throw new Error("cache hit should skip preview")
    },
  })
  assert.equal(cached.cached, true)
  assert.equal(translate.calls.length, callsAfterFirst)
  assert.equal(cached.translated, first.translated)

  const forced = await translateMarkdownFileWithCache({ ...baseOptions, force: true })
  assert.equal(forced.cached, false)
  assert.ok(translate.calls.length > callsAfterFirst)
  const forcedHistory = JSON.parse(await readFile(forced.historyFile, "utf8"))
  assert.equal(forcedHistory.entries.length, 1)

  await writeFile(filePath, markdown.replace("val answer = 42", "val answer = 43"), "utf8")
  const changed = await translateMarkdownFileWithCache(baseOptions)
  assert.equal(changed.cached, false)
  assert.notEqual(changed.sourceHash, first.sourceHash)
  const changedHistory = JSON.parse(await readFile(changed.historyFile, "utf8"))
  assert.equal(changedHistory.entries.length, 1)
  assert.equal(changedHistory.entries[0].sourceHash, changed.sourceHash)
})
