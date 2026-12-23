/** @jsxImportSource @opentui/solid */
import { createSignal, onCleanup, Show } from "solid-js"
import {
  buildHtml,
  extractLastAssistantMarkdown,
  openInBrowser,
  translateToArabic,
  writeHtmlFile,
} from "./lib.js"
import {
  buildSkillHtml,
  parseTrArguments,
  translateProtectedMarkdown,
  translateSkillDocumentation,
  writeSkillHtmlFile,
} from "./skill.js"

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

function formatSkillProgress(progress) {
  const base = `/tr @${progress.skillId} ${progress.fileIndex}/${progress.fileCount}`
  if (progress.reused) return `${base} cached`
  if (progress.status === "chunk" && progress.chunkCount > 1) {
    return `${base} ${progress.chunkIndex}/${progress.chunkCount}`
  }
  return base
}

export default {
  id: "tm.tui",
  setup(context) {
    const [active, setActive] = createSignal(0)
    const [status, setStatus] = createSignal("/tr")

    function TmLoading() {
      const [frame, setFrame] = createSignal(0)
      const timer = setInterval(() => {
        setFrame((index) => (index + 1) % SPINNER_FRAMES.length)
      }, 80)
      onCleanup(() => clearInterval(timer))

      const color = () => {
        const theme = context.theme
        return theme.hue?.interactive?.[200] ?? theme.primary ?? theme.accent ?? theme.text?.base ?? "#6cb6ff"
      }

      return (
        <box flexDirection="row" gap={1} flexShrink={0}>
          <text fg={color()}>{SPINNER_FRAMES[frame()]}</text>
          <text fg={color()}>{status()}</text>
        </box>
      )
    }

    context.ui.slot({
      append: "prompt.footer.status",
      render: () => (
        <Show when={active() > 0}>
          <TmLoading />
        </Show>
      ),
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "tr.translate",
          title: "Translate last reply or skill to Arabic",
          description:
            "Translate the last assistant reply, or a skill with /tr @skill-name, to Arabic and open it in the browser",
          group: "Session",
          palette: true,
          slash: { name: "tr", aliases: ["tm", "ar"], arguments: true },
          run: async (input) => {
            let command
            try {
              command = parseTrArguments(input)
            } catch (error) {
              context.ui.toast.show({
                title: "/tr failed",
                message: error instanceof Error ? error.message : String(error),
                variant: "error",
                duration: 5000,
              })
              return
            }

            setActive((count) => count + 1)
            setStatus(command.mode === "skill" ? `/tr @${command.skillId}` : "/tr")
            try {
              if (command.mode === "skill") {
                const { skillId } = command
                const result = await translateSkillDocumentation({
                  skillId,
                  client: context.client,
                  force: command.force,
                  onProgress: (progress) => setStatus(formatSkillProgress(progress)),
                })
                setStatus(`/tr @${skillId} rendering`)
                const html = await buildSkillHtml({ skillId, files: result.pages })
                const file = await writeSkillHtmlFile(html, { skillId })
                openInBrowser(file)
                if (!command.force && result.reusedCount > 0) {
                  context.ui.toast.show({
                    title: "/tr archived",
                    message:
                      result.translatedCount === 0
                        ? `Opened archived translation (${result.reusedCount}/${result.totalFiles} files)`
                        : `Reused ${result.reusedCount} archived files, translated ${result.translatedCount}`,
                    variant: "info",
                    duration: 3500,
                  })
                }
                return
              }

              const current = context.ui.router.current()
              const isSession = current?.type === "session" || current?.name === "session"
              const sessionID = current?.sessionID ?? current?.params?.sessionID
              if (!isSession || !sessionID) {
                context.ui.toast.show({ message: "Open a session first", variant: "warning" })
                return
              }

              const contextResponse = await context.client.session.context({ sessionID })
              const messages = Array.isArray(contextResponse) ? contextResponse : contextResponse?.data ?? []
              const markdown = extractLastAssistantMarkdown(messages)
              if (!markdown) throw new Error("No assistant reply with text found in this session")

              const translated = await translateProtectedMarkdown(markdown, (chunk) =>
                translateToArabic(context.client, chunk),
              )

              const html = await buildHtml(translated)
              const file = await writeHtmlFile(html)
              openInBrowser(file)
            } catch (error) {
              context.ui.toast.show({
                title: "/tr failed",
                message: error instanceof Error ? error.message : String(error),
                variant: "error",
                duration: 5000,
              })
            } finally {
              setStatus("/tr")
              setActive((count) => Math.max(0, count - 1))
            }
          },
        },
      ],
    }))
  },
}
