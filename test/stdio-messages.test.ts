// One message that is not JSON, sent to the language server, the debugger or the editor's client, is dropped
// and the ones after it still arrive: a bad frame does not stop the process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readMessages } from '../tools/stdio-messages.ts';

const frame = (body: string): string => `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
const BAD = frame('{"jsonrpc": "2.0", "method": ') + frame('null') + frame('7');

test('a frame that is not a JSON object is dropped and the next message still arrives', async () => {
  const input = new PassThrough();
  const got: unknown[] = [];
  const done = readMessages(input, msg => got.push(msg));
  input.end(BAD + frame('{"id": 1, "method": "initialize"}'));
  await done;
  assert.deepEqual(got, [{ id: 1, method: 'initialize' }]);
});

test("the editor's client drops a bad frame from the server and still gets the answer after it", async () => {
  const { rpc } = createRequire(import.meta.url)(join(import.meta.dirname, '..', 'editors', 'vscode', 'lsp-rpc.js'));
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough() });
  const told: string[] = [];
  const server = rpc(child, (method: string) => told.push(method));
  const answer = server.request('initialize', {});
  child.stdout.write(BAD + frame('{"method": "window/logMessage", "params": {}}') + frame('{"id": 1, "result": {"ok": true}}'));
  assert.deepEqual(await answer, { ok: true });
  assert.deepEqual(told, ['window/logMessage']);
});
