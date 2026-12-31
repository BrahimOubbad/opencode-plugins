import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path"
import {
  CHECK_ICON_SVG,
  cleanTranslatedMarkdown,
  COPY_ICON_SVG,
  escapeHtml,
  FILE_LINK_SCRIPT,
  MENU_ICON_SVG,
  mermaidScriptBlock,
  PAGE_STYLE,
  renderMarkdownDocument,
  SCROLL_TOP_ICON_SVG,
  SCROLL_UI_SCRIPT,
  TRANSLATION_MODEL,
  translateToArabic,
  VARIABLE_HIGHLIGHT_SCRIPT,
} from "./lib.js"

import { buildProjectFileIndex, createFileLinker, normalizeProjectDirectory } from "./fileLinks.js"
import { normalizeReaderTheme, readerThemeCss } from "./readerThemes.js"

const ARCHIVE_VERSION = 2
const SKILL_MARKDOWN_PATTERN = /\.(?:md|markdown)$/i
const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function splitArguments(raw) {
  const tokens = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match
  while ((match = pattern.exec(raw))) {
    tokens.push(match[1] ?? match[2] ?? match[3])
  }
  return tokens
}

export function parseTrArguments(input) {
  let raw = String(input ?? "").trim()
  if (!raw) return { mode: "reply", replyIndex: 1, force: false }

  let force = false
  while (true) {
    const leadingFlag = raw.match(/^(?:--force|-f)(?:\s+|$)/)
    if (!leadingFlag) break
    force = true
    raw = raw.slice(leadingFlag[0].length).trim()
  }
  if (!raw) return { mode: "reply", replyIndex: 1, force }

  const tokens = splitArguments(raw).filter(Boolean)
  const names = []
  let targetForce = force
  for (const token of tokens) {
    if (token === "--force" || token === "-f") {
      targetForce = true
      continue
    }
    names.push(token)
  }

  if (raw.startsWith("@")) {
    if (names.length !== 1) {
      throw new Error("Usage: /tr [--force] [reply-number | @skill-name | file.md | text]")
    }
    const name = names[0]
    const candidate = name.slice(1)
    if (!SKILL_ID_PATTERN.test(candidate)) throw new Error(`Invalid skill name: ${name}`)
    return { mode: "skill", skillId: candidate, force: targetForce }
  }

  if (names.length === 1) {
    const name = names[0]
    if (
      SKILL_MARKDOWN_PATTERN.test(name) ||
      name.includes("/") ||
      name.includes("\\") ||
      name.startsWith("~")
    ) {
      return { mode: "file", filePath: name, force: targetForce }
    }
    const withoutTrailingFlags = raw.replace(/(?:\s+(?:--force|-f))+\s*$/, "")
    if (withoutTrailingFlags === name) {
      if (/^-?\d+$/.test(name)) {
        const replyIndex = Number(name)
        if (!Number.isSafeInteger(replyIndex)) {
          throw new Error("Reply number is too large")
        }
        if (replyIndex < 1) {
          throw new Error("Reply number must be 1 or greater")
        }
        return { mode: "reply", replyIndex, force: targetForce }
      }
      if (SKILL_ID_PATTERN.test(name)) {
        return { mode: "skill", skillId: name, force: targetForce }
      }
    }
  }

  return { mode: "text", text: raw, force }
}

function isInside(base, target) {
  const rel = relative(base, target)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

export function defaultArchiveRoot() {
  return resolve(process.env.OPENCODE_TR_ARCHIVE_ROOT || join(homedir(), ".local", "share", "opencode", "tr-skills"))
}

function searchRoots(options = {}) {
  if (Array.isArray(options.roots)) return [...new Set(options.roots.map((root) => resolve(root)))]
  const extraRoots = Array.isArray(options.extraRoots) ? options.extraRoots : []
  const home = options.home ?? homedir()
  const cwd = resolve(options.cwd ?? process.cwd())
  const roots = [...extraRoots]
  let directory = cwd
  while (true) {
    roots.push(
      join(directory, ".opencode", "skills"),
      join(directory, ".claude", "skills"),
      join(directory, ".agents", "skills"),
    )
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  roots.push(
    join(home, ".config", "opencode", "skills"),
    join(home, ".claude", "skills"),
    join(home, ".agents", "skills"),
  )
  return [...new Set(roots)]
}

export async function resolveSkillDirectory(skillId, options = {}) {
  if (!SKILL_ID_PATTERN.test(String(skillId ?? ""))) {
    throw new Error(`Invalid skill name: ${skillId}`)
  }
  const roots = searchRoots(options)
  for (const root of roots) {
    let rootReal
    let skillReal
    let skillFileReal
    try {
      rootReal = await realpath(root)
      const candidate = join(rootReal, skillId)
      if (!isInside(rootReal, candidate)) continue
      skillReal = await realpath(candidate)
      if (!isInside(rootReal, skillReal)) continue
      skillFileReal = await realpath(join(skillReal, "SKILL.md"))
      if (!isInside(skillReal, skillFileReal)) continue
      const info = await stat(skillFileReal)
      if (!info.isFile()) continue
    } catch {
      continue
    }
    return { skillId, skillDir: skillReal, skillFile: skillFileReal, sourceRoot: rootReal }
  }
  throw new Error(`Skill "${skillId}" was not found. Looked in: ${roots.join(", ")}`)
}

export async function collectSkillFiles(skillDir) {
  const rootReal = await realpath(resolve(skillDir))
  const files = []

  async function walk(directory, prefix) {
    const entries = await readdir(directory, { withFileTypes: true })
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue
      const absolutePath = join(directory, entry.name)
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        const directoryReal = await realpath(absolutePath)
        if (!isInside(rootReal, directoryReal)) continue
        await walk(directoryReal, relativePath)
      } else if (entry.isFile() && SKILL_MARKDOWN_PATTERN.test(entry.name)) {
        const fileReal = await realpath(absolutePath)
        if (!isInside(rootReal, fileReal)) continue
        files.push({ path: relativePath, absolutePath: fileReal })
      }
    }
  }

  await walk(rootReal, "")
  files.sort((left, right) => {
    if (left.path === "SKILL.md") return -1
    if (right.path === "SKILL.md") return 1
    return left.path.localeCompare(right.path)
  })
  return files
}

export function splitFrontmatter(markdown) {
  const text = String(markdown ?? "").replace(/\r\n?/g, "\n")
  const match = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
  if (!match) return { frontmatter: "", body: text, data: {} }
  const yaml = match[1]
  const data = {}
  let currentKey = null
  for (const line of yaml.split("\n")) {
    const keyMatch = line.match(/^([A-Za-z0-9_-]+):(.*)$/)
    if (keyMatch) {
      currentKey = keyMatch[1]
      data[currentKey] = keyMatch[2].trim().replace(/^['"]|['"]$/g, "")
      continue
    }
    if (currentKey && /^\s+\S/.test(line)) {
      const value = line.trim().replace(/^-\s+/, "")
      data[currentKey] = `${data[currentKey]} ${value}`.trim()
      continue
    }
    if (!line.trim() || /^\s*-\s+/.test(line)) continue
    currentKey = null
  }
  return { frontmatter: yaml, body: text.slice(match[0].length), data }
}

function prepareMarkdownForTranslation(filePath, rawMarkdown) {
  const { body, data } = splitFrontmatter(rawMarkdown)
  if (filePath === "SKILL.md" && data.description) {
    return `${data.description}\n\n${body}`.trim()
  }
  return body.trim()
}

function isFenceBlock(block) {
  return /^\s{0,3}(`{3,}|~{3,})/.test(block)
}

export function splitMarkdownIntoChunks(markdown, maxChars = 6000) {
  const text = String(markdown ?? "").replace(/\r\n?/g, "\n")
  if (!text.trim()) return []
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 6000
  const lines = text.split("\n")
  const blocks = []
  let current = []
  let fence = null

  const flush = () => {
    if (current.length > 0) {
      blocks.push(current.join("\n"))
      current = []
    }
  }

  for (const line of lines) {
    if (fence) {
      current.push(line)
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
      if (close && close[1][0] === fence.character && close[1].length >= fence.length) {
        fence = null
        flush()
      }
      continue
    }

    const opening = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (opening) {
      flush()
      fence = { character: opening[1][0], length: opening[1].length }
      current.push(line)
      continue
    }

    if (!line.trim()) {
      flush()
      continue
    }

    if (/^\s{0,3}#{1,6}(?:\s|$)/.test(line)) {
      flush()
      current.push(line)
      continue
    }
    current.push(line)
  }
  flush()

  const units = []
  for (const block of blocks) {
    if (block.length <= limit || isFenceBlock(block)) {
      units.push(block)
      continue
    }
    let group = ""
    for (const line of block.split("\n")) {
      if (group && group.length + 1 + line.length > limit) {
        units.push(group)
        group = line
      } else {
        group = group ? `${group}\n${line}` : line
      }
    }
    if (group) units.push(group)
  }

  const chunks = []
  let chunk = ""
  for (const unit of units) {
    const separator = chunk ? "\n\n" : ""
    if (chunk && chunk.length + separator.length + unit.length > limit) {
      chunks.push(chunk)
      chunk = unit
    } else {
      chunk += separator + unit
    }
  }
  if (chunk) chunks.push(chunk)
  return chunks
}

export async function atomicWrite(file, content) {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  await writeFile(temporary, content, "utf8")
  await rename(temporary, file)
}

function archiveFilePath(translationsDir, relativePath) {
  const segments = String(relativePath).split("/")
  if (
    segments.length === 0 ||
    segments.some((segment) => !segment || segment === "." || segment === ".." || segment.includes("\\"))
  ) {
    throw new Error(`Unsafe archived path: ${relativePath}`)
  }
  const base = resolve(translationsDir)
  const fullPath = resolve(base, ...segments)
  if (!isInside(base, fullPath)) throw new Error(`Unsafe archived path: ${relativePath}`)
  return fullPath
}

function contentHash(content) {
  return createHash("sha256").update(content).digest("hex")
}

async function readManifest(file) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"))
    return parsed && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

function manifestMatches(manifest, skillId) {
  return (
    manifest?.archiveVersion === ARCHIVE_VERSION &&
    manifest?.skillId === skillId &&
    manifest?.model?.providerID === TRANSLATION_MODEL.providerID &&
    manifest?.model?.id === TRANSLATION_MODEL.id &&
    manifest?.files &&
    typeof manifest.files === "object"
  )
}

function leadingIndentWidth(line) {
  let count = 0
  for (const character of line) {
    if (character === " ") count++
    else if (character === "\t") count += 4 - (count % 4)
    else break
  }
  return count
}

function stripLeadingIndent(line, columns) {
  let removed = 0
  let index = 0
  while (index < line.length && removed < columns) {
    const character = line[index]
    if (character === " ") {
      removed++
      index++
    } else if (character === "\t") {
      removed += 4 - (removed % 4)
      index++
    } else {
      break
    }
  }
  return line.slice(index)
}

function maskProtectedMarkdown(markdown) {
  const text = String(markdown ?? "").replace(/\r\n?/g, "\n")
  const lines = text.split("\n")
  const maskedLines = []
  const entries = new Map()
  let blockIndex = 0

  for (let index = 0; index < lines.length; ) {
    const opening = lines[index].match(/^([ \t]*)(`{3,}|~{3,})/)
    if (!opening) {
      maskedLines.push(lines[index])
      index++
      continue
    }
    const indent = opening[1]
    const marker = opening[2]
    const character = marker[0] === "`" ? "`" : "~"
    const closePattern = new RegExp(`^[ \\t]*${character}{${marker.length},}[ \\t]*$`)
    const blockLines = [lines[index]]
    index++
    while (index < lines.length) {
      const line = lines[index]
      blockLines.push(line)
      index++
      if (closePattern.test(line)) break
    }
    const token = `<!--TR_CODE_BLOCK_${blockIndex++}-->`
    entries.set(token, { token, kind: "block", original: blockLines.join("\n") })
    maskedLines.push(`${indent}${token}`)
  }

  let inlineIndex = 0
  const masked = maskedLines.join("\n").replace(/(`+)([^`\n]*?)\1/g, (full) => {
    const token = `<!--TR_INLINE_CODE_${inlineIndex++}-->`
    entries.set(token, { token, kind: "inline", original: full })
    return token
  })

  return { masked, entries }
}

function canonicalProtectedToken(kind, index) {
  return `<!--TR_${kind}_${index}-->`
}

function restoreProtectedChunk(translated, expectedTokens, entries) {
  const found = [...translated.matchAll(/<!--\s*TR_(CODE_BLOCK|INLINE_CODE)_(\d+)\s*-->/g)].map((match) =>
    canonicalProtectedToken(match[1], match[2]),
  )
  if (JSON.stringify(found) !== JSON.stringify(expectedTokens)) {
    throw new Error("Translation altered or moved protected code markers")
  }

  const expectedBlocks = expectedTokens.filter((token) => token.startsWith("<!--TR_CODE_BLOCK_"))
  let restoredBlocks = 0
  const restoredLines = []
  for (const line of translated.split("\n")) {
    const lineMatch = line.match(/^[ \t]*<!--\s*TR_CODE_BLOCK_(\d+)\s*-->[ \t]*$/)
    if (!lineMatch) {
      restoredLines.push(line)
      continue
    }
    const token = canonicalProtectedToken("CODE_BLOCK", lineMatch[1])
    const entry = entries.get(token)
    if (!entry || entry.kind !== "block") {
      throw new Error("Translation altered protected code markers")
    }
    restoredLines.push(entry.original)
    restoredBlocks++
  }
  if (restoredBlocks !== expectedBlocks.length) {
    throw new Error("Translation moved a protected code block marker")
  }

  let restored = restoredLines.join("\n")
  restored = restored.replace(/(`{0,3})<!--\s*TR_INLINE_CODE_(\d+)\s*-->(`{0,3})/g, (_match, left, index, right) => {
    const token = canonicalProtectedToken("INLINE_CODE", index)
    const entry = entries.get(token)
    if (!entry || entry.kind !== "inline") {
      throw new Error("Translation altered protected inline code markers")
    }
    if (left !== right) throw new Error("Translation altered protected inline code markers")
    return entry.original
  })
  if (/<!--\s*TR_(?:CODE_BLOCK|INLINE_CODE)_\d+\s*-->/.test(restored)) {
    throw new Error("Translation left a protected code marker behind")
  }
  return restored
}

function collectFencedBlocks(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n")
  const blocks = []
  for (let index = 0; index < lines.length; ) {
    const opening = lines[index].match(/^[ \t]*(`{3,}|~{3,})(.*)$/)
    if (!opening) {
      index++
      continue
    }
    const marker = opening[1]
    const info = opening[2].trim().toLowerCase()
    const character = marker[0] === "`" ? "`" : "~"
    const closePattern = new RegExp(`^[ \\t]*${character}{${marker.length},}[ \\t]*$`)
    const content = []
    index++
    while (index < lines.length) {
      const line = lines[index]
      index++
      if (closePattern.test(line)) break
      content.push(line)
    }
    while (content.length > 0 && !content[0].trim()) content.shift()
    while (content.length > 0 && !content[content.length - 1].trim()) content.pop()
    const indents = content.filter((line) => line.trim()).map(leadingIndentWidth)
    const minimumIndent = indents.length > 0 ? Math.min(...indents) : 0
    blocks.push({
      info,
      content: content.map((line) => stripLeadingIndent(line, minimumIndent)).join("\n"),
    })
  }
  return blocks
}

export function protectedBlocksPreserved(source, translated) {
  const sourceBlocks = collectFencedBlocks(source)
  const translatedBlocks = collectFencedBlocks(translated)
  if (sourceBlocks.length !== translatedBlocks.length) return false
  return sourceBlocks.every(
    (block, index) =>
      block.info === translatedBlocks[index].info && block.content === translatedBlocks[index].content,
  )
}

async function translateChunkWithRetry(chunk, translateChunk, label, retryDelayMs, restore = (value) => value) {
  let lastError
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const cleaned = cleanTranslatedMarkdown(await translateChunk(chunk))
      if (!cleaned.trim()) throw new Error("Translation returned an empty response")
      const restored = restore(cleaned)
      if (!restored.trim()) throw new Error("Translation returned an empty response")
      return restored.trim()
    } catch (error) {
      lastError = error
      if (attempt === 0 && retryDelayMs > 0) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, retryDelayMs))
      }
    }
  }
  throw new Error(`Failed to translate ${label}: ${lastError instanceof Error ? lastError.message : String(lastError)}`)
}

export async function translateProtectedMarkdown(markdown, translateChunk, options = {}) {
  const protectedMarkdown = maskProtectedMarkdown(markdown)
  const expectedTokens = [...protectedMarkdown.masked.matchAll(/<!--TR_(?:CODE_BLOCK|INLINE_CODE)_\d+-->/g)].map(
    (match) => match[0],
  )
  return translateChunkWithRetry(
    protectedMarkdown.masked,
    translateChunk,
    options.label ?? "reply",
    options.retryDelayMs ?? 250,
    (translated) => restoreProtectedChunk(translated, expectedTokens, protectedMarkdown.entries),
  )
}

export async function translateSkillDocumentation(options = {}) {
  const {
    skillId,
    client,
    force = false,
    archiveRoot,
    maxChunkChars = 6000,
    retryDelayMs = 250,
    onProgress = () => {},
    projectDirectory = null,
  } = options
  if (!SKILL_ID_PATTERN.test(String(skillId ?? ""))) throw new Error(`Invalid skill name: ${skillId}`)

  const skill = await resolveSkillDirectory(skillId, options)
  const sourceFiles = await collectSkillFiles(skill.skillDir)
  if (!sourceFiles.some((file) => file.path === "SKILL.md")) {
    throw new Error(`Skill "${skillId}" has no SKILL.md`)
  }

  const translateChunk = options.translate ?? ((chunk) => translateToArabic(client, chunk))
  const resolvedArchiveRoot = resolve(archiveRoot ?? defaultArchiveRoot())
  const archiveDir = join(resolvedArchiveRoot, skillId)
  const translationsDir = join(archiveDir, "translations")
  const sourcesDir = join(archiveDir, "sources")
  const manifestPath = join(archiveDir, "manifest.json")
  const existingManifest = await readManifest(manifestPath)
  const cacheValid = !force && manifestMatches(existingManifest, skillId)
  const filesManifest = cacheValid ? { ...existingManifest.files } : {}

  const manifest = {
    archiveVersion: ARCHIVE_VERSION,
    skillId,
    model: { ...TRANSLATION_MODEL },
    projectDirectory:
      normalizeProjectDirectory(projectDirectory) ??
      normalizeProjectDirectory(existingManifest?.projectDirectory) ??
      null,
    updatedAt: new Date().toISOString(),
    files: filesManifest,
  }

  const currentPaths = new Set(sourceFiles.map((file) => file.path))
  const stalePaths = Object.keys(filesManifest).filter((path) => !currentPaths.has(path))
  const total = sourceFiles.length
  const plannedFiles = []
  let reusedCount = 0

  for (let index = 0; index < sourceFiles.length; index++) {
    const file = sourceFiles[index]
    const rawMarkdown = await readFile(file.absolutePath, "utf8")
    const sourceHash = contentHash(rawMarkdown)
    const translationSource = prepareMarkdownForTranslation(file.path, rawMarkdown)
    const targetPath = archiveFilePath(translationsDir, file.path)
    const cached = cacheValid && filesManifest[file.path]?.sourceHash === sourceHash
    let translatedMarkdown = null
    if (cached) {
      try {
        const candidate = await readFile(targetPath, "utf8")
        if (protectedBlocksPreserved(translationSource, candidate)) translatedMarkdown = candidate
      } catch {
        translatedMarkdown = null
      }
    }
    const reused = typeof translatedMarkdown === "string"
    if (reused) reusedCount++
    plannedFiles.push({
      file,
      fileIndex: index + 1,
      rawMarkdown,
      sourceHash,
      translationSource,
      targetPath,
      translatedMarkdown: reused ? translatedMarkdown : null,
      reused,
    })
  }

  if (typeof options.onOriginal === "function") {
    options.onOriginal({
      skillId,
      files: plannedFiles.map((plan) => ({
        path: plan.file.path,
        markdown: plan.rawMarkdown,
      })),
    })
  }

  const pendingFiles = plannedFiles.filter((plan) => !plan.reused)
  if (pendingFiles.length > 0 && typeof options.confirmPreview === "function") {
    const confirmed = await options.confirmPreview({
      kind: "skill",
      skillId,
      skillDir: skill.skillDir,
      files: pendingFiles.map((plan) => ({
        path: plan.file.path,
        text: plan.translationSource,
        chars: plan.translationSource.length,
        lines: plan.translationSource.split("\n").length,
      })),
      pendingCount: pendingFiles.length,
      reusedCount: total - pendingFiles.length,
      totalFiles: total,
    })
    if (!confirmed) {
      return {
        cancelled: true,
        skillId,
        skillDir: skill.skillDir,
        archiveDir,
        manifestPath,
        totalFiles: total,
        reusedCount: total - pendingFiles.length,
        translatedCount: 0,
      }
    }
  }

  for (const oldPath of stalePaths) {
    delete filesManifest[oldPath]
    await rm(archiveFilePath(translationsDir, oldPath), { force: true })
    await rm(archiveFilePath(sourcesDir, oldPath), { force: true })
  }

  const pages = []
  let translatedCount = 0

  for (const plan of plannedFiles) {
    const { file, fileIndex, rawMarkdown, sourceHash, translationSource, targetPath, reused } = plan
    let translatedMarkdown = plan.translatedMarkdown
    const sourceTarget = archiveFilePath(sourcesDir, file.path)
    try {
      if ((await readFile(sourceTarget, "utf8")) !== rawMarkdown) await atomicWrite(sourceTarget, rawMarkdown)
    } catch {
      await atomicWrite(sourceTarget, rawMarkdown)
    }

    if (reused) {
      onProgress({
        skillId,
        path: file.path,
        fileIndex,
        fileCount: total,
        status: "reused",
        reused: true,
      })
    } else {
      onProgress({
        skillId,
        path: file.path,
        fileIndex,
        fileCount: total,
        status: "translating",
        reused: false,
      })
      const protectedMarkdown = maskProtectedMarkdown(translationSource)
      const chunks = splitMarkdownIntoChunks(protectedMarkdown.masked, maxChunkChars)
      const translatedChunks = []
      for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
        onProgress({
          skillId,
          path: file.path,
          fileIndex,
          fileCount: total,
          status: "chunk",
          reused: false,
          chunkIndex: chunkIndex + 1,
          chunkCount: chunks.length,
        })
        const chunk = chunks[chunkIndex]
        const expectedTokens = [...chunk.matchAll(/<!--TR_(?:CODE_BLOCK|INLINE_CODE)_\d+-->/g)].map(
          (match) => match[0],
        )
        translatedChunks.push(
          await translateChunkWithRetry(
            chunk,
            translateChunk,
            file.path,
            retryDelayMs,
            (translated) => restoreProtectedChunk(translated, expectedTokens, protectedMarkdown.entries),
          ),
        )
      }
      translatedMarkdown = translatedChunks.join("\n\n").trim()
      await atomicWrite(targetPath, translatedMarkdown)
      filesManifest[file.path] = {
        sourceHash,
        updatedAt: new Date().toISOString(),
      }
      manifest.updatedAt = new Date().toISOString()
      await atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
      translatedCount++
    }

    pages.push({ path: file.path, markdown: translatedMarkdown })
    onProgress({
      skillId,
      path: file.path,
      fileIndex,
      fileCount: total,
      status: "done",
      reused,
    })
  }

  manifest.updatedAt = new Date().toISOString()
  await atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

  return {
    skillId,
    skillDir: skill.skillDir,
    archiveDir,
    manifestPath,
    pages,
    reusedCount,
    translatedCount,
    totalFiles: total,
    fromArchive: translatedCount === 0 && reusedCount > 0,
    force,
  }
}

const SKILL_PAGE_STYLE = `
.skill-layout {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  min-height: 100vh;
}
.skill-sidebar {
  position: sticky;
  top: 0;
  align-self: start;
  height: 100vh;
  overflow: auto;
  background: var(--panel);
  border-inline-end: 1px solid var(--border);
  padding: 18px 14px 32px;
}
.sidebar-header {
  padding: 2px 6px 14px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--border);
}
.sidebar-skill-name {
  color: var(--heading);
  font-weight: 700;
  font-size: 15px;
  word-break: break-word;
}
.sidebar-skill-label {
  color: var(--muted);
  font-size: 12px;
  margin-top: 2px;
}
.skill-tree {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.tree-folder {
  margin: 2px 0;
}
.tree-folder > summary {
  cursor: pointer;
  color: var(--soft);
  font-size: 13px;
  padding: 4px 6px;
  border-radius: 6px;
  user-select: none;
}
.tree-folder > summary:hover { background: color-mix(in srgb, var(--text) 6%, transparent); }
.tree-children {
  margin-inline-start: 10px;
  padding-inline-start: 8px;
  border-inline-start: 1px solid var(--border);
}
.tree-file {
  display: block;
  color: var(--muted);
  text-decoration: none;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 12.5px;
  line-height: 1.55;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tree-file:hover {
  background: var(--code-hover);
  color: var(--text);
  text-decoration: none;
}
.tree-file.active {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  color: var(--heading);
  font-weight: 600;
}
.skill-main {
  min-width: 0;
  max-width: none;
  margin: 0;
  padding: 0 0 96px;
}
.skill-topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 24px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--border);
}
.skill-topbar .skill-title {
  color: var(--soft);
  font-weight: 700;
  white-space: nowrap;
}
.current-path {
  color: var(--muted);
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.copy-page-btn {
  margin-inline-start: auto;
  width: 30px;
  height: 30px;
  padding: 0;
  display: grid;
  place-items: center;
  background: transparent;
  border: 1px solid var(--border);
  color: var(--soft);
  border-radius: 7px;
  cursor: pointer;
  font: inherit;
  flex: 0 0 auto;
}
.copy-page-btn svg { display: block; }
.copy-page-btn:hover { border-color: var(--accent); color: var(--heading); }
.copy-page-btn:disabled { opacity: 0.5; cursor: default; }
.sidebar-toggle {
  display: none;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text);
  border-radius: 6px;
  padding: 4px 7px;
  cursor: pointer;
  font-size: 18px;
  line-height: 1.4;
}
.sidebar-toggle svg { display: block; }
.skill-pages {
  max-width: 900px;
  margin: 0 auto;
  padding: 28px 24px 0;
}
.skill-page[hidden] { display: none; }
.page-path {
  color: var(--muted);
  font-size: 12px;
  margin-bottom: 14px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}
@media (max-width: 900px) {
  .skill-layout { display: block; }
  .skill-sidebar {
    position: fixed;
    z-index: 30;
    inset-block: 0;
    inset-inline-start: 0;
    width: min(320px, 86vw);
    transform: translateX(105%);
    transition: transform 160ms ease;
    box-shadow: -12px 0 32px rgba(0, 0, 0, 0.4);
  }
  .skill-layout.sidebar-open .skill-sidebar { transform: translateX(0); }
  .sidebar-toggle { display: inline-flex; }
  .skill-topbar { padding: 10px 16px; }
  .skill-pages { padding: 20px 16px 0; }
}
`

function createTreeNode() {
  return { files: [], directories: new Map() }
}

function buildTree(files) {
  const root = createTreeNode()
  for (const file of files) {
    const segments = file.path.split("/")
    let node = root
    for (const segment of segments.slice(0, -1)) {
      if (!node.directories.has(segment)) node.directories.set(segment, createTreeNode())
      node = node.directories.get(segment)
    }
    node.files.push({ name: segments[segments.length - 1], path: file.path })
  }
  return root
}

function renderTree(node, activePath) {
  const parts = []
  const files = [...node.files].sort((left, right) => {
    if (left.name === "SKILL.md") return -1
    if (right.name === "SKILL.md") return 1
    return left.name.localeCompare(right.name)
  })
  for (const file of files) {
    const active = file.path === activePath ? " active" : ""
    parts.push(
      `<a class="tree-file${active}" data-skill-link="${escapeHtml(file.path)}" href="#page=${encodeURIComponent(file.path)}" title="${escapeHtml(file.path)}" dir="ltr">${escapeHtml(file.name)}</a>`,
    )
  }
  const directories = [...node.directories.entries()].sort(([left], [right]) => left.localeCompare(right))
  for (const [name, child] of directories) {
    parts.push(
      `<details class="tree-folder" open><summary dir="ltr">${escapeHtml(name)}</summary><div class="tree-children">${renderTree(child, activePath)}</div></details>`,
    )
  }
  return parts.join("")
}

function resolveSkillMarkdownLink(url, currentPath, knownPaths) {
  if (!url || /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("#")) return undefined
  const withoutFragment = url.split("#")[0].split("?")[0]
  if (!SKILL_MARKDOWN_PATTERN.test(withoutFragment)) return undefined
  if (withoutFragment.startsWith("/")) return false
  const currentDirectory = posix.dirname(currentPath)
  const target = posix.normalize(posix.join(currentDirectory === "." ? "" : currentDirectory, withoutFragment))
  if (!target || target === ".." || target.startsWith("../") || target.startsWith("/")) return false
  if (!knownPaths.has(target)) return false
  return `#page=${encodeURIComponent(target)}`
}

function jsonForScript(value) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
}

function buildNavigationScript(skillId, defaultPage, pageMarkdowns) {
  return `<script>
(() => {
  const skillId = ${jsonForScript(skillId)};
  const defaultPage = ${jsonForScript(defaultPage)};
  const pageMarkdowns = ${jsonForScript(pageMarkdowns)};
  const pages = new Map(
    [...document.querySelectorAll("[data-skill-page]")].map((element) => [element.dataset.skillPage, element]),
  );
  const links = [...document.querySelectorAll("[data-skill-link]")];
  const layout = document.getElementById("skill-layout");
  const currentPath = document.getElementById("current-path");
  let applicationPage = defaultPage;

  const pageFromHash = () => {
    const match = window.location.hash.match(/^#page=(.+)$/);
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  };

  const showPage = (requested, updateHash) => {
    const path = pages.has(requested) ? requested : defaultPage;
    applicationPage = path;
    for (const [pagePath, element] of pages) element.hidden = pagePath !== path;
    for (const link of links) link.classList.toggle("active", link.dataset.skillLink === path);
    if (currentPath) currentPath.textContent = path;
    document.title = "@" + skillId + " — " + path + " — Translation";
    if (layout) layout.classList.remove("sidebar-open");
    if (updateHash && window.location.hash !== "#page=" + encodeURIComponent(path)) {
      window.location.hash = "#page=" + encodeURIComponent(path);
    }
    window.scrollTo(0, 0);
  };

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const link = event.target instanceof Element ? event.target.closest('a[href^="#page="]') : null;
    if (!link) return;
    event.preventDefault();
    const match = link.getAttribute("href").match(/^#page=(.+)$/);
    if (!match) return;
    let path;
    try {
      path = decodeURIComponent(match[1]);
    } catch {
      return;
    }
    const nextHash = "#page=" + encodeURIComponent(path);
    if (window.location.hash === nextHash) showPage(path, false);
    else window.location.hash = nextHash;
  });

  window.addEventListener("hashchange", () => showPage(pageFromHash() || defaultPage, false));

  const toggle = document.querySelector(".sidebar-toggle");
  if (toggle) {
    toggle.addEventListener("click", () => {
      if (layout) layout.classList.toggle("sidebar-open");
    });
  }

  const copyButton = document.getElementById("copy-page-md");
  const copyIcon = ${jsonForScript(COPY_ICON_SVG)};
  const checkIcon = ${jsonForScript(CHECK_ICON_SVG)};
  const copyText = async (text) => {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch {}
    textarea.remove();
    return copied;
  };
  if (copyButton) {
    copyButton.addEventListener("click", async () => {
      const markdown = pageMarkdowns[applicationPage] || "";
      const copied = await copyText(markdown);
      copyButton.innerHTML = copied ? checkIcon : copyIcon;
      copyButton.title = copied ? "Copied" : "Copy failed";
      copyButton.setAttribute("aria-label", copyButton.title);
      setTimeout(() => {
        copyButton.innerHTML = copyIcon;
        copyButton.title = "Copy Markdown";
        copyButton.setAttribute("aria-label", "Copy Markdown");
      }, 1600);
    });
  }

  const initial = pageFromHash();
  showPage(initial || defaultPage, false);
  if (initial && !pages.has(initial) && typeof history.replaceState === "function") {
    history.replaceState(null, "", "#page=" + encodeURIComponent(defaultPage));
  }
})()
</script>`
}

export async function buildSkillHtml({
  skillId,
  files,
  projectDirectory,
  editorLinkTemplate,
  sourceDirectory,
  readerTheme,
} = {}) {
  if (!Array.isArray(files) || files.length === 0) throw new Error("No translated skill pages to render")
  const themeId = normalizeReaderTheme(readerTheme)
  const skillSourceRoot =
    typeof sourceDirectory === "string" && sourceDirectory.trim() ? resolve(sourceDirectory) : null
  const orderedFiles = [...files].sort((left, right) => {
    if (left.path === "SKILL.md") return -1
    if (right.path === "SKILL.md") return 1
    return left.path.localeCompare(right.path)
  })
  const defaultPage = orderedFiles.find((file) => file.path === "SKILL.md")?.path ?? orderedFiles[0].path
  const knownPaths = new Set(orderedFiles.map((file) => file.path))
  const fileIndex = projectDirectory
    ? await buildProjectFileIndex(projectDirectory)
    : undefined
  const fileLinker = createFileLinker({
    projectDirectory,
    editorLinkTemplate,
    index: fileIndex,
  })

  const renderedPages = []
  let hasMermaid = false
  for (const file of orderedFiles) {
    const dir = file.dir === "ltr" ? "ltr" : "rtl"
    let pageHasMermaid = false
    const content = await renderMarkdownDocument(file.markdown, {
      resolveLink: (url) => resolveSkillMarkdownLink(url, file.path, knownPaths),
      fileLinker,
      ...(skillSourceRoot
        ? {
            sourceDirectory: dirname(join(skillSourceRoot, file.path)),
            assetRoot: skillSourceRoot,
          }
        : {}),
      onMermaid: () => {
        pageHasMermaid = true
      },
    })
    if (pageHasMermaid) hasMermaid = true
    renderedPages.push({
      path: file.path,
      html: content,
      dir,
      lang: file.lang === "en" ? "en" : file.lang === "ar" ? "ar" : dir === "ltr" ? "en" : "ar",
      hidden: file.path === defaultPage ? "" : " hidden",
    })
  }

  const tree = buildTree(orderedFiles)
  const safeSkillId = escapeHtml(skillId)
  const sidebar = renderTree(tree, defaultPage)
  const pagesHtml = renderedPages
    .map(
      (page) =>
        `<article class="markdown skill-page" data-skill-page="${escapeHtml(page.path)}" dir="${page.dir}" lang="${page.lang}"${page.hidden}>\n<div class="page-path" dir="ltr">${escapeHtml(page.path)}</div>\n${page.html}\n</article>`,
    )
    .join("\n")

  const pageMarkdowns = Object.fromEntries(orderedFiles.map((file) => [file.path, file.markdown]))
  const mermaidScript = hasMermaid ? await mermaidScriptBlock() : ""
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>@${safeSkillId} — Translation</title>
<style>${PAGE_STYLE}${readerThemeCss(themeId)}${SKILL_PAGE_STYLE}</style>
</head>
<body>
<div class="scroll-progress" aria-hidden="true"><div class="scroll-progress-bar" id="scroll-progress-bar"></div></div>
<div class="skill-layout" id="skill-layout">
<aside class="skill-sidebar" id="skill-sidebar" aria-label="Skill files">
<div class="sidebar-header">
<div class="sidebar-skill-name" dir="ltr">@${safeSkillId}</div>
<div class="sidebar-skill-label">Translated files</div>
</div>
<nav class="skill-tree">${sidebar}</nav>
</aside>
<main class="skill-main">
<header class="skill-topbar">
<button class="sidebar-toggle" type="button" aria-label="Toggle file list" aria-controls="skill-sidebar">${MENU_ICON_SVG}</button>
<div class="skill-title" dir="ltr">@${safeSkillId}</div>
<div class="current-path" id="current-path" dir="ltr">${escapeHtml(defaultPage)}</div>
<button class="copy-page-btn" id="copy-page-md" type="button" title="Copy Markdown" aria-label="Copy Markdown">${COPY_ICON_SVG}</button>
</header>
<div class="skill-pages">
${pagesHtml}
</div>
</main>
</div>
<button class="scroll-top-btn" id="scroll-top-btn" type="button" title="Scroll to top" aria-label="Scroll to top">${SCROLL_TOP_ICON_SVG}</button>
${VARIABLE_HIGHLIGHT_SCRIPT}
${FILE_LINK_SCRIPT}
${SCROLL_UI_SCRIPT}
${mermaidScript}
${buildNavigationScript(skillId, defaultPage, pageMarkdowns)}
</body>
</html>
`
}

export async function writeSkillHtmlFile(html, options = {}) {
  const { skillId, archiveRoot } = options
  if (!SKILL_ID_PATTERN.test(String(skillId ?? ""))) throw new Error(`Invalid skill name: ${skillId}`)
  const root = resolve(archiveRoot ?? defaultArchiveRoot())
  const target = join(root, skillId, "html", "latest.html")
  await atomicWrite(target, html)
  return target
}
