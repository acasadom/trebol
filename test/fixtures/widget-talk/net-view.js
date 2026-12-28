// A small element that keeps facets, sends events and answers methods, as a graph or a map would.
class NetView extends HTMLElement {
  constructor() {
    super();
    this._value = null;
    this.spots = null;
    this.selected = null;
    this.fits = 0;
    window.sets = [];
  }
  get value() { return this._value; }
  set value(v) { this._value = v; }
  set marks(v) { this._marks = v; window.sets.push(JSON.stringify(v)); }
  get marks() { return this._marks; }
  fit(by) { this.fits += 1; return Promise.resolve({ fits: this.fits, by: by ?? null }); }
  broken() { return Promise.reject(new Error('cannot here')); }
  // the person drags: the spots change, the value does not
  drag() { this.spots = [[1, 10, 20, true]]; this.dispatchEvent(new Event('change')); }
  pick(id, kind) { this.dispatchEvent(new CustomEvent('select', { detail: { row: { id }, kind } })); }
  menuAt(id, x, y) { this.dispatchEvent(new CustomEvent('menu', { detail: { row: { id }, x, y } })); }
  expand(id) { this.dispatchEvent(new CustomEvent('expand', { detail: { row: { id }, kind: 'node' } })); }
}
customElements.define('net-view', NetView);
