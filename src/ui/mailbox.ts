// The one canvas mailbox (src/lib/mailbox.ts), where the slate canvas's web view can read it.
import { createMailbox, MAILBOX_GLOBAL, type Mailbox } from '@/lib/mailbox'

const g = globalThis as any
export const canvasMailbox: Mailbox = g[MAILBOX_GLOBAL] ?? (g[MAILBOX_GLOBAL] = createMailbox())
