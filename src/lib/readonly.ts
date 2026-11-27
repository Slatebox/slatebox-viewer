// The slate as the viewer draws it: the same document, with every note locked so nothing can be
// dragged, resized, opened or edited. The canvas itself still pans and zooms.

const LOCKED = { allowResize: false, allowContext: false, allowMenu: false, allowDrag: false, isLocked: true } as const

export function readOnlyDocument(doc: any): any {
  if (!doc || typeof doc !== 'object') throw new Error('No slate to show.')
  const copy = JSON.parse(JSON.stringify(doc))
  copy.nodes = Array.isArray(copy.nodes) ? copy.nodes.map((n: any) => ({ ...n, options: { ...(n?.options ?? {}), ...LOCKED } })) : []
  copy.options = { ...(copy.options ?? {}), allowDrag: true }
  return copy
}

/** The engine options for a read-only canvas: no editing chrome, no collaboration writes. */
export function viewerSlateOptions(doc: any, container: unknown) {
  return {
    container,
    containerStyle: { backgroundColor: doc?.options?.containerStyle?.backgroundColor ?? '#ffffff' },
    defaultLineColor: doc?.options?.defaultLineColor,
    viewPort: { allowDrag: true, useInertiaScrolling: true },
    showbirdsEye: false,
    showMultiSelect: false,
    showUndoRedo: false,
    showZoom: false,
    showLocks: false,
    showAddNodes: false,
    allowCollaboration: false,
    mediaPlayback: false,
    // The engine asks its host whether the viewer may edit (Slate.isReadOnly): never, here.
    events: { isReadOnly: () => true, isCommentOnly: () => false, canRemoveComments: () => false },
  }
}
