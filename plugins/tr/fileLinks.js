import { statSync } from "node:fs"
import { readdir } from "node:fs/promises"
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path"

export const DEFAULT_EDITOR_LINK_TEMPLATE =
  "jetbrains://studio/navigate/reference?project={project}&path={relativePath}:{line}:{column}"

const UNSAFE_TEMPLATE_PATTERN = /^\s*(?:javascript|data|vbscript):/i
const MAX_INDEXED_FILES = 50000
const SKIPPED_DIRECTORIES = new Set([
  ".git",
  ".gradle",
  ".idea",
  ".kotlin",
  ".cxx",
  ".dart_tool",
  "build",
  "node_modules",
  "out",
  "dist",
])

function toPosix(value) {
  return String(value).split(sep).join("/")
}

export function normalizeEditorLinkTemplate(value) {
  const template = typeof value === "string" ? value.trim() : ""
  if (!template || UNSAFE_TEMPLATE_PATTERN.test(template)) {
    return DEFAULT_EDITOR_LINK_TEMPLATE
  }
  return template
}

export function normalizeProjectDirectory(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

export async function buildProjectFileIndex(projectDirectory) {
  const index = {
    projectDirectory: null,
    files: new Set(),
    byBasename: new Map(),
  }
  if (typeof projectDirectory !== "string" || !projectDirectory.trim()) return index
  const root = resolve(projectDirectory.trim())
  index.projectDirectory = root
  try {
    if (!statSync(root).isDirectory()) return index
  } catch {
    return index
  }
  let count = 0

  async function walk(directory, relativeDirectory) {
    if (count >= MAX_INDEXED_FILES) return
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (count >= MAX_INDEXED_FILES) return
      const relativePath = relativeDirectory
        ? relativeDirectory + "/" + entry.name
        : entry.name
      if (entry.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry.name)) continue
        await walk(join(directory, entry.name), relativePath)
        continue
      }
      if (!entry.isFile()) continue
      index.files.add(relativePath)
      const matches = index.byBasename.get(entry.name)
      if (matches) matches.push(relativePath)
      else index.byBasename.set(entry.name, [relativePath])
      count++
    }
  }

  await walk(root, "")
  return index
}

function parseFileReference(reference) {
  let token = String(reference ?? "").trim()
  if (!token) return null
  let line = null
  let column = null
  const match = token.match(/^(.+?):(\d+)(?::(\d+))?$/)
  if (match) {
    token = match[1]
    line = match[2]
    column = match[3] ?? null
  }
  if (!token || token.includes("\0") || /\s/.test(token)) return null
  if (/^(?:[a-z][a-z0-9+.-]*:)/i.test(token)) return null
  return { path: token, line, column }
}

function encodeTemplateValue(value) {
  return encodeURIComponent(String(value ?? "")).replace(/%2F/gi, "/")
}

export function applyEditorLinkTemplate(template, values) {
  return String(template).replace(/\{(file|relativePath|project|line|column)\}/g, (_, key) =>
    encodeTemplateValue(values[key]),
  )
}

function fileExists(path, cache) {
  if (cache.has(path)) return cache.get(path)
  let exists = false
  try {
    exists = statSync(path).isFile()
  } catch {
    exists = false
  }
  cache.set(path, exists)
  return exists
}

function relativeInsideRoot(root, absolute) {
  const rel = relative(root, absolute)
  if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return null
  return toPosix(rel)
}

export function createFileLinker(options = {}) {
  const template = normalizeEditorLinkTemplate(options.editorLinkTemplate)
  const index = options.index ?? { projectDirectory: null, files: new Set(), byBasename: new Map() }
  const projectRoot = options.projectDirectory
    ? resolve(String(options.projectDirectory))
    : index.projectDirectory || null
  const fallbackRoot = options.fallbackDirectory
    ? resolve(String(options.fallbackDirectory))
    : projectRoot
      ? null
      : process.cwd()
  const existenceCache = new Map()

  return function resolveFileReference(reference) {
    const parsed = parseFileReference(reference)
    if (!parsed) return null
    const pathText = parsed.path
    let absolute = null
    let relativePath = null

    if (isAbsolute(pathText)) {
      const candidate = resolve(pathText)
      if (!fileExists(candidate, existenceCache)) return null
      absolute = candidate
      relativePath = projectRoot
        ? relativeInsideRoot(projectRoot, candidate) || toPosix(candidate)
        : toPosix(candidate)
    } else if (projectRoot) {
      const direct = resolve(projectRoot, pathText)
      if (fileExists(direct, existenceCache)) {
        absolute = direct
        relativePath = relativeInsideRoot(projectRoot, direct) || toPosix(direct)
      }
      if (!absolute) {
        const normalized = pathText.replace(/\\/g, "/").replace(/^\.\//, "")
        if (index.files.has(normalized)) {
          absolute = join(projectRoot, normalized)
          relativePath = normalized
        } else if (!normalized.includes("/")) {
          const matches = index.byBasename.get(normalized) ?? []
          if (matches.length === 1) {
            relativePath = matches[0]
            absolute = join(projectRoot, relativePath)
          }
        } else {
          const matches = []
          for (const entry of index.files) {
            if (entry === normalized || entry.endsWith("/" + normalized)) matches.push(entry)
          }
          if (matches.length === 1) {
            relativePath = matches[0]
            absolute = join(projectRoot, relativePath)
          }
        }
      }
    }

    if (!absolute && fallbackRoot) {
      const candidate = resolve(fallbackRoot, pathText)
      if (fileExists(candidate, existenceCache)) {
        absolute = candidate
        relativePath = relativeInsideRoot(fallbackRoot, candidate) || toPosix(candidate)
      }
    }
    if (!absolute) return null

    const line = parsed.line || "1"
    const column = parsed.column || "1"
    const project = projectRoot ? basename(projectRoot) : fallbackRoot ? basename(fallbackRoot) : ""
    const templateValues = {
      file: toPosix(absolute),
      relativePath: relativePath || toPosix(absolute),
      project,
      line,
      column,
    }
    const href = applyEditorLinkTemplate(template, templateValues)
    if (!href || UNSAFE_TEMPLATE_PATTERN.test(href)) return null
    const title =
      toPosix(absolute) +
      (parsed.line ? ":" + parsed.line + (parsed.column ? ":" + parsed.column : "") : "")
    return {
      href,
      title,
      file: absolute,
      relativePath: templateValues.relativePath,
      projectDirectory: projectRoot || fallbackRoot || null,
      project,
      line: Number(line),
      column: Number(column),
    }
  }
}

export async function createProjectFileLinker(options = {}) {
  const index = options.index ?? (await buildProjectFileIndex(options.projectDirectory))
  return createFileLinker({ ...options, index })
}
