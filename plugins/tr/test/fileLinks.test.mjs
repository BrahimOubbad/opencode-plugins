import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  DEFAULT_EDITOR_LINK_TEMPLATE,
  applyEditorLinkTemplate,
  buildProjectFileIndex,
  createFileLinker,
  normalizeEditorLinkTemplate,
} from "../fileLinks.js"
import { buildHtml } from "../lib.js"

async function createTempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), "opencode-tr-file-links-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test("resolves absolute, relative, unique bare names, and rejects ambiguous paths", async (t) => {
  const root = await createTempDir(t)
  const project = join(root, "project")
  await mkdir(join(project, "shared", "src"), { recursive: true })
  await mkdir(join(project, "feature", "a"), { recursive: true })
  await mkdir(join(project, "feature", "b"), { recursive: true })
  const graph = join(project, "shared", "src", "MediaSelectionGraph.kt")
  await writeFile(graph, "fun main() {}\n", "utf8")
  await writeFile(join(project, "feature", "a", "Duplicate.kt"), "class A\n", "utf8")
  await writeFile(join(project, "feature", "b", "Duplicate.kt"), "class B\n", "utf8")

  const index = await buildProjectFileIndex(project)
  const linker = createFileLinker({
    projectDirectory: project,
    editorLinkTemplate: "android-studio://open?file={file}&line={line}&column={column}",
    index,
  })

  const bare = linker("MediaSelectionGraph.kt:63")
  assert.equal(bare.file, graph)
  assert.equal(bare.relativePath, "shared/src/MediaSelectionGraph.kt")
  assert.equal(bare.line, 63)
  assert.equal(bare.column, 1)
  assert.equal(
    bare.href,
    `android-studio://open?file=${graph}&line=63&column=1`,
  )
  assert.equal(bare.title, `${graph}:63`)

  const relative = linker("shared/src/MediaSelectionGraph.kt:63:4")
  assert.equal(relative.file, graph)
  assert.equal(relative.line, 63)
  assert.equal(relative.column, 4)
  assert.equal(relative.title, `${graph}:63:4`)

  const absolute = linker(`${graph}:64:2`)
  assert.equal(absolute.file, graph)
  assert.equal(absolute.line, 64)
  assert.equal(absolute.column, 2)

  assert.equal(linker("Duplicate.kt"), null)
  assert.equal(linker("feature/a/Duplicate.kt").file, join(project, "feature", "a", "Duplicate.kt"))
  assert.equal(linker("Missing.kt:12"), null)
  assert.equal(linker("https://example.com/a.kt"), null)
})

test("renders links in prose and inline code but not fenced code or existing links", async (t) => {
  const root = await createTempDir(t)
  const project = join(root, "project")
  await mkdir(join(project, "shared", "src"), { recursive: true })
  await writeFile(
    join(project, "shared", "src", "MediaSelectionGraph.kt"),
    "fun main() {}\n",
    "utf8",
  )
  const markdown = [
    "Open `shared/src/MediaSelectionGraph.kt:63` and MediaSelectionGraph.kt:64.",
    "",
    "Link label [MediaSelectionGraph.kt:63](https://example.com/file.kt).",
    "",
    "```kotlin",
    "// MediaSelectionGraph.kt:63",
    "```",
    "",
    "Not a file: Missing.kt and `https://example.com/a.kt`.",
  ].join("\n")

  const html = await buildHtml(markdown, { projectDirectory: project })
  assert.match(html, /<code><a class="file-link"[^>]*data-file="[^"]*MediaSelectionGraph\.kt"[^>]*>shared\/src\/MediaSelectionGraph\.kt:63<\/a><\/code>/)
  assert.match(html, /<a class="file-link"[^>]*data-file="[^"]*MediaSelectionGraph\.kt"[^>]*>MediaSelectionGraph\.kt:64<\/a>/)
  assert.match(html, /data-line="63" data-column="1"/)
  assert.match(
    html,
    /href="jetbrains:\/\/studio\/navigate\/reference\?project=project&amp;path=shared\/src\/MediaSelectionGraph\.kt:63:1"/,
  )
  assert.match(html, /<a href="https:\/\/example\.com\/file\.kt" target="_blank" rel="noopener noreferrer">MediaSelectionGraph\.kt:63<\/a>/)
  assert.ok(!html.match(/<pre>[\s\S]*<\/pre>/)[0].includes("file-link"))
  assert.ok(!html.includes(">Missing.kt</a>"))
  assert.ok(!html.includes(">https://example.com/a.kt</a></code>"))
})

test("supports templates, placeholders, unsafe scheme rejection, and fallback directory", async (t) => {
  const root = await createTempDir(t)
  const project = join(root, "my-project")
  await mkdir(join(project, "src"), { recursive: true })
  const file = join(project, "src", "App.kt")
  await writeFile(file, "fun app() {}\n", "utf8")

  assert.equal(normalizeEditorLinkTemplate("javascript:alert(1)"), DEFAULT_EDITOR_LINK_TEMPLATE)
  assert.equal(normalizeEditorLinkTemplate("data:text/html,x"), DEFAULT_EDITOR_LINK_TEMPLATE)
  assert.equal(
    normalizeEditorLinkTemplate("vscode://file/{file}:{line}"),
    "vscode://file/{file}:{line}",
  )
  assert.equal(
    applyEditorLinkTemplate("x://open?file={file}&line={line}&column={column}&project={project}&rel={relativePath}", {
      file: "/a/b.sql",
      relativePath: "src/App.kt",
      project: "my-project",
      line: "7",
      column: "2",
    }),
    "x://open?file=/a/b.sql&line=7&column=2&project=my-project&rel=src/App.kt",
  )

  const index = await buildProjectFileIndex(project)
  const linker = createFileLinker({
    projectDirectory: project,
    editorLinkTemplate: "vscode://file/{file}:{line}:{column}",
    index,
  })
  assert.equal(linker("src/App.kt:7:2").href, `vscode://file/${file}:7:2`)

  const fallbackLinker = createFileLinker({
    projectDirectory: null,
    fallbackDirectory: project,
    editorLinkTemplate: "vscode://file/{file}:{line}",
  })
  assert.equal(fallbackLinker("src/App.kt:9").href, `vscode://file/${file}:9`)
  assert.equal(fallbackLinker("App.kt:9"), null)
})
