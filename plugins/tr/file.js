import { createHash } from "node:crypto"
import { readFile, realpath, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, isAbsolute, join, resolve } from "node:path"
import { TRANSLATION_MODEL, translateToArabic } from "./lib.js"
import { normalizeProjectDirectory } from "./fileLinks.js"
import { atomicWrite, protectedBlocksPreserved, translateProtectedMarkdown } from "./skill.js"

const FILE_ARCHIVE_VERSION = 1
const HISTORY_LIMIT = 50
const MARKDOWN_FILE_PATTERN = /\.(?:md|markdown)$/i

export function defaultFileArchiveRoot() {
  return resolve(
    process.env.OPENCODE_TR_FILE_ARCHIVE_ROOT ||
      join(homedir(), ".local", "share", "opencode", "tr-files"),
  )
}

function expandHome(filePath) {
  if (filePath === "~") return homedir()
  if (filePath.startsWith("~/") || filePath.startsWith("~\\")) return join(homedir(), filePath.slice(2))
  return filePath
}

export async function resolveMarkdownFile(inputPath, baseDirs = [process.cwd()]) {
  const raw = String(inputPath ?? "").trim()
  if (!raw) throw new Error("No Markdown file path provided")
  if (!MARKDOWN_FILE_PATTERN.test(raw)) throw new Error(`Not a Markdown file: ${raw}`)
  const expanded = expandHome(raw)
  const candidates = isAbsolute(expanded)
    ? [expanded]
    : [...new Set(baseDirs.filter((directory) => typeof directory === "string" && directory))].map(
        (directory) => resolve(directory, expanded),
      )
  for (const candidate of candidates) {
    try {
      const real = await realpath(candidate)
      const info = await stat(real)
      if (!info.isFile() || !MARKDOWN_FILE_PATTERN.test(real)) continue
      return {
        path: real,
        inputPath: raw,
        name: basename(real),
        content: await readFile(real, "utf8"),
      }
    } catch {
      // Try the next base directory.
    }
  }
  throw new Error(`Markdown file not found: ${raw}`)
}

function normalizeMarkdown(markdown) {
  return String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .trim()
}

function contentHash(markdown) {
  return createHash("sha256").update(markdown).digest("hex")
}

function previewOf(markdown) {
  return String(markdown)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180)
}

async function readJson(file) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"))
    return parsed && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

function modelMatches(meta) {
  return (
    meta?.model?.providerID === TRANSLATION_MODEL.providerID && meta?.model?.id === TRANSLATION_MODEL.id
  )
}

async function ensureArchivedSource(path, source) {
  try {
    if ((await readFile(path, "utf8")) === source) return
  } catch {
    // Missing source archive will be written below.
  }
  await atomicWrite(path, source)
}

async function updateFileHistory(historyFile, entry) {
  const existing = await readJson(historyFile)
  const entries = Array.isArray(existing?.entries) ? existing.entries : []
  const previous = entries.find(
    (item) => item?.sourceHash === entry.sourceHash || item?.sourcePath === entry.sourcePath,
  )
  const merged = {
    ...entry,
    projectDirectory:
      normalizeProjectDirectory(entry.projectDirectory) ??
      normalizeProjectDirectory(previous?.projectDirectory),
  }
  const nextEntries = entries.filter(
    (item) => item?.sourceHash !== entry.sourceHash && item?.sourcePath !== entry.sourcePath,
  )
  nextEntries.unshift(merged)
  await atomicWrite(
    historyFile,
    `${JSON.stringify({ version: 1, entries: nextEntries.slice(0, HISTORY_LIMIT) }, null, 2)}\n`,
  )
}

export async function translateMarkdownFileWithCache(options = {}) {
  const {
    filePath,
    baseDirs = [process.cwd()],
    client,
    force = false,
    archiveRoot,
    retryDelayMs = 250,
    onProgress = () => {},
    confirmPreview,
    projectDirectory = null,
  } = options
  const entryProjectDirectory = normalizeProjectDirectory(projectDirectory)
  const resolved = await resolveMarkdownFile(filePath, baseDirs)
  const source = normalizeMarkdown(resolved.content)
  if (!source) throw new Error(`Markdown file is empty: ${resolved.inputPath}`)

  const translateChunk = options.translate ?? ((chunk) => translateToArabic(client, chunk))
  const resolvedArchiveRoot = resolve(archiveRoot ?? defaultFileArchiveRoot())
  const hash = contentHash(source)
  const archiveDir = join(resolvedArchiveRoot, hash)
  const translationPath = join(archiveDir, "translation.md")
  const sourcePath = join(archiveDir, "source.md")
  const metaPath = join(archiveDir, "meta.json")
  const historyFile = join(resolvedArchiveRoot, "history.json")

  let translatedMarkdown = null
  let meta = null
  if (!force) {
    const existingMeta = await readJson(metaPath)
    if (
      existingMeta?.archiveVersion === FILE_ARCHIVE_VERSION &&
      existingMeta?.sourceHash === hash &&
      modelMatches(existingMeta)
    ) {
      try {
        const candidate = await readFile(translationPath, "utf8")
        if (candidate.trim() && protectedBlocksPreserved(source, candidate)) {
          translatedMarkdown = candidate
          meta = existingMeta
        }
      } catch {
        translatedMarkdown = null
      }
    }
  }

  let cached = false
  if (typeof translatedMarkdown === "string") {
    cached = true
    await ensureArchivedSource(sourcePath, source)
    onProgress({ phase: "cached" })
  } else {
    if (typeof confirmPreview === "function") {
      const confirmed = await confirmPreview({
        kind: "file",
        source,
        preview: previewOf(source),
        filePath: resolved.path,
        fileName: resolved.name,
        chars: source.length,
        lines: source.split("\n").length,
      })
      if (!confirmed) {
        return {
          cancelled: true,
          sourceHash: hash,
          archiveDir,
          historyFile,
          filePath: resolved.path,
          fileName: resolved.name,
        }
      }
    }
    onProgress({ phase: "translating", source, sourcePath: resolved.path })
    translatedMarkdown = await translateProtectedMarkdown(source, translateChunk, {
      label: resolved.name,
      retryDelayMs,
    })
    meta = {
      archiveVersion: FILE_ARCHIVE_VERSION,
      sourceHash: hash,
      sourcePath: resolved.path,
      fileName: resolved.name,
      model: { ...TRANSLATION_MODEL },
      translatedAt: new Date().toISOString(),
    }
    await atomicWrite(translationPath, translatedMarkdown)
    await atomicWrite(metaPath, `${JSON.stringify(meta, null, 2)}\n`)
    await ensureArchivedSource(sourcePath, source)
  }

  const now = new Date().toISOString()
  await updateFileHistory(historyFile, {
    sourceHash: hash,
    sourcePath: resolved.path,
    fileName: resolved.name,
    preview: previewOf(translatedMarkdown),
    model: { ...TRANSLATION_MODEL },
    translatedAt: meta.translatedAt,
    lastOpenedAt: now,
    cached,
    projectDirectory: entryProjectDirectory,
  })

  return {
    translated: translatedMarkdown,
    cached,
    sourceHash: hash,
    archiveDir,
    historyFile,
    meta,
    filePath: resolved.path,
    fileName: resolved.name,
  }
}
