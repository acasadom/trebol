// The in-memory REST API that `npm run dev` serves for the examples.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { handleApi, handleUpgrade } from '../examples/api.ts';

test('clients can be listed, added, updated and deleted', async () => {
  const server = createServer((req, res) => {
    void handleApi(req, res, new URL(req.url ?? '/', 'http://x')).then(ok => {
      if (!ok) res.writeHead(404).end();
    });
  });
  await new Promise<void>(r => server.listen(0, r));
  const base = `http://localhost:${(server.address() as AddressInfo).port}/api/clients`;
  const json = { 'content-type': 'application/json' };
  try {
    const before = await (await fetch(base)).json() as Array<{ id: number }>;
    const added = await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: 'Alan', email: 'alan@x.io' }) });
    assert.equal(added.status, 201);
    const { id } = await added.json() as { id: number };
    const bad = await fetch(base, { method: 'POST', headers: json, body: JSON.stringify({ name: 'No email' }) });
    assert.equal(bad.status, 422);
    assert.match(((await bad.json()) as { error: string }).error, /email/);
    const put = await fetch(`${base}/${id}`, { method: 'PUT', headers: json, body: JSON.stringify({ name: 'Alan T', email: 'alan@x.io' }) });
    assert.equal(((await put.json()) as { name: string }).name, 'Alan T');
    assert.equal((await fetch(`${base}/${id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await fetch(`${base}/${id}`)).status, 404);
    const after = await (await fetch(base)).json() as unknown[];
    assert.equal(after.length, before.length);
    assert.equal((await fetch(base.replace('clients', 'nope'))).status, 404);
  } finally {
    server.close();
  }
});

test('a page of another site cannot change the records or open the chat, and a body too big gets a 413', async () => {
  const server = createServer((req, res) => {
    void handleApi(req, res, new URL(req.url ?? '/', 'http://x')).then(ok => {
      if (!ok) res.writeHead(404).end();
    });
  });
  server.on('upgrade', (req, socket, head) => {
    if (!handleUpgrade(req, socket, head, new URL(req.url ?? '/', 'http://x'))) socket.destroy();
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = `http://${host}/api/clients`;
  const body = JSON.stringify({ name: 'Mallory', email: 'm@evil.example' });
  const post = (headers: Record<string, string>, b = body) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: b });
  const upgrade = (origin: string) => new Promise<number>((done, fail) => {
    const r = request(`http://${host}/api/chat?name=M`, {
      headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', origin },
    });
    r.on('upgrade', (res, socket) => { socket.destroy(); done(res.statusCode ?? 0); });
    r.on('response', res => { res.resume(); done(res.statusCode ?? 0); });
    r.on('error', fail);
    r.end();
  });
  try {
    const before = (await (await fetch(base)).json() as unknown[]).length;
    assert.equal((await post({ origin: 'http://evil.example' })).status, 403);
    assert.equal((await fetch(`${base}/1`, { method: 'DELETE', headers: { origin: 'http://evil.example' } })).status, 403);
    assert.equal((await (await fetch(base)).json() as unknown[]).length, before);
    const own = await post({ origin: `http://${host}` });
    assert.equal(own.status, 201);
    assert.equal((await post({}, JSON.stringify({ name: 'x', email: 'x@y.io', note: 'n'.repeat(70_000) }))).status, 413);
    assert.equal(await upgrade('http://evil.example'), 403);
    assert.equal(await upgrade(`http://${host}`), 101);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
