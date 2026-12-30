// A small element used by the widget spec tests: it records what Trebol sets on it and sends what the test asks.

const log = (window.specLog = { valueSets: 0, zoomSets: [], marksSets: 0, lastValue: undefined });

class SpecGraph extends HTMLElement {
  constructor() {
    super();
    this._value = null;
    this._zoom = null;
    this._marks = null;
    this.addEventListener('contextmenu', e => {
      // sends its own menu event; it does not stop the browser's event itself
      this.dispatchEvent(new CustomEvent('menu', { detail: { row: { id: 77 }, x: e.clientX, y: e.clientY } }));
    });
  }
  connectedCallback() {
    this.style.display = 'block';
    this.style.minHeight = '40px';
    this.style.minWidth = '120px';
  }
  get value() { return this._value; }
  set value(v) { this._value = v; log.valueSets++; log.lastValue = v; }
  get zoom() { return this._zoom; }
  set zoom(v) { this._zoom = v; log.zoomSets.push(v); }
  get marks() { return this._marks; }
  set marks(v) { this._marks = v; log.marksSets++; }
  fit() { return 42; }
  echo(...args) { return args; }
  boom() { throw new Error('boom inside'); }
  nope() { return Promise.reject(new Error('rejected inside')); }
  later() { return new Promise(r => setTimeout(() => r({ a: 1 }), 400)); }
  bad() { const o = { a: 1 }; o.self = o; return o; }
  // the person zooms: the facet changes, the value does not
  personZoom(z) { this._zoom = z; this.dispatchEvent(new Event('change')); }
  // the person changes the value
  personValue(v) { this._value = v; this.dispatchEvent(new Event('change')); }
  // the element says change with the same value
  sameChange() { this.dispatchEvent(new Event('change')); }
}
customElements.define('spec-graph', SpecGraph);

class LateEl extends HTMLElement {
  fit() { return 42; }
}
window.defineLate = () => customElements.define('late-el', LateEl);

window.fire = (sel, name, detail) => {
  const el = document.querySelector(sel);
  el.dispatchEvent(detail === undefined ? new CustomEvent(name) : new CustomEvent(name, { detail }));
};
