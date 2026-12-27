// --- trees ---------------------------------------------------------------------------

import { K, NONE, form, intern, type Cell, type ObjectCell, type BlockCell, type WordCell } from '../../core/index.ts';
import { rowField } from '../rows.ts';
import { mayMove, glideAll, appear, leave, fold, unfold, isFolding } from '../motion.ts';
import { get, str, own, flag, icon } from './faces.ts';
import { type Mounted, rowOf, fire, el } from './mount.ts';
import { type Source, type Target, insertionAt } from './drag.ts';
import { columns, sameRow, cellText } from './tables.ts';
import { roleField, roleOf, paintRole } from './row-roles.ts';
import { setText } from './set-text.ts';

export const CHILDREN = intern('children');
export const EXPANDED = intern('expanded');

export function treeItems(m: Mounted): HTMLElement[] {
  // not the rows of a folder folding away; a face around the tree may be inert, and its rows still count
  const box = m.box!;
  return Array.from(box.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter(e => {
    const shut = e.closest('[inert]');
    return shut === null || !box.contains(shut);
  });
}

/** The node whose children a group holds; none for the root. */
export function groupParent(m: Mounted, group: HTMLElement): Cell {
  if (group === m.box) return NONE;
  const item = group.closest('[role="treeitem"]');
  return item !== null ? rowOf.get(item) ?? NONE : NONE;
}

export function buildTree(face: ObjectCell, m: Mounted): HTMLElement {
  const wrap = el('div', 'tb-tree-wrap');
  const box = el('ul', 'tb-tree');
  box.setAttribute('role', 'tree');
  const empty = el('p', 'tb-empty');
  wrap.append(box, empty);
  box.addEventListener('click', ev => {
    const target = ev.target as Element;
    const item = target.closest<HTMLElement>('[role="treeitem"]');
    if (item === null) return;
    if (target.closest('.tb-tree-toggle') !== null) return toggleNode(m, item);
    focusItem(m, item);
    selectNode(m, item);
  });
  box.addEventListener('keydown', ev => treeKey(m, ev));
  // a label cut short shows whole under the pointer
  box.addEventListener('pointerover', ev => {
    const name = (ev.target as Element).closest('.tb-tree-row')?.querySelector<HTMLElement>('.tb-tree-label');
    if (name === null || name === undefined) return;
    if (name.scrollWidth > name.clientWidth) name.title = name.textContent ?? '';
    else name.removeAttribute('title');
  });
  m.box = box;
  m.rows = new Map();
  m.empty = empty;
  m.open = new Set();
  return wrap;
}

export function newTreeItem(): HTMLElement {
  const li = el('li');
  li.setAttribute('role', 'treeitem');
  const row = el('div', 'tb-tree-row');
  const toggle = el('span', 'tb-tree-toggle');
  toggle.setAttribute('aria-hidden', 'true');
  const chevron = icon('chevron-right');
  if (chevron !== null) toggle.append(chevron);
  row.append(toggle, el('span', 'tb-tree-label'));
  const group = el('ul');
  group.setAttribute('role', 'group');
  li.append(row, group);
  return li;
}

/** Creates, updates, moves or removes the items of a tree, level by level, by key. */
export function syncTree(m: Mounted): void {
  const f = m.face;
  const first = columns(f)[0];
  const label = first?.sym ?? intern('name');
  const rowRole = roleField(f);
  const keyWord = get(f, 'key');
  const key = keyWord.t === K.Word || keyWord.t === K.LitWord ? (keyWord as WordCell).sym : intern('id');
  const selected = get(f, 'selected');
  const old = m.rows!;
  const open = m.open!;
  const next = new Map<string, HTMLElement>();
  // where each level being laid out is: an item taken from an outer level moves that level's place past it
  const places: { cursor: ChildNode | null }[] = [];
  // where each row and its line stood, when the tree on show may move
  const was = old.size > 0 && m.box!.isConnected && mayMove(m.box) ? placesOfRows(old.values()) : null;
  // a folder opened or closed: its rows unfold or fold, which moves those below
  let turned = false;
  const level = (group: HTMLElement, nodes: Cell[], depth: number, parentKey: string): void => {
    const at: { cursor: ChildNode | null } = { cursor: group.firstChild };
    places.push(at);
    nodes.forEach((node, i) => {
      const id = rowField(node, key);
      let k = id.t === K.None ? `${parentKey}/${i}` : `${id.t}:${form(id)}`;
      if (next.has(k)) k = `${parentKey}/${i}#${k}`;
      const known = old.get(k);
      const item = known ?? newTreeItem();
      next.set(k, item);
      rowOf.set(item, node);
      item.dataset['key'] = k;
      item.setAttribute('aria-level', String(depth));
      item.style.setProperty('--tb-level', String(depth - 1));
      const text = cellText(rowField(node, label));
      const name = item.firstElementChild!.lastElementChild!;
      if (name.textContent !== text) name.textContent = text;
      // the row of a node in the role its data names, and its label in the one its column reads
      paintRole(item.firstElementChild as HTMLElement, roleOf(node, rowRole));
      paintRole(name as HTMLElement, roleOf(node, first?.roleBy ?? null));
      const kids = rowField(node, CHILDREN);
      const folder = kids.t === K.Block;
      // `expanded: true` opens a node the first time it shows as one that holds others: a row that was a leaf
      // under the same key and now has children opens too
      if (folder && (known === undefined || !known.hasAttribute('aria-expanded')) && rowField(node, EXPANDED).t === K.Logic && (rowField(node, EXPANDED) as { v: boolean }).v) open.add(k);
      const isOpen = folder && open.has(k);
      if (folder) item.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      else item.removeAttribute('aria-expanded');
      const sub = item.lastElementChild as HTMLElement;
      const had = sub.childElementCount > 0 && !isFolding(sub);
      if (isOpen) {
        sub.inert = false;
        sub.removeAttribute('aria-hidden');
        level(sub, (kids as BlockCell).s.data.slice((kids as BlockCell).i), depth + 1, k);
      } else if (was !== null && had && known !== undefined) {
        turned = true;
        sub.inert = true;
        sub.setAttribute('aria-hidden', 'true');
        fold(sub, () => {
          sub.replaceChildren();
          sub.hidden = true;
          sub.inert = false;
          sub.removeAttribute('aria-hidden');
        });
      } else if (!isFolding(sub)) sub.replaceChildren();
      sub.hidden = sub.childElementCount === 0;
      if (isOpen && was !== null && known !== undefined && !had && !sub.hidden) {
        turned = true;
        unfold(sub);
      }
      const on = selected.t !== K.None && sameRow(selected, node);
      item.classList.toggle('tb-selected', on);
      item.setAttribute('aria-selected', on ? 'true' : 'false');
      if (item !== at.cursor) {
        for (const p of places) if (p !== at && p.cursor === item) p.cursor = item.nextSibling;
        group.insertBefore(item, at.cursor);
      } else at.cursor = at.cursor.nextSibling;
    });
    places.pop();
    // whatever is left after the last placed item is gone from the data
    while (at.cursor !== null) {
      const gone = at.cursor;
      at.cursor = gone.nextSibling;
      const from = was?.get(gone as HTMLElement);
      if (from !== undefined) leave(gone as HTMLElement, from.item);
      else gone.remove();
    }
  };
  const data = get(f, 'data');
  level(m.box!, data.t === K.Block ? data.s.data.slice(data.i) : [], 1, '');
  m.rows = next;
  // rows that stay glide to their places and new ones fade in, unless a folder opening or closing moves them
  if (was !== null && !turned) {
    const stayed: [HTMLElement, DOMRect][] = [];
    const came: HTMLElement[] = [];
    for (const item of next.values()) {
      const line = item.firstElementChild as HTMLElement;
      const from = was.get(item);
      if (from === undefined) came.push(line);
      else stayed.push([line, from.line]);
    }
    glideAll(stayed);
    for (const line of came) appear(line);
  }
  // one Tab stop: the item that had it, else the selected one, else the first
  const items = treeItems(m);
  const current = items.find(e => e.tabIndex === 0 && e.hasAttribute('tabindex'))
    ?? items.find(e => e.classList.contains('tb-selected')) ?? items[0];
  for (const e of items) e.tabIndex = e === current ? 0 : -1;
  setText(m.empty!, str(f, 'text') ?? own('empty'));
  m.empty!.hidden = items.length > 0;
}

/** Where each row of a tree and its own line stand now. */
function placesOfRows(items: Iterable<HTMLElement>): Map<HTMLElement, { item: DOMRect; line: DOMRect }> {
  const at = new Map<HTMLElement, { item: DOMRect; line: DOMRect }>();
  for (const e of items) if (e.isConnected) at.set(e, { item: e.getBoundingClientRect(), line: e.firstElementChild!.getBoundingClientRect() });
  return at;
}

export function focusItem(m: Mounted, item: HTMLElement): void {
  for (const e of treeItems(m)) e.tabIndex = e === item ? 0 : -1;
  item.focus();
}

export function selectNode(m: Mounted, item: HTMLElement): void {
  const node = rowOf.get(item);
  if (node !== undefined) void fire('ui-select', m.face, node);
}

/** Opens or closes a folder; opening runs on-expand, which may load its children. */
export function toggleNode(m: Mounted, item: HTMLElement, want?: boolean): void {
  if (!item.hasAttribute('aria-expanded')) return;
  const k = item.dataset['key']!;
  const open = want ?? !m.open!.has(k);
  if (open === m.open!.has(k)) return;
  const inside = document.activeElement !== item && item.contains(document.activeElement);
  if (open) m.open!.add(k);
  else m.open!.delete(k);
  syncTree(m);
  if (inside) focusItem(m, item);
  const node = rowOf.get(item);
  if (open && node !== undefined) void fire('ui-expand', m.face, node);
}

/** The keys of the treeview pattern: arrows, Home, End, Enter, Space and a letter to jump. */
export function treeKey(m: Mounted, ev: KeyboardEvent): void {
  const item = (ev.target as Element).closest<HTMLElement>('[role="treeitem"]');
  if (item === null || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const items = treeItems(m);
  const i = items.indexOf(item);
  const expanded = item.getAttribute('aria-expanded');
  let to: HTMLElement | null | undefined = null;
  switch (ev.key) {
    case 'ArrowDown': to = items[i + 1]; break;
    case 'ArrowUp': to = items[i - 1]; break;
    case 'Home': to = items[0]; break;
    case 'End': to = items[items.length - 1]; break;
    case 'ArrowRight':
      if (expanded === 'false') toggleNode(m, item, true);
      else if (expanded === 'true') to = item.querySelector<HTMLElement>('[role="treeitem"]');
      break;
    case 'ArrowLeft':
      if (expanded === 'true') toggleNode(m, item, false);
      else to = item.parentElement!.closest<HTMLElement>('[role="treeitem"]');
      break;
    case 'Enter': case ' ': selectNode(m, item); break;
    default: {
      if (ev.key.length !== 1 || ev.key.trim() === '') return;
      const c = ev.key.toLowerCase();
      const label = (e: HTMLElement): string => (e.querySelector('.tb-tree-label')?.textContent ?? '').toLowerCase();
      to = [...items.slice(i + 1), ...items.slice(0, i)].find(e => label(e).startsWith(c));
    }
  }
  ev.preventDefault();
  if (to) focusItem(m, to);
}

/** Where a drag over a tree lands: between siblings, or into a folder when over the middle of its row. */
export function treeTarget(m: Mounted, src: Source, x: number, y: number): Target | null {
  const at = document.elementFromPoint(x, y)?.closest<HTMLElement>('[role="treeitem"]');
  const drop = flag(m.face, 'drop');
  let t: Target;
  if (at === null || at === undefined || !m.box!.contains(at)) {
    t = { m, index: insertionAt(m, x, y), reorder: false, group: m.box!, parent: NONE };
  } else {
    const r = at.querySelector(':scope > .tb-tree-row')!.getBoundingClientRect();
    if (at.hasAttribute('aria-expanded') && y > r.top + r.height / 4 && y < r.bottom - r.height / 4) {
      const node = rowOf.get(at)!;
      const kids = rowField(node, CHILDREN) as BlockCell;
      t = { m, index: kids.s.data.length - kids.i, reorder: false, group: at.lastElementChild as HTMLElement, parent: node, into: at };
    } else {
      const group = at.parentElement!;
      const index = Array.prototype.indexOf.call(group.children, at) + (y > r.top + r.height / 2 ? 1 : 0);
      t = { m, index, reorder: false, group, parent: groupParent(m, group) };
    }
  }
  // never into itself or below itself
  if (src.el === t.into || src.el.contains(t.group!)) return null;
  t.reorder = src.within === m && t.group === src.group && t.into === undefined;
  return t.reorder || drop ? t : null;
}

