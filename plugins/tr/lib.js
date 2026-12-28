import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { bundledLanguages, codeToHtml } from "shiki"
import { buildProjectFileIndex, createFileLinker } from "./fileLinks.js"

const CODE_THEME = "github-dark-default"
const LANGUAGE_ALIASES = { gradle: "groovy" }
const TYPED_DECLARATION_LANGUAGES = new Set(["kotlin", "kt", "kts", "scala", "swift"])
const LAMBDA_ARROW_LANGUAGES = new Set(["kotlin", "kt", "kts"])
const DECLARATION_BEFORE_PATTERN =
  /(?:^|[^\w$])(?:val|var|let|const|mut|auto|bool|boolean|byte|char|double|float|int|long|short|string)[ \t]+$/
const BRACKET_COLORS = ["#F2CC60", "#79C0FF", "#7EE787", "#D2A8FF", "#FFA657", "#FF7B72", "#56D4DD", "#FF9BCE"]
const VARIABLE_COLORS = ["#61AFEF", "#98C379", "#E5C07B", "#C678DD", "#E06C75", "#56B6C2", "#D19A66", "#F0A6CA"]
const CODE_KEYWORDS = new Set([
  "_",
  "abstract",
  "and",
  "as",
  "break",
  "by",
  "case",
  "catch",
  "class",
  "companion",
  "const",
  "constructor",
  "continue",
  "data",
  "def",
  "default",
  "do",
  "elif",
  "else",
  "enum",
  "extends",
  "false",
  "field",
  "final",
  "finally",
  "float",
  "for",
  "from",
  "fun",
  "func",
  "function",
  "get",
  "if",
  "implements",
  "import",
  "in",
  "infix",
  "init",
  "inline",
  "instanceof",
  "int",
  "interface",
  "internal",
  "is",
  "it",
  "lambda",
  "lateinit",
  "let",
  "long",
  "match",
  "new",
  "nil",
  "none",
  "not",
  "null",
  "object",
  "open",
  "operator",
  "or",
  "out",
  "override",
  "package",
  "pass",
  "private",
  "protected",
  "public",
  "raise",
  "return",
  "sealed",
  "set",
  "static",
  "struct",
  "super",
  "suspend",
  "switch",
  "tailrec",
  "this",
  "throw",
  "throws",
  "trait",
  "true",
  "try",
  "type",
  "typealias",
  "typeof",
  "val",
  "var",
  "void",
  "when",
  "where",
  "while",
  "with",
  "yield",
])
const NON_VARIABLE_PREFIXES = [
  "keyword",
  "storage",
  "constant",
  "entity.name.function",
  "entity.name.type",
  "entity.name.class",
  "entity.name.namespace",
  "entity.name.module",
  "entity.name.tag",
  "entity.name.section",
  "support.function",
  "support.type",
  "support.class",
  "support.constant",
  "variable.language",
  "annotation",
  "decorator",
]

function isNonVariableScope(scope) {
  return (
    NON_VARIABLE_PREFIXES.some((prefix) => scope === prefix || scope.startsWith(`${prefix}.`)) ||
    scope.includes(".annotation") ||
    scope.includes(".decorator")
  )
}

export const TRANSLATION_PROMPT = `Translate the Markdown inside the <source_markdown> tags into clear Modern Standard Arabic.

Rules:
- Preserve the author's exact meaning. Do not add, remove, summarize, explain, or answer anything.
- Translate all prose, headings, list items, table cells, blockquotes, link labels, and image alt text.
- Do not translate or alter code blocks, inline code, URLs, file paths, command names, symbols, or technical identifiers.
- Preserve protected placeholder tokens such as <!--TR_CODE_BLOCK_0--> and <!--TR_INLINE_CODE_0--> exactly in place; never translate, wrap, or remove them.
- Preserve every Markdown marker, structure, list numbering, table layout, line breaks, and code fence exactly.
- Keep the existing formatting and order.
- Output only the translated Markdown, with no surrounding code fence and no commentary.

<source_markdown>
__SOURCE__
</source_markdown>`

export const COPY_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>'
export const CHECK_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'

function strokeIcon(paths) {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
}

export const SEARCH_ICON_SVG = strokeIcon(
  '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
)
export const SETTINGS_ICON_SVG = strokeIcon(
  '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
)
export const SESSIONS_ICON_SVG = strokeIcon(
  '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
)
export const SKILLS_ICON_SVG = strokeIcon(
  '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
)
export const FILES_ICON_SVG = strokeIcon(
  '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
)
export const REPLY_ICON_SVG = strokeIcon(
  '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
)
export const CLIPBOARD_ICON_SVG = strokeIcon(
  '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
)
export const PROMPT_ICON_SVG = strokeIcon(
  '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/>',
)
export const MENU_ICON_SVG = strokeIcon(
  '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
)
export const BACK_ICON_SVG = strokeIcon(
  '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
)

export function jsonForScript(value) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function decodeHtml(value) {
  return String(value).replace(/&(lt|gt|quot|#39|amp);/g, (_, name) => {
    if (name === "lt") return "<"
    if (name === "gt") return ">"
    if (name === "quot") return '"'
    if (name === "#39") return "'"
    return "&"
  })
}

function sanitizeLanguage(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, "")
}

function resolveCodeLanguage(rawLanguage) {
  const language = sanitizeLanguage(rawLanguage)
  if (!language || language === "text") return "text"
  const resolved = LANGUAGE_ALIASES[language] ?? language
  return Object.hasOwn(bundledLanguages, resolved) ? resolved : "text"
}

function tokenInfo(token) {
  const scopes = []
  for (const explanation of token.explanation ?? []) {
    for (const scope of explanation.scopes ?? []) {
      if (scope.scopeName) scopes.push(scope.scopeName.toLowerCase())
    }
  }
  const joined = scopes.join(" ")
  const isComment = token.type === 1 || joined.includes("comment")
  const isString = token.type === 2 || joined.includes("string")
  const isRegex = token.type === 3 || joined.includes("regexp") || joined.includes("regex.")
  const isCode = !isComment && !isString && !isRegex
  return {
    isCode,
    variablesAllowed: isCode && !scopes.some(isNonVariableScope),
    declaresVariable:
      isCode &&
      scopes.some((scope) => scope.includes("variable.parameter") || scope.includes("meta.definition.variable")),
  }
}

function splitTokenContent(content) {
  const parts = []
  const pattern = /[()[\]{}]|[\p{L}_$][\p{L}\p{N}_$]*/gu
  let lastIndex = 0
  for (const match of content.matchAll(pattern)) {
    if (match.index > lastIndex) {
      parts.push({ text: content.slice(lastIndex, match.index), kind: "text", start: lastIndex })
    }
    const text = match[0]
    parts.push({ text, kind: /^[()[\]{}]$/.test(text) ? "bracket" : "identifier", start: match.index })
    lastIndex = match.index + text.length
  }
  if (lastIndex < content.length) {
    parts.push({ text: content.slice(lastIndex), kind: "text", start: lastIndex })
  }
  return parts
}

function bracketColor(character, stack) {
  if (character === "(" || character === "[" || character === "{") {
    const color = BRACKET_COLORS[stack.length % BRACKET_COLORS.length]
    stack.push(character)
    return color
  }
  const opener = character === ")" ? "(" : character === "]" ? "[" : "{"
  const index = stack.lastIndexOf(opener)
  if (index < 0) return null
  stack.length = index
  return BRACKET_COLORS[index % BRACKET_COLORS.length]
}

function isArrowParameter(before, after) {
  const arrowIndex = after.indexOf("->")
  if (arrowIndex < 0) return false
  const between = after.slice(0, arrowIndex)
  if (
    !/^(?:\s*:\s*[\w<>?.,\[\]\s]+)?(?:\s*,\s*[\w_]+\s*(?::\s*[\w<>?.,\[\]\s]+)?)*\s*$/.test(
      between,
    )
  ) {
    return false
  }
  const braceIndex = before.lastIndexOf("{")
  const prefix = braceIndex >= 0 ? before.slice(braceIndex + 1) : before
  return /^(?:\s*[\w_]+\s*(?::\s*[\w<>?.,\[\]\s]+)?\s*,\s*)*\s*$/.test(prefix)
}

function isLexicalDeclaration(identifier, start, source, language) {
  const lineStart = source.lastIndexOf("\n", start - 1) + 1
  const nextNewline = source.indexOf("\n", start + identifier.length)
  const lineEnd = nextNewline === -1 ? source.length : nextNewline
  const before = source.slice(lineStart, start)
  const after = source.slice(start + identifier.length, lineEnd)

  if (DECLARATION_BEFORE_PATTERN.test(before)) return true
  if (TYPED_DECLARATION_LANGUAGES.has(language) && /^[ \t]*:(?!:)/.test(after)) return true
  if (
    TYPED_DECLARATION_LANGUAGES.has(language) &&
    /\bfor\s*\(?[^)]*$/.test(before) &&
    /^[ \t]+in\b/.test(after)
  ) {
    return true
  }
  if (language === "go" && /^[ \t]*:=/.test(after)) return true
  if (LAMBDA_ARROW_LANGUAGES.has(language) && isArrowParameter(before, after)) return true
  return false
}

function variableColor(identifier, start, lineText, variableColors) {
  if (CODE_KEYWORDS.has(identifier.toLowerCase())) return null
  if (/^[A-Z]/.test(identifier)) return null
  if (/^\s*\(/.test(lineText.slice(start + identifier.length))) return null
  let color = variableColors.get(identifier)
  if (!color) {
    color = VARIABLE_COLORS[variableColors.size % VARIABLE_COLORS.length]
    variableColors.set(identifier, color)
  }
  return color
}

function createRainbowTransformer(language, source) {
  const bracketStack = []
  const variableColors = new Map()

  return {
    name: "rainbow-brackets-variables",
    tokens(tokens) {
      return tokens.map((line) => {
        const lineText = line.map((token) => token.content).join("")
        let lineOffset = 0
        const transformed = []

        for (const token of line) {
          const info = tokenInfo(token)
          if (!info.isCode) {
            transformed.push(token)
            lineOffset += token.content.length
            continue
          }

          for (const part of splitTokenContent(token.content)) {
            const start = lineOffset + part.start
            let color = null
            if (part.kind === "bracket") {
              color = bracketColor(part.text, bracketStack)
            } else if (part.kind === "identifier" && info.variablesAllowed) {
              color = variableColor(part.text, start, lineText, variableColors)
            }

            if (!color) {
              transformed.push({ ...token, content: part.text })
              continue
            }
            const next = { ...token, content: part.text, color }
            if (next.htmlStyle) next.htmlStyle = { ...next.htmlStyle, color }
            if (part.kind === "identifier") {
              const sourceOffset = token.offset + part.start
              const declaration =
                info.declaresVariable || isLexicalDeclaration(part.text, sourceOffset, source, language)
              next.htmlAttrs = {
                ...(next.htmlAttrs ?? {}),
                "data-variable": part.text,
                ...(declaration ? { "data-declaration": "true" } : {}),
              }
            }
            transformed.push(next)
          }
          lineOffset += token.content.length
        }

        return transformed
      })
    },
  }
}

export async function renderCodeBlock(source, rawLanguage) {
  const language = resolveCodeLanguage(rawLanguage)
  try {
    const options = {
      lang: language,
      theme: CODE_THEME,
    }
    if (language !== "text") {
      options.includeExplanation = true
      options.transformers = [createRainbowTransformer(language, source)]
    }
    const rendered = await codeToHtml(source, options)
    const inner = rendered.match(/<code>([\s\S]*)<\/code>/)?.[1]
    if (inner !== undefined) return { language, html: inner }
  } catch {
    // Fall back to escaped plain text if a grammar fails to load.
  }
  return { language: "text", html: escapeHtml(source) }
}

export async function highlightCodeBlocks(html) {
  const matches = [...html.matchAll(/<pre><code(?: class="language-([^"]*)")?>([\s\S]*?)<\/code><\/pre>/g)]
  let result = html
  for (const match of matches) {
    const [full, rawLanguage = "", body] = match
    const { language, html: highlighted } = await renderCodeBlock(decodeHtml(body), rawLanguage)
    const languageClass = language === "text" ? "" : ` language-${escapeHtml(language)}`
    const replacement = `<pre><code class="shiki-code${languageClass}">${highlighted}</code></pre>`
    result = result.replace(full, () => replacement)
  }
  return result
}

export async function renderMarkdownDocument(markdown, options = {}) {
  return highlightCodeBlocks(renderMarkdown(markdown, options))
}

function safeUrl(raw) {
  const url = String(raw ?? "").trim().replace(/^<|>$/g, "")
  if (!url) return null
  if (/^(?:javascript|vbscript|data):/i.test(url)) return null
  return url
}

const FILE_REFERENCE_PATTERN =
  /(^|[\s(\[{"'`،؛:*_~])((?:\.{0,2}\/|\/)?(?:[\w.@+-]+\/)+[\w.@+-]+(?:\.[A-Za-z][A-Za-z0-9_+-]*)?(?::\d+(?::\d+)?)?|(?:\.{0,2}\/|\/)?(?:[\w.@+-]+\/)*[\w.@+-]+\.[A-Za-z][A-Za-z0-9_+-]*(?::\d+(?::\d+)?)?)(?<![./])(?=$|[\s)\]}"'`،؛.,;:!?*_~])/g

function fileLinkAnchor(token, info) {
  return `<a class="file-link" href="${escapeHtml(info.href)}" title="${escapeHtml(info.title)}" data-file="${escapeHtml(info.file)}" data-line="${escapeHtml(info.line)}" data-column="${escapeHtml(info.column)}" data-project-directory="${escapeHtml(info.projectDirectory || "")}">${escapeHtml(token)}</a>`
}

function linkifyEscapedText(raw, linker) {
  const source = String(raw ?? "")
  const pattern = new RegExp(FILE_REFERENCE_PATTERN.source, "g")
  let result = ""
  let lastIndex = 0
  for (const match of source.matchAll(pattern)) {
    const lead = match[1] || ""
    const token = match[2]
    const tokenStart = match.index + lead.length
    const tokenEnd = tokenStart + token.length
    if (tokenStart < lastIndex) continue
    const info = linker(token)
    if (!info) continue
    result += escapeHtml(source.slice(lastIndex, tokenStart))
    result += fileLinkAnchor(token, info)
    lastIndex = tokenEnd
  }
  result += escapeHtml(source.slice(lastIndex))
  return result
}

function linkifyWithStash(text, linker, put) {
  const pattern = new RegExp(FILE_REFERENCE_PATTERN.source, "g")
  return text.replace(pattern, (whole, lead, token) => {
    const info = linker(token)
    if (!info) return whole
    return lead + put(fileLinkAnchor(token, info))
  })
}

function renderAnchor(rawUrl, labelHtml, title, options) {
  const safe = safeUrl(rawUrl)
  if (!safe) return labelHtml
  const resolved = options?.resolveLink?.(safe)
  if (resolved === false) return labelHtml
  const href = typeof resolved === "string" ? resolved : resolved?.href ?? safe
  const external =
    typeof resolved === "object" && resolved !== null && typeof resolved.external === "boolean"
      ? resolved.external
      : /^https?:\/\//i.test(href)
  const target = external ? ' target="_blank" rel="noopener noreferrer"' : ""
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : ""
  return `<a href="${escapeHtml(href)}"${titleAttr}${target}>${labelHtml}</a>`
}

export function renderInline(input, options = {}) {
  const stash = []
  const put = (html) => {
    const token = `\uE000${stash.length}\uE001`
    stash.push(html)
    return token
  }

  let text = String(input ?? "")

  text = text.replace(/(`+)([^`\n]*?)\1/g, (_, _ticks, code) => {
    let inner = code
    if (inner.length > 1 && inner.startsWith(" ") && inner.endsWith(" ")) inner = inner.slice(1, -1)
    const content =
      typeof options.fileLinker === "function"
        ? linkifyEscapedText(inner, options.fileLinker)
        : escapeHtml(inner)
    return put(`<code>${content}</code>`)
  })

  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, url) => {
    const safe = safeUrl(url)
    if (!safe) return put(escapeHtml(alt))
    return put(`<img src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}" loading="lazy">`)
  })

  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, url, title) => {
    const labelHtml = renderInline(label, { ...options, fileLinker: null })
    return put(renderAnchor(url, labelHtml, title, options))
  })

  text = text.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_, url) => {
    const safe = safeUrl(url)
    if (!safe) return put(escapeHtml(`<${url}>`))
    const label = url.replace(/^mailto:/, "")
    const external = /^https?:\/\//i.test(safe) ? ' target="_blank" rel="noopener noreferrer"' : ""
    return put(`<a href="${escapeHtml(safe)}"${external}>${escapeHtml(label)}</a>`)
  })

  text = text.replace(/(^|[\s(])((?:https?:\/\/)[^\s<>"']*[^\s<>"'.,:;?!)\]])/g, (_, lead, url) => {
    const safe = safeUrl(url)
    if (!safe) return `${lead}${put(escapeHtml(url))}`
    return `${lead}${put(`<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`)}`
  })

  text = text.replace(/<br\s*\/?>/gi, () => put("<br>"))

  if (typeof options.fileLinker === "function") {
    text = linkifyWithStash(text, options.fileLinker, put)
  }

  text = escapeHtml(text)

  text = text.replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, "<strong><em>$1</em></strong>")
  text = text.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
  text = text.replace(/\*(?=\S)([^*\n]*?\S)\*/g, "<em>$1</em>")
  text = text.replace(/___(?=\S)([\s\S]*?\S)___/g, "<strong><em>$1</em></strong>")
  text = text.replace(/__(?=\S)([\s\S]*?\S)__/g, "<strong>$1</strong>")
  text = text.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1<em>$2</em>")
  text = text.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>")
  text = text.replace(/\n/g, "<br>\n")

  let result = text
  for (let guard = 0; guard < 5 && result.includes("\uE000"); guard++) {
    result = result.replace(/\uE000(\d+)\uE001/g, (_, index) => stash[Number(index)] ?? "")
  }
  return result
}

function leadingSpaces(line) {
  let count = 0
  for (const ch of line) {
    if (ch === " ") count++
    else if (ch === "\t") count += 4 - (count % 4)
    else break
  }
  return count
}

function stripIndent(line, columns) {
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

function splitTableRow(line) {
  let text = line.trim()
  if (text.startsWith("|")) text = text.slice(1)
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1)
  return text.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"))
}

function isTableDelimiter(line) {
  const trimmed = line.trim()
  if (!trimmed.includes("|")) return false
  const cells = splitTableRow(trimmed)
  return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell.trim()))
}

function isHr(line) {
  return /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)
}

function isHeading(line) {
  return /^\s{0,3}#{1,6}(?:\s+|$)/.test(line)
}

function isFence(line) {
  return /^\s{0,3}(`{3,}|~{3,})/.test(line)
}

function isBlockquote(line) {
  return /^\s{0,3}>/.test(line)
}

function isListItem(line) {
  return /^\s*([-*+]|\d+[.)])\s+/.test(line)
}

function isTableStart(lines, index) {
  return lines[index].includes("|") && index + 1 < lines.length && isTableDelimiter(lines[index + 1])
}

function isBlockStart(lines, index) {
  const line = lines[index]
  if (!line.trim()) return true
  return (
    isFence(line) ||
    isHeading(line) ||
    isHr(line) ||
    isBlockquote(line) ||
    isListItem(line) ||
    isTableStart(lines, index)
  )
}

function parseList(lines, start, baseIndent, options) {
  const firstMatch = lines[start].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
  const ordered = firstMatch ? /\d/.test(firstMatch[2]) : false
  const tag = ordered ? "ol" : "ul"
  let html = `<${tag}>`
  let index = start

  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      let next = index + 1
      while (next < lines.length && !lines[next].trim()) next++
      const nextMatch = next < lines.length ? lines[next].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/) : null
      if (nextMatch && leadingSpaces(nextMatch[1]) === baseIndent) {
        index = next
        continue
      }
      break
    }

    const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
    if (!match) break
    const indent = leadingSpaces(match[1])
    if (indent !== baseIndent) break
    if (/\d/.test(match[2]) !== ordered) break

    let itemSource = match[3]
    index++
    const extra = []

    while (index < lines.length) {
      if (!lines[index].trim()) {
        let next = index + 1
        while (next < lines.length && !lines[next].trim()) next++
        if (next < lines.length && leadingSpaces(lines[next]) > baseIndent) {
          extra.push("")
          index = next
          continue
        }
        break
      }

      const fence = lines[index].match(/^\s*(`{3,}|~{3,})/)
      if (fence) {
        const marker = fence[1]
        const character = marker[0]
        const indent = leadingSpaces(lines[index].match(/^(\s*)/)[1])
        const blockLines = [stripIndent(lines[index], indent)]
        index++
        while (index < lines.length) {
          const candidate = lines[index]
          const stripped = stripIndent(candidate, indent)
          const close = stripped.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
          blockLines.push(stripped)
          index++
          if (close && close[1][0] === character && close[1].length >= marker.length) break
        }
        extra.push({ html: renderMarkdown(blockLines.join("\n"), options) })
        continue
      }

      const sub = lines[index].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
      const lineIndent = leadingSpaces(lines[index])
      if (lineIndent > baseIndent) {
        if (sub && leadingSpaces(sub[1]) > baseIndent) {
          const nested = parseList(lines, index, leadingSpaces(sub[1]), options)
          extra.push({ html: nested.html })
          index = nested.next
          continue
        }
        extra.push(lines[index].trim())
        index++
        continue
      }

      if (sub && leadingSpaces(sub[1]) === baseIndent) break
      if (!isBlockStart(lines, index)) {
        extra.push(lines[index].trim())
        index++
        continue
      }
      break
    }

    let checkbox = ""
    const task = itemSource.match(/^\[([ xX])\]\s+(.*)$/)
    if (task) {
      checkbox = `<input type="checkbox" disabled${task[1].toLowerCase() === "x" ? " checked" : ""}> `
      itemSource = task[2]
    }

    let itemHtml = checkbox + renderInline(itemSource, options)
    for (const part of extra) {
      if (!part) continue
      if (typeof part === "object" && part.html) itemHtml += part.html
      else if (typeof part === "string") itemHtml += ` ${renderInline(part, options)}`
    }
    html += `<li>${itemHtml}</li>`
  }

  html += `</${tag}>`
  return { html, next: index }
}

function renderTable(lines, start, options) {
  const header = splitTableRow(lines[start])
  const delimiter = splitTableRow(lines[start + 1])
  const aligns = delimiter.map((cell) => {
    const trimmed = cell.trim()
    const left = trimmed.startsWith(":")
    const right = trimmed.endsWith(":")
    if (left && right) return "center"
    if (left) return "left"
    if (right) return "right"
    return ""
  })
  const cellStyle = (column) => (aligns[column] ? ` style="text-align:${aligns[column]}"` : "")

  let html = "<table><thead><tr>"
  header.forEach((cell, column) => {
    html += `<th${cellStyle(column)}>${renderInline(cell, options)}</th>`
  })
  html += "</tr></thead><tbody>"

  let index = start + 2
  while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
    const cells = splitTableRow(lines[index])
    html += "<tr>"
    for (let column = 0; column < header.length; column++) {
      html += `<td${cellStyle(column)}>${renderInline(cells[column] ?? "", options)}</td>`
    }
    html += "</tr>"
    index++
  }
  html += "</tbody></table>"
  return { html, next: index }
}

function renderMermaidBlock(source) {
  const escaped = escapeHtml(source)
  return `<figure class="mermaid-figure"><pre class="mermaid">${escaped}</pre><details class="mermaid-source"><summary>Diagram source</summary><pre><code>${escaped}</code></pre></details></figure>`
}

export function containsMermaidBlock(markdown) {
  let found = false
  renderMarkdown(markdown, {
    onMermaid: () => {
      found = true
    },
  })
  return found
}

const MERMAID_RENDER_SCRIPT = `<script>
(() => {
  if (!window.mermaid) return;
  window.mermaid.initialize({
    startOnLoad: false,
    theme: "dark",
    securityLevel: "strict",
  });
  const renderVisible = () => {
    const nodes = Array.from(document.querySelectorAll(".mermaid")).filter(
      (node) => !node.hasAttribute("data-processed") && !node.closest("[hidden]"),
    );
    if (nodes.length === 0) return;
    window.mermaid.run({ nodes }).catch(() => {});
  };
  renderVisible();
  const observed = new WeakSet();
  const observer = new MutationObserver(renderVisible);
  const observeHiddenPages = () => {
    for (const page of document.querySelectorAll(".skill-page")) {
      if (observed.has(page)) continue;
      observed.add(page);
      observer.observe(page, { attributes: true, attributeFilter: ["hidden"] });
    }
  };
  observeHiddenPages();
  document.addEventListener("click", () => {
    setTimeout(() => {
      observeHiddenPages();
      renderVisible();
    }, 0);
  });
  window.addEventListener("hashchange", () => {
    setTimeout(() => {
      observeHiddenPages();
      renderVisible();
    }, 0);
  });
})()
</script>`

let mermaidScriptPromise = null

async function readMermaidScript() {
  if (!mermaidScriptPromise) {
    mermaidScriptPromise = readFile(
      new URL("./node_modules/mermaid/dist/mermaid.min.js", import.meta.url),
      "utf8",
    ).catch(() => "")
  }
  return mermaidScriptPromise
}

export async function mermaidScriptBlock() {
  const script = await readMermaidScript()
  if (!script) return ""
  return `<script>${script}</script>\n${MERMAID_RENDER_SCRIPT}`
}

export function renderMarkdown(markdown, options = {}) {
  const lines = String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
  const blocks = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    if (!line.trim()) {
      index++
      continue
    }

    const fence = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      const marker = fence[1]
      const char = marker[0]
      const info = fence[2].trim()
      const language = sanitizeLanguage(info.split(/\s+/)[0])
      const code = []
      index++
      while (index < lines.length) {
        const close = lines[index].match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
        if (close && close[1][0] === char && close[1].length >= marker.length) {
          index++
          break
        }
        code.push(lines[index])
        index++
      }
      const className = language ? ` class="language-${escapeHtml(language)}"` : ""
      if (language === "mermaid") {
        blocks.push(renderMermaidBlock(code.join("\n")))
        if (typeof options.onMermaid === "function") options.onMermaid()
        continue
      }
      blocks.push(`<pre><code${className}>${escapeHtml(code.join("\n"))}</code></pre>`)
      continue
    }

    if (isHeading(line)) {
      const match = line.match(/^\s{0,3}(#{1,6})(?:\s+|$)(.*)$/)
      const level = match[1].length
      const content = match[2].replace(/\s+#+\s*$/, "").trim()
      blocks.push(`<h${level}>${renderInline(content, options)}</h${level}>`)
      index++
      continue
    }

    if (isHr(line)) {
      blocks.push("<hr>")
      index++
      continue
    }

    if (isBlockquote(line)) {
      const inner = []
      while (index < lines.length) {
        const match = lines[index].match(/^\s{0,3}>\s?(.*)$/)
        if (match) {
          inner.push(match[1])
          index++
          continue
        }
        if (!lines[index].trim() && index + 1 < lines.length && isBlockquote(lines[index + 1])) {
          inner.push("")
          index++
          continue
        }
        break
      }
      blocks.push(`<blockquote>${renderMarkdown(inner.join("\n"), options)}</blockquote>`)
      continue
    }

    if (isTableStart(lines, index)) {
      const table = renderTable(lines, index, options)
      blocks.push(table.html)
      index = table.next
      continue
    }

    if (isListItem(line)) {
      const indent = leadingSpaces(line.match(/^(\s*)/)[1])
      const list = parseList(lines, index, indent, options)
      blocks.push(list.html)
      index = list.next
      continue
    }

    const paragraph = []
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines, index)) {
      paragraph.push(lines[index])
      index++
    }
    if (paragraph.length === 0) {
      paragraph.push(lines[index])
      index++
    }
    const rendered = paragraph
      .map((part, lineIndex) => {
        const hardBreak = / {2,}$/.test(part) || /\\$/.test(part)
        let content = part.trim()
        if (content.endsWith("\\")) content = content.slice(0, -1).trimEnd()
        return renderInline(content, options) + (hardBreak && lineIndex < paragraph.length - 1 ? "<br>" : "")
      })
      .join("\n")
    blocks.push(`<p>${rendered}</p>`)
  }

  return blocks.join("\n")
}

export const PAGE_STYLE = `
:root {
  color-scheme: dark;
  --bg: #0d1117;
  --panel: #161b22;
  --border: #30363d;
  --text: #e6edf3;
  --soft: #c9d1d9;
  --muted: #9da7b3;
  --accent: #6cb6ff;
  --code-bg: #161b22;
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: "Noto Naskh Arabic", "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif;
  font-size: 17px;
  line-height: 1.95;
  -webkit-font-smoothing: antialiased;
}
main { max-width: 900px; margin: 0 auto; padding: 48px 24px 96px; }
article > :first-child { margin-top: 0; }
h1, h2, h3, h4, h5, h6 {
  color: #f0f6fc;
  line-height: 1.5;
  font-weight: 700;
  margin: 1.7em 0 0.7em;
}
h1 { font-size: 1.9em; border-bottom: 1px solid var(--border); padding-bottom: 0.35em; }
h2 { font-size: 1.5em; border-bottom: 1px solid var(--border); padding-bottom: 0.3em; }
h3 { font-size: 1.25em; }
h4 { font-size: 1.1em; }
h5, h6 { font-size: 1em; }
p { margin: 0 0 1.15em; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.file-link { color: var(--accent); text-decoration: underline; text-decoration-color: rgba(108, 182, 255, 0.52); text-underline-offset: 2px; }
.file-link:hover { text-decoration-color: currentColor; }
.file-link code { color: inherit; background: rgba(108, 182, 255, 0.16); }
.mermaid-figure {
  margin: 1.25em 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--code-bg);
  direction: ltr;
  text-align: center;
}
.mermaid-figure .mermaid {
  margin: 0;
  padding: 4px;
  border: 0;
  background: transparent;
  text-align: center;
  white-space: pre-wrap;
  overflow-x: auto;
  line-height: 1.5;
}
.mermaid-figure .mermaid svg { max-width: 100%; height: auto; display: inline-block; }
.mermaid-source { margin-top: 10px; text-align: left; direction: ltr; color: var(--muted); font-size: 12px; }
.mermaid-source summary { cursor: pointer; color: var(--muted); font-family: ui-sans-serif, system-ui, sans-serif; }
.mermaid-source pre { margin: 8px 0 0; text-align: left; }
strong { color: #f0f6fc; font-weight: 700; }
del { color: var(--muted); }
code {
  direction: ltr;
  unicode-bidi: isolate;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
  background: rgba(110, 118, 129, 0.22);
  border-radius: 6px;
  padding: 0.15em 0.4em;
  font-size: 0.88em;
}
pre {
  direction: ltr;
  text-align: left;
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 16px 18px;
  overflow: auto;
  line-height: 1.55;
  margin: 1.25em 0;
}
pre code {
  background: none;
  border-radius: 0;
  padding: 0;
  font-size: 0.88em;
  white-space: pre;
  unicode-bidi: normal;
}
pre code.shiki-code { color: #f0f6fc; }
pre code.shiki-code .line { display: inline; }
pre code [data-variable] {
  cursor: pointer;
  border-radius: 3px;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
pre code [data-variable]:hover { background-color: rgba(121, 192, 255, 0.14); }
pre code [data-variable].var-selected {
  background-color: rgba(121, 192, 255, 0.24);
  box-shadow: 0 0 0 1px rgba(121, 192, 255, 0.45);
}
pre code [data-declaration="true"].var-selected {
  background-color: rgba(242, 204, 96, 0.34);
  box-shadow: 0 0 0 1px rgba(242, 204, 96, 0.75);
}
blockquote {
  margin: 1.25em 0;
  padding: 0.55em 1.1em;
  border-inline-start: 4px solid var(--border);
  color: var(--muted);
  background: rgba(255, 255, 255, 0.025);
  border-radius: 8px;
}
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
ul, ol { margin: 0.4em 0 1.15em; padding-inline-start: 1.6em; }
li { margin: 0.35em 0; }
li > ul, li > ol { margin: 0.35em 0; }
li > p { margin: 0.4em 0; }
input[type="checkbox"] { accent-color: var(--accent); margin-inline-end: 0.45em; }
table {
  width: 100%;
  border-collapse: collapse;
  margin: 1.25em 0;
  display: block;
  overflow-x: auto;
}
th, td {
  border: 1px solid var(--border);
  padding: 8px 12px;
  text-align: start;
  vertical-align: top;
}
th { background: var(--panel); color: #f0f6fc; font-weight: 700; }
tr:nth-child(even) td { background: rgba(255, 255, 255, 0.018); }
hr { border: 0; border-top: 1px solid var(--border); margin: 2em 0; }
img { max-width: 100%; height: auto; border-radius: 8px; }
::selection { background: #264f78; }
.copy-md-btn {
  position: fixed;
  top: 14px;
  left: 14px;
  z-index: 30;
  width: 34px;
  height: 34px;
  padding: 0;
  display: grid;
  place-items: center;
  background: var(--panel);
  color: var(--soft);
  border: 1px solid var(--border);
  border-radius: 8px;
  font: inherit;
  cursor: pointer;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
}
.copy-md-btn svg { display: block; }
.copy-md-btn:hover { border-color: var(--accent); color: #f0f6fc; }
`

export const VARIABLE_HIGHLIGHT_SCRIPT = `<script>
(() => {
  const clearSelection = () => {
    document.querySelectorAll("code [data-variable].var-selected").forEach((element) => {
      element.classList.remove("var-selected")
    })
  }

  document.addEventListener("click", (event) => {
    if (window.getSelection && window.getSelection().toString()) return
    const target = event.target instanceof Element ? event.target.closest("code [data-variable]") : null
    if (!target) {
      clearSelection()
      return
    }
    const block = target.closest("pre")
    const name = target.dataset.variable
    const wasSelected = target.classList.contains("var-selected")
    clearSelection()
    if (wasSelected || !block || !name) return
    block.querySelectorAll("[data-variable]").forEach((element) => {
      if (element.dataset.variable === name) element.classList.add("var-selected")
    })
  })
})()
</script>
`

export function detectMarkdownDirection(markdown) {
  const prose = String(markdown ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
  const arabic = (prose.match(/[\u0600-\u06FF]/g) || []).length
  const latin = (prose.match(/[A-Za-z]/g) || []).length
  return arabic > 0 && arabic >= latin * 0.5 ? "rtl" : "ltr"
}

function copyMarkdownScript(buttonId, markdown) {
  return `<script>
(() => {
  const button = document.getElementById(${jsonForScript(buttonId)});
  if (!button) return;
  const markdown = ${jsonForScript(markdown)};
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
  button.addEventListener("click", async () => {
    const copied = await copyText(markdown);
    button.innerHTML = copied ? checkIcon : copyIcon;
    button.title = copied ? "Copied" : "Copy failed";
    button.setAttribute("aria-label", button.title);
    setTimeout(() => {
      button.innerHTML = copyIcon;
      button.title = "Copy Markdown";
      button.setAttribute("aria-label", "Copy Markdown");
    }, 1600);
  });
})()
</script>`
}

export const FILE_LINK_SCRIPT = `<script>
(() => {
  const openFileLink = async (link) => {
    const file = link.dataset.file;
    if (!file) return false;
    const payload = {
      file,
      line: Number(link.dataset.line || "1"),
      column: Number(link.dataset.column || "1"),
      projectDirectory: link.dataset.projectDirectory || "",
      href: link.getAttribute("href") || "",
    };
    try {
      const response = await fetch("/api/open-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      return response.ok;
    } catch {
      return false;
    }
  };
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a.file-link") : null;
    if (!link) return;
    event.preventDefault();
    openFileLink(link).then((opened) => {
      if (opened) return;
      const href = link.getAttribute("href") || "";
      if (href && href.indexOf("/api/open-file") !== 0) {
        try {
          window.location.href = href;
        } catch {}
      }
    });
  });
})()
</script>`

export async function buildHtml(markdown, options = {}) {
  const dir = options.dir === "ltr" ? "ltr" : "rtl"
  const lang = options.lang === "en" ? "en" : options.lang === "ar" ? "ar" : dir === "ltr" ? "en" : "ar"
  const title = escapeHtml(options.title ?? "Arabic translation")
  const fileIndex =
    options.fileIndex ??
    (options.projectDirectory ? await buildProjectFileIndex(options.projectDirectory) : undefined)
  const fileLinker =
    typeof options.fileLinker === "function"
      ? options.fileLinker
      : createFileLinker({
          projectDirectory: options.projectDirectory,
          fallbackDirectory: options.fallbackProjectDirectory,
          editorLinkTemplate: options.editorLinkTemplate,
          index: fileIndex,
        })
  let hasMermaid = false
  const content = await renderMarkdownDocument(markdown, {
    ...options,
    fileLinker,
    onMermaid: () => {
      hasMermaid = true
    },
  })
  const mermaidScript = hasMermaid ? await mermaidScriptBlock() : ""
  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<button class="copy-md-btn" id="copy-md-btn" type="button" title="Copy Markdown" aria-label="Copy Markdown">${COPY_ICON_SVG}</button>
<main>
<article class="markdown" dir="${dir}">
${content}
</article>
</main>
${VARIABLE_HIGHLIGHT_SCRIPT}
${FILE_LINK_SCRIPT}
${mermaidScript}
${copyMarkdownScript("copy-md-btn", markdown)}
</body>
</html>
`
}

function assistantMessageText(message) {
  if (!message) return ""
  const type = message.type ?? message.info?.role ?? message.info?.type
  if (type !== "assistant") return ""
  const content = message.content ?? message.parts ?? []
  if (!Array.isArray(content)) return ""
  return content
    .filter((part) => part && (part.type === "text" || part.type === "output_text"))
    .map((part) => (typeof part.text === "string" ? part.text : typeof part.content === "string" ? part.content : ""))
    .filter((part) => part.trim().length > 0)
    .join("\n\n")
    .trim()
}

export function extractAssistantReplies(messages) {
  if (!Array.isArray(messages)) return []
  const replies = []
  for (let index = messages.length - 1; index >= 0; index--) {
    const text = assistantMessageText(messages[index])
    if (text) replies.push(text)
  }
  return replies
}

export function extractAssistantReply(messages, replyIndex = 1) {
  const index = Number.isInteger(replyIndex) && replyIndex >= 1 ? replyIndex : 1
  if (!Array.isArray(messages)) return { text: "", count: 0 }
  let count = 0
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex--) {
    const text = assistantMessageText(messages[messageIndex])
    if (!text) continue
    count += 1
    if (count === index) return { text, count }
  }
  return { text: "", count }
}

export function extractAssistantMarkdown(messages, replyIndex = 1) {
  return extractAssistantReply(messages, replyIndex).text
}

export function extractLastAssistantMarkdown(messages) {
  return extractAssistantMarkdown(messages, 1)
}

export function cleanTranslatedMarkdown(text) {
  let result = String(text ?? "").trim()
  const wrapped = result.match(/^(`{3,}|~{3,})[ \t]*(?:markdown|md)[ \t]*\n([\s\S]*?)\n\1[ \t]*$/i)
  if (wrapped) result = wrapped[2].trim()
  return result
}

export const TRANSLATION_MODEL = {
  providerID: "opencode-go",
  id: "deepseek-v4.1-flash",
}

export async function translateToArabic(client, markdown) {
  const prompt = TRANSLATION_PROMPT.replace("__SOURCE__", () => markdown)
  const response = await client.experimental.generate.text({
    model: { ...TRANSLATION_MODEL },
    prompt,
  })
  const translated = cleanTranslatedMarkdown(response?.text ?? response?.data?.text ?? response)
  if (!translated) throw new Error("Translation returned an empty response")
  return translated
}

export async function writeHtmlFile(html) {
  const directory = join(tmpdir(), "opencode")
  await mkdir(directory, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const file = join(directory, `tm-ar-${stamp}.html`)
  await writeFile(file, html, "utf8")
  return file
}

export const DASHBOARD_WINDOW_TITLE = "/tr Translation Center"

const BROWSER_WINDOW_CLASS_PATTERN =
  /(google-chrome|chromium|brave-browser|microsoft-edge|firefox|vivaldi|opera)/i

function spawnDetached(command, args, onError) {
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore" })
    child.on("error", onError)
    child.unref()
    return true
  } catch (error) {
    onError(error)
    return false
  }
}

function runCommand(command, args, timeoutMs = 1200) {
  return new Promise((resolveRun) => {
    let stdout = ""
    let settled = false
    let timer = null
    const finish = (ok) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolveRun({ ok, stdout })
    }
    let child
    try {
      child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] })
    } catch {
      resolveRun({ ok: false, stdout: "" })
      return
    }
    timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        // Already exited.
      }
      finish(false)
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.on("data", (chunk) => {
      if (stdout.length < 64 * 1024) stdout += chunk
    })
    child.on("error", () => finish(false))
    child.on("close", (code) => finish(code === 0))
  })
}

function parseWmctrlWindows(output) {
  const windows = []
  for (const line of String(output).split("\n")) {
    const match = line.match(/^(\S+)\s+\S+\s+(\S+)\s+\S+\s+(.*)$/)
    if (!match) continue
    windows.push({ id: match[1], windowClass: match[2], title: match[3] })
  }
  return windows
}

function selectBrowserWindow(output, title) {
  const windows = parseWmctrlWindows(output)
  const titleLower = title.toLowerCase()
  const titled = windows.find((window) => window.title.toLowerCase().includes(titleLower))
  if (titled) return titled
  return windows.find((window) =>
    BROWSER_WINDOW_CLASS_PATTERN.test(window.windowClass),
  )
}

export function openInBrowser(file) {
  const logError = (error) => console.error("[tm] failed to open browser:", error)
  if (process.platform === "darwin") {
    spawnDetached("open", [file], logError)
    return
  }
  if (process.platform === "win32") {
    spawnDetached("cmd", ["/c", "start", "", file], logError)
    return
  }
  spawnDetached("xdg-open", [file], logError)
}

export function focusBrowserWindow(title = DASHBOARD_WINDOW_TITLE) {
  const ignoreError = () => {}
  if (process.platform === "darwin") {
    const script = [
      'tell application "System Events"',
      'repeat with browserName in {"Google Chrome", "Safari", "Firefox", "Arc", "Microsoft Edge", "Brave Browser", "Chromium"}',
      "if exists process browserName then",
      "set frontmost of process browserName to true",
      "return",
      "end if",
      "end repeat",
      "end tell",
    ].join("\n")
    spawnDetached("osascript", ["-e", script], ignoreError)
    return
  }
  if (process.platform === "win32") {
    const command = `$ws = New-Object -ComObject WScript.Shell; $ws.AppActivate('Translation Center') | Out-Null`
    spawnDetached("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], ignoreError)
    return
  }

  const focusWithXdotool = () => {
    spawnDetached(
      "xdotool",
      ["search", "--onlyvisible", "--name", title, "windowactivate", "--sync"],
      ignoreError,
    )
  }

  void (async () => {
    const listed = await runCommand("wmctrl", ["-lx"])
    if (listed.ok) {
      const target = selectBrowserWindow(listed.stdout, title)
      if (target) {
        const activated = await runCommand("wmctrl", ["-i", "-a", target.id])
        if (activated.ok) return
      }
    }
    const byTitle = await runCommand("wmctrl", ["-a", title])
    if (byTitle.ok) return
    focusWithXdotool()
  })()
}

