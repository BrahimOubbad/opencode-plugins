import assert from "node:assert/strict"
import test from "node:test"
import { buildHtml, renderCodeBlock, renderMarkdown } from "../lib.js"

test("highlights Kotlin code and marks variable declarations", async () => {
  const { language, html } = await renderCodeBlock(
    'fun main() {\n  val message = "hi"\n  println(message)\n}',
    "kotlin",
  )

  assert.equal(language, "kotlin")
  assert.match(html, /color:#FF7B72">fun</)
  assert.match(html, /data-variable="message" data-declaration="true"/)
  assert.match(html, /color:#F2CC60">\(</)
  assert.match(html, /data-variable="message"/)
})

test("renders a standalone RTL page with variable selection support", async () => {
  const html = await buildHtml("```kotlin\nval total = count + 1\n```")

  assert.match(html, /<html lang="ar" dir="rtl">/)
  assert.match(html, /id="copy-md-btn"/)
  assert.match(html, /data-variable="total" data-declaration="true"/)
  assert.match(html, /data-variable="count"/)
  assert.match(html, /var-selected/)
  assert.match(html, /pre code \[data-declaration="true"\]\.var-selected/)
  assert.match(html, /document\.addEventListener\("click"/)
  assert.match(html, /class="scroll-progress"/)
  assert.match(html, /id="scroll-progress-bar"/)
  assert.match(html, /id="scroll-top-btn"/)
  assert.match(html, /aria-label="Scroll to top"/)
  assert.match(html, /prefers-reduced-motion/)
  assert.match(html, /window\.addEventListener\("scroll"/)
  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    assert.doesNotThrow(() => new Function(match[1]))
  }
})

test("detects JavaScript declarations and keeps plain text uncolored", async () => {
  const javascript = await renderCodeBlock("const value = load(input)", "javascript")
  assert.match(javascript.html, /data-variable="value" data-declaration="true"/)
  assert.match(javascript.html, /data-variable="input"/)

  const plain = await renderCodeBlock("<script>alert(1)</script>", "text")
  assert.ok(!plain.html.includes("<script>alert(1)</script>"))
  assert.ok(plain.html.includes("&#x3C;script") || plain.html.includes("&lt;script"))
  assert.ok(!plain.html.includes("data-variable="))
})

test("builds an LTR page when requested for original English content", async () => {
  const html = await buildHtml("# Original title\n\nEnglish paragraph.", {
    dir: "ltr",
    lang: "en",
    title: "النص الأصلي",
  })
  assert.match(html, /<html lang="en" dir="ltr">/)
  assert.match(html, /<title>النص الأصلي<\/title>/)
  assert.match(html, /<article class="markdown" dir="ltr">/)
})

test("renders fenced code blocks nested in list items without losing indentation", () => {
  const html = renderMarkdown(
    "- **Example**:\n\n  ```kotlin\n  fun main() {\n      println(1)\n  }\n  ```\n\n  <br />\n",
  )
  assert.match(html, /<li>.*<pre><code class="language-kotlin">fun main\(\) \{\n    println\(1\)\n\}<\/code><\/pre>/)
  assert.match(html, /<br \/>|<br>/)
})
