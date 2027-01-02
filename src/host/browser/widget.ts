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
import { jsOf } from '../js-json.ts';
import { inTurn, listenWidget, safeProp } from './widget-talk.ts';
import { takeSent, hearSent, toElement, writeFacets, VALUE } from './widget-sync.ts';
import { required } from './fields.ts';
import { setText } from './set-text.ts';

/** The props last given to each widget, as JSON, so a repaint sets only what changed. */
const propsSet = new WeakMap<HTMLElement, string>();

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
  propsSet.set(node, '');
  node.addEventListener('change', ev => {
    if (ev.target !== node) return;
    // value and facets together, as the element has them now, when it sends this change (widget-sync.ts)
    const sent = takeSent(face, node);
    void inTurn(node, async () => {
      // the facets first, so on-change finds them with the value
      const facets = hearSent(node, sent, false);
      if (facets.length > 0) await fire('ui-facets', face, blockOf(K.Block, facets));
      const value = hearSent(node, sent, true);
      if (value.length > 0) await fire('ui-input', face, value[1]!);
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

/**
 * Tags a widget cannot be: their text runs or restyles the page, or they change where its addresses lead, and a
 * widget's props may come from data the app does not trust.
 */
const NO_TAGS = new Set(['script', 'style', 'base', 'meta', 'link', 'object', 'embed', 'template']);

export function syncWidget(m: Mounted, err: string | null): void {
  const f = m.face;
  const t = str(f, 'text') ?? '';
  setText(m.label!, t);
  m.label!.hidden = t === '';
  m.label!.classList.toggle('tb-required', required(f));
  const node = m.box! as HTMLElement & { value?: unknown; disabled?: boolean; readOnly?: boolean };
  const props = get(f, 'props');
  const propsJson = props.t === K.Object || props.t === K.Map ? toJson(props) : '{}';
  if (propsJson !== propsSet.get(node)) {
    for (const [k, v] of Object.entries(jsOf(propsJson) as Record<string, unknown>)) {
      if (!safeProp(k, v)) {
        console.warn(`Trebol: the widget prop ${k} is not set: it could run script or change what the element is`);
        continue;
      }
      try {
        (node as unknown as Record<string, unknown>)[k] = v;
      } catch {
        // a property the element will not take (read-only, or its setter refuses the value): the others still go
      }
    }
    propsSet.set(node, propsJson);
  }
  writeFacets(f, node);
  const valueJson = toElement(node, VALUE, get(f, 'value'));
  if (valueJson !== null) node.value = jsOf(valueJson);
  const disabled = flag(f, 'disabled');
  node.toggleAttribute('disabled', disabled);
  if ('disabled' in node) node.disabled = disabled;
  if ('readOnly' in node) node.readOnly = flag(f, 'readonly');
  node.setAttribute('aria-invalid', err !== null ? 'true' : 'false');
  if (t !== '') node.setAttribute('aria-label', t);
  setText(m.error!, err ?? '');
}
