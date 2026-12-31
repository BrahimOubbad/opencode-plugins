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

function mermaidRenderScriptFrom(html) {
  const match = html.match(
    /<script>\s*(\(\(\) => \{\s*if \(!window\.mermaid\) return;[\s\S]*?)<\/script>/,
  )
  assert.ok(match)
  return match[1]
}

test("renders mermaid fenced blocks as diagram previews with source fallback", async () => {
  assert.equal(containsMermaidBlock(diagram), true)
  assert.equal(containsMermaidBlock("# Plain\n\n```kotlin\nval x = 1\n```"), false)

  const body = renderMarkdown(diagram)
  assert.match(body, /<figure class="mermaid-figure">/)
  assert.match(body, /<div class="mermaid-toolbar" role="group" aria-label="Diagram zoom controls">/)
  assert.match(body, /data-mermaid-zoom="out" title="Zoom out" aria-label="Zoom out"/)
  assert.match(body, /data-mermaid-zoom="reset" data-mermaid-zoom-level aria-label="Reset zoom \(100%\)"/)
  assert.match(body, /data-mermaid-zoom="in" title="Zoom in" aria-label="Zoom in"/)
  assert.match(body, /<pre class="mermaid">graph TD\n  A\[Client\] --&gt; B\[Server\]<\/pre>/)
  assert.match(body, /<details class="mermaid-source">/)
  assert.match(body, /<summary>Diagram source<\/summary>/)
  assert.ok(!body.includes("shiki-code"))

  const html = await buildHtml(diagram)
  assert.match(html, /mermaid\.initialize\(/)
  assert.match(html, /securityLevel: "strict"/)
  assert.match(html, /\.mermaid-figure/)
  assert.match(html, /\.mermaid-figure\.mermaid-ready \.mermaid-toolbar/)
  assert.match(html, /const MIN_ZOOM = 0\.5;/)
  assert.match(html, /const MAX_ZOOM = 3;/)
  assert.match(html, /window\.mermaid\.run\(\{ nodes \}\)\.then\(prepareFigures\)/)
  assert.doesNotThrow(() => new Function(mermaidRenderScriptFrom(html)))
  assert.ok(html.includes('globalThis["mermaid"]'))

  const plain = await buildHtml("# Plain\n\n```kotlin\nval x = 1\n```")
  assert.ok(!plain.includes("mermaid.initialize"))
  assert.ok(!plain.includes('globalThis["mermaid"]'))
})

test("renders horizontal flowcharts top-to-bottom and preserves the original source", () => {
  const horizontal = [
    "```mermaid",
    "flowchart LR",
    "  A --> B",
    "  subgraph Group",
    "    direction RL",
    "    C --> D",
    "  end",
    "```",
  ].join("\n")
  const body = renderMarkdown(horizontal)
  assert.match(
    body,
    /<pre class="mermaid">flowchart TD\n  A --&gt; B\n  subgraph Group\n    direction TD/,
  )
  assert.match(
    body,
    /<pre><code>flowchart LR\n  A --&gt; B\n  subgraph Group\n    direction RL/,
  )

  const graph = renderMarkdown(["```mermaid", "graph lr", "A --> B", "```"].join("\n"))
  assert.match(graph, /<pre class="mermaid">graph TD\nA --&gt; B<\/pre>/)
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

test("mermaid zoom controls scale the diagram and reset to its natural width", async () => {
  const script = mermaidRenderScriptFrom(await buildHtml(diagram))
  const containerWidth = 900

  class FakeElement {
    constructor(dataset = {}, classes = []) {
      this.dataset = dataset
      this.classes = new Set(classes)
      this.attrs = new Map()
      this.style = {
        width: "",
        height: "",
        maxWidth: "",
        removeProperty(name) {
          if (name === "max-width") this.maxWidth = ""
        },
      }
      this.textContent = ""
      this.classList = {
        add: (name) => this.classes.add(name),
        contains: (name) => this.classes.has(name),
      }
    }

    hasAttribute(name) {
      return this.attrs.has(name)
    }

    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null
    }

    setAttribute(name, value) {
      this.attrs.set(name, String(value))
    }

    closest() {
      return null
    }
  }

  const figure = new FakeElement({}, ["mermaid-figure"])
  const mermaid = new FakeElement({}, ["mermaid"])
  const svg = new FakeElement()
  const label = new FakeElement({ mermaidZoom: "reset" })
  svg.style.maxWidth = "400px"
  svg.getBoundingClientRect = () => {
    const explicitWidth = Number.parseFloat(svg.style.width)
    let width = explicitWidth
    if (!Number.isFinite(width)) {
      const maxWidth = Number.parseFloat(svg.style.maxWidth)
      width = Number.isFinite(maxWidth) ? Math.min(containerWidth, maxWidth) : containerWidth
    }
    return { width, height: width / 2 }
  }

  figure.querySelector = (selector) => {
    if (selector === ".mermaid svg") return svg
    if (selector === "[data-mermaid-zoom-level]") return label
    return null
  }
  const makeButton = (action) => {
    const button = new FakeElement({ mermaidZoom: action })
    button.closest = (selector) => {
      if (selector === "[data-mermaid-zoom]") return button
      if (selector === ".mermaid-figure") return figure
      return null
    }
    return button
  }
  const zoomIn = makeButton("in")
  const zoomOut = makeButton("out")
  const zoomReset = makeButton("reset")
  const documentListeners = new Map()
  const fakeDocument = {
    querySelectorAll: (selector) => {
      if (selector === ".mermaid-figure") return [figure]
      if (selector === ".mermaid") return [mermaid]
      return []
    },
    addEventListener: (type, handler) => {
      documentListeners.set(type, handler)
    },
  }
  const fakeWindow = {
    mermaid: {
      initialize() {},
      run: () => Promise.resolve(),
    },
    addEventListener() {},
    requestAnimationFrame: () => 0,
  }

  const run = new Function(
    "window",
    "document",
    "Element",
    "MutationObserver",
    "setTimeout",
    script,
  )
  run(
    fakeWindow,
    fakeDocument,
    FakeElement,
    class {
      observe() {}
    },
    () => 0,
  )
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(svg.style.maxWidth, "none")
  assert.equal(svg.style.width, "400.00px")
  assert.equal(label.textContent, "100%")

  const click = (button) => documentListeners.get("click")({ target: button })
  click(zoomIn)
  assert.equal(svg.style.width, "500.00px")
  assert.equal(svg.style.height, "250.00px")
  assert.equal(label.textContent, "125%")

  click(zoomReset)
  assert.equal(svg.style.width, "400.00px")
  assert.equal(svg.style.height, "200.00px")
  assert.equal(label.textContent, "100%")
  assert.equal(label.getAttribute("aria-label"), "Reset zoom (100%)")

  click(zoomOut)
  click(zoomOut)
  click(zoomOut)
  assert.equal(label.textContent, "50%")
  assert.equal(svg.style.width, "200.00px")

  click(zoomReset)
  assert.equal(svg.style.width, "400.00px")
})
