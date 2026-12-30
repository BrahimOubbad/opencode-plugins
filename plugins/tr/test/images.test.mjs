import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { TrDashboard } from "../dashboard.js"
import { buildHtml, renderMarkdown } from "../lib.js"
import { buildSkillHtml } from "../skill.js"

test("renders Markdown images with safe URLs, titles, and lazy loading", () => {
  const html = renderMarkdown(
    [
      '![Logo](https://example.com/logo.png "Site logo")',
      "",
      "![Pixel](data:image/png;base64,iVBORw0KGgo=)",
      "",
      "![Blocked](javascript:void)",
    ].join("\n"),
  )
  assert.match(
    html,
    /<img src="https:\/\/example\.com\/logo\.png" alt="Logo" title="Site logo" loading="lazy" decoding="async">/,
  )
  assert.match(html, /<img src="data:image\/png;base64,iVBORw0KGgo=" alt="Pixel" loading="lazy" decoding="async">/)
  assert.ok(!html.includes("javascript:"))
  assert.match(html, /<p>Blocked<\/p>/)
})

test("renders Freedium picture blocks and resolves /img/medium paths to Medium images", async () => {
  const markdown = [
    "---",
    "title: Roadmap",
    "freedium_url: https://freedium-mirror.cfd/https://medium.com/@author/post-123",
    "---",
    "",
    "<picture>",
    '  <source media="(max-width: 768px)" srcset="/img/medium/700/1*ZYEDSGf0Tf2a5d8PrCpkWw.png 1x">',
    '  <source media="(min-width: 769px)" srcset="/img/medium/2000/1*ZYEDSGf0Tf2a5d8PrCpkWw.png 1x">',
    '  <img src="/img/medium/700/1*ZYEDSGf0Tf2a5d8PrCpkWw.png" alt="Diagram" width="2800" height="1800" loading="lazy" data-zoom-src="/img/medium/4000/1*ZYEDSGf0Tf2a5d8PrCpkWw.png" class="prose-image"/>',
    "</picture>",
  ].join("\n")

  const html = renderMarkdown(markdown)
  assert.match(html, /<figure class="markdown-image"><picture>/)
  assert.match(
    html,
    /<source media="\(max-width: 768px\)" srcset="https:\/\/miro\.medium\.com\/v2\/resize:fit:700\/1\*ZYEDSGf0Tf2a5d8PrCpkWw\.png 1x">/,
  )
  assert.match(
    html,
    /<source media="\(min-width: 769px\)" srcset="https:\/\/miro\.medium\.com\/v2\/resize:fit:2000\/1\*ZYEDSGf0Tf2a5d8PrCpkWw\.png 1x">/,
  )
  assert.match(
    html,
    /<img src="https:\/\/miro\.medium\.com\/v2\/resize:fit:700\/1\*ZYEDSGf0Tf2a5d8PrCpkWw\.png" alt="Diagram" width="2800" height="1800" loading="lazy" decoding="async">/,
  )
  assert.ok(!html.includes("&lt;picture"))
  assert.ok(!html.includes("<em>"))
  assert.ok(!html.includes("data-zoom-src"))
  assert.ok(!html.includes('class="prose-image"'))

  const page = await buildHtml(markdown)
  assert.match(page, /<figure class="markdown-image"><picture>/)
  assert.match(page, /\.markdown-image \{/)
})

test("resolves root-relative and relative image URLs from the frontmatter source URL", () => {
  const markdown = [
    "---",
    "source_url: https://docs.example.com/guides/article",
    "---",
    "",
    '<img src="/assets/diagram.png" alt="Root diagram">',
    "",
    '<figure><picture><img src="images/photo.jpg" alt="Relative photo"></picture><figcaption>Caption text</figcaption></figure>',
  ].join("\n")

  const html = renderMarkdown(markdown)
  assert.match(html, /<img src="https:\/\/docs\.example\.com\/assets\/diagram\.png" alt="Root diagram" loading="lazy" decoding="async">/)
  assert.match(html, /<figure class="markdown-image"><picture><img src="https:\/\/docs\.example\.com\/guides\/images\/photo\.jpg" alt="Relative photo" loading="lazy" decoding="async"><\/picture><figcaption>Caption text<\/figcaption><\/figure>/)
})

test("keeps commas inside srcset URLs", () => {
  const markdown = [
    '<picture>',
    '  <source srcset="https://cdn.example.com/w_700,h_500/a.jpg 1x, https://cdn.example.com/w_1400,h_1000/a.jpg 2x">',
    '  <img src="https://cdn.example.com/w_700,h_500/a.jpg" alt="Cloudinary image">',
    "</picture>",
  ].join("\n")
  const html = renderMarkdown(markdown)
  assert.match(
    html,
    /<source srcset="https:\/\/cdn\.example\.com\/w_700,h_500\/a\.jpg 1x, https:\/\/cdn\.example\.com\/w_1400,h_1000\/a\.jpg 2x">/,
  )
})

test("does not split paragraphs for inline images at line start", () => {
  const html = renderMarkdown(
    'First line\n<img src="https://example.com/a.png" alt="inline"> continues\nThird line',
  )
  assert.equal(
    html,
    '<p>First line\n<img src="https://example.com/a.png" alt="inline" loading="lazy" decoding="async"> continues\nThird line</p>',
  )
})

test("preserves trailing slashes in unquoted image attributes", () => {
  for (const markdown of [
    "<img src=https://example.com/path/>",
    '<img alt="x" src=https://example.com/path/>',
  ]) {
    const html = renderMarkdown(markdown)
    assert.match(html, /src="https:\/\/example\.com\/path\/"/)
  }
})

test("sanitizes raw HTML image markup and leaves code blocks untouched", async () => {
  const markdown = [
    '<picture><source srcset="https://example.com/a.webp 1x" type="image/webp"><img src="https://example.com/a.png" alt="Safe" onerror="alert(1)" style="width:9999px"></picture>',
    "",
    '<img src="javascript:alert(1)" alt="Blocked">',
    "",
    '<img src="data:text/html;base64,PHNjcmlwdD4=" alt="Data blocked">',
    "",
    "```html",
    '<picture><img src="/img/medium/700/1*abc.png" alt="Code"></picture>',
    "```",
  ].join("\n")

  const html = renderMarkdown(markdown)
  assert.match(
    html,
    /<picture><source type="image\/webp" srcset="https:\/\/example\.com\/a\.webp 1x"><img src="https:\/\/example\.com\/a\.png" alt="Safe" loading="lazy" decoding="async"><\/picture>/,
  )
  assert.ok(!html.includes("onerror"))
  assert.ok(!html.includes("style="))
  assert.ok(!html.includes('src="javascript:'))
  assert.ok(!html.includes('src="data:text/html'))
  const codeBlock = html.match(/<pre>[\s\S]*?<\/pre>/)?.[0] ?? ""
  assert.match(codeBlock, /&lt;picture&gt;&lt;img src=&quot;\/img\/medium\/700\/1\*abc\.png&quot; alt=&quot;Code&quot;&gt;&lt;\/picture&gt;/)
  assert.ok(!codeBlock.includes("<picture>"))
})

test("inlines local relative images for Markdown files and skill pages", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "opencode-tr-images-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const project = join(root, "project")
  const docs = join(project, "docs")
  const skillDir = join(project, "skill")
  await mkdir(join(docs, "images"), { recursive: true })
  await mkdir(join(project, "assets"), { recursive: true })
  await mkdir(join(skillDir, "references"), { recursive: true })
  await mkdir(join(skillDir, "images"), { recursive: true })
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  await writeFile(join(docs, "images", "logo.png"), png)
  await writeFile(join(project, "assets", "shared.png"), png)
  await writeFile(join(skillDir, "images", "logo.png"), png)
  const outside = Buffer.from([9, 9, 9])
  await writeFile(join(root, "outside.png"), outside)

  const markdown = [
    "![Logo](images/logo.png)",
    "![Shared](../assets/shared.png)",
    '<picture><source srcset="images/logo.png 1x"><img src="./images/logo.png" alt="Logo"></picture>',
    "![Outside](../../outside.png)",
    "",
    "```markdown",
    "![Ignored](images/logo.png)",
    "```",
  ].join("\n")
  const html = await buildHtml(markdown, {
    sourceDirectory: docs,
    assetRoot: project,
  })
  const dataUrl = `data:image/png;base64,${png.toString("base64")}`
  assert.ok(html.includes(`<img src="${dataUrl}" alt="Logo"`))
  assert.ok(html.includes(`<source srcset="${dataUrl} 1x">`))
  assert.ok(html.includes(`<img src="${dataUrl}" alt="Shared"`))
  assert.ok(!html.includes(`data:image/png;base64,${outside.toString("base64")}`))
  assert.ok(!html.includes("src=\"images/logo.png\""))
  const codeBlock = html.match(/<pre><code[\s\S]*?<\/code><\/pre>/)?.[0] ?? ""
  assert.ok(codeBlock.includes("Ignored"))
  assert.ok(!codeBlock.includes("data:image/"))

  const skillHtml = await buildSkillHtml({
    skillId: "demo-skill",
    files: [
      { path: "SKILL.md", markdown: "![Logo](images/logo.png)" },
      { path: "references/guide.md", markdown: "![Sibling](../images/logo.png)" },
    ],
    sourceDirectory: skillDir,
  })
  const skillImageCount = (skillHtml.match(new RegExp(`src="${dataUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "g")) || []).length
  assert.equal(skillImageCount, 2)
})

test("dashboard file pages inline local images from the source directory", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "opencode-tr-file-images-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const filesRoot = join(root, "files")
  const sourceDir = join(root, "source")
  const hash = "b".repeat(64)
  await mkdir(join(filesRoot, hash), { recursive: true })
  await mkdir(sourceDir, { recursive: true })
  await writeFile(join(sourceDir, "diagram.png"), Buffer.from([1, 2, 3]))
  await writeFile(
    join(filesRoot, "history.json"),
    JSON.stringify({
      version: 1,
      entries: [
        {
          sourceHash: hash,
          sourcePath: join(sourceDir, "guide.md"),
          fileName: "guide.md",
          translatedAt: "2026-12-30T00:00:00.000Z",
          lastOpenedAt: "2026-12-30T00:00:00.000Z",
        },
      ],
    }),
    "utf8",
  )
  await writeFile(join(filesRoot, hash, "translation.md"), "![Diagram](diagram.png)\n", "utf8")
  await writeFile(join(filesRoot, hash, "source.md"), "![Diagram](diagram.png)\n", "utf8")
  const dashboard = await new TrDashboard({
    filesRoot,
    skillsRoot: join(root, "skills"),
    repliesRoot: join(root, "replies"),
    promptsRoot: join(root, "prompts"),
    settingsFile: join(root, "settings.json"),
  }).start()
  t.after(() => dashboard.close())
  for (const suffix of ["", "/original"]) {
    const html = await (await fetch(new URL(`/content/file/${hash}${suffix}`, dashboard.url))).text()
    assert.match(html, /<img src="data:image\/png;base64,AQID"/)
  }

  const previewPromise = dashboard.requestPreview({
    kind: "file",
    id: null,
    title: "guide.md preview",
    source: "![Diagram](diagram.png)",
    projectDirectory: root,
    sourcePath: join(sourceDir, "guide.md"),
  })
  const previewState = await (await fetch(new URL("/api/state", dashboard.url))).json()
  const previewResponse = await fetch(
    new URL(
      `/api/preview/page?id=${encodeURIComponent(previewState.preview.id)}&index=0`,
      dashboard.url,
    ),
  )
  assert.equal(previewResponse.status, 200)
  assert.match(await previewResponse.text(), /<img src="data:image\/png;base64,AQID"/)
  assert.equal(dashboard.respondPreview(previewState.preview.id, "cancel"), true)
  assert.equal(await previewPromise, false)
})

test("renders inline HTML images in paragraphs and linked images", () => {
  const html = renderMarkdown(
    'Badge <img src="https://example.com/badge.svg" alt="badge"> and [![Shield](https://example.com/shield.svg)](https://example.com)',
  )
  assert.match(html, /Badge <img src="https:\/\/example\.com\/badge\.svg" alt="badge" loading="lazy" decoding="async"> and /)
  assert.match(
    html,
    /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer"><img src="https:\/\/example\.com\/shield\.svg" alt="Shield" loading="lazy" decoding="async"><\/a>/,
  )
})
