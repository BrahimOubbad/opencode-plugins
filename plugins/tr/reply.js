import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { buildHtml, TRANSLATION_MODEL, translateToArabic } from "./lib.js"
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

async function updateHistory(historyFile, entry) {
  const existing = await readJson(historyFile)
  const entries = Array.isArray(existing?.entries) ? existing.entries : []
  const nextEntries = entries.filter((item) => item?.sourceHash !== entry.sourceHash)
  nextEntries.unshift(entry)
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
  } = options
  const source = normalizeMarkdown(markdown)
  if (!source) throw new Error("No assistant reply with text found in this session")

  const translateChunk = options.translate ?? ((chunk) => translateToArabic(client, chunk))
  const resolvedArchiveRoot = resolve(archiveRoot ?? defaultReplyArchiveRoot())
  const hash = sourceHash(source)
  const archiveDir = join(resolvedArchiveRoot, hash)
  const translationPath = join(archiveDir, "translation.md")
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
    onProgress({ phase: "cached" })
  } else {
    onProgress({ phase: "translating" })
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
  }

  const now = new Date().toISOString()
  await updateHistory(historyFile, {
    sourceHash: hash,
    preview: previewOf(translatedMarkdown),
    model: { ...TRANSLATION_MODEL },
    translatedAt: meta.translatedAt,
    lastOpenedAt: now,
    cached,
  })

  const html = await buildHtml(translatedMarkdown)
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
