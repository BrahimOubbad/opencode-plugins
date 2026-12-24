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

export async function findAndroidStudioCommand(options = {}) {
  const env = options.env ?? process.env
  const explicit = (
    options.command ??
    env.OPENCODE_TR_EDITOR_COMMAND ??
    ""
  ).trim()
  if (explicit) {
    if (isAbsolute(explicit)) {
      if (isExecutable(explicit)) return explicit
    } else {
      const found = findInPath(explicit, env)
      if (found) return found
    }
  }
  for (const name of ["android-studio", "studio"]) {
    const found = findInPath(name, env)
    if (found) return found
  }
  const toolbox = toolboxStudioCommands(env)
  if (toolbox.length > 0) return toolbox[0]
  return null
}

function launchDetached(command, args, options = {}) {
  const spawnImpl = options.spawnImpl ?? spawn
  return new Promise((resolveLaunch) => {
    let child
    try {
      child = spawnImpl(command, args, { detached: true, stdio: "ignore", env: options.env })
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
