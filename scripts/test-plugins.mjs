import { spawnSync } from "node:child_process"
import { readdir, readFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const pluginsDirectory = join(root, "plugins")
const entries = await readdir(pluginsDirectory, { withFileTypes: true })
const plugins = []

for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
  if (!entry.isDirectory()) continue
  const directory = join(pluginsDirectory, entry.name)
  let manifest
  try {
    manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8"))
  } catch {
    continue
  }
  if (!manifest.scripts?.test) {
    console.log(`- ${manifest.name ?? entry.name}: no test script, skipping`)
    continue
  }
  plugins.push({ directory, name: manifest.name ?? entry.name })
}

if (plugins.length === 0) {
  console.error("No plugin test suites found under plugins/")
  process.exit(1)
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm"
for (const plugin of plugins) {
  console.log(`\n> Testing ${plugin.name}`)
  const result = spawnSync(npm, ["test"], { cwd: plugin.directory, stdio: "inherit" })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

console.log(`\nAll ${plugins.length} plugin test suite(s) passed.`)
