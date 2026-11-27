// What the native screen sends the slate canvas (a DOM component) after it has started: toolbar
// commands and newer copies of the slate. Expo DOM components take new props through the web view's
// injectJavaScript, which on Android (Expo SDK 58, new architecture) is refused ("Unable to find the
// DomWebView view with tag …"), so nothing sent after the first draw arrived: Present did nothing
// and live updates never drew. The canvas instead reads this mailbox through the Expo modules bridge
// (window.ExpoDomWebView.eval runs an expression in the app's JavaScript and returns its value),
// which works on both platforms. Props still carry the same messages; the canvas acts on each once.
//
// Pure: no React Native imports. The screen installs one mailbox on globalThis (MAILBOX_GLOBAL).

// 'where': the canvas answers (onWhere) with the middle of what is on screen, in canvas units:
// where a new photo goes.
export type MailCommand = { n: number; op: 'fit' | 'present' | 'next' | 'prev' | 'stop' | 'where' }
/** What the canvas hasn't seen yet: commands after its last n, and the slate if newer than its docN. */
export type Mail = { commands: MailCommand[]; document: { n: number; json: string } | null }

export type CanvasPoint = { x: number; y: number }

/** The middle of the canvas's viewbox, in canvas units: the answer to 'where'. */
export function middleOf(vb: { x: number; y: number; width: number; height: number } | null | undefined): CanvasPoint | null {
  if (!vb || ![vb.x, vb.y, vb.width, vb.height].every((v) => typeof v === 'number' && Number.isFinite(v))) return null
  return { x: vb.x + vb.width / 2, y: vb.y + vb.height / 2 }
}

export const MAILBOX_GLOBAL = '__slateboxCanvasMailbox'
const KEEP = 20

type Box = { commands: MailCommand[]; document: { n: number; json: string } | null }

export function createMailbox() {
  const boxes = new Map<string, Box>()
  const box = (key: string) => {
    let b = boxes.get(key)
    if (!b) boxes.set(key, (b = { commands: [], document: null }))
    return b
  }
  return {
    command(key: string, command: MailCommand) {
      const b = box(key)
      b.commands.push(command)
      if (b.commands.length > KEEP) b.commands.splice(0, b.commands.length - KEEP)
    },
    document(key: string, json: string) {
      const b = box(key)
      if (b.document?.json === json) return
      b.document = { n: (b.document?.n ?? 0) + 1, json }
    },
    /** Called from the canvas: a JSON string of what is new since (commandN, documentN), or null. */
    take(key: string, commandN: number, documentN: number): string | null {
      const b = boxes.get(key)
      if (!b) return null
      const commands = b.commands.filter((c) => c.n > commandN)
      const document = b.document && b.document.n > documentN ? b.document : null
      if (!commands.length && !document) return null
      const mail: Mail = { commands, document }
      return JSON.stringify(mail)
    },
    clear(key: string) {
      boxes.delete(key)
    },
  }
}

export type Mailbox = ReturnType<typeof createMailbox>

/** The expression the canvas evaluates in the app's JavaScript to read its mail. */
export function takeExpression(key: string, commandN: number, documentN: number): string {
  const n = (v: number) => (Number.isFinite(v) ? Math.floor(v) : 0)
  return `(globalThis.${MAILBOX_GLOBAL} ? globalThis.${MAILBOX_GLOBAL}.take(${JSON.stringify(key)}, ${n(commandN)}, ${n(documentN)}) : null)`
}
