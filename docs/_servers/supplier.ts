// The parts supplier of the language tutorial (docs/language/12-tasks-and-network.md):
// a small JSON API on http://localhost:8089, started with `trebol supplier`.
//
//   GET  /parts           every part: name, price, stock
//   GET  /parts/:name     one part; 404 for a part the supplier does not sell
//   POST /orders          takes {"parts": [...]} and answers when it will arrive
//   GET  /deliveries      server-sent events: the day's delivery, step by step
//   /desk                 a WebSocket: {"ask": "bell"} answers {"part": "bell", "stock": 12}
//
// Every answer takes a moment, as a real supplier's would, so the tutorial
// can show tasks waiting at the same time. Nothing is kept between requests:
// the answers are always the same, which the documentation tests rely on.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { WebSocketServer } from 'ws';

export const SUPPLIER_PORT = 8089;
const DELAY_MS = 300;

const parts = [
  { part: 'chain', price: 11.5, stock: 40 },
  { part: 'tyre', price: 16, stock: 0 },
  { part: 'bell', price: 3.25, stock: 12 },
  { part: 'brake-pad', price: 6.8, stock: 25 },
];

function send(res: ServerResponse, status: number, body: unknown): void {
  setTimeout(() => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  }, DELAY_MS);
}

/** The most an order may weigh: a tutorial order is a few parts. */
const MAX_BODY = 64 * 1024;

/** The JSON of a request's body; null when it is not JSON, 'too-big' past MAX_BODY. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) return 'too-big';
    chunks.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

/** The path of a request, or null when its URL is not one. */
function pathOf(req: IncomingMessage): string | null {
  try {
    return new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** A URL path piece with its escapes read, or null when one is malformed. */
function decoded(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = pathOf(req);
  if (path === null) return send(res, 400, { error: 'Bad request' });
  if (req.method === 'GET' && path === '/parts') return send(res, 200, parts);
  const m = /^\/parts\/([^/]+)$/.exec(path);
  if (req.method === 'GET' && m !== null) {
    const name = decoded(m[1]!);
    if (name === null) return send(res, 400, { error: 'Bad request' });
    const p = parts.find(x => x.part === name);
    return p === undefined ? send(res, 404, { error: 'No such part' }) : send(res, 200, p);
  }
  if (req.method === 'POST' && path === '/orders') {
    const body = await readJson(req);
    if (body === 'too-big') {
      res.setHeader('connection', 'close');
      return send(res, 413, { error: 'An order that big is not one' });
    }
    const wanted = (body as { parts?: unknown } | null)?.parts;
    if (!Array.isArray(wanted) || wanted.length === 0) return send(res, 422, { error: 'An order needs parts' });
    return send(res, 200, { accepted: true, lines: wanted.length, days: 2 });
  }
  if (req.method === 'GET' && path === '/deliveries') return deliveries(res);
  send(res, 404, { error: 'No such resource' });
}

/** The day's delivery, step by step, as server-sent events; then the stream ends. */
function deliveries(res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const steps = ['packed', 'on the road', 'delivered'];
  steps.forEach((step, i) => setTimeout(() => {
    res.write(`data: ${JSON.stringify({ step })}\n\n`);
    if (i === steps.length - 1) res.end();
  }, (i + 1) * 100));
}

/** The order desk, over a WebSocket: {"ask": "bell"} is answered with that part's stock. */
const desk = new WebSocketServer({ noServer: true });
desk.on('connection', ws => {
  ws.on('message', raw => {
    let ask: unknown = null;
    try {
      ask = (JSON.parse(raw.toString()) as { ask?: unknown }).ask;
    } catch { /* not JSON: answered as an unknown part */ }
    const p = parts.find(x => x.part === ask);
    setTimeout(() => ws.send(JSON.stringify(p === undefined
      ? { error: 'No such part' }
      : { part: p.part, stock: p.stock })), DELAY_MS);
  });
});

/** Whether a peer address is this machine. */
export function fromThisMachine(a: string | undefined): boolean {
  return a !== undefined && (a === '::1' || a.startsWith('127.') || a.startsWith('::ffff:127.'));
}

/** Starts the supplier; resolves once it listens. */
export function startSupplier(port = SUPPLIER_PORT): Promise<Server> {
  const server = createServer((req, res) => void answer(req, res));
  // only this machine: the tutorial runs here, and the supplier is no service for the network
  server.on('connection', socket => { if (!fromThisMachine(socket.remoteAddress)) socket.destroy(); });
  server.on('upgrade', (req, socket, head) => {
    if (pathOf(req) !== '/desk') return void socket.destroy();
    desk.handleUpgrade(req, socket, head, ws => desk.emit('connection', ws, req));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
}
