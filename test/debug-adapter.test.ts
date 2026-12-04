import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = new URL('../tools/cli.ts', import.meta.url).pathname;

/** A scripted DAP client over the real `trebol debug` process. */
function client() {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CLI, 'debug'], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = Buffer.alloc(0);
  const messages: any[] = [];
  const waiting: Array<() => void> = [];
  child.stdout.on('data', (c: Buffer) => {
    buf = Buffer.concat([buf, c]);
    for (;;) {
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const len = Number(/Content-Length: (\d+)/.exec(buf.subarray(0, end).toString())![1]);
      if (buf.length < end + 4 + len) return;
      messages.push(JSON.parse(buf.subarray(end + 4, end + 4 + len).toString()));
      buf = buf.subarray(end + 4 + len);
      waiting.splice(0).forEach(w => w());
    }
  });
  let seq = 1;
  const next = async (pred: (m: any) => boolean): Promise<any> => {
    for (;;) {
      const i = messages.findIndex(pred);
      if (i >= 0) return messages.splice(i, 1)[0];
      await new Promise<void>(r => waiting.push(r));
    }
  };
  return {
    async request(command: string, args: object = {}): Promise<any> {
      const s = seq++;
      child.stdin.write(frame({ seq: s, type: 'request', command, arguments: args }));
      return next(m => m.type === 'response' && m.request_seq === s);
    },
    event: (name: string) => next(m => m.type === 'event' && m.event === name),
    close: () => child.kill(),
  };
}

function frame(msg: object): string {
  const body = JSON.stringify(msg);
  return `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

const PROG = [
  'add1: func [n] [',   // 1
  '  r: n + 1',         // 2
  '  r',                // 3
  ']',                  // 4
  'x: add1 1',          // 5
  'print "hello"',      // 6
  'y: add1 x',          // 7
].join('\n');

describe('trebol debug (DAP on stdio)', () => {
  test('breakpoint, stack, variables, evaluate, step, continue, output, end', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trebol-dap-'));
    const file = join(dir, 'prog.trb');
    writeFileSync(file, PROG);
    const c = client();
    try {
      const init = await c.request('initialize', { adapterID: 'trebol' });
      assert.equal(init.success, true);
      await c.event('initialized');
      assert.equal((await c.request('launch', { program: file })).success, true);
      const bp = await c.request('setBreakpoints', { source: { path: file }, breakpoints: [{ line: 2 }] });
      assert.deepEqual(bp.body.breakpoints, [{ verified: true, line: 2 }]);
      await c.request('setExceptionBreakpoints', { filters: ['uncaught'] });
      await c.request('configurationDone');

      let stop = await c.event('stopped');
      assert.equal(stop.body.reason, 'breakpoint');
      const st = await c.request('stackTrace', { threadId: 1 });
      assert.deepEqual(st.body.stackFrames.map((f: any) => `${f.name}:${f.line}`), ['add1:2', '(script):5']);
      assert.equal(st.body.stackFrames[0].source.path, file);

      const sc = await c.request('scopes', { frameId: 0 });
      assert.deepEqual(sc.body.scopes.map((s: any) => s.name), ['Locals', 'Globals']);
      const loc = await c.request('variables', { variablesReference: sc.body.scopes[0].variablesReference });
      assert.equal(loc.body.variables[0].name, 'n');
      assert.equal(loc.body.variables[0].value, '1');
      const glob = await c.request('variables', { variablesReference: sc.body.scopes[1].variablesReference });
      assert.deepEqual(glob.body.variables.map((v: any) => v.name), ['add1']);

      const ev = await c.request('evaluate', { expression: 'n + 41', frameId: 0 });
      assert.equal(ev.body.result, '42');
      assert.equal((await c.request('evaluate', { expression: '1 / 0', frameId: 0 })).success, false);

      await c.request('stepOut');
      stop = await c.event('stopped');
      assert.equal(stop.body.reason, 'step');
      assert.equal((await c.request('stackTrace', {})).body.stackFrames[0].line, 6);

      await c.request('next');
      const out = await c.event('output');
      assert.equal(out.body.output, 'hello\n');
      await c.event('stopped');
      await c.request('continue');
      stop = await c.event('stopped'); // the breakpoint again, in the second call
      assert.equal(stop.body.reason, 'breakpoint');
      await c.request('continue');
      assert.equal((await c.event('exited')).body.exitCode, 0);
      await c.event('terminated');
      await c.request('disconnect');
    } finally {
      c.close();
    }
  });

  test('an uncaught error stops with its message, then the program fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trebol-dap-'));
    const file = join(dir, 'bad.trb');
    writeFileSync(file, 'f: func [a] [\n  a / 0\n]\nf 1\n');
    const c = client();
    try {
      await c.request('initialize', {});
      await c.request('launch', { program: file });
      await c.request('setExceptionBreakpoints', { filters: ['uncaught'] });
      await c.request('configurationDone');
      const stop = await c.event('stopped');
      assert.equal(stop.body.reason, 'exception');
      assert.match(stop.body.text, /zero/i);
      await c.request('continue');
      assert.equal((await c.event('exited')).body.exitCode, 1);
    } finally {
      c.close();
    }
  });
});
