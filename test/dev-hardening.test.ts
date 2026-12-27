// The dev server against requests no browser of the developer sends: bad URLs, hidden files, other host names, links out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDev } from '../tools/dev.ts';

/** The status line the server answers a raw request with ('closed' when it drops the connection). */
function raw(port: number, target: string, host = `localhost:${port}`): Promise<string> {
  return new Promise(resolve => {
    const s = connect(port, '127.0.0.1', () => s.write(`GET ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
    let got = '';
    s.on('data', d => { got += d; });
    s.on('close', () => resolve(got === '' ? 'closed' : got.split('\r\n')[0]!));
    s.on('error', () => resolve('closed'));
  });
}

function folder(): string {
  const app = mkdtempSync(join(tmpdir(), 'trebol-dev-'));
  writeFileSync(join(app, 'index.html'), '<html><head></head><body>ok</body></html>');
  return app;
}

test('a malformed URL gets a 400 and the server goes on serving', async () => {
  const dev = await startDev({ root: folder(), port: 0 });
  try {
    assert.equal(await raw(dev.port, '/%E0%A4%A'), 'HTTP/1.1 400 Bad Request');
    assert.equal(await raw(dev.port, 'http://['), 'HTTP/1.1 400 Bad Request');
    assert.equal(await raw(dev.port, '/'), 'HTTP/1.1 200 OK');
  } finally {
    await dev.close();
  }
});

test('hidden files and folders are not served', async () => {
  const app = folder();
  writeFileSync(join(app, '.env'), 'SECRET=1');
  mkdirSync(join(app, '.git'));
  writeFileSync(join(app, '.git', 'config'), '[core]');
  const dev = await startDev({ root: app, port: 0 });
  const base = `http://localhost:${dev.port}`;
  try {
    for (const path of ['/.env', '/.git/config', '/%2eenv', '/x/../.env']) {
      const res = await fetch(base + path);
      assert.equal(res.status, 403, path);
      assert.doesNotMatch(await res.text(), /SECRET|core/);
    }
    assert.equal((await fetch(`${base}/`)).status, 200);
  } finally {
    await dev.close();
  }
});

test('a request for another host name is refused, so a rebound DNS name cannot read the folder', async () => {
  const dev = await startDev({ root: folder(), port: 0 });
  try {
    assert.equal(await raw(dev.port, '/', 'evil.example'), 'HTTP/1.1 403 Forbidden');
    assert.equal(await raw(dev.port, '/', `evil.example:${dev.port}`), 'HTTP/1.1 403 Forbidden');
    for (const host of [`localhost:${dev.port}`, `127.0.0.1:${dev.port}`, `[::1]:${dev.port}`, `app.localhost:${dev.port}`]) {
      assert.equal(await raw(dev.port, '/', host), 'HTTP/1.1 200 OK', host);
    }
  } finally {
    await dev.close();
  }
});

test('an opened server takes any host name: other machines reach it by theirs', async () => {
  const dev = await startDev({ root: folder(), port: 0, open: true });
  try {
    assert.equal(await raw(dev.port, '/', 'my-laptop.lan'), 'HTTP/1.1 200 OK');
  } finally {
    await dev.close();
  }
});

test('a link in the folder that points out of it is not followed', async () => {
  const app = folder();
  const outside = mkdtempSync(join(tmpdir(), 'trebol-out-'));
  writeFileSync(join(outside, 'secret.txt'), 'SECRET');
  symlinkSync(join(outside, 'secret.txt'), join(app, 'leak.txt'));
  symlinkSync(outside, join(app, 'out'));
  writeFileSync(join(app, 'real.txt'), 'fine');
  symlinkSync(join(app, 'real.txt'), join(app, 'alias.txt'));
  const dev = await startDev({ root: app, port: 0 });
  const base = `http://localhost:${dev.port}`;
  try {
    assert.equal((await fetch(`${base}/leak.txt`)).status, 403);
    assert.equal((await fetch(`${base}/out/secret.txt`)).status, 403);
    assert.equal(await (await fetch(`${base}/alias.txt`)).text(), 'fine');
  } finally {
    await dev.close();
  }
});
