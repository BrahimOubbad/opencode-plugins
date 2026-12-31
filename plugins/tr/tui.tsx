/** @jsxImportSource @opentui/solid */
import { createSignal, onCleanup, Show } from "solid-js"
import { extractAssistantReply, focusBrowserWindow, openInBrowser } from "./lib.js"
import {
  buildSkillHtml,
  parseTrArguments,
  translateSkillDocumentation,
  writeSkillHtmlFile,
} from "./skill.js"
import { translateReplyWithCache } from "./reply.js"
import { startDashboardServer } from "./dashboard.js"
import { translateMarkdownFileWithCache } from "./file.js"
import {
  collectSessionDirectoryCandidates,
  openFolderInAndroidStudio,
  openFolderInVSCode,
} from "./editorOpen.js"

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

function baseDirectories(context) {
  const directories = []
  try {
    const location =
      context.location ??
      (typeof context.data?.location?.default === "function" ? context.data.location.default() : null)
    for (const candidate of [location?.directory, location?.path]) {
      if (typeof candidate === "string" && candidate) directories.push(candidate)
    }
  } catch {
    // Fall back to process.cwd().
  }
  try {
    const current = context.ui.router.current()
    const routeDirectory = current?.params?.directory ?? current?.params?.cwd
    if (typeof routeDirectory === "string" && routeDirectory) directories.push(routeDirectory)
  } catch {
    // Router may not be ready; ignore.
  }
  directories.push(process.cwd())
  return [...new Set(directories)]
}

async function currentSessionDirectories(context) {
  let route = null
  let sessionResponse = null
  try {
    route = context.ui.router.current()
    const isSession = route?.type === "session" || route?.name === "session"
    const sessionID = route?.sessionID ?? route?.params?.sessionID
    if (isSession && sessionID) {
      sessionResponse = await Promise.resolve()
        .then(() => context.client.session.get({ sessionID }))
        .catch(() => null)
    }
  } catch {
    // Fall back to OpenCode location directories.
  }
  return collectSessionDirectoryCandidates({
    sessionResponse,
    route,
    baseDirectories: baseDirectories(context),
  })
}

async function openSessionFolder(context, editor) {
  const directories = await currentSessionDirectories(context)
  const result =
    editor === "vscode"
      ? await openFolderInVSCode({ directories })
      : await openFolderInAndroidStudio({ directories })
  if (result.opened) {
    context.ui.toast.show({
      message:
        (editor === "vscode" ? "Opened in VS Code: " : "Opened in Android Studio: ") +
        result.directory,
      variant: "info",
      duration: 2500,
    })
    return
  }
  context.ui.toast.show({
    title: editor === "vscode" ? "/open-vs failed" : "/open-android failed",
    message: result.error || "Could not open session folder",
    variant: "error",
    duration: 5000,
  })
}

function formatSkillProgress(progress) {
  const base = `/tr @${progress.skillId} ${progress.fileIndex}/${progress.fileCount}`
  if (progress.reused) return `${base} cached`
  if (progress.status === "chunk" && progress.chunkCount > 1) {
    return `${base} ${progress.chunkIndex}/${progress.chunkCount}`
  }
  return base
}

function skillDashboardProgress(progress) {
  const base = `@${progress.skillId} · ${progress.path} (${progress.fileIndex}/${progress.fileCount})`
  if (progress.reused) {
    return { message: `${base} — cached file`, progress: progress.fileIndex / progress.fileCount }
  }
  if (progress.status === "chunk" && progress.chunkCount > 1) {
    const fraction =
      (progress.fileIndex - 1 + (progress.chunkIndex - 1) / progress.chunkCount) / progress.fileCount
    return { message: `${base} — chunk ${progress.chunkIndex}/${progress.chunkCount}`, progress: fraction }
  }
  if (progress.status === "done") {
    return { message: `${base} — done`, progress: progress.fileIndex / progress.fileCount }
  }
  if (progress.status === "translating") {
    return { message: `${base} — translating`, progress: (progress.fileIndex - 1) / progress.fileCount }
  }
  return { message: base, progress: (progress.fileIndex - 1) / progress.fileCount }
}

export default {
  id: "tm.tui",
  setup(context) {
    const [active, setActive] = createSignal(0)
    const [status, setStatus] = createSignal("/tr")
    let dashboardPromise

    function getDashboard() {
      if (!dashboardPromise) {
        dashboardPromise = startDashboardServer().catch((error) => {
          dashboardPromise = undefined
          throw error
        })
      }
      return dashboardPromise
    }

    function showDashboard(dashboard) {
      const focusEnabled = dashboard.settings.focusBrowserOnRun !== false
      if (dashboard.clientCount === 0) {
        openInBrowser(dashboard.url)
        if (focusEnabled) setTimeout(() => focusBrowserWindow(), 700)
        return
      }
      if (!focusEnabled) return
      dashboard.focusClients(700).catch(() => {})
      focusBrowserWindow()
    }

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
          title: "Translate last reply, text, file, or skill to Arabic",
          description:
            "Translate the last assistant reply, inline text, a Markdown file (/tr file.md), or a skill (/tr @skill-name) to Arabic and open it in the browser",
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

            const baseDirs = baseDirectories(context)
            const projectDirectory = baseDirs[0] ?? null
            setActive((count) => count + 1)
            const initialFileLabel =
              command.mode === "file"
                ? command.filePath.split(/[\\/]/).pop() || command.filePath
                : ""
            const replyIndex = command.mode === "reply" ? command.replyIndex || 1 : 1
            const replyLabel = command.mode === "reply" && replyIndex > 1 ? `/tr ${replyIndex}` : "/tr"
            setStatus(
              command.mode === "skill"
                ? `/tr @${command.skillId}`
                : command.mode === "file"
                  ? `/tr ${initialFileLabel}`
                  : command.mode === "text"
                    ? "/tr text"
                    : replyLabel,
            )
            let dashboard = null
            try {
              if (command.mode === "file") {
                const label = initialFileLabel
                dashboard = await getDashboard()
                const previewEnabled = dashboard.settings.previewBeforeTranslate !== false
                showDashboard(dashboard)
                let jobStarted = false
                const startJob = (source, sourcePath) => {
                  if (jobStarted) return
                  jobStarted = true
                  dashboard.begin({
                    kind: "file",
                    id: null,
                    title: `/tr ${label}`,
                    message: "Translating file…",
                    original:
                      typeof source === "string" && source
                        ? { markdown: source, projectDirectory, sourcePath }
                        : undefined,
                  })
                }

                const result = await translateMarkdownFileWithCache({
                  filePath: command.filePath,
                  baseDirs,
                  client: context.client,
                  force: command.force,
                  projectDirectory,
                  confirmPreview: previewEnabled
                    ? async (preview) => {
                        setStatus(`/tr ${preview.fileName} preview`)
                        const confirmed = await dashboard.requestPreview({
                          kind: "file",
                          id: null,
                          title: `/tr ${preview.fileName}`,
                          subtitle: `${preview.filePath} · ${preview.lines} lines · ${preview.chars} chars`,
                          source: preview.source,
                          projectDirectory,
                          sourcePath: preview.filePath,
                        })
                        setStatus(`/tr ${preview.fileName}`)
                        return confirmed
                      }
                    : undefined,
                  onProgress: (progress) => {
                    if (progress.phase === "cached") {
                      setStatus("/tr cached")
                    } else {
                      startJob(progress.source, progress.sourcePath)
                      setStatus(`/tr ${label}`)
                      dashboard.update({ message: "Translating file…", progress: null })
                    }
                  },
                })
                if (result.cancelled) {
                  context.ui.toast.show({ message: "Translation cancelled", variant: "info", duration: 2000 })
                  return
                }
                dashboard.finish({
                  kind: "file",
                  id: result.sourceHash,
                  translated: !result.cached,
                  title: `/tr ${label}`,
                })
                if (result.cached && !command.force) {
                  context.ui.toast.show({
                    title: "/tr cached",
                    message: "Opened archived translation for this file",
                    variant: "info",
                    duration: 3000,
                  })
                }
                return
              }

              if (command.mode === "skill") {
                const { skillId } = command
                dashboard = await getDashboard()
                const previewEnabled = dashboard.settings.previewBeforeTranslate !== false
                showDashboard(dashboard)
                let jobStarted = false
                let originalFiles = null
                const jobOriginal = () =>
                  originalFiles
                    ? { skillId, files: originalFiles, projectDirectory }
                    : undefined
                const startJob = () => {
                  if (jobStarted) return
                  jobStarted = true
                  dashboard.begin({
                    kind: "skill",
                    id: skillId,
                    title: `/tr @${skillId}`,
                    message: "Starting skill translation…",
                    original: jobOriginal(),
                  })
                }

                const result = await translateSkillDocumentation({
                  skillId,
                  client: context.client,
                  force: command.force,
                  projectDirectory,
                  confirmPreview: previewEnabled
                    ? async (preview) => {
                        setStatus(`/tr @${skillId} preview`)
                        const confirmed = await dashboard.requestPreview({
                          kind: "skill",
                          id: skillId,
                          title: `/tr @${skillId}`,
                          subtitle: `${preview.pendingCount} files to translate · ${preview.reusedCount} cached files`,
                          projectDirectory,
                          sourceDirectory: preview.skillDir,
                          files: preview.files.map((file) => ({
                            path: file.path,
                            text: file.text,
                            meta: `${file.lines} lines · ${file.chars} chars`,
                          })),
                        })
                        setStatus(`/tr @${skillId}`)
                        return confirmed
                      }
                    : undefined,
                  onOriginal: (original) => {
                    originalFiles = original.files
                  },
                  onProgress: (progress) => {
                    if (!progress.reused) startJob()
                    setStatus(formatSkillProgress(progress))
                    if (jobStarted) dashboard.update(skillDashboardProgress(progress))
                  },
                })
                if (result.cancelled) {
                  context.ui.toast.show({ message: "Translation cancelled", variant: "info", duration: 2000 })
                  return
                }
                setStatus(`/tr @${skillId} rendering`)
                if (jobStarted) dashboard.update({ message: "Rendering skill page…", progress: 1 })
                else
                  dashboard.begin({
                    kind: "skill",
                    id: skillId,
                    title: `/tr @${skillId}`,
                    message: "Rendering skill page…",
                    progress: 1,
                    original: jobOriginal(),
                  })
                const html = await buildSkillHtml({
                  skillId,
                  files: result.pages,
                  projectDirectory,
                  editorLinkTemplate: dashboard.settings.editorLinkTemplate,
                  sourceDirectory: result.skillDir,
                  readerTheme: dashboard.settings.readerTheme,
                })
                await writeSkillHtmlFile(html, { skillId })
                dashboard.finish({
                  kind: "skill",
                  id: skillId,
                  translated: result.translatedCount > 0,
                  title: `/tr @${skillId}`,
                })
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

              const inlineText = command.mode === "text"
              let markdown: string
              let session = null
              if (inlineText) {
                markdown = command.text
              } else {
                const current = context.ui.router.current()
                const isSession = current?.type === "session" || current?.name === "session"
                const sessionID = current?.sessionID ?? current?.params?.sessionID
                if (!isSession || !sessionID) {
                  context.ui.toast.show({ message: "Open a session first", variant: "warning" })
                  return
                }

                const [contextResponse, sessionResponse] = await Promise.all([
                  context.client.session.context({ sessionID }),
                  Promise.resolve()
                    .then(() => context.client.session.get({ sessionID }))
                    .catch(() => null),
                ])
                const messages = Array.isArray(contextResponse) ? contextResponse : contextResponse?.data ?? []
                const reply = extractAssistantReply(messages, replyIndex)
                if (reply.count === 0) {
                  throw new Error("No assistant reply with text found in this session")
                }
                if (!reply.text) {
                  throw new Error(
                    `Reply ${replyIndex} not found — this session has ${reply.count} assistant ${reply.count === 1 ? "reply" : "replies"} with text`,
                  )
                }
                markdown = reply.text
                const sessionInfo = sessionResponse?.data ?? sessionResponse
                session = {
                  id: sessionID,
                  title: typeof sessionInfo?.title === "string" ? sessionInfo.title : "",
                }
              }

              const jobKind = inlineText ? "clipboard" : "reply"
              const jobTitle = inlineText ? "/tr text" : replyLabel
              const jobMessage = inlineText
                ? "Translating text…"
                : replyIndex > 1
                  ? `Translating reply ${replyIndex}…`
                  : "Translating last reply…"
              dashboard = await getDashboard()
              const previewEnabled = dashboard.settings.previewBeforeTranslate !== false
              showDashboard(dashboard)
              let jobStarted = false
              const startJob = (source) => {
                if (jobStarted) return
                jobStarted = true
                dashboard.begin({
                  kind: jobKind,
                  id: null,
                  title: jobTitle,
                  message: jobMessage,
                  original:
                    typeof source === "string" && source
                      ? { markdown: source, projectDirectory }
                      : undefined,
                })
              }

              const result = await translateReplyWithCache({
                markdown,
                client: context.client,
                force: command.force,
                type: inlineText ? "clipboard" : "reply",
                session,
                projectDirectory,
                editorLinkTemplate: dashboard.settings.editorLinkTemplate,
                readerTheme: dashboard.settings.readerTheme,
                confirmPreview: previewEnabled
                  ? async (preview) => {
                      setStatus(`${replyLabel} preview`)
                      const confirmed = await dashboard.requestPreview({
                        kind: "reply",
                        id: null,
                        title: jobTitle,
                        subtitle: `${preview.lines} lines · ${preview.chars} chars`,
                        source: preview.source,
                        projectDirectory,
                      })
                      setStatus(replyLabel)
                      return confirmed
                    }
                  : undefined,
                onProgress: (progress) => {
                  if (progress.phase === "cached") {
                    setStatus(`${replyLabel} cached`)
                  } else {
                    startJob(progress.source)
                    setStatus(replyLabel)
                    dashboard.update({ message: jobMessage, progress: null })
                  }
                },
              })
              if (result.cancelled) {
                context.ui.toast.show({ message: "Translation cancelled", variant: "info", duration: 2000 })
                return
              }
              dashboard.finish({
                kind: jobKind,
                id: result.sourceHash,
                translated: !result.cached,
                title: jobTitle,
              })
              if (result.cached && !command.force) {
                context.ui.toast.show({
                  title: "/tr cached",
                  message: inlineText
                    ? "Opened archived translation for this text"
                    : replyIndex > 1
                      ? `Opened archived translation for reply ${replyIndex}`
                      : "Opened archived translation for the last reply",
                  variant: "info",
                  duration: 3000,
                })
              }
            } catch (error) {
              if (dashboard) dashboard.fail()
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
        {
          id: "tm.open-vs",
          title: "Open session folder in VS Code",
          description: "Open the current session's project folder in Visual Studio Code",
          group: "Session",
          palette: true,
          slash: { name: "open-vs" },
          run: async () => {
            await openSessionFolder(context, "vscode")
          },
        },
        {
          id: "tm.open-android",
          title: "Open session folder in Android Studio",
          description: "Open the current session's project folder in Android Studio",
          group: "Session",
          palette: true,
          slash: { name: "open-android" },
          run: async () => {
            await openSessionFolder(context, "android")
          },
        },
      ],
    }))

    return () => {
      if (!dashboardPromise) return
      dashboardPromise.then((dashboard) => dashboard.close()).catch(() => {})
    }
  },
}
