import assert from "node:assert/strict"
import test from "node:test"
import { buildHtml } from "../lib.js"
import {
  DEFAULT_READER_THEME,
  READER_THEMES,
  normalizeReaderTheme,
  readerThemeCss,
} from "../readerThemes.js"
import { buildSkillHtml } from "../skill.js"

test("defaults to Obsidian Dark and normalizes reader theme names", () => {
  assert.equal(DEFAULT_READER_THEME, "obsidian-dark")
  assert.equal(READER_THEMES.length, 10)
  assert.equal(READER_THEMES[0].id, "obsidian-dark")
  assert.equal(normalizeReaderTheme(undefined), "obsidian-dark")
  assert.equal(normalizeReaderTheme(""), "obsidian-dark")
  assert.equal(normalizeReaderTheme("not-a-theme"), "obsidian-dark")
  assert.equal(normalizeReaderTheme("warm-ember"), "warm-ember")

  const defaultCss = readerThemeCss("obsidian-dark")
  assert.match(defaultCss, /--bg: #202020;/)
  assert.match(defaultCss, /--text: #dcddde;/)
  assert.match(defaultCss, /--accent: #9a8cff;/)
  assert.match(readerThemeCss("warm-ember"), /--font-body: "Iowan Old Style"/)
})

test("buildHtml and buildSkillHtml inject the selected reader theme CSS", async () => {
  const defaultHtml = await buildHtml("# Hello")
  assert.match(defaultHtml, /--bg: #202020;/)
  assert.match(defaultHtml, /--content-width: 780px;/)
  assert.match(defaultHtml, /pre, blockquote, table \{ border-radius: 8px; \}/)

  const warmHtml = await buildHtml("# Hello", { readerTheme: "warm-ember" })
  assert.match(warmHtml, /--bg: #16120e;/)
  assert.match(warmHtml, /--content-width: 800px;/)
  assert.match(warmHtml, /--font-body: "Iowan Old Style"/)

  const invalidHtml = await buildHtml("# Hello", { readerTheme: "unknown-theme" })
  assert.match(invalidHtml, /--bg: #202020;/)
  assert.match(invalidHtml, /pre, blockquote, table \{ border-radius: 8px; \}/)

  const skillHtml = await buildSkillHtml({
    skillId: "demo-skill",
    files: [{ path: "SKILL.md", markdown: "# Skill" }],
    readerTheme: "medium-dark",
  })
  assert.match(skillHtml, /--bg: #171717;/)
  assert.match(skillHtml, /--h1-border: 0;/)
  assert.match(skillHtml, /--content-width: 740px;/)
})
