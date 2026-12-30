// A small element for the widget edge tests: camelCase facets, a facet whose getter fails once, methods that
// answer what JSON cannot write, and its own menu event on a right click.

const log = (window.edgeLog = { src: [], ids: [] });

class EdgeProbe extends HTMLElement {
  constructor() {
    super();
    this._value = null;
    this._ids = null;
    this._failOnce = false;
    this.addEventListener('contextmenu', e => {
      // sends its own menu event with the row under the pointer; it does not stop the browser's event
      this.dispatchEvent(new CustomEvent('menu', { detail: { row: { id: 5 }, x: e.clientX, y: e.clientY } }));
    });
  }
  connectedCallback() {
    this.style.display = 'block';
    this.style.minHeight = '40px';
  }
  get value() { return this._value; }
  set value(v) { this._value = v; }
  get selectedIds() {
    if (this._failOnce) { this._failOnce = false; throw new Error('not ready'); }
    return this._ids;
  }
  set selectedIds(v) { this._ids = v; log.ids.push(v); }
  get src() { return null; }
  set src(v) { log.src.push(v); }
  Fit2() { return 'fitted'; }
  none() { return undefined; }
  big() { return 9007199254740993n; }
  loop() { const a = {}; a.self = a; return a; }
  nope() { return Promise.reject(new Error('rejected inside')); }
  personValue(v) { this._value = v; this.dispatchEvent(new Event('change')); }
  personPick(ids) { this._ids = ids; this.dispatchEvent(new Event('change')); }
  failNextRead() { this._failOnce = true; this.dispatchEvent(new Event('change')); }
}
customElements.define('edge-probe', EdgeProbe);

window.probe = () => document.querySelector('edge-probe');

// Sends changes one after another, each with its own value and facet, faster than Trebol handles them.
class EdgePair extends HTMLElement {
  constructor() { super(); this.value = null; this.picked = null; }
  send(...pairs) {
    for (const [value, picked] of pairs) {
      this.value = value;
      this.picked = picked;
      this.dispatchEvent(new Event('change'));
    }
  }
}
customElements.define('edge-pair', EdgePair);

window.pair = () => document.querySelector('edge-pair');
