// Text put into a face on every refresh. Writing textContent replaces the text node even when the text is the
// same, and a node replaced between a press and its release costs the click in WebKit (a field's blur refreshes
// the form while the mouse is down on its submit). The text is only written when it changed.

/** Puts `text` into `node`, leaving it untouched when it already holds just that text. */
export function setText(node: Node, text: string): void {
  const only = node.firstChild;
  const same = only === null ? text === '' : only === node.lastChild && only.nodeType === Node.TEXT_NODE && (only as Text).data === text;
  if (!same) node.textContent = text;
}
