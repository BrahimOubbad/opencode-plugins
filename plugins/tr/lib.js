import { spawn } from "node:child_process"
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { extname, isAbsolute, join, relative, resolve } from "node:path"
import { bundledLanguages, codeToHtml } from "shiki"
import { buildProjectFileIndex, createFileLinker } from "./fileLinks.js"
import { normalizeReaderTheme, readerThemeCss } from "./readerThemes.js"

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
export const SCROLL_TOP_ICON_SVG =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>'
const ZOOM_OUT_ICON_SVG = strokeIcon(
  '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/>',
)
const ZOOM_IN_ICON_SVG = strokeIcon(
  '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/><path d="M11 8v6"/>',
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
  const imageOptions = await prepareImageOptions(markdown, options)
  return highlightCodeBlocks(renderMarkdown(markdown, imageOptions))
}

function safeUrl(raw) {
  const url = String(raw ?? "").trim().replace(/^<|>$/g, "")
  if (!url) return null
  if (/^(?:javascript|vbscript|data):/i.test(url)) return null
  return url
}

const SAFE_IMAGE_DATA_URL =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|svg\+xml);base64,[a-z0-9+/=\s]+$/i
const LOCAL_IMAGE_TYPES = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".avif", "image/avif"],
  [".bmp", "image/bmp"],
  [".ico", "image/x-icon"],
  [".svg", "image/svg+xml"],
])
const MAX_LOCAL_IMAGE_BYTES = 5 * 1024 * 1024
const MEDIUM_IMAGE_PATH = /^\/img\/medium\/(\d+)\/(.+)$/

function decodeAttributeEntities(value) {
  return String(value ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase()
    if (lower === "lt") return "<"
    if (lower === "gt") return ">"
    if (lower === "quot") return '"'
    if (lower === "apos" || lower === "#39") return "'"
    if (lower === "amp") return "&"
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return match
  })
}

function frontmatterImageBaseUrl(markdown) {
  const match = String(markdown ?? "").match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) return undefined
  const fields = new Map()
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
    if (field) fields.set(field[1].toLowerCase(), field[2].trim())
  }
  for (const key of ["freedium_url", "source_url"]) {
    let value = fields.get(key)
    if (!value) continue
    value = value.replace(/^['"]|['"]$/g, "")
    try {
      const parsed = new URL(value)
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href
    } catch {
      // Ignore malformed frontmatter URLs.
    }
  }
  return undefined
}

function resolveImageUrl(raw, options = {}) {
  const url = String(raw ?? "").trim().replace(/^<|>$/g, "")
  if (!url) return null
  if (/^data:/i.test(url)) return SAFE_IMAGE_DATA_URL.test(url) ? url.replace(/\s+/g, "") : null
  if (/^(?:javascript|vbscript|file):/i.test(url)) return null
  if (/^(?:https?:)?\/\//i.test(url)) return url.startsWith("//") ? `https:${url}` : url
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null
  const medium = url.match(MEDIUM_IMAGE_PATH)
  if (medium) return `https://miro.medium.com/v2/resize:fit:${medium[1]}/${medium[2]}`
  if (typeof options.resolveImage === "function") {
    const resolved = options.resolveImage(url)
    if (resolved === false || resolved === null) return null
    if (typeof resolved === "string" && resolved !== url) {
      return resolveImageUrl(resolved, { ...options, resolveImage: undefined })
    }
  }
  if (url.startsWith("/") && options.imageBaseUrl) {
    try {
      return new URL(url, options.imageBaseUrl).href
    } catch {
      return url
    }
  }
  if (!url.startsWith("/") && options.imageBaseUrl) {
    try {
      return new URL(url, options.imageBaseUrl).href
    } catch {
      return url
    }
  }
  return url
}

function parseSrcsetCandidates(value) {
  const input = String(value ?? "").trim()
  const candidates = []
  let index = 0
  while (index < input.length) {
    while (index < input.length && /[\s,]/.test(input[index])) index++
    if (index >= input.length) break
    const start = index
    while (index < input.length && !/\s/.test(input[index])) index++
    let url = input.slice(start, index)
    let descriptor = ""
    if (url.endsWith(",")) {
      url = url.replace(/,+$/, "")
    } else {
      while (index < input.length && /\s/.test(input[index])) index++
      const descriptorStart = index
      while (index < input.length && input[index] !== ",") index++
      descriptor = input.slice(descriptorStart, index).trim()
      if (input[index] === ",") index++
    }
    if (url) candidates.push({ url, descriptor })
  }
  return candidates
}

function resolveSrcset(value, options) {
  const candidates = parseSrcsetCandidates(value)
  if (candidates.length === 0) return null
  const resolved = []
  for (const candidate of candidates) {
    const url = resolveImageUrl(candidate.url, options)
    if (!url) return null
    if (candidate.descriptor && !/^\d+(?:\.\d+)?[wx]$/i.test(candidate.descriptor)) return null
    resolved.push(candidate.descriptor ? `${url} ${candidate.descriptor}` : url)
  }
  return resolved.join(", ")
}

function scanHtmlTokens(html) {
  const tokens = []
  const source = String(html ?? "")
  let index = 0
  while (index < source.length) {
    const lt = source.indexOf("<", index)
    if (lt < 0) {
      tokens.push({ type: "text", value: source.slice(index) })
      break
    }
    if (lt > index) tokens.push({ type: "text", value: source.slice(index, lt) })
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4)
      if (end < 0) return null
      index = end + 3
      continue
    }
    let cursor = lt + 1
    let quote = ""
    while (cursor < source.length) {
      const character = source[cursor]
      if (quote) {
        if (character === quote) quote = ""
      } else if (character === '"' || character === "'") {
        quote = character
      } else if (character === ">") {
        break
      }
      cursor++
    }
    if (cursor >= source.length) return null
    tokens.push({ type: "tag", value: source.slice(lt, cursor + 1) })
    index = cursor + 1
  }
  return tokens
}

function parseHtmlTag(rawTag) {
  const inner = String(rawTag ?? "").trim().replace(/^<|>$/g, "").trim()
  if (!inner) return null
  const closing = inner.startsWith("/")
  const body = (closing ? inner.slice(1) : inner).trim()
  const selfClosing = !closing && /\/\s*>$/.test(String(rawTag ?? "").trim())
  const nameMatch = body.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/)
  if (!nameMatch) return null
  const name = nameMatch[1].toLowerCase()
  const attrSource = body.slice(nameMatch[0].length)
  const attrs = {}
  const attrPattern = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  for (const match of attrSource.matchAll(attrPattern)) {
    const attrName = match[1].toLowerCase()
    if (attrName in attrs) return null
    attrs[attrName] = decodeAttributeEntities(match[2] ?? match[3] ?? match[4] ?? "")
  }
  return { name, closing, selfClosing, attrs }
}

function sanitizeImageMarkup(rawHtml, options = {}) {
  const tokens = scanHtmlTokens(rawHtml)
  if (!tokens || tokens.length === 0) return null
  const output = []
  const stack = []
  let imageCount = 0
  for (const token of tokens) {
    if (token.type === "text") {
      if (!token.value.trim()) continue
      if (stack[stack.length - 1] === "figcaption") {
        output.push(escapeHtml(token.value))
        continue
      }
      return null
    }
    const tag = parseHtmlTag(token.value)
    if (!tag) return null
    const { name, closing, selfClosing, attrs } = tag
    if (!["picture", "source", "img", "figure", "figcaption", "br"].includes(name)) return null
    if (closing) {
      if (name === "img" || name === "source" || name === "br") return null
      if (stack[stack.length - 1] !== name) return null
      stack.pop()
      output.push(`</${name}>`)
      continue
    }
    if (name === "img") {
      const src = attrs.src !== undefined ? resolveImageUrl(attrs.src, options) : null
      const srcset = attrs.srcset !== undefined ? resolveSrcset(attrs.srcset, options) : null
      if ((attrs.src !== undefined && !src) || (attrs.srcset !== undefined && !srcset)) return null
      if (!src && !srcset) return null
      const parts = ["<img"]
      if (src) parts.push(` src="${escapeHtml(src)}"`)
      if (srcset) parts.push(` srcset="${escapeHtml(srcset)}"`)
      parts.push(` alt="${escapeHtml(attrs.alt ?? "")}"`)
      if (attrs.title) parts.push(` title="${escapeHtml(attrs.title)}"`)
      for (const dimension of ["width", "height"]) {
        const value = attrs[dimension]?.trim()
        if (value && /^\d{1,6}$/.test(value)) parts.push(` ${dimension}="${value}"`)
      }
      const loading = /^eager$/i.test(attrs.loading ?? "") ? "eager" : "lazy"
      parts.push(` loading="${loading}" decoding="async">`)
      output.push(parts.join(""))
      imageCount++
      continue
    }
    if (name === "source") {
      if (!stack.includes("picture")) return null
      const srcset = attrs.srcset !== undefined ? resolveSrcset(attrs.srcset, options) : null
      if (!srcset) return null
      const parts = ["<source"]
      if (attrs.media) parts.push(` media="${escapeHtml(attrs.media)}"`)
      if (attrs.type && /^image\/[a-z0-9.+-]+$/i.test(attrs.type)) {
        parts.push(` type="${escapeHtml(attrs.type)}"`)
      }
      if (attrs.sizes) parts.push(` sizes="${escapeHtml(attrs.sizes)}"`)
      parts.push(` srcset="${escapeHtml(srcset)}">`)
      output.push(parts.join(""))
      continue
    }
    if (name === "picture" || name === "figure" || name === "figcaption") {
      if (selfClosing) return null
      if (name === "picture" && stack.includes("picture")) return null
      if (name === "figure" && stack.length > 0) return null
      if (name === "figcaption" && stack[stack.length - 1] !== "figure") return null
      stack.push(name)
      output.push(`<${name}>`)
      continue
    }
    if (name === "br") {
      output.push("<br>")
    }
  }
  if (stack.length > 0 || imageCount === 0) return null
  return output.join("")
}

function isHtmlImageBlockStart(line) {
  return /^\s*<(?:picture|figure|img)\b/i.test(line)
}

function isStandaloneHtmlImageBlockStart(line) {
  return (
    /^\s*<(?:picture|figure)\b/i.test(line) ||
    /^\s*<img\b(?:[^>"']|"[^"]*"|'[^']*')*\/?>\s*$/i.test(line)
  )
}

function collectHtmlImageBlock(lines, start, options) {
  const first = lines[start].trim()
  const rootMatch = first.match(/^<([a-zA-Z][a-zA-Z0-9:-]*)\b/)
  if (!rootMatch) return null
  const root = rootMatch[1].toLowerCase()
  if (!["picture", "figure", "img"].includes(root)) return null

  if (root === "img") {
    const collected = []
    for (let index = start; index < lines.length && collected.length < 12; index++) {
      collected.push(lines[index])
      const raw = collected.join("\n").trim()
      const tokens = scanHtmlTokens(raw)
      if (!tokens || !tokens.some((token) => token.type === "tag")) continue
      const lastTag = [...tokens].reverse().find((token) => token.type === "tag")
      if (!lastTag || !/>\s*$/.test(raw)) continue
      const sanitized = sanitizeImageMarkup(raw, options)
      if (!sanitized) return null
      return { html: `<figure class="markdown-image">${sanitized}</figure>`, next: index + 1 }
    }
    return null
  }

  const collected = []
  const closePattern = new RegExp(`</${root}\\s*>`, "i")
  let foundClose = false
  for (let index = start; index < lines.length && collected.length < 300; index++) {
    collected.push(lines[index])
    if (closePattern.test(lines[index])) {
      foundClose = true
      break
    }
  }
  if (!foundClose) return null
  const raw = collected.join("\n")
  const sanitized = sanitizeImageMarkup(raw, options)
  if (!sanitized) return null
  if (root === "figure") {
    return {
      html: sanitized.replace(/^<figure>/, '<figure class="markdown-image">'),
      next: start + collected.length,
    }
  }
  return {
    html: `<figure class="markdown-image">${sanitized}</figure>`,
    next: start + collected.length,
  }
}

function normalizeImageUrlKey(raw) {
  return String(raw ?? "").trim().replace(/^<|>$/g, "")
}

function localImageRelativePath(rawUrl) {
  const normalized = normalizeImageUrlKey(rawUrl)
  if (!normalized) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(normalized)) return null
  if (normalized.startsWith("/") || normalized.startsWith("\\")) return null
  const pathPart = normalized.split(/[?#]/)[0]
  if (!pathPart) return null
  let decoded
  try {
    decoded = decodeURIComponent(pathPart)
  } catch {
    return null
  }
  if (!decoded || decoded.includes("\0")) return null
  return decoded
}

function stripProtectedMarkdownForImageScan(markdown) {
  const lines = String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
  const kept = []
  let fence = null
  for (const line of lines) {
    if (fence) {
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
      if (close && close[1][0] === fence.character && close[1].length >= fence.length) {
        fence = null
      }
      continue
    }
    const opening = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (opening) {
      fence = { character: opening[1][0], length: opening[1].length }
      continue
    }
    kept.push(line)
  }
  return kept.join("\n").replace(/`[^`\n]*`/g, " ")
}

function collectLocalImageUrls(markdown) {
  const source = stripProtectedMarkdownForImageScan(markdown)
  const urls = new Set()
  for (const match of source.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    urls.add(normalizeImageUrlKey(match[1]))
  }
  for (const match of source.matchAll(/<(?:img|source)\b(?:[^>"']|"[^"]*"|'[^']*')*\/?>/gi)) {
    const tag = parseHtmlTag(match[0])
    if (!tag || tag.closing) continue
    if (tag.attrs.src) urls.add(normalizeImageUrlKey(tag.attrs.src))
    if (tag.attrs.srcset) {
      for (const candidate of parseSrcsetCandidates(tag.attrs.srcset)) {
        urls.add(normalizeImageUrlKey(candidate.url))
      }
    }
  }
  return [...urls].filter(Boolean)
}

function isPathInsideDirectory(root, target) {
  const relativePath = relative(root, target)
  return relativePath === "" || (!relativePath.startsWith("..") && !isAbsolute(relativePath))
}

async function prepareImageOptions(markdown, options = {}) {
  const sourceDirectory =
    typeof options.sourceDirectory === "string" ? options.sourceDirectory.trim() : ""
  if (!sourceDirectory) return options
  const baseDirectory = resolve(sourceDirectory)
  const assetRoot = resolve(
    typeof options.assetRoot === "string" && options.assetRoot.trim()
      ? options.assetRoot.trim()
      : baseDirectory,
  )
  const urls = collectLocalImageUrls(markdown)
  if (urls.length === 0) return options

  let assetRootReal = assetRoot
  try {
    assetRootReal = await realpath(assetRoot)
  } catch {
    // The directory may not exist yet; lexical containment still applies.
  }

  const imageMap = new Map()
  for (const url of urls) {
    if (imageMap.has(url)) continue
    const relativePath = localImageRelativePath(url)
    if (!relativePath) continue
    const candidate = resolve(baseDirectory, relativePath)
    if (!isPathInsideDirectory(assetRoot, candidate)) continue
    try {
      const real = await realpath(candidate)
      if (!isPathInsideDirectory(assetRootReal, real)) continue
      const mime = LOCAL_IMAGE_TYPES.get(extname(real).toLowerCase())
      if (!mime) continue
      const info = await stat(real)
      if (!info.isFile() || info.size > MAX_LOCAL_IMAGE_BYTES) continue
      const bytes = await readFile(real)
      imageMap.set(url, `data:${mime};base64,${bytes.toString("base64")}`)
    } catch {
      // Missing or unreadable image files fall back to the original URL.
    }
  }
  if (imageMap.size === 0) return options
  const existingResolver = typeof options.resolveImage === "function" ? options.resolveImage : null
  return {
    ...options,
    resolveImage: (url) => {
      const local = imageMap.get(normalizeImageUrlKey(url))
      if (local) return local
      return existingResolver ? existingResolver(url) : undefined
    },
  }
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

  text = text.replace(/<picture\b[\s\S]*?<\/picture>/gi, (match) => {
    const sanitized = sanitizeImageMarkup(match, options)
    return put(sanitized ?? escapeHtml(match))
  })

  text = text.replace(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*\/?>/gi, (match) => {
    const sanitized = sanitizeImageMarkup(match, options)
    return put(sanitized ?? escapeHtml(match))
  })

  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, url, title) => {
    const resolved = resolveImageUrl(url, options)
    if (!resolved) return put(escapeHtml(alt))
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : ""
    return put(
      `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(alt)}"${titleAttr} loading="lazy" decoding="async">`,
    )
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
    let replaced = false
    result = result.replace(/\uE000(\d+)\uE001/g, (match, index) => {
      const value = stash[Number(index)]
      if (value === undefined) return match
      replaced = true
      return value
    })
    if (!replaced) break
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
    isStandaloneHtmlImageBlockStart(line) ||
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

function verticalMermaidSource(source) {
  return String(source)
    .replace(/^([ \t]*(?:(?:flowchart(?:-elk)?|graph)[ \t]+))(?:LR|RL)\b/gim, "$1TD")
    .replace(/^([ \t]*direction[ \t]+)(?:LR|RL)\b/gim, "$1TD")
}

function renderMermaidBlock(source) {
  const escaped = escapeHtml(source)
  const rendered = escapeHtml(verticalMermaidSource(source))
  const toolbar =
    `<div class="mermaid-toolbar" role="group" aria-label="Diagram zoom controls">` +
    `<button class="mermaid-zoom-btn" type="button" data-mermaid-zoom="out" title="Zoom out" aria-label="Zoom out">${ZOOM_OUT_ICON_SVG}</button>` +
    `<button class="mermaid-zoom-btn mermaid-zoom-level" type="button" data-mermaid-zoom="reset" data-mermaid-zoom-level aria-label="Reset zoom (100%)" title="Reset zoom">100%</button>` +
    `<button class="mermaid-zoom-btn" type="button" data-mermaid-zoom="in" title="Zoom in" aria-label="Zoom in">${ZOOM_IN_ICON_SVG}</button>` +
    `</div>`
  return `<figure class="mermaid-figure">${toolbar}<pre class="mermaid">${rendered}</pre><details class="mermaid-source"><summary>Diagram source</summary><pre><code>${escaped}</code></pre></details></figure>`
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
  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 3;
  const ZOOM_STEP = 0.25;
  const clampZoom = (value) => Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 100) / 100;
  const zoomOf = (figure) => {
    const value = Number(figure.dataset.mermaidZoom || "1");
    return Number.isFinite(value) ? clampZoom(value) : 1;
  };
  const measureSvg = (figure) => {
    const svg = figure.querySelector(".mermaid svg");
    if (!svg) return false;
    if (!svg.hasAttribute("data-mermaid-original-max-width")) {
      svg.setAttribute("data-mermaid-original-max-width", svg.style.maxWidth);
    }
    if (figure.dataset.mermaidBaseWidth && figure.dataset.mermaidBaseHeight) return true;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    figure.dataset.mermaidBaseWidth = String(rect.width);
    figure.dataset.mermaidBaseHeight = String(rect.height);
    figure.classList.add("mermaid-ready");
    return true;
  };
  const applyZoom = (figure, value) => {
    const zoom = clampZoom(value);
    figure.dataset.mermaidZoom = String(zoom);
    const percent = Math.round(zoom * 100) + "%";
    const label = figure.querySelector("[data-mermaid-zoom-level]");
    if (label) {
      label.textContent = percent;
      label.setAttribute("aria-label", "Reset zoom (" + percent + ")");
    }
    const svg = figure.querySelector(".mermaid svg");
    if (!svg || !measureSvg(figure)) return;
    const width = Number(figure.dataset.mermaidBaseWidth || "0");
    const height = Number(figure.dataset.mermaidBaseHeight || "0");
    if (!width || !height) return;
    svg.style.maxWidth = "none";
    svg.style.width = (width * zoom).toFixed(2) + "px";
    svg.style.height = (height * zoom).toFixed(2) + "px";
  };
  const clearSize = (figure) => {
    const svg = figure.querySelector(".mermaid svg");
    if (svg) {
      svg.style.width = "";
      svg.style.height = "";
      const originalMaxWidth = svg.getAttribute("data-mermaid-original-max-width");
      if (originalMaxWidth !== null) svg.style.maxWidth = originalMaxWidth;
      else svg.style.removeProperty("max-width");
    }
    delete figure.dataset.mermaidBaseWidth;
    delete figure.dataset.mermaidBaseHeight;
  };
  const refitFigure = (figure) => {
    clearSize(figure);
    applyZoom(figure, 1);
  };
  const prepareFigures = () => {
    for (const figure of document.querySelectorAll(".mermaid-figure")) {
      const svg = figure.querySelector(".mermaid svg");
      if (!svg) continue;
      if (!figure.classList.contains("mermaid-ready")) {
        if (!measureSvg(figure)) continue;
      }
      applyZoom(figure, zoomOf(figure));
    }
  };
  const renderVisible = () => {
    const nodes = Array.from(document.querySelectorAll(".mermaid")).filter(
      (node) => !node.hasAttribute("data-processed") && !node.closest("[hidden]"),
    );
    if (nodes.length === 0) return;
    window.mermaid.run({ nodes }).then(prepareFigures).catch(() => {});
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
  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-mermaid-zoom]") : null;
    if (button) {
      const figure = button.closest(".mermaid-figure");
      if (figure) {
        const action = button.dataset.mermaidZoom;
        const current = zoomOf(figure);
        if (action === "in") applyZoom(figure, current + ZOOM_STEP);
        else if (action === "out") applyZoom(figure, current - ZOOM_STEP);
        else if (action === "reset") refitFigure(figure);
      }
    }
    setTimeout(() => {
      observeHiddenPages();
      renderVisible();
      prepareFigures();
    }, 0);
  });
  window.addEventListener("hashchange", () => {
    setTimeout(() => {
      observeHiddenPages();
      renderVisible();
      prepareFigures();
    }, 0);
  });
  let resizeFrame = 0;
  window.addEventListener("resize", () => {
    if (resizeFrame) return;
    resizeFrame = window.requestAnimationFrame(() => {
      resizeFrame = 0;
      for (const figure of document.querySelectorAll(".mermaid-figure")) {
        if (zoomOf(figure) !== 1) continue;
        const svg = figure.querySelector(".mermaid svg");
        if (!svg) continue;
        clearSize(figure);
        if (measureSvg(figure)) applyZoom(figure, 1);
      }
    });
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
  const resolvedOptions =
    options.imageBaseUrl !== undefined
      ? options
      : { ...options, imageBaseUrl: frontmatterImageBaseUrl(markdown) }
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
        if (typeof resolvedOptions.onMermaid === "function") resolvedOptions.onMermaid()
        continue
      }
      blocks.push(`<pre><code${className}>${escapeHtml(code.join("\n"))}</code></pre>`)
      continue
    }

    if (isHtmlImageBlockStart(line)) {
      const imageBlock = collectHtmlImageBlock(lines, index, resolvedOptions)
      if (imageBlock) {
        blocks.push(imageBlock.html)
        index = imageBlock.next
        continue
      }
    }

    if (isHeading(line)) {
      const match = line.match(/^\s{0,3}(#{1,6})(?:\s+|$)(.*)$/)
      const level = match[1].length
      const content = match[2].replace(/\s+#+\s*$/, "").trim()
      blocks.push(`<h${level}>${renderInline(content, resolvedOptions)}</h${level}>`)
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
      blocks.push(`<blockquote>${renderMarkdown(inner.join("\n"), resolvedOptions)}</blockquote>`)
      continue
    }

    if (isTableStart(lines, index)) {
      const table = renderTable(lines, index, resolvedOptions)
      blocks.push(table.html)
      index = table.next
      continue
    }

    if (isListItem(line)) {
      const indent = leadingSpaces(line.match(/^(\s*)/)[1])
      const list = parseList(lines, index, indent, resolvedOptions)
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
        return renderInline(content, resolvedOptions) + (hardBreak && lineIndex < paragraph.length - 1 ? "<br>" : "")
      })
      .join("\n")
    blocks.push(`<p>${rendered}</p>`)
  }

  return blocks.join("\n")
}

export const PAGE_STYLE = `
:root {
  color-scheme: dark;
  --bg: #202020;
  --panel: #161616;
  --border: #333333;
  --text: #dcddde;
  --heading: #ededed;
  --soft: #c7c7c7;
  --muted: #999999;
  --accent: #9a8cff;
  --accent-2: #7f6df2;
  --link: #9a8cff;
  --warning: #f0b35e;
  --code-bg: #161616;
  --inline-code-bg: #2a2a2a;
  --inline-code-text: #e4e4e4;
  --inline-code-border: #3f3f3f;
  --quote-bg: rgba(154, 140, 255, 0.08);
  --table-stripe: rgba(255, 255, 255, 0.025);
  --selection: #443b7a;
  --mermaid-bg: #181818;
  --code-hover: rgba(154, 140, 255, 0.15);
  --code-declaration: rgba(240, 179, 94, 0.22);
  --code-shadow: none;
  --image-shadow: none;
  --font-body: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", "Noto Sans Arabic", sans-serif;
  --font-heading: var(--font-body);
  --font-ui: var(--font-body);
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  --body-size: 17.5px;
  --line-height: 1.82;
  --content-width: 780px;
  --h1-size: 2.15rem;
  --h2-size: 1.5rem;
  --h3-size: 1.22rem;
  --h1-border: 1px solid var(--border);
  --h2-border: 1px solid var(--border);
  --h1-letter-spacing: -0.015em;
  --bg-glow: none;
}
* { box-sizing: border-box; }
* { scrollbar-color: var(--border) transparent; scrollbar-width: thin; }
html { background: var(--bg); }
body {
  margin: 0;
  background: var(--bg);
  background-image: var(--bg-glow);
  background-attachment: fixed;
  color: var(--text);
  font-family: var(--font-body);
  font-size: var(--body-size);
  line-height: var(--line-height);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
main { max-width: var(--content-width); margin: 0 auto; padding: 64px 24px 120px; }
article > :first-child { margin-top: 0; }
h1, h2, h3, h4, h5, h6 {
  color: var(--heading);
  font-family: var(--font-heading);
  line-height: 1.35;
  font-weight: 750;
  letter-spacing: -0.015em;
  margin: 1.8em 0 0.7em;
}
h1 {
  font-size: var(--h1-size);
  line-height: 1.2;
  letter-spacing: var(--h1-letter-spacing);
  border-bottom: var(--h1-border);
  padding-bottom: 0.45em;
  margin: 0 0 0.7em;
}
h2 {
  font-size: var(--h2-size);
  border-bottom: var(--h2-border);
  padding-bottom: 0.35em;
  margin: 2em 0 0.8em;
}
h3 { font-size: var(--h3-size); margin: 1.7em 0 0.65em; }
h4 { font-size: 1.08rem; }
h5, h6 { font-size: 1em; }
p { margin: 0 0 1.25em; text-wrap: pretty; }
a {
  color: var(--link);
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
  text-decoration-color: color-mix(in srgb, var(--link) 55%, transparent);
}
a:hover { text-decoration-color: var(--link); }
.file-link {
  color: var(--link);
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
  text-decoration-color: color-mix(in srgb, var(--link) 55%, transparent);
}
.file-link:hover { text-decoration-color: var(--link); }
.file-link code { color: inherit; background: color-mix(in srgb, var(--link) 16%, transparent); }
.mermaid-figure {
  margin: 1.6em 0;
  padding: 18px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--mermaid-bg);
  box-shadow: var(--code-shadow);
  direction: ltr;
  text-align: center;
}
.mermaid-toolbar {
  display: none;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin: -2px 0 8px;
}
.mermaid-figure.mermaid-ready .mermaid-toolbar { display: flex; }
.mermaid-zoom-btn {
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  display: inline-grid;
  place-items: center;
  background: transparent;
  color: var(--muted);
  border: 1px solid transparent;
  border-radius: 6px;
  font-family: ui-sans-serif, system-ui, sans-serif;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.mermaid-zoom-btn:hover { background: var(--code-hover); border-color: var(--border); color: var(--text); }
.mermaid-zoom-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.mermaid-zoom-btn svg { display: block; }
.mermaid-zoom-level { min-width: 48px; }
.mermaid-figure .mermaid {
  margin: 0;
  padding: 8px;
  border: 0;
  background: transparent;
  text-align: center;
  white-space: pre-wrap;
  overflow-x: auto;
  line-height: 1.5;
}
.mermaid-figure .mermaid svg { max-width: 100%; height: auto; display: inline-block; }
.mermaid-source { margin-top: 10px; text-align: left; direction: ltr; color: var(--muted); font-size: 12px; }
.mermaid-source summary { cursor: pointer; color: var(--muted); font-family: var(--font-ui); }
.mermaid-source pre { margin: 8px 0 0; text-align: left; box-shadow: none; }
strong { color: var(--heading); font-weight: 700; }
del { color: var(--muted); }
code {
  direction: ltr;
  unicode-bidi: isolate;
  font-family: var(--font-mono);
  background: var(--inline-code-bg);
  color: var(--inline-code-text);
  border: 1px solid var(--inline-code-border);
  border-radius: 6px;
  padding: 0.16em 0.42em;
  font-size: 0.86em;
}
pre {
  direction: ltr;
  text-align: left;
  font-family: var(--font-mono);
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 20px 22px;
  overflow: auto;
  line-height: 1.65;
  margin: 1.5em 0;
  box-shadow: var(--code-shadow);
}
pre code {
  background: transparent;
  border: 0;
  border-radius: 0;
  padding: 0;
  color: var(--text);
  font-size: 0.86em;
  white-space: pre;
  unicode-bidi: normal;
}
pre code.shiki-code { color: var(--heading); }
pre code.shiki-code .line { display: inline; }
pre code [data-variable] {
  cursor: pointer;
  border-radius: 3px;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
pre code [data-variable]:hover { background-color: var(--code-hover); }
pre code [data-variable].var-selected {
  background-color: var(--code-hover);
  box-shadow: 0 0 0 1px var(--accent);
}
pre code [data-declaration="true"].var-selected {
  background-color: var(--code-declaration);
  box-shadow: 0 0 0 1px var(--warning);
}
blockquote {
  margin: 1.5em 0;
  padding: 0.9em 1.15em;
  border-inline-start: 3px solid var(--accent);
  color: var(--soft);
  background: var(--quote-bg);
  border-radius: 0 10px 10px 0;
}
blockquote > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
ul, ol { margin: 0.45em 0 1.35em; padding-inline-start: 1.55em; }
li { margin: 0.4em 0; padding-inline-start: 0.15em; text-wrap: pretty; }
li > ul, li > ol { margin: 0.35em 0; }
li > p { margin: 0.4em 0; }
li::marker { color: var(--accent); }
input[type="checkbox"] { accent-color: var(--accent); margin-inline-end: 0.45em; }
table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  margin: 1.5em 0;
  display: block;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 12px;
  font-family: var(--font-ui);
}
th, td {
  border: 0;
  border-bottom: 1px solid var(--border);
  padding: 11px 14px;
  text-align: start;
  vertical-align: top;
}
tr:last-child td { border-bottom: 0; }
th { background: var(--panel); color: var(--heading); font-weight: 700; }
tr:nth-child(even) td { background: var(--table-stripe); }
hr { border: 0; border-top: 1px solid var(--border); margin: 2.4em 0; }
img { max-width: 100%; height: auto; border-radius: 12px; }
.markdown-image { margin: 1.8em 0; text-align: center; }
.markdown-image picture { display: block; }
.markdown-image img {
  display: block;
  margin: 0 auto;
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--panel);
  padding: 6px;
  box-shadow: var(--image-shadow);
}
.markdown-image figcaption { margin-top: 12px; color: var(--muted); font-size: 0.86em; line-height: 1.6; }
::selection { background: var(--selection); color: var(--heading); }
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
.copy-md-btn:hover { border-color: var(--accent); color: var(--heading); }
.scroll-progress {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  z-index: 100;
  pointer-events: none;
  background: transparent;
}
.scroll-progress-bar {
  height: 100%;
  width: 100%;
  transform: scaleX(0);
  transform-origin: 0 50%;
  background: linear-gradient(90deg, var(--accent), var(--accent-2));
  transition: transform 80ms linear;
}
.scroll-top-btn {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 40;
  width: 40px;
  height: 40px;
  padding: 0;
  display: grid;
  place-items: center;
  background: var(--panel);
  color: var(--soft);
  border: 1px solid var(--border);
  border-radius: 999px;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  opacity: 0;
  visibility: hidden;
  transform: translateY(8px);
  transition: opacity 140ms ease, transform 140ms ease, visibility 140ms ease, border-color 120ms ease, color 120ms ease;
}
.scroll-top-btn.visible { opacity: 1; visibility: visible; transform: translateY(0); }
.scroll-top-btn:hover { border-color: var(--accent); color: var(--heading); }
.scroll-top-btn svg { display: block; }
@media (max-width: 680px) {
  main { padding: 52px 18px 96px; }
  h1 { font-size: 1.9rem; }
  h2 { font-size: 1.4rem; }
  body { font-size: 17px; }
}
@media (prefers-reduced-motion: reduce) {
  .scroll-progress-bar, .scroll-top-btn, .mermaid-zoom-btn { transition: none; }
}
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

export const SCROLL_UI_SCRIPT = `<script>
(() => {
  const bar = document.getElementById("scroll-progress-bar");
  const button = document.getElementById("scroll-top-btn");
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let frame = 0;
  const update = () => {
    frame = 0;
    const root = document.documentElement;
    const scrollTop = window.scrollY || root.scrollTop || 0;
    const scrollable = Math.max(0, root.scrollHeight - window.innerHeight);
    const progress = scrollable > 0 ? Math.min(1, Math.max(0, scrollTop / scrollable)) : 0;
    if (bar) bar.style.transform = "scaleX(" + progress.toFixed(4) + ")";
    if (button) button.classList.toggle("visible", scrollTop > 240);
  };
  const schedule = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(update);
  };
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("hashchange", schedule);
  if (button) {
    button.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
    });
  }
  update();
})()
</script>`

export async function buildHtml(markdown, options = {}) {
  const dir = options.dir === "ltr" ? "ltr" : "rtl"
  const themeId = normalizeReaderTheme(options.readerTheme)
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
<style>${PAGE_STYLE}${readerThemeCss(themeId)}</style>
</head>
<body>
<div class="scroll-progress" aria-hidden="true"><div class="scroll-progress-bar" id="scroll-progress-bar"></div></div>
<button class="copy-md-btn" id="copy-md-btn" type="button" title="Copy Markdown" aria-label="Copy Markdown">${COPY_ICON_SVG}</button>
<main>
<article class="markdown" dir="${dir}">
${content}
</article>
</main>
<button class="scroll-top-btn" id="scroll-top-btn" type="button" title="Scroll to top" aria-label="Scroll to top">${SCROLL_TOP_ICON_SVG}</button>
${VARIABLE_HIGHLIGHT_SCRIPT}
${FILE_LINK_SCRIPT}
${SCROLL_UI_SCRIPT}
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

