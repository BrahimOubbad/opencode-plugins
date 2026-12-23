import assert from "node:assert/strict"
import test from "node:test"
import { buildHtml, renderCodeBlock } from "../lib.js"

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
  assert.match(html, /data-variable="total" data-declaration="true"/)
  assert.match(html, /data-variable="count"/)
  assert.match(html, /var-selected/)
  assert.match(html, /pre code \[data-declaration="true"\]\.var-selected/)
  assert.match(html, /document\.addEventListener\("click"/)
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
