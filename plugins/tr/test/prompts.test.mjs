import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  createPrompt,
  deletePrompt,
  derivePromptTitle,
  listPrompts,
  updatePrompt,
} from "../prompts.js"

async function createTempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), "opencode-tr-prompts-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test("derives a title from the first non-empty prompt line", () => {
  assert.equal(derivePromptTitle("\n\n# Review this PR\n\nDetails"), "Review this PR")
  assert.equal(derivePromptTitle("  - Fix the failing test  \nmore"), "Fix the failing test")
  assert.equal(derivePromptTitle("###\n\n"), "مطالبة")
})

test("creates, lists, updates, persists, and deletes saved prompts", async (t) => {
  const root = await createTempDir(t)
  assert.deepEqual(await listPrompts({ root }), [])

  const first = await createPrompt(
    { title: "", body: "# First prompt\n\nUse **Markdown**." },
    { root },
  )
  assert.equal(first.prompt.title, "First prompt")
  assert.equal(first.prompt.body, "# First prompt\n\nUse **Markdown**.")
  assert.equal(typeof first.prompt.id, "string")
  assert.equal(first.prompt.createdAt, first.prompt.updatedAt)
  assert.equal(first.prompts.length, 1)

  const second = await createPrompt(
    { title: "Second", body: "Second body" },
    { root },
  )
  assert.equal(second.prompts.length, 2)

  const stored = JSON.parse(await readFile(join(root, "prompts.json"), "utf8"))
  assert.equal(stored.version, 1)
  assert.equal(stored.prompts.length, 2)

  const updated = await updatePrompt(
    first.prompt.id,
    { title: "Updated title", body: "Updated body" },
    { root },
  )
  assert.equal(updated.prompt.id, first.prompt.id)
  assert.equal(updated.prompt.title, "Updated title")
  assert.equal(updated.prompt.body, "Updated body")
  assert.equal(updated.prompt.createdAt, first.prompt.createdAt)
  assert.ok(Date.parse(updated.prompt.updatedAt) >= Date.parse(first.prompt.updatedAt))

  const listed = await listPrompts({ root })
  assert.equal(listed.length, 2)
  assert.equal(listed.find((prompt) => prompt.id === first.prompt.id).title, "Updated title")

  const removed = await deletePrompt(second.prompt.id, { root })
  assert.equal(removed.prompts.length, 1)
  assert.equal((await listPrompts({ root })).length, 1)

  await assert.rejects(
    () => createPrompt({ title: "Empty", body: "   " }, { root }),
    /Prompt body is required/,
  )
  await assert.rejects(
    () => updatePrompt("missing-id", { body: "Body" }, { root }),
    /Prompt not found/,
  )
  await assert.rejects(() => deletePrompt("missing-id", { root }), /Prompt not found/)
})
