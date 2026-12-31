// The look of <trebol-graph> inside its shadow root: the face, its canvas, the tooltip and the text a screen reader hears.

export const CSS = `
:host { display: block; position: relative; width: 100%; min-width: 320px; height: 360px; min-height: 160px; box-sizing: border-box;
  border: 1px solid var(--tb-border, #ccc); border-radius: 4px; outline: none; touch-action: none;
  user-select: none; -webkit-user-select: none; overflow: hidden; }
:host(:focus-visible) { outline: 2px solid var(--tb-focus, Highlight); outline-offset: 2px; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.tip { position: absolute; pointer-events: none; max-width: 240px; padding: 4px 8px; border-radius: 4px;
  font: 12px/1.35 inherit; color: var(--tb-text, #222); background: var(--tb-raised, #fff);
  border: 1px solid var(--tb-border, #ccc); box-shadow: 0 2px 6px rgb(0 0 0 / 0.12); white-space: pre-line; }
.tip[hidden] { display: none; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;
