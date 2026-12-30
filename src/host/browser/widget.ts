// --- widget: an element the page's JavaScript defines ----------------------------
//
// The element is made by its tag, once the page has defined it (import %geo-map.js).
// The face's value is the element's value property, both ways, as JSON; its props set
// properties. Its change event gives the value back, and any other on-xxx of the face
// listens to the element's event xxx, with the event's detail. The theme's custom
// properties (--tb-*) reach it, as they reach every element of the page.

import { K, spell, toJson, blockOf, type ObjectCell, type WordCell } from '../../core/index.ts';
import { get, str, flag } from './faces.ts';
import { type Mounted, newId, fire, el } from './mount.ts';
import { fromJs, facetsSet, inTurn, readFacets, writeFacets, listenWidget, changedJson, forgetCell } from './widget-talk.ts';
import { required } from './fields.ts';
import { setText } from './set-text.ts';

/** What was last given to or taken from each widget, as JSON, so a repaint sets only what changed. */
export const widgetSet = new WeakMap<HTMLElement, { value: string; props: string }>();

/** Events every face has, which the host listens to itself. */
export const FACE_EVENTS = new Set(['on-change', 'on-focus', 'on-unfocus', 'on-over', 'on-dbl-click', 'on-key', 'on-end',
  'on-drop', 'on-reorder', 'on-menu', 'on-select']);

export function buildWidget(face: ObjectCell, m: Mounted): HTMLElement {
  const id = `tb-${newId()}`;
  const wrap = el('div', 'tb-field');
  const label = el('label', 'tb-label');
  label.htmlFor = id;
  const control = el('div', 'tb-control');
  let node: HTMLElement;
  const tag = str(face, 'tag') ?? 'div';
  if (NO_TAGS.has(tag.toLowerCase())) {
    console.warn(`Trebol: a widget cannot be a <${tag}>, so a <div> is made in its place`);
    node = el('div');
  } else {
    try {
      node = document.createElement(tag);
    } catch {
      // a tag that is no element's name
      node = el('div');
    }
  }
  node.classList.add('tb-widget');
  node.id = id;
  const error = el('div', 'tb-error');
  error.id = `${id}-error`;
  error.setAttribute('aria-live', 'polite');
  node.setAttribute('aria-describedby', error.id);
  widgetSet.set(node, { value: '', props: '' });
  facetsSet.set(node, new Map());
  node.addEventListener('change', ev => {
    if (ev.target !== node) return;
    const v = fromJs((node as unknown as { value?: unknown }).value);
    const json = toJson(v);
    const set = widgetSet.get(node)!;
    void inTurn(node, async () => {
      // the facets first, so on-change finds them as the element has them
      const facets = readFacets(face, node);
      if (facets.length > 0) await fire('ui-facets', face, blockOf(K.Block, facets));
      if (json === set.value) return;
      set.value = json;
      forgetCell(node, 'value');
      await fire('ui-input', face, v);
    });
  });
  const events = get(face, 'events');
  const names: string[] = [];
  if (events.t === K.Block) {
    for (const w of events.s.data) {
      const name = w.t === K.Word ? spell((w as WordCell).sym).toLowerCase() : '';
      if (name.startsWith('on-') && !FACE_EVENTS.has(name)) names.push(name.slice(3));
    }
  }
  listenWidget(face, node, names);
  control.append(node, error);
  wrap.append(label, control);
  m.label = label;
  m.error = error;
  m.box = node;
  return wrap;
}

/** Properties of an element that take HTML or change what it is: props may come from data the app does not trust. */
const NO_PROPS = new Set(['innerhtml', 'outerhtml', 'srcdoc', 'insertadjacenthtml', '__proto__', 'constructor', 'prototype']);

/**
 * Tags a widget cannot be: their text runs or restyles the page, or they change where its addresses lead, and a
 * widget's props may come from data the app does not trust.
 */
const NO_TAGS = new Set(['script', 'style', 'base', 'meta', 'link', 'object', 'embed', 'template']);

/** The kinds of data: address that hold no page, so nothing in them runs wherever it is loaded. */
const SAFE_DATA = /^(image\/(png|jpeg|jpg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|(audio|video|font)\/[a-z0-9.+-]+|text\/(plain|csv)|application\/(json|octet-stream|pdf))$/;

/**
 * Whether a prop's value is an address that runs script where it is followed or loaded (javascript:, vbscript:, or a
 * data: address of any kind but the ones in SAFE_DATA): not set whatever the prop is called, as href, src, action,
 * formAction or an element's own may take one. Read as the browser reads it: a list is the text the element makes
 * of it (its items joined by commas), and spaces and control characters around and inside the scheme are dropped.
 */
function runsScript(v: unknown): boolean {
  const text = typeof v === 'string' ? v : Array.isArray(v) ? String(v) : null;
  if (text === null) return false;
  const bare = text.replace(/[\u0000-\u0020]/g, '').toLowerCase();
  if (/^(javascript|vbscript):/.test(bare)) return true;
  if (!bare.startsWith('data:')) return false;
  const kind = /^data:([^;,]*)/.exec(bare)![1]!;
  return kind !== '' && (kind.includes('xml') || !SAFE_DATA.test(kind));
}

export function syncWidget(m: Mounted, err: string | null): void {
  const f = m.face;
  const t = str(f, 'text') ?? '';
  setText(m.label!, t);
  m.label!.hidden = t === '';
  m.label!.classList.toggle('tb-required', required(f));
  const node = m.box! as HTMLElement & { value?: unknown; disabled?: boolean; readOnly?: boolean };
  const set = widgetSet.get(node)!;
  const props = get(f, 'props');
  const propsJson = props.t === K.Object || props.t === K.Map ? toJson(props) : '{}';
  if (propsJson !== set.props) {
    for (const [k, v] of Object.entries(JSON.parse(propsJson) as Record<string, unknown>)) {
      if (NO_PROPS.has(k.toLowerCase()) || runsScript(v)) {
        console.warn(`Trebol: the widget prop ${k} is not set: it could run script or change what the element is`);
        continue;
      }
      try {
        (node as unknown as Record<string, unknown>)[k] = v;
      } catch {
        // a property the element will not take (read-only, or its setter refuses the value): the others still go
      }
    }
    set.props = propsJson;
  }
  writeFacets(f, node);
  const valueJson = changedJson(node, 'value', get(f, 'value'));
  if (valueJson !== null && valueJson !== set.value) {
    node.value = JSON.parse(valueJson) as unknown;
    set.value = valueJson;
  }
  const disabled = flag(f, 'disabled');
  node.toggleAttribute('disabled', disabled);
  if ('disabled' in node) node.disabled = disabled;
  if ('readOnly' in node) node.readOnly = flag(f, 'readonly');
  node.setAttribute('aria-invalid', err !== null ? 'true' : 'false');
  if (t !== '') node.setAttribute('aria-label', t);
  setText(m.error!, err ?? '');
}
