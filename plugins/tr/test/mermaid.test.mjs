import assert from "node:assert/strict"
import test from "node:test"
import { buildHtml, containsMermaidBlock, renderMarkdown } from "../lib.js"

const diagram = [
  "# Architecture",
  "",
  "```mermaid",
  "graph TD",
  "  A[Client] --> B[Server]",
  "```",
].join("\n")

test("renders mermaid fenced blocks as diagram previews with source fallback", async () => {
  assert.equal(containsMermaidBlock(diagram), true)
  assert.equal(containsMermaidBlock("# Plain\n\n```kotlin\nval x = 1\n```"), false)

  const body = renderMarkdown(diagram)
  assert.match(body, /<figure class="mermaid-figure">/)
  assert.match(body, /<pre class="mermaid">graph TD\n  A\[Client\] --&gt; B\[Server\]<\/pre>/)
  assert.match(body, /<details class="mermaid-source">/)
  assert.match(body, /<summary>Diagram source<\/summary>/)
  assert.ok(!body.includes("shiki-code"))

  const html = await buildHtml(diagram)
  assert.match(html, /mermaid\.initialize\(/)
  assert.match(html, /securityLevel: "strict"/)
  assert.match(html, /\.mermaid-figure/)
  assert.ok(html.includes('globalThis["mermaid"]'))

  const plain = await buildHtml("# Plain\n\n```kotlin\nval x = 1\n```")
  assert.ok(!plain.includes("mermaid.initialize"))
  assert.ok(!plain.includes('globalThis["mermaid"]'))
})

test("matches nested, normalized, and fenced mermaid blocks consistently", async () => {
  const blockquote = ["> ```mermaid", "> graph TD", "> A --> B", "> ```"].join("\n")
  assert.equal(containsMermaidBlock(blockquote), true)
  const blockquoteHtml = await buildHtml(blockquote)
  assert.match(blockquoteHtml, /<figure class="mermaid-figure">/)
  assert.ok(blockquoteHtml.includes("mermaid.initialize"))

  const listIndented = ["- Item", "", "    ```mermaid", "    graph LR", "    A --> B", "    ```"].join("\n")
  assert.equal(containsMermaidBlock(listIndented), true)
  assert.ok((await buildHtml(listIndented)).includes("mermaid.initialize"))

  const uppercase = ["```Mermaid", "graph TD", "A --> B", "```"].join("\n")
  assert.equal(containsMermaidBlock(uppercase), true)
  assert.ok((await buildHtml(uppercase)).includes("mermaid.initialize"))

  const nestedCode = ["````markdown", "```mermaid", "graph TD", "A --> B", "```", "````"].join("\n")
  assert.equal(containsMermaidBlock(nestedCode), false)
  const nestedHtml = await buildHtml(nestedCode)
  assert.ok(!nestedHtml.includes("mermaid.initialize"))
  assert.ok(!nestedHtml.includes('globalThis["mermaid"]'))
})
