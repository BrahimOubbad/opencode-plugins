import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { buildAndroidStudioArgs, openFileInEditor } from "../editorOpen.js"

async function createTempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), "opencode-tr-editor-open-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

function fakeSpawn(calls, result = "spawn") {
  return (command, args, options) => {
    calls.push({ command, args, options })
    const child = new EventEmitter()
    child.unref = () => {}
    queueMicrotask(() => {
      if (result === "error") child.emit("error", new Error("spawn failed"))
      else child.emit("spawn")
    })
    return child
  }
}

test("builds Android Studio CLI arguments with project, line, column, and file", () => {
  const file = "/tmp/project/src/App.kt"
  assert.deepEqual(
    buildAndroidStudioArgs({
      projectDirectory: "/tmp/project",
      file,
      line: 63,
      column: 4,
    }),
    ["/tmp/project", "--line", "63", "--column", "4", file],
  )
  assert.deepEqual(
    buildAndroidStudioArgs({
      projectDirectory: "/tmp/other",
      file,
      line: 0,
      column: 0,
    }),
    ["--line", "1", "--column", "1", file],
  )
})

test("opens the file through Android Studio CLI for the default template", async (t) => {
  const root = await createTempDir(t)
  const project = join(root, "project")
  const file = join(project, "src", "App.kt")
  await mkdir(join(project, "src"), { recursive: true })
  await writeFile(file, "fun main() {}\n", "utf8")

  const calls = []
  const result = await openFileInEditor({
    file,
    line: 63,
    column: 4,
    projectDirectory: project,
    href: "jetbrains://studio/navigate/reference?project=project&path=src/App.kt:63:4",
    editorLinkTemplate:
      "jetbrains://studio/navigate/reference?project={project}&path={relativePath}:{line}:{column}",
    command: "/fake/android-studio",
    spawnImpl: fakeSpawn(calls),
  })
  assert.equal(result.opened, true)
  assert.equal(result.method, "android-studio")
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, "/fake/android-studio")
  assert.deepEqual(calls[0].args, [project, "--line", "63", "--column", "4", file])
  assert.equal(calls[0].options.detached, true)
})

test("falls back to opening the template URI and respects custom templates", async (t) => {
  const root = await createTempDir(t)
  const file = join(root, "App.kt")
  await writeFile(file, "fun app() {}\n", "utf8")

  const fallbackCalls = []
  const fallback = await openFileInEditor({
    file,
    line: 7,
    column: 2,
    projectDirectory: root,
    href: "jetbrains://studio/navigate/reference?project=root&path=App.kt:7:2",
    editorLinkTemplate:
      "jetbrains://studio/navigate/reference?project={project}&path={relativePath}:{line}:{column}",
    command: null,
    findCommand: async () => null,
    spawnImpl: fakeSpawn(fallbackCalls),
    platform: "linux",
  })
  assert.equal(fallback.opened, true)
  assert.equal(fallback.method, "uri")
  assert.equal(fallbackCalls.length, 1)
  assert.equal(fallbackCalls[0].command, "xdg-open")
  assert.deepEqual(fallbackCalls[0].args, [
    "jetbrains://studio/navigate/reference?project=root&path=App.kt:7:2",
  ])

  const customCalls = []
  const custom = await openFileInEditor({
    file,
    line: 7,
    column: 2,
    href: "vscode://file/App.kt:7:2",
    editorLinkTemplate: "vscode://file/{file}:{line}:{column}",
    command: "/fake/android-studio",
    spawnImpl: fakeSpawn(customCalls),
    platform: "linux",
  })
  assert.equal(custom.opened, true)
  assert.equal(custom.method, "uri")
  assert.equal(customCalls.length, 1)
  assert.equal(customCalls[0].command, "xdg-open")
  assert.deepEqual(customCalls[0].args, ["vscode://file/App.kt:7:2"])

  const missing = await openFileInEditor({
    file: join(root, "Missing.kt"),
    line: 1,
    column: 1,
    spawnImpl: fakeSpawn([]),
  })
  assert.equal(missing.opened, false)
})
