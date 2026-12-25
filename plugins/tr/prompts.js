import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { atomicWrite } from "./skill.js"

const PROMPTS_VERSION = 1

export function defaultPromptsRoot() {
  return resolve(
    process.env.OPENCODE_TR_PROMPTS_ROOT ||
      join(homedir(), ".local", "share", "opencode", "tr-prompts"),
  )
}

export function derivePromptTitle(body) {
  const lines = String(body ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
  const first = lines.find((line) => line) ?? ""
  const cleaned = first
    .replace(/^[\s#>*_`-]+/, "")
    .replace(/[\s#*_`-]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
  return (cleaned || "مطالبة").slice(0, 80)
}

export function normalizePromptInput(input) {
  const body = String(input?.body ?? "").trim()
  if (!body) throw new Error("Prompt body is required")
  const rawTitle = typeof input?.title === "string" ? input.title.trim() : ""
  return {
    title: rawTitle || derivePromptTitle(body),
    body,
  }
}

function normalizeStoredPrompt(value) {
  if (!value || typeof value !== "object") return null
  const id = typeof value.id === "string" ? value.id.trim() : ""
  const body = typeof value.body === "string" ? value.body.trim() : ""
  if (!id || !body) return null
  const title =
    typeof value.title === "string" && value.title.trim()
      ? value.title.trim()
      : derivePromptTitle(body)
  const now = new Date().toISOString()
  return {
    id,
    title,
    body,
    createdAt: typeof value.createdAt === "string" ? value.createdAt : now,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : now,
  }
}

function sortPrompts(prompts) {
  return [...prompts].sort((left, right) => {
    const time = Date.parse(right.updatedAt || "") - Date.parse(left.updatedAt || "")
    return time || left.title.localeCompare(right.title)
  })
}

async function readPrompts(root) {
  try {
    const parsed = JSON.parse(await readFile(join(root, "prompts.json"), "utf8"))
    const entries = Array.isArray(parsed?.prompts) ? parsed.prompts : []
    const seen = new Set()
    const prompts = []
    for (const entry of entries) {
      const normalized = normalizeStoredPrompt(entry)
      if (!normalized || seen.has(normalized.id)) continue
      seen.add(normalized.id)
      prompts.push(normalized)
    }
    return sortPrompts(prompts)
  } catch {
    return []
  }
}

async function writePrompts(root, prompts) {
  const sorted = sortPrompts(prompts)
  await atomicWrite(
    join(root, "prompts.json"),
    `${JSON.stringify({ version: PROMPTS_VERSION, prompts: sorted }, null, 2)}\n`,
  )
  return sorted
}

export async function listPrompts(options = {}) {
  const root = resolve(options.root ?? options.promptsRoot ?? defaultPromptsRoot())
  return readPrompts(root)
}

export async function createPrompt(input, options = {}) {
  const root = resolve(options.root ?? options.promptsRoot ?? defaultPromptsRoot())
  const normalized = normalizePromptInput(input)
  const now = new Date().toISOString()
  const prompt = {
    id: randomUUID(),
    title: normalized.title,
    body: normalized.body,
    createdAt: now,
    updatedAt: now,
  }
  const prompts = await writePrompts(root, [prompt, ...(await readPrompts(root))])
  return { prompt, prompts }
}

export async function updatePrompt(id, input, options = {}) {
  const root = resolve(options.root ?? options.promptsRoot ?? defaultPromptsRoot())
  const promptId = String(id ?? "").trim()
  if (!promptId) throw new Error("Prompt not found")
  const normalized = normalizePromptInput(input)
  const existing = await readPrompts(root)
  const previous = existing.find((prompt) => prompt.id === promptId)
  if (!previous) throw new Error("Prompt not found")
  const prompt = {
    ...previous,
    title: normalized.title,
    body: normalized.body,
    updatedAt: new Date().toISOString(),
  }
  const prompts = await writePrompts(
    root,
    existing.map((entry) => (entry.id === promptId ? prompt : entry)),
  )
  return { prompt, prompts }
}

export async function deletePrompt(id, options = {}) {
  const root = resolve(options.root ?? options.promptsRoot ?? defaultPromptsRoot())
  const promptId = String(id ?? "").trim()
  const existing = await readPrompts(root)
  if (!existing.some((prompt) => prompt.id === promptId)) throw new Error("Prompt not found")
  const prompts = await writePrompts(
    root,
    existing.filter((prompt) => prompt.id !== promptId),
  )
  return { prompts }
}
