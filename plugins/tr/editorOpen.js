import { spawn } from "node:child_process"
import { accessSync, constants, readdirSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, isAbsolute, join, relative, resolve } from "node:path"
import {
  DEFAULT_EDITOR_LINK_TEMPLATE,
  normalizeEditorLinkTemplate,
} from "./fileLinks.js"

const UNSAFE_HREF_PATTERN = /^\s*(?:javascript|data|vbscript):/i

function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export function chooseExistingDirectory(candidates) {
  const list = Array.isArray(candidates) ? candidates : [candidates]
  for (const candidate of list) {
    if (typeof candidate !== "string" || !candidate.trim()) continue
    const resolved = resolve(candidate.trim())
    if (isDirectory(resolved)) return resolved
  }
  return null
}

function isExecutable(path) {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function isInside(directory, file) {
  if (!directory) return false
  try {
    const rel = relative(directory, file)
    return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel)
  } catch {
    return false
  }
}

export function buildAndroidStudioArgs({ projectDirectory, file, line = 1, column = 1 }) {
  const args = []
  if (projectDirectory && isInside(projectDirectory, file)) {
    args.push(resolve(projectDirectory))
  }
  args.push("--line", String(Number.isFinite(Number(line)) ? Math.max(1, Number(line)) : 1))
  args.push(
    "--column",
    String(Number.isFinite(Number(column)) ? Math.max(1, Number(column)) : 1),
  )
  args.push(file)
  return args
}

function findInPath(command, env) {
  const pathValue = env.PATH || env.Path || ""
  for (const directory of pathValue.split(delimiter)) {
    if (!directory) continue
    const candidate = join(directory, command)
    if (isExecutable(candidate)) return candidate
  }
  return null
}

function toolboxStudioCommands(env) {
  const home = env.HOME || homedir()
  const commands = []
  const scriptsDir = join(home, ".local", "share", "JetBrains", "Toolbox", "scripts")
  try {
    const entries = readdirSync(scriptsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((name) => /^(?:android-studio|studio)/i.test(name))
      .sort()
    for (const entry of entries) {
      const candidate = join(scriptsDir, entry)
      if (isExecutable(candidate)) commands.push(candidate)
    }
  } catch {
    // Toolbox scripts directory is optional.
  }
  const appsDir = join(home, ".local", "share", "JetBrains", "Toolbox", "apps")
  try {
    const apps = readdirSync(appsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^android-studio/i.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .reverse()
    for (const app of apps) {
      const candidate = join(appsDir, app, "bin", "studio")
      if (isExecutable(candidate)) commands.push(candidate)
    }
  } catch {
    // Toolbox apps directory is optional.
  }
  return commands
}

function resolveExplicitCommand(explicit, env) {
  const value = String(explicit ?? "").trim()
  if (!value) return null
  if (isAbsolute(value)) return isExecutable(value) ? value : null
  return findInPath(value, env)
}

function vscodeKnownPaths(env, platform) {
  const home = env.HOME || homedir()
  const paths = []
  if (platform === "darwin") {
    for (const base of ["/Applications", join(home, "Applications")]) {
      paths.push(join(base, "Visual Studio Code.app", "Contents", "Resources", "app", "bin", "code"))
    }
  } else if (platform === "win32") {
    const bases = [
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs", "Microsoft VS Code"),
      env.PROGRAMFILES && join(env.PROGRAMFILES, "Microsoft VS Code"),
      env["PROGRAMFILES(X86)"] && join(env["PROGRAMFILES(X86)"], "Microsoft VS Code"),
    ]
    for (const base of bases) {
      if (!base) continue
      paths.push(join(base, "Code.exe"), join(base, "bin", "code.cmd"))
    }
  }
  return paths
}

function hasMacVSCodeApp(env) {
  const home = env.HOME || homedir()
  for (const base of ["/Applications", join(home, "Applications")]) {
    if (isDirectory(join(base, "Visual Studio Code.app"))) return true
  }
  return false
}

export function collectSessionDirectoryCandidates(options = {}) {
  const candidates = []
  const push = (value) => {
    if (typeof value === "string" && value.trim()) candidates.push(value.trim())
  }
  const sessionResponse = options.sessionResponse
  for (const info of [sessionResponse?.data, sessionResponse]) {
    push(info?.directory)
    push(info?.cwd)
    push(info?.path)
    push(info?.project?.directory)
    push(info?.workspace?.directory)
  }
  const params = options.route?.params
  for (const key of ["directory", "path", "cwd"]) push(params?.[key])
  for (const directory of Array.isArray(options.baseDirectories) ? options.baseDirectories : []) {
    push(directory)
  }
  return [...new Set(candidates)]
}

export async function findAndroidStudioCommand(options = {}) {
  const env = options.env ?? process.env
  const explicit =
    options.command ??
    env.OPENCODE_TR_EDITOR_COMMAND ??
    ""
  const resolvedExplicit = resolveExplicitCommand(explicit, env)
  if (resolvedExplicit) return resolvedExplicit
  for (const name of ["android-studio", "studio"]) {
    const found = findInPath(name, env)
    if (found) return found
  }
  const toolbox = toolboxStudioCommands(env)
  if (toolbox.length > 0) return toolbox[0]
  return null
}

export async function findVSCodeCommand(options = {}) {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const explicit =
    options.command ??
    env.OPENCODE_TR_VSCODE_COMMAND ??
    ""
  const resolvedExplicit = resolveExplicitCommand(explicit, env)
  if (resolvedExplicit) return resolvedExplicit
  const names =
    platform === "win32"
      ? ["code.cmd", "code-insiders.cmd", "codium.cmd", "code"]
      : ["code", "code-insiders", "codium"]
  for (const name of names) {
    const found = findInPath(name, env)
    if (found) return found
  }
  for (const candidate of vscodeKnownPaths(env, platform)) {
    if (isExecutable(candidate)) return candidate
  }
  return null
}

function resolveLaunchCommand(command, args, options = {}) {
  const platform = options.platform ?? process.platform
  if (platform === "win32" && /\.(?:cmd|bat)$/i.test(command)) {
    return { command: "cmd.exe", args: ["/d", "/s", "/c", command, ...args] }
  }
  return { command, args }
}

function launchDetached(command, args, options = {}) {
  const spawnImpl = options.spawnImpl ?? spawn
  const launch = resolveLaunchCommand(command, args, options)
  return new Promise((resolveLaunch) => {
    let child
    try {
      child = spawnImpl(launch.command, launch.args, { detached: true, stdio: "ignore", env: options.env })
    } catch {
      resolveLaunch(false)
      return
    }
    if (!child || typeof child.once !== "function") {
      resolveLaunch(true)
      return
    }
    let settled = false
    const finish = (opened) => {
      if (settled) return
      settled = true
      if (opened) {
        try {
          child.unref()
        } catch {
          // The process already exited.
        }
      }
      resolveLaunch(opened)
    }
    child.once("error", () => finish(false))
    child.once("spawn", () => finish(true))
  })
}

function openExternalArgs(target, platform = process.platform) {
  if (platform === "darwin") return ["open", [target]]
  if (platform === "win32") return ["cmd", ["/c", "start", "", target]]
  return ["xdg-open", [target]]
}

export async function openWithSystem(target, options = {}) {
  if (typeof target !== "string" || !target || UNSAFE_HREF_PATTERN.test(target)) return false
  const [command, args] = openExternalArgs(target, options.platform)
  return launchDetached(command, args, options)
}

export async function openFolderInVSCode(options = {}) {
  const directory = chooseExistingDirectory(options.directories ?? options.directory)
  if (!directory) {
    return { opened: false, method: "vscode", error: "Session folder not found" }
  }
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  let command =
    options.command !== undefined
      ? options.command
      : typeof options.findCommand === "function"
        ? await options.findCommand()
        : await findVSCodeCommand({ env, platform })
  let args = [directory]
  if (!command && options.command === undefined && platform === "darwin" && hasMacVSCodeApp(env)) {
    command = "open"
    args = ["-a", "Visual Studio Code", directory]
  }
  if (!command) {
    return {
      opened: false,
      method: "vscode",
      directory,
      error: "VS Code command not found (expected `code` in PATH)",
    }
  }
  const spawnOptions = { spawnImpl: options.spawnImpl, env: options.env, platform }
  const opened = await launchDetached(command, args, spawnOptions)
  if (!opened) {
    return {
      opened: false,
      method: "vscode",
      directory,
      command,
      args,
      error: "Failed to launch VS Code",
    }
  }
  return { opened: true, method: "vscode", directory, command, args }
}

export async function openFolderInAndroidStudio(options = {}) {
  const directory = chooseExistingDirectory(options.directories ?? options.directory)
  if (!directory) {
    return { opened: false, method: "android-studio", error: "Session folder not found" }
  }
  const command =
    options.command !== undefined
      ? options.command
      : typeof options.findCommand === "function"
        ? await options.findCommand()
        : await findAndroidStudioCommand({ env: options.env })
  if (!command) {
    return {
      opened: false,
      method: "android-studio",
      directory,
      error: "Android Studio command not found",
    }
  }
  const args = [directory]
  const spawnOptions = { spawnImpl: options.spawnImpl, env: options.env, platform: options.platform }
  const opened = await launchDetached(command, args, spawnOptions)
  if (!opened) {
    return {
      opened: false,
      method: "android-studio",
      directory,
      command,
      args,
      error: "Failed to launch Android Studio",
    }
  }
  return { opened: true, method: "android-studio", directory, command, args }
}

export async function openFileInEditor(options = {}) {
  const file = typeof options.file === "string" ? options.file.trim() : ""
  if (!file || !isAbsolute(file) || !isFile(file)) {
    return { opened: false, method: "none", error: "File not found" }
  }
  const line = Number.parseInt(options.line, 10) || 1
  const column = Number.parseInt(options.column, 10) || 1
  const projectDirectory =
    typeof options.projectDirectory === "string" && options.projectDirectory.trim()
      ? resolve(options.projectDirectory)
      : null
  const template = normalizeEditorLinkTemplate(options.editorLinkTemplate)
  const href =
    typeof options.href === "string" && options.href && !UNSAFE_HREF_PATTERN.test(options.href)
      ? options.href
      : null
  const spawnOptions = { spawnImpl: options.spawnImpl, env: options.env, platform: options.platform }

  if (template !== DEFAULT_EDITOR_LINK_TEMPLATE && href) {
    const opened = await openWithSystem(href, spawnOptions)
    return { opened, method: "uri", target: href }
  }

  const command =
    options.command !== undefined
      ? options.command
      : typeof options.findCommand === "function"
        ? await options.findCommand()
        : await findAndroidStudioCommand({ env: options.env })
  if (command) {
    const args = buildAndroidStudioArgs({ projectDirectory, file, line, column })
    const opened = await launchDetached(command, args, spawnOptions)
    if (opened) return { opened: true, method: "android-studio", command, args }
  }
  if (href) {
    const opened = await openWithSystem(href, spawnOptions)
    return { opened, method: "uri", target: href }
  }
  return { opened: false, method: "none", error: "No editor command or URI handler available" }
}
