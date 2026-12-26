// The parts supplier of the tutorial against requests no tutorial page sends.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { startSupplier } from '../docs/_servers/supplier.ts';

/** The status line the supplier answers a raw request with. */
function raw(port: number, request: string): Promise<string> {
  return new Promise(resolve => {
    const s = connect(port, '127.0.0.1', () => s.write(request));
    let got = '';
    s.on('data', d => { got += d; });
    s.on('close', () => resolve(got === '' ? 'closed' : got.split('\r\n')[0]!));
    s.on('error', () => resolve('closed'));
  });
}

const get = (target: string): string => `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`;

test('a malformed URL gets a 400 and the supplier goes on answering', async () => {
  const server = await startSupplier(0);
  const port = (server.address() as AddressInfo).port;
  try {
    assert.equal(await raw(port, get('/parts/%E0%A4%A')), 'HTTP/1.1 400 Bad Request');
    assert.equal(await raw(port, get('http://[')), 'HTTP/1.1 400 Bad Request');
    assert.equal(await raw(port, `GET http://[ HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`), 'closed');
    assert.equal(await raw(port, get('/parts')), 'HTTP/1.1 200 OK');
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
