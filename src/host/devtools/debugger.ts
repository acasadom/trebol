// --- debugger ------------------------------------------------------------------------
//
// The step debugger of the page: breakpoints in the program's files, a pause (at one, at a step, or at an error
// nobody catches) that stops the whole program, and what the paused task holds: its calls, their words, any
// expression in a frame. The pause itself is the core's probe; this is its front end in the panel.

import {
  newProbe, setBreakpoints, frames, words, parts, evaluateIn, callDepth, mold, form, errorField, LIBRARY_FILES,
  type Probe, type PauseWhy, type DebugFrame, type Variable, type Cell, type ObjectCell, type StepMode,
} from '../../core/index.ts';
import { resumeDebug, type HostTask } from '../scheduler.ts';
import { devLog } from '../devlog.ts';
import { side, state, el, button, read, write } from './state.ts';
import { moldShort } from './read.ts';

const BREAKS_KEY = 'trebol-dev-breaks';
const SHOWN = 200;

interface Stop { ht: HostTask; why: PauseWhy; frames: DebugFrame[]; picked: number }

const sources = new Map<string, string>();
let probe: Probe;
let stop: Stop | null = null;
let shown: string | null = null;
let onStop: () => void = () => {};

let toolbar: HTMLElement;
let status: HTMLElement;
let fileSelect: HTMLSelectElement;
let codeList: HTMLElement;
let stackList: HTMLElement;
let wordsList: HTMLElement;
let evalOut: HTMLElement;
let evalIn: HTMLInputElement;
const stepButtons: HTMLButtonElement[] = [];

/** The breakpoints persist while the page lives (live reload keeps them). */
function saveBreaks(): void {
  const o: Record<string, number[]> = {};
  for (const [f, lines] of probe.breaks) o[f] = [...lines].sort((a, b) => a - b);
  write(() => sessionStorage, BREAKS_KEY, o);
}

/** Installs the probe on the scheduler, so every task started from now on can pause; `stopped` runs at each pause. */
export function startDebugger(stopped: () => void): void {
  onStop = stopped;
  probe = newProbe();
  probe.onError = true;
  const saved = read<Record<string, number[]>>(() => sessionStorage, BREAKS_KEY, {});
  for (const [f, lines] of Object.entries(saved)) setBreakpoints(probe, f, lines);
  const sch = side.host.sch;
  sch.probe = probe;
  sch.onPause = (ht, why) => {
    const list = frames(ht.task);
    stop = { ht, why, frames: list, picked: 0 };
    if (why === 'error' && ht.task.thrown !== null) {
      console.error(`Trebol: stopped at an error: ${form(errorField(ht.task.thrown.v as ObjectCell, 'message'))}`);
    }
    if (list.length > 0) shown = list[0]!.file;
    onStop();
    draw();
  };
  devLog.source = (file, text) => {
    if (LIBRARY_FILES.has(file) || sources.get(file) === text) return;
    sources.set(file, text);
    if (shown === null) shown = file;
    if (fileSelect !== undefined) drawFiles();
  };
}

export function buildDebugger(pane: HTMLElement): void {
  toolbar = el('div', 'tb-dev-bar tb-dev-steps');
  const go = (label: string, title: string, mode: StepMode): HTMLButtonElement => {
    const b = button('tb-dev-button', label, () => resume(mode));
    b.title = title;
    stepButtons.push(b);
    return b;
  };
  const pause = button('tb-dev-button', 'Pause', () => {
    // the next statement of any task stops
    probe.mode = 'into';
    status.textContent = 'Will pause at the next statement.';
  });
  pause.title = 'Stop at the next statement that runs';
  const errors = el('label', 'tb-dev-check');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = probe.onError;
  box.addEventListener('change', () => {
    probe.onError = box.checked;
  });
  errors.append(box, ' Pause on errors');
  status = el('span', 'tb-dev-status');
  toolbar.append(
    go('Continue', 'Run to the next breakpoint', 'run'),
    go('Over', 'Run this statement, calls and all', 'over'),
    go('Into', 'Go into the call', 'into'),
    go('Out', 'Run to the end of this call', 'out'),
    pause, errors, status,
  );
  fileSelect = el('select', 'tb-dev-files');
  fileSelect.setAttribute('aria-label', 'File');
  fileSelect.addEventListener('change', () => {
    shown = fileSelect.value;
    drawCode();
  });
  codeList = el('ol', 'tb-dev-code');
  codeList.setAttribute('aria-label', 'Source (click a line number for a breakpoint)');
  const source = el('div', 'tb-dev-source');
  source.append(fileSelect, codeList);

  stackList = el('ol', 'tb-dev-stack');
  stackList.setAttribute('aria-label', 'Calls');
  wordsList = el('div', 'tb-dev-words');
  wordsList.setAttribute('aria-label', 'Words');
  evalOut = el('div', 'tb-dev-eval-out');
  evalIn = el('input', 'tb-dev-eval-in');
  evalIn.placeholder = 'evaluate in the frame, then Enter';
  evalIn.spellcheck = false;
  evalIn.setAttribute('aria-label', 'Expression to evaluate in the chosen call');
  evalIn.addEventListener('keydown', ev => {
    if (ev.key !== 'Enter' || evalIn.value.trim() === '') return;
    ev.preventDefault();
    evaluate(evalIn.value);
    evalIn.value = '';
  });
  const side2 = el('div', 'tb-dev-state');
  side2.append(stackList, wordsList, evalOut, evalIn);
  const main = el('div', 'tb-dev-debug');
  main.append(source, side2);
  pane.append(toolbar, main);
  drawFiles();
  draw();
}

function resume(mode: StepMode): void {
  if (stop === null) return;
  const { ht } = stop;
  probe.mode = mode;
  probe.depth = callDepth(ht.task);
  stop = null;
  draw();
  resumeDebug(side.host.sch);
}

// --- what is drawn ---------------------------------------------------------------------

/** Redraws everything that depends on the pause. */
export function draw(): void {
  if (toolbar === undefined) return;
  for (const b of stepButtons) b.disabled = stop === null;
  evalIn.disabled = stop === null;
  if (stop === null) {
    status.textContent = 'Running.';
  } else if (stop.why === 'error') {
    const t = stop.ht.task.thrown;
    status.textContent = `Stopped at an error, press Continue to go on: ${t === null ? '' : form(errorField(t.v as ObjectCell, 'message'))}`;
  } else {
    status.textContent = stop.why === 'breakpoint' ? 'Stopped at a breakpoint.' : 'Stopped.';
  }
  drawFiles();
  drawStack();
  drawWords();
}

function drawFiles(): void {
  const files = [...sources.keys()];
  const before = fileSelect.value;
  fileSelect.replaceChildren(...files.map(f => {
    const o = el('option', undefined, label(f));
    o.value = f;
    return o;
  }));
  if (shown !== null && files.includes(shown)) fileSelect.value = shown;
  else if (before !== '' && files.includes(before)) fileSelect.value = before;
  shown = fileSelect.value === '' ? null : fileSelect.value;
  drawCode();
}

/** A file's address as it is shown: the page's own path, or the whole address. */
function label(file: string): string {
  try {
    const u = new URL(file);
    return u.origin === location.origin ? u.pathname.replace(/^\//, '') || file : file;
  } catch {
    return file;
  }
}

function drawCode(): void {
  codeList.replaceChildren();
  // the program's text is in the page only while the tab is in sight, so it never doubles what the page itself shows
  if (shown === null || !state.open || state.tab !== 'debugger') return;
  const text = sources.get(shown) ?? '';
  const here = stop !== null ? stop.frames[stop.picked] : undefined;
  const stopLine = here !== undefined && here.file === shown ? here.line : 0;
  const marks = probe.breaks.get(shown);
  let current: HTMLElement | null = null;
  text.split('\n').forEach((line, i) => {
    const n = i + 1;
    const row = el('li');
    const gutter = el('button', 'tb-dev-line', String(n));
    gutter.type = 'button';
    gutter.setAttribute('aria-pressed', String(marks?.has(n) === true));
    gutter.title = 'Breakpoint';
    gutter.addEventListener('click', () => toggle(shown!, n, gutter));
    row.append(gutter, el('code', undefined, line));
    if (n === stopLine) {
      row.className = 'tb-dev-here';
      current = row;
    }
    codeList.append(row);
  });
  (current as HTMLElement | null)?.scrollIntoView({ block: 'center' });
}

function toggle(file: string, line: number, gutter: HTMLElement): void {
  const lines = new Set(probe.breaks.get(file) ?? []);
  if (!lines.delete(line)) lines.add(line);
  setBreakpoints(probe, file, [...lines]);
  gutter.setAttribute('aria-pressed', String(lines.has(line)));
  saveBreaks();
}

function drawStack(): void {
  stackList.replaceChildren();
  if (stop === null) return;
  stop.frames.forEach((f, i) => {
    const li = el('li');
    const b = button('tb-dev-node', `${f.name}  ${label(f.file)}:${f.line}`, () => {
      stop!.picked = i;
      shown = f.file;
      draw();
    });
    b.setAttribute('aria-current', String(i === stop!.picked));
    li.append(b);
    stackList.append(li);
  });
}

function drawWords(): void {
  wordsList.replaceChildren();
  const f = stop?.frames[stop.picked];
  if (stop === null || f === undefined) {
    wordsList.append(el('p', 'tb-dev-hint', 'Run the program to a breakpoint, or press Pause.'));
    return;
  }
  const rt = side.host.rt;
  if (f.depth > 0) {
    wordsList.append(el('h3', undefined, 'Locals'));
    const own = words(rt, f.ctx, false);
    if (own.length === 0) wordsList.append(el('p', 'tb-dev-hint', 'None.'));
    fill(wordsList, own);
  }
  // the program's own words, also inside a call: a word a function sets without /local lives here
  const globals = words(rt, rt.user, true);
  const d = el('details', 'tb-dev-globals');
  d.open = f.depth === 0;
  d.append(el('summary', undefined, `Globals (${globals.length})`));
  fill(d, globals);
  wordsList.append(d);
}

const cut = (v: Cell): string => {
  const m = mold(v);
  return m.length > SHOWN ? `${m.slice(0, SHOWN - 1)}…` : m;
};

/** The words as rows; a value with parts opens (its parts are read when it opens). */
function fill(into: HTMLElement, list: Variable[]): void {
  for (const v of list) {
    const inner = parts(v.value);
    const line = (): HTMLElement => {
      const d = el('span', 'tb-dev-var');
      d.append(el('span', 'tb-dev-name', v.name), el('span', 'tb-dev-value', cut(v.value)));
      return d;
    };
    if (inner === null) {
      into.append(line());
      continue;
    }
    const d = el('details');
    const sum = el('summary');
    sum.append(line());
    const body = el('div', 'tb-dev-parts');
    d.append(sum, body);
    d.addEventListener('toggle', () => {
      if (d.open && body.childElementCount === 0) fill(body, inner);
    });
    into.append(d);
  }
}

function evaluate(src: string): void {
  const f = stop?.frames[stop.picked];
  if (stop === null || f === undefined) return;
  const r = evaluateIn(stop.ht.task, f.ctx, src);
  const say = (cls: string, text: string): void => {
    const p = el('pre', cls, text);
    evalOut.append(p);
    evalOut.scrollTop = evalOut.scrollHeight;
  };
  say('tb-dev-said-in', `>> ${src}`);
  if (r.ok) say('tb-dev-said-out', `== ${moldShort(r.value)}`);
  else say('tb-dev-said-error', `** ${r.message}`);
  drawWords();
}
