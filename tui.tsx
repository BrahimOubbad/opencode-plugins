/** @jsxImportSource @opentui/solid */
import { createSignal, onCleanup, Show } from "solid-js"
import {
  buildHtml,
  extractLastAssistantMarkdown,
  openInBrowser,
  translateToArabic,
  writeHtmlFile,
} from "./lib.js"

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

export default {
  id: "tm.tui",
  setup(context) {
    const [active, setActive] = createSignal(0)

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
          <text fg={color()}>/tr</text>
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
          title: "Translate last reply to Arabic",
          description: "Translate the last assistant reply to Arabic and open it in the browser",
          group: "Session",
          palette: true,
          slash: { name: "tr", aliases: ["tm", "ar"] },
          run: async () => {
            const current = context.ui.router.current()
            const isSession = current?.type === "session" || current?.name === "session"
            const sessionID = current?.sessionID ?? current?.params?.sessionID
            if (!isSession || !sessionID) {
              context.ui.toast.show({ message: "Open a session first", variant: "warning" })
              return
            }

            setActive((count) => count + 1)
            try {
              const contextResponse = await context.client.session.context({ sessionID })
              const messages = Array.isArray(contextResponse) ? contextResponse : contextResponse?.data ?? []
              const markdown = extractLastAssistantMarkdown(messages)
              if (!markdown) throw new Error("No assistant reply with text found in this session")

              const translated = await translateToArabic(context.client, markdown)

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
              setActive((count) => Math.max(0, count - 1))
            }
          },
        },
      ],
    }))
  },
}
