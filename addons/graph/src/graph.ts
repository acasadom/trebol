// The add-on trebol-graph: defines <trebol-graph>, the element of the graph face that graph.trb makes a style of.
// Where there is no page (screen tests, trebol check, Node) it defines nothing, and the face is one like any other.

import { defineGraph } from './element.ts';

const page = typeof HTMLElement === 'function' && typeof customElements === 'object' && customElements !== null &&
  typeof customElements.get === 'function' && typeof customElements.define === 'function';
if (page) defineGraph();
