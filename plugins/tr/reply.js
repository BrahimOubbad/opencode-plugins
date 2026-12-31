import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { buildHtml, TRANSLATION_MODEL, translateToArabic } from "./lib.js"
import { normalizeProjectDirectory } from "./fileLinks.js"
import { atomicWrite, protectedBlocksPreserved, translateProtectedMarkdown } from "./skill.js"

const REPLY_ARCHIVE_VERSION = 1
const HISTORY_LIMIT = 50

export function defaultReplyArchiveRoot() {
  return resolve(
    process.env.OPENCODE_TR_REPLY_ARCHIVE_ROOT ||
      join(homedir(), ".local", "share", "opencode", "tr-replies"),
  )
}

function normalizeMarkdown(markdown) {
  return String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .trim()
}

function sourceHash(markdown) {
  return createHash("sha256").update(markdown).digest("hex")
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

async function ensureArchivedSource(path, source) {
  try {
    if ((await readFile(path, "utf8")) === source) return
  } catch {
    // Missing source archive will be written below.
  }
  await atomicWrite(path, source)
}

function normalizeEntryTypes(entry) {
  const raw = Array.isArray(entry?.types) ? entry.types : []
  const types = [...new Set(raw.filter((type) => type === "reply" || type === "clipboard"))]
  return types.length > 0 ? types : ["reply"]
}

function normalizeSession(session) {
  if (!session || typeof session !== "object") return null
  const id = typeof session.id === "string" ? session.id.trim() : ""
  if (!id) return null
  const title =
    typeof session.title === "string" && session.title.trim() ? session.title.trim() : id.slice(0, 8)
  return { id, title }
}

function normalizeEntrySessions(entry) {
  const raw = Array.isArray(entry?.sessions) ? entry.sessions : []
  const sessions = new Map()
  for (const item of raw) {
    const session = normalizeSession(item)
    if (session) sessions.set(session.id, session)
  }
  return [...sessions.values()]
}

function mergeSessions(existing, incoming) {
  const sessions = new Map()
  for (const session of existing) sessions.set(session.id, session)
  for (const session of incoming) {
    const previous = sessions.get(session.id)
    if (
      previous &&
      session.title === session.id.slice(0, 8) &&
      previous.title !== previous.id.slice(0, 8)
    ) {
      continue
    }
    sessions.set(session.id, session)
  }
  return [...sessions.values()]
}

async function updateHistory(historyFile, entry) {
  const existing = await readJson(historyFile)
  const entries = Array.isArray(existing?.entries) ? existing.entries : []
  const previous = entries.find((item) => item?.sourceHash === entry.sourceHash)
  const merged = {
    ...entry,
    projectDirectory:
      normalizeProjectDirectory(entry.projectDirectory) ??
      normalizeProjectDirectory(previous?.projectDirectory),
    types: [
      ...new Set([
        ...(previous ? normalizeEntryTypes(previous) : []),
        ...normalizeEntryTypes(entry),
      ]),
    ],
    sessions: mergeSessions(normalizeEntrySessions(previous), normalizeEntrySessions(entry)),
  }
  const nextEntries = entries.filter((item) => item?.sourceHash !== entry.sourceHash)
  nextEntries.unshift(merged)
  await atomicWrite(
    historyFile,
    `${JSON.stringify({ version: 1, entries: nextEntries.slice(0, HISTORY_LIMIT) }, null, 2)}\n`,
  )
}

export async function translateReplyWithCache(options = {}) {
  const {
    markdown,
    client,
    force = false,
    archiveRoot,
    retryDelayMs = 250,
    onProgress = () => {},
    confirmPreview,
    type = "reply",
    session,
    projectDirectory = null,
  } = options
  const source = normalizeMarkdown(markdown)
  if (!source) throw new Error("No assistant reply with text found in this session")
  const sourceType = type === "clipboard" ? "clipboard" : "reply"
  const entrySession = sourceType === "reply" ? normalizeSession(session) : null
  const entryProjectDirectory = normalizeProjectDirectory(projectDirectory)

  const translateChunk = options.translate ?? ((chunk) => translateToArabic(client, chunk))
  const resolvedArchiveRoot = resolve(archiveRoot ?? defaultReplyArchiveRoot())
  const hash = sourceHash(source)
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
      existingMeta?.archiveVersion === REPLY_ARCHIVE_VERSION &&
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
        kind: "reply",
        source,
        preview: previewOf(source),
        chars: source.length,
        lines: source.split("\n").length,
      })
      if (!confirmed) {
        return { cancelled: true, sourceHash: hash, archiveDir, historyFile }
      }
    }
    onProgress({ phase: "translating", source })
    translatedMarkdown = await translateProtectedMarkdown(source, translateChunk, {
      label: "reply",
      retryDelayMs,
    })
    meta = {
      archiveVersion: REPLY_ARCHIVE_VERSION,
      sourceHash: hash,
      model: { ...TRANSLATION_MODEL },
      translatedAt: new Date().toISOString(),
    }
    await atomicWrite(translationPath, translatedMarkdown)
    await atomicWrite(metaPath, `${JSON.stringify(meta, null, 2)}\n`)
    await ensureArchivedSource(sourcePath, source)
  }

  const now = new Date().toISOString()
  await updateHistory(historyFile, {
    sourceHash: hash,
    preview: previewOf(translatedMarkdown),
    model: { ...TRANSLATION_MODEL },
    translatedAt: meta.translatedAt,
    lastOpenedAt: now,
    cached,
    types: [sourceType],
    sessions: entrySession ? [entrySession] : [],
    projectDirectory: entryProjectDirectory,
  })

  const html = await buildHtml(translatedMarkdown, {
    projectDirectory: entryProjectDirectory,
    editorLinkTemplate: options.editorLinkTemplate,
    readerTheme: options.readerTheme,
  })
  return {
    html,
    translated: translatedMarkdown,
    cached,
    sourceHash: hash,
    archiveDir,
    historyFile,
    meta,
  }
}
