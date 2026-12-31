import assert from "node:assert/strict"
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import {
  buildSkillHtml,
  collectSkillFiles,
  parseTrArguments,
  resolveSkillDirectory,
  splitFrontmatter,
  splitMarkdownIntoChunks,
  translateProtectedMarkdown,
  translateSkillDocumentation,
  writeSkillHtmlFile,
} from "../skill.js"

async function createTempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), "opencode-tr-skill-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

async function writeFiles(root, files) {
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, ...relativePath.split("/"))
    await mkdir(dirname(absolutePath), { recursive: true })
    await writeFile(absolutePath, content, "utf8")
  }
}

function fakeTranslator() {
  const calls = []
  const translate = async (chunk) => {
    calls.push(chunk)
    return `[AR:${calls.length}]\n${chunk}`
  }
  translate.calls = calls
  return translate
}

test("parses reply and skill arguments including force", () => {
  assert.deepEqual(parseTrArguments(""), { mode: "reply", replyIndex: 1, force: false })
  assert.deepEqual(parseTrArguments("  @jetpack-compose-performance "), {
    mode: "skill",
    skillId: "jetpack-compose-performance",
    force: false,
  })
  assert.deepEqual(parseTrArguments("--force @my-skill"), {
    mode: "skill",
    skillId: "my-skill",
    force: true,
  })
  assert.deepEqual(parseTrArguments("@my-skill --force"), {
    mode: "skill",
    skillId: "my-skill",
    force: true,
  })
  assert.deepEqual(parseTrArguments("--force"), {
    mode: "reply",
    replyIndex: 1,
    force: true,
  })
  assert.deepEqual(parseTrArguments("2"), { mode: "reply", replyIndex: 2, force: false })
  assert.deepEqual(parseTrArguments("--force 2"), {
    mode: "reply",
    replyIndex: 2,
    force: true,
  })
  assert.deepEqual(parseTrArguments("2 --force"), {
    mode: "reply",
    replyIndex: 2,
    force: true,
  })
  assert.deepEqual(parseTrArguments("01"), { mode: "reply", replyIndex: 1, force: false })
  assert.throws(() => parseTrArguments("0"), /Reply number must be 1 or greater/)
  assert.throws(() => parseTrArguments("-1"), /Reply number must be 1 or greater/)
  assert.throws(() => parseTrArguments("999999999999999999999999"), /Reply number is too large/)
  assert.throws(() => parseTrArguments("@foo bar"), /Usage: \/tr/)
  assert.throws(() => parseTrArguments("@../bad"), /Invalid skill name/)

  const inline = [
    'For this dashboard, "sign in" means **Google OAuth 2.0**, not a Google account password.',
    "",
    "1. **OAuth sign-in (user authorization)**",
    "   - Run `npm run auth` and approve the `adwords` scope.",
  ].join("\n")
  assert.deepEqual(parseTrArguments(`  ${inline}  `), { mode: "text", text: inline, force: false })
  assert.deepEqual(parseTrArguments(`--force ${inline}`), { mode: "text", text: inline, force: true })
  assert.deepEqual(parseTrArguments("hello"), { mode: "skill", skillId: "hello", force: false })
  assert.deepEqual(parseTrArguments("hello --force"), {
    mode: "skill",
    skillId: "hello",
    force: true,
  })
  assert.deepEqual(parseTrArguments("Hello world"), { mode: "text", text: "Hello world", force: false })
  assert.deepEqual(parseTrArguments('"hello"'), { mode: "text", text: '"hello"', force: false })
  assert.deepEqual(parseTrArguments('"quoted text"'), {
    mode: "text",
    text: '"quoted text"',
    force: false,
  })
  assert.deepEqual(parseTrArguments('"2"'), {
    mode: "text",
    text: '"2"',
    force: false,
  })
})

test("resolves a skill directory and collects only markdown files", async (t) => {
  const root = await createTempDir(t)
  await writeFiles(root, {
    "my-skill/SKILL.md": "# Skill\n",
    "my-skill/references/guide.md": "# Guide\n",
    "my-skill/references/nested/deep.md": "# Deep\n",
    "my-skill/references/.hidden.md": "# Hidden\n",
    "my-skill/references/node_modules/pkg/readme.md": "# Ignored\n",
    "my-skill/references/asset.txt": "not markdown\n",
  })

  const resolved = await resolveSkillDirectory("my-skill", { roots: [root] })
  assert.equal(resolved.skillDir, await realpath(join(root, "my-skill")))
  const files = await collectSkillFiles(resolved.skillDir)
  assert.deepEqual(
    files.map((file) => file.path),
    ["SKILL.md", "references/guide.md", "references/nested/deep.md"],
  )

  await assert.rejects(() => resolveSkillDirectory("missing-skill", { roots: [root] }), /not found/)
  await assert.rejects(() => resolveSkillDirectory("../outside", { roots: [root] }), /Invalid skill name/)
})

test("extracts frontmatter metadata and strips it from the body", () => {
  const parsed = splitFrontmatter(
    "---\nname: Demo\ndescription: First line\n  second line\nkeywords:\n  - one\n---\n# Title\n\nBody\n",
  )
  assert.equal(parsed.data.name, "Demo")
  assert.equal(parsed.data.description, "First line second line")
  assert.equal(parsed.body.trim(), "# Title\n\nBody")
})

test("chunks markdown without splitting fenced code blocks", () => {
  const code =
    "```kotlin\n" +
    Array.from({ length: 18 }, (_, index) => `val value${index} = compute(${index}) // line ${index}`).join("\n") +
    "\n```"
  const markdown = [
    "## Introduction",
    "",
    "This is a long introductory paragraph that should be split across more than one chunk.",
    "",
    code,
    "",
    "## Closing",
    "",
    "Final paragraph with some more prose to translate.",
  ].join("\n")

  const chunks = splitMarkdownIntoChunks(markdown, 140)
  assert.ok(chunks.length >= 3)
  assert.ok(chunks.join("\n\n").includes(code))
  for (const chunk of chunks) {
    const fences = chunk.match(/^\s{0,3}(?:`{3,}|~{3,})/gm) ?? []
    assert.equal(fences.length % 2, 0, "every chunk must contain balanced fences")
  }
})

test("reuses archived translations unless files change or force is used", async (t) => {
  const skillRoot = await createTempDir(t)
  const archiveRoot = await createTempDir(t)
  const skillDir = join(skillRoot, "my-skill")
  await writeFiles(skillRoot, {
    "my-skill/SKILL.md":
      "---\nname: My Skill\ndescription: First line\n  second line\n---\n# Skill\n\nIntro body.\n\n```kotlin\n// keep this comment\nval answer = 42\n```\n",
    "my-skill/references/guide.md": "# Guide\n\nSee `Modifier.Node` for details.\n\n" + "Some prose. ".repeat(30) + "\n",
  })

  const translate = fakeTranslator()
  const baseOptions = {
    skillId: "my-skill",
    roots: [skillRoot],
    archiveRoot,
    translate,
    maxChunkChars: 120,
    retryDelayMs: 0,
  }

  const progress = []
  const originals = []
  const first = await translateSkillDocumentation({
    ...baseOptions,
    onOriginal: (original) => originals.push(original),
    onProgress: (event) => progress.push(event),
  })
  assert.equal(first.totalFiles, 2)
  assert.equal(first.translatedCount, 2)
  assert.equal(first.reusedCount, 0)
  assert.equal(first.fromArchive, false)
  assert.ok(translate.calls.length >= 2)
  assert.ok(translate.calls.every((chunk) => !chunk.includes("keep this comment")))
  assert.ok(translate.calls.every((chunk) => !chunk.includes("val answer = 42")))
  assert.ok(translate.calls.every((chunk) => !chunk.includes("Modifier.Node")))
  assert.ok(translate.calls.every((chunk) => !chunk.includes("```")))
  assert.match(
    first.pages.find((page) => page.path === "SKILL.md").markdown,
    /```kotlin\n\/\/ keep this comment\nval answer = 42\n```/,
  )
  assert.match(first.pages.find((page) => page.path === "references/guide.md").markdown, /`Modifier\.Node`/)
  assert.match(first.pages.find((page) => page.path === "SKILL.md").markdown, /First line second line/)
  assert.match(
    await readFile(join(archiveRoot, "my-skill", "sources", "SKILL.md"), "utf8"),
    /keep this comment/,
  )
  assert.ok(progress.some((event) => event.status === "chunk" && event.fileIndex === 1))
  assert.equal(originals.length, 1)
  assert.equal(originals[0].skillId, "my-skill")
  assert.deepEqual(
    originals[0].files.map((file) => file.path),
    ["SKILL.md", "references/guide.md"],
  )
  assert.match(originals[0].files[0].markdown, /keep this comment/)

  const manifestPath = join(archiveRoot, "my-skill", "manifest.json")
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
  assert.equal(manifest.skillId, "my-skill")
  assert.deepEqual(Object.keys(manifest.files).sort(), ["SKILL.md", "references/guide.md"])

  const callsAfterFirst = translate.calls.length
  const second = await translateSkillDocumentation(baseOptions)
  assert.equal(translate.calls.length, callsAfterFirst)
  assert.equal(second.reusedCount, 2)
  assert.equal(second.translatedCount, 0)
  assert.equal(second.fromArchive, true)
  assert.deepEqual(second.pages, first.pages)

  await writeFile(join(skillDir, "references", "guide.md"), "# Guide\n\nUpdated prose.\n", "utf8")
  const third = await translateSkillDocumentation(baseOptions)
  assert.equal(third.reusedCount, 1)
  assert.equal(third.translatedCount, 1)
  assert.ok(translate.calls.length > callsAfterFirst)
  assert.match(third.pages.find((page) => page.path === "references/guide.md").markdown, /Updated prose/)

  const callsBeforeForce = translate.calls.length
  const forced = await translateSkillDocumentation({ ...baseOptions, force: true })
  assert.equal(forced.reusedCount, 0)
  assert.equal(forced.translatedCount, 2)
  assert.ok(translate.calls.length > callsBeforeForce)

  await rm(join(skillDir, "references", "guide.md"))
  const fourth = await translateSkillDocumentation(baseOptions)
  assert.deepEqual(fourth.pages.map((page) => page.path), ["SKILL.md"])
  assert.equal(fourth.totalFiles, 1)
  await assert.rejects(access(join(archiveRoot, "my-skill", "translations", "references", "guide.md")))
  const updatedManifest = JSON.parse(await readFile(manifestPath, "utf8"))
  assert.deepEqual(Object.keys(updatedManifest.files), ["SKILL.md"])

  await writeFile(manifestPath, "{broken json", "utf8")
  const callsBeforeCorrupt = translate.calls.length
  const afterCorrupt = await translateSkillDocumentation(baseOptions)
  assert.equal(afterCorrupt.reusedCount, 0)
  assert.equal(afterCorrupt.translatedCount, 1)
  assert.ok(translate.calls.length > callsBeforeCorrupt)
})

test("reports the failing file when translation fails", async (t) => {
  const skillRoot = await createTempDir(t)
  const archiveRoot = await createTempDir(t)
  await writeFiles(skillRoot, { "broken-skill/SKILL.md": "# Broken\n\nSome content.\n" })
  const failing = async () => {
    throw new Error("network down")
  }
  await assert.rejects(
    () =>
      translateSkillDocumentation({
        skillId: "broken-skill",
        roots: [skillRoot],
        archiveRoot,
        translate: failing,
        retryDelayMs: 0,
      }),
    /Failed to translate SKILL\.md: network down/,
  )
})

test("protects code blocks, comments, and inline code when translating a reply", async () => {
  const seen = []
  const markdown = [
    "Intro text with `Modifier.Node` for guidance.",
    "",
    "```kotlin",
    "// do not translate this comment",
    "val value = 1 // trailing comment",
    "```",
    "",
    "Outro text.",
  ].join("\n")
  const translated = await translateProtectedMarkdown(
    markdown,
    async (chunk) => {
      seen.push(chunk)
      return `ARABIC ${chunk}`
    },
    { retryDelayMs: 0 },
  )
  assert.ok(seen.every((chunk) => !chunk.includes("Modifier.Node")))
  assert.ok(seen.every((chunk) => !chunk.includes("do not translate this comment")))
  assert.ok(seen.every((chunk) => !chunk.includes("val value = 1")))
  assert.ok(seen.every((chunk) => !chunk.includes("```")))
  assert.match(translated, /ARABIC Intro text/)
  assert.match(translated, /`Modifier\.Node`/)
  assert.match(translated, /```kotlin\n\/\/ do not translate this comment\nval value = 1 \/\/ trailing comment\n```/)
  assert.match(translated, /Outro text\./)
})

test("retries and rejects translations that alter protected code markers", async (t) => {
  const skillRoot = await createTempDir(t)
  const archiveRoot = await createTempDir(t)
  await writeFiles(skillRoot, {
    "marker-skill/SKILL.md": "# Marker\n\n```kotlin\n// unchanged\nval value = 1\n```\n",
  })
  let calls = 0
  const translate = async (chunk) => {
    calls++
    return chunk.replace(/<!--TR_CODE_BLOCK_0-->/, "altered-marker")
  }
  await assert.rejects(
    () =>
      translateSkillDocumentation({
        skillId: "marker-skill",
        roots: [skillRoot],
        archiveRoot,
        translate,
        retryDelayMs: 0,
      }),
    /Failed to translate SKILL\.md: Translation altered or moved protected code markers/,
  )
  assert.equal(calls, 2)
})

test("invalidates a cached file when its archived code block differs from the source", async (t) => {
  const skillRoot = await createTempDir(t)
  const archiveRoot = await createTempDir(t)
  await writeFiles(skillRoot, {
    "cached-skill/SKILL.md": "# Cached\n\n```kotlin\nval value = 1\n```\n",
  })
  const translate = fakeTranslator()
  const options = {
    skillId: "cached-skill",
    roots: [skillRoot],
    archiveRoot,
    translate,
    retryDelayMs: 0,
  }
  await translateSkillDocumentation(options)
  const translationPath = join(archiveRoot, "cached-skill", "translations", "SKILL.md")
  const cached = await readFile(translationPath, "utf8")
  await writeFile(translationPath, cached.replace("val value = 1", "val value = 2"), "utf8")

  const callsBefore = translate.calls.length
  const result = await translateSkillDocumentation(options)
  assert.equal(result.reusedCount, 0)
  assert.equal(result.translatedCount, 1)
  assert.ok(translate.calls.length > callsBefore)
  assert.match(result.pages[0].markdown, /val value = 1/)
})

test("previews pending skill files before translating and skips preview for cached files", async (t) => {
  const skillRoot = await createTempDir(t)
  const archiveRoot = await createTempDir(t)
  await writeFiles(skillRoot, {
    "preview-skill/SKILL.md": "# Skill\n\nIntro text.\n",
    "preview-skill/references/guide.md": "# Guide\n\nGuide text.\n",
  })
  const translate = fakeTranslator()
  const previews = []
  const baseOptions = {
    skillId: "preview-skill",
    roots: [skillRoot],
    archiveRoot,
    translate,
    retryDelayMs: 0,
    confirmPreview: async (preview) => {
      previews.push(preview)
      return preview.confirm !== false
    },
  }

  const cancelled = await translateSkillDocumentation({
    ...baseOptions,
    confirmPreview: async (preview) => {
      previews.push(preview)
      return false
    },
  })
  assert.equal(cancelled.cancelled, true)
  assert.equal(translate.calls.length, 0)
  assert.equal(previews.length, 1)
  assert.equal(previews[0].kind, "skill")
  assert.equal(previews[0].files.length, 2)
  assert.deepEqual(
    previews[0].files.map((file) => file.path),
    ["SKILL.md", "references/guide.md"],
  )
  await assert.rejects(access(join(archiveRoot, "preview-skill", "manifest.json")))

  const translated = await translateSkillDocumentation(baseOptions)
  assert.equal(translated.cancelled, undefined)
  assert.equal(translated.translatedCount, 2)
  assert.ok(translate.calls.length > 0)
  assert.equal(previews.length, 2)

  const callsAfterFirst = translate.calls.length
  const cached = await translateSkillDocumentation(baseOptions)
  assert.equal(cached.fromArchive, true)
  assert.equal(translate.calls.length, callsAfterFirst)
  assert.equal(previews.length, 2)
})

test("builds a multipage skill viewer with folder navigation and rewritten links", async (t) => {
  const archiveRoot = await createTempDir(t)
  const files = [
    {
      path: "SKILL.md",
      markdown:
        "# نظرة عامة\n\n[دليل التخطيط](references/layouts.md) و [موقع خارجي](https://example.com) و [ملف مفقود](references/missing.md).\n\n```kotlin\nfun main() { val count = 1 }\n```",
    },
    {
      path: "references/layouts.md",
      markdown: "# التخطيط\n\nنص عربي.\n\n[رجوع إلى النظرة العامة](../SKILL.md)",
    },
    {
      path: "references/android/develop/ui/compose/custom-modifiers.md",
      markdown: "# معدلات Compose\n\nنص عربي.",
    },
  ]

  const html = await buildSkillHtml({ skillId: "jetpack-compose-performance", files })
  assert.match(html, /<html lang="ar" dir="rtl">/)
  assert.match(html, /data-skill-page="SKILL\.md" dir="rtl" lang="ar">/)
  assert.match(html, /data-skill-page="references\/layouts\.md" dir="rtl" lang="ar" hidden>/)
  assert.match(html, /class="tree-file active" data-skill-link="SKILL\.md"/)
  assert.match(html, /id="copy-page-md"/)
  assert.match(html, /id="scroll-progress-bar"/)
  assert.match(html, /id="scroll-top-btn"/)
  assert.match(html, /class="scroll-top-btn"/)
  assert.match(html, /data-skill-link="references\/layouts\.md"/)
  assert.match(html, /<summary dir="ltr">references<\/summary>/)
  assert.match(html, /<summary dir="ltr">android<\/summary>/)
  assert.match(html, /href="#page=references%2Flayouts\.md"/)
  assert.match(html, /href="#page=SKILL\.md"/)
  assert.match(html, /href="https:\/\/example\.com" target="_blank"/)
  assert.ok(!html.includes('href="references/missing.md"'))
  assert.ok(html.includes("ملف مفقود"))
  assert.match(html, /class="shiki-code language-kotlin"/)
  assert.match(html, /data-variable="count" data-declaration="true"/)
  assert.ok(html.includes("var-selected"))
  assert.ok(html.includes("sidebar-open"))
  assert.ok(html.includes("hashchange"))
  assert.ok(html.includes("sidebar-toggle"))

  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    assert.doesNotThrow(() => new Function(match[1]))
  }

  const written = await writeSkillHtmlFile(html, { skillId: "jetpack-compose-performance", archiveRoot })
  assert.ok(written.endsWith(join("jetpack-compose-performance", "html", "latest.html")))
  assert.equal(await readFile(written, "utf8"), html)
})

test("renders mermaid diagrams in skill viewer only when needed", async () => {
  const withDiagram = await buildSkillHtml({
    skillId: "mermaid-skill",
    files: [
      {
        path: "SKILL.md",
        markdown: "# Skill\n\n> ```mermaid\n> graph LR\n>   A --> B\n> ```\n",
      },
    ],
  })
  assert.match(withDiagram, /<figure class="mermaid-figure">/)
  assert.match(withDiagram, /<pre class="mermaid">graph TD\n  A --&gt; B<\/pre>/)
  assert.match(withDiagram, /<details class="mermaid-source">[\s\S]*graph LR/)
  assert.match(withDiagram, /mermaid\.initialize\(/)

  const plain = await buildSkillHtml({
    skillId: "plain-skill",
    files: [{ path: "SKILL.md", markdown: "# Plain skill\n" }],
  })
  assert.ok(!plain.includes("mermaid.initialize"))
})

test("linkifies project files inside skill pages with the configured IDE template", async (t) => {
  const root = await createTempDir(t)
  const skillRoot = join(root, "skills")
  const archiveRoot = join(root, "archive")
  const projectDirectory = join(root, "project")
  await writeFiles(skillRoot, {
    "linked-skill/SKILL.md": "# Linked skill\n",
  })
  await writeFiles(projectDirectory, {
    "shared/src/MediaSelectionGraph.kt": "fun main() {}\n",
  })
  const translated = await translateSkillDocumentation({
    skillId: "linked-skill",
    roots: [skillRoot],
    archiveRoot,
    projectDirectory,
    translate: async (chunk) =>
      chunk.replace("Linked skill", "مهارة مرتبطة").replace("SKILL.md", "SKILL.md"),
    retryDelayMs: 0,
  })
  const manifest = JSON.parse(
    await readFile(join(archiveRoot, "linked-skill", "manifest.json"), "utf8"),
  )
  assert.equal(manifest.projectDirectory, projectDirectory)

  const html = await buildSkillHtml({
    skillId: "linked-skill",
    files: [
      {
        path: "SKILL.md",
        markdown: "# مهارة مرتبطة\n\nافتح `shared/src/MediaSelectionGraph.kt:63`.\n",
      },
    ],
    projectDirectory,
    editorLinkTemplate: "idea://open?file={file}&line={line}",
  })
  assert.match(html, /class="file-link"/)
  assert.match(html, /idea:\/\/open\?file=[^"&]*MediaSelectionGraph\.kt&amp;line=63/)
  assert.match(html, /data-file="[^"]*shared\/src\/MediaSelectionGraph\.kt"/)
})
