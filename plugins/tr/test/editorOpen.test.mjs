import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import test from "node:test"
import {
  buildAndroidStudioArgs,
  chooseExistingDirectory,
  collectSessionDirectoryCandidates,
  findVSCodeCommand,
  openFileInEditor,
  openFolderInAndroidStudio,
  openFolderInVSCode,
} from "../editorOpen.js"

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

test("chooses the first existing directory candidate", async (t) => {
  const root = await createTempDir(t)
  const project = join(root, "project")
  await mkdir(project, { recursive: true })
  const file = join(root, "notes.md")
  await writeFile(file, "# Notes\n", "utf8")

  assert.equal(chooseExistingDirectory([join(root, "missing"), file, project]), resolve(project))
  assert.equal(chooseExistingDirectory([]), null)
})

test("collects session folder candidates from metadata, route, and fallback directories", () => {
  assert.deepEqual(
    collectSessionDirectoryCandidates({
      sessionResponse: {
        data: { directory: " /workspace/project ", cwd: "/workspace/cwd" },
        path: "/response/path",
        project: { directory: "/workspace/project" },
      },
      route: { params: { directory: "/route/dir", path: "/route/path", cwd: "/route/cwd" } },
      baseDirectories: ["/fallback", "/workspace/project", ""],
    }),
    [
      "/workspace/project",
      "/workspace/cwd",
      "/response/path",
      "/route/dir",
      "/route/path",
      "/route/cwd",
      "/fallback",
    ],
  )
  assert.deepEqual(collectSessionDirectoryCandidates(), [])
})

test("supports VS Code app fallbacks on macOS and Windows", async (t) => {
  const root = await createTempDir(t)
  const project = join(root, "project")
  await mkdir(project, { recursive: true })

  const home = join(root, "home")
  await mkdir(join(home, "Applications", "Visual Studio Code.app"), { recursive: true })
  const macCalls = []
  const mac = await openFolderInVSCode({
    directories: [project],
    env: { HOME: home, PATH: "" },
    platform: "darwin",
    spawnImpl: fakeSpawn(macCalls),
  })
  assert.equal(mac.opened, true)
  assert.equal(macCalls.length, 1)
  assert.equal(macCalls[0].command, "open")
  assert.deepEqual(macCalls[0].args, ["-a", "Visual Studio Code", resolve(project)])

  const localAppData = join(root, "local-app-data")
  const codeExe = join(localAppData, "Programs", "Microsoft VS Code", "Code.exe")
  await mkdir(join(localAppData, "Programs", "Microsoft VS Code"), { recursive: true })
  await writeFile(codeExe, "", "utf8")
  await chmod(codeExe, 0o755)
  assert.equal(
    await findVSCodeCommand({
      env: { LOCALAPPDATA: localAppData, PATH: "" },
      platform: "win32",
    }),
    codeExe,
  )

  const winBin = join(root, "win-bin")
  await mkdir(winBin, { recursive: true })
  const codeCmd = join(winBin, "code.cmd")
  await writeFile(codeCmd, "@echo off\r\n", "utf8")
  await chmod(codeCmd, 0o755)
  assert.equal(
    await findVSCodeCommand({ env: { PATH: winBin }, platform: "win32" }),
    codeCmd,
  )
  const winCalls = []
  const win = await openFolderInVSCode({
    directories: [project],
    env: { PATH: winBin },
    platform: "win32",
    spawnImpl: fakeSpawn(winCalls),
  })
  assert.equal(win.opened, true)
  assert.equal(winCalls.length, 1)
  assert.equal(winCalls[0].command, "cmd.exe")
  assert.deepEqual(winCalls[0].args, ["/d", "/s", "/c", codeCmd, resolve(project)])
})

test("finds VS Code and launches folder open commands", async (t) => {
  const root = await createTempDir(t)
  const project = join(root, "project")
  const bin = join(root, "bin")
  await mkdir(project, { recursive: true })
  await mkdir(bin, { recursive: true })
  const codePath = join(bin, "code")
  await writeFile(codePath, "#!/bin/sh\nexit 0\n", "utf8")
  await chmod(codePath, 0o755)

  assert.equal(await findVSCodeCommand({ env: { PATH: bin } }), codePath)
  assert.equal(
    await findVSCodeCommand({ command: codePath, env: { PATH: "" } }),
    codePath,
  )

  const vscodeCalls = []
  const vscode = await openFolderInVSCode({
    directories: [join(root, "missing"), project],
    command: "/fake/code",
    spawnImpl: fakeSpawn(vscodeCalls),
  })
  assert.equal(vscode.opened, true)
  assert.equal(vscode.method, "vscode")
  assert.equal(vscode.directory, resolve(project))
  assert.equal(vscodeCalls.length, 1)
  assert.equal(vscodeCalls[0].command, "/fake/code")
  assert.deepEqual(vscodeCalls[0].args, [resolve(project)])
  assert.equal(vscodeCalls[0].options.detached, true)

  const androidCalls = []
  const android = await openFolderInAndroidStudio({
    directories: [project],
    command: "/fake/studio",
    spawnImpl: fakeSpawn(androidCalls),
  })
  assert.equal(android.opened, true)
  assert.equal(android.method, "android-studio")
  assert.equal(androidCalls.length, 1)
  assert.equal(androidCalls[0].command, "/fake/studio")
  assert.deepEqual(androidCalls[0].args, [resolve(project)])

  const missingFolder = await openFolderInVSCode({
    directories: [join(root, "missing")],
    command: "/fake/code",
    spawnImpl: fakeSpawn([]),
  })
  assert.equal(missingFolder.opened, false)
  assert.match(missingFolder.error, /Session folder not found/)

  const missingCommand = await openFolderInAndroidStudio({
    directory: project,
    command: null,
    spawnImpl: fakeSpawn([]),
  })
  assert.equal(missingCommand.opened, false)
  assert.match(missingCommand.error, /Android Studio command not found/)
})
