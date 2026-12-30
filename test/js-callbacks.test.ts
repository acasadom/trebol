// Trebol functions given to JavaScript modules as callbacks.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mold, form, errorField, type ObjectCell } from '../src/core/index.ts';
import { startHost, runSource } from '../src/host/index.ts';

const exec = promisify(execFile);
const fixtures = join(import.meta.dirname, 'fixtures');

function fsHost(errors: string[] = []) {
  return startHost({
    onError: e => errors.push(form(errorField(e, 'message'))),
    loader: { base: pathToFileURL(fixtures + '/').href, read: href => readFile(fileURLToPath(href), 'utf8') },
  });
}

const run = async (src: string, errors?: string[]) => mold(await runSource(fsHost(errors), `cb: import %callbacks.js ${src}`, 'x.trb'));

describe('Trebol functions as JavaScript callbacks', () => {
  test('a function arrives as an async function that runs it and gives its result', async () => {
    assert.equal(await run('cb/twice func [n] [n * 10] 4'), '[40 50]');
    assert.equal(await run('cb/kind func [] [1]'), '"function"');
  });

  test('arguments and results cross as JSON', async () => {
    assert.equal(await run('cb/twice func [n] [reduce [n "x" none]] 1'), '[[1 "x" none] [2 "x" none]]');
    assert.equal(await run('cb/twice func [n] [#(a: [1 "b"])] 1'), '[#(a: [1 "b"]) #(a: [1 "b"])]');
  });

  test('an integer past 2^53 crosses as a BigInt, each way, with every digit', async () => {
    assert.equal(await run('cb/kind 9007199254740993'), '"bigint"');
    assert.equal(await run('cb/kind 9007199254740991'), '"number"');
    assert.equal(await run('cb/same [9007199254740993 -9223372036854775808 #(id: 9223372036854775807)]'),
      '[9007199254740993 -9223372036854775808 #(id: 9223372036854775807)]');
    assert.equal(await run('cb/back func [n] [n + 1] 9007199254740993'), '9007199254740994');
  });

  test('missing arguments are none and extra ones are left out, as in JavaScript', async () => {
    assert.equal(await run('cb/with-args func [a b] [reduce [a b]]'), '[1 2]');
    assert.equal(await run('cb/with-args func [a b c d] [d]'), 'none');
    assert.equal(await run('cb/with-args func [] ["none taken"]'), '"none taken"');
  });

  test('a native is a callback too, and a function that gives nothing gives undefined', async () => {
    assert.equal(await run('cb/twice :negate 3'), '[-3 -4]');
    assert.equal(await run('cb/try-it func [] [()]'), 'none');
  });

  test('a callback kept by JavaScript can be called later, from another call', async () => {
    assert.equal(await run('total: 0 cb/keep func [n] [total: total + n] cb/fire 5 cb/fire 6 total'), '11');
  });

  test('an error in the callback rejects its promise, and JavaScript can catch it', async () => {
    const errors: string[] = [];
    assert.equal(await run('cb/try-it func [] [1 / 0]', errors), '"caught: attempt to divide by zero"');
    // the task failed, so it is reported all the same: what JavaScript does with the promise does not change that
    assert.deepEqual(errors, ['attempt to divide by zero']);
  });

  test('a reporter that fails does not leave the promise pending: JavaScript gets the original error', async () => {
    const script = `
      import { startHost, runSource } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/host/index.ts')).href)};
      import { mold } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/core/index.ts')).href)};
      import { readFile } from 'node:fs/promises';
      import { fileURLToPath } from 'node:url';
      const host = startHost({
        onError: () => { throw new Error('logger failed'); },
        loader: { base: ${JSON.stringify(pathToFileURL(fixtures + '/').href)}, read: h => readFile(fileURLToPath(h), 'utf8') },
      });
      console.log(mold(await runSource(host, 'cb: import %callbacks.js cb/try-it func [] [1 / 0]', 'x.trb')));
    `;
    const { stdout, stderr } = await exec(process.execPath, ['--input-type=module', '-e', script]);
    assert.match(stdout, /caught: attempt to divide by zero/);
    assert.match(stderr, /the error reporter failed: Error: logger failed/);
  });

  test('an ignored call is reported as a task error', async () => {
    // the test runner fails a test on any unhandled rejection, so this runs in a process of its own
    const script = `
      import { startHost, runSource } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/host/index.ts')).href)};
      import { form, errorField } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/core/index.ts')).href)};
      import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
      import { fileURLToPath } from 'node:url';
      const host = startHost({
        onError: e => console.log('reported:', form(errorField(e, 'message'))),
        loader: { base: ${JSON.stringify(pathToFileURL(fixtures + '/').href)}, read: h => readFile(fileURLToPath(h), 'utf8') },
      });
      await runSource(host, 'cb: import %callbacks.js cb/later func [x] [x / 0] 1 wait 0.05 print "still running"', 'x.trb');
    `;
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script]);
    assert.equal(stdout, 'reported: attempt to divide by zero\nstill running\n');
  });

  const reportedBy = (word: string, flags: string[] = []) => exec(process.execPath, [...flags, '--input-type=module', '-e', `
      import { startHost, runSource } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/host/index.ts')).href)};
      import { form, errorField } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/core/index.ts')).href)};
      import { readFile } from 'node:fs/promises';
      import { fileURLToPath } from 'node:url';
      const host = startHost({
        onError: e => console.log('reported:', form(errorField(e, 'message'))),
        loader: { base: ${JSON.stringify(pathToFileURL(fixtures + '/').href)}, read: h => readFile(fileURLToPath(h), 'utf8') },
      });
      process.on('exit', c => console.log('exit', c));
      await runSource(host, 'cb: import %callbacks.js cb/${word} func [x] [x / 0] 1 wait 0.05 print "still running"', 'x.trb');
    `]).then(r => ({ out: r.stdout, code: 0 }), (e: { stdout: string; code: number }) => ({ out: e.stdout, code: e.code }));

  for (const [word, what] of [['later-catch', 'caught directly'], ['later-then-ok-catch', 'caught down a chain'], ['later-then-catch', 'handled with then(ok, no)']]) {
    test(`a failure ${what} is reported as a task error, and the process goes on`, async () => {
      const r = await reportedBy(word!);
      assert.equal(r.out, 'reported: attempt to divide by zero\nstill running\nexit 0\n');
      assert.equal(r.code, 0);
    });
  }

  test('a call that chains only the success side is reported, and the chain it made is JavaScript\'s', async () => {
    const r = await reportedBy('later-then');
    assert.match(r.out, /^reported: attempt to divide by zero\n/); // Node then ends on the promise that then returned
  });

  test('a rejection that is not a callback\'s is left to the handler of the program', async () => {
    const script = `
      import { startHost, runSource } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/host/index.ts')).href)};
      import { readFile } from 'node:fs/promises';
      import { fileURLToPath } from 'node:url';
      process.on('unhandledRejection', r => console.log('program handler:', r.message));
      const host = startHost({
        onError: () => {},
        loader: { base: ${JSON.stringify(pathToFileURL(fixtures + '/').href)}, read: h => readFile(fileURLToPath(h), 'utf8') },
      });
      await runSource(host, 'cb: import %callbacks.js cb/later func [x] [x] 1', 'x.trb');
      Promise.reject(new Error('foreign'));
      await new Promise(r => setTimeout(r, 50));
      console.log('alive');
    `;
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script]);
    assert.equal(stdout, 'program handler: foreign\nalive\n');
  });

  for (const [mode, code, out] of [['warn', 0, 'alive'], ['none', 0, 'alive'], ['warn-with-error-code', 1, 'alive'], ['throw', 1, ''], ['strict', 1, '']] as const) {
    test(`a foreign rejection after a callback behaves as --unhandled-rejections=${mode} does`, async () => {
      const script = `
        import { startHost, runSource } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/host/index.ts')).href)};
        import { readFile } from 'node:fs/promises';
        import { fileURLToPath } from 'node:url';
        const host = startHost({
          onError: () => {},
          loader: { base: ${JSON.stringify(pathToFileURL(fixtures + '/').href)}, read: h => readFile(fileURLToPath(h), 'utf8') },
        });
        await runSource(host, 'cb: import %callbacks.js cb/later func [x] [x] 1', 'x.trb');
        Promise.reject(new Error('foreign'));
        await new Promise(r => setTimeout(r, 50));
        console.log('alive');
      `;
      const r = await exec(process.execPath, [`--unhandled-rejections=${mode}`, '--input-type=module', '-e', script])
        .then(x => ({ code: 0, stdout: x.stdout, stderr: x.stderr }),
          (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
      assert.equal(r.stdout.trim(), out);
      assert.equal(r.code, code);
      if (mode === 'warn' || mode === 'warn-with-error-code') assert.match(r.stderr, /foreign/);
    });
  }

  test('Node alone decides about a foreign rejection: the two-argument option form works and warns as Node alone does', async () => {
    const script = `
      import { startHost, runSource } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/host/index.ts')).href)};
      import { readFile } from 'node:fs/promises';
      import { fileURLToPath } from 'node:url';
      const host = startHost({
        onError: () => {},
        loader: { base: ${JSON.stringify(pathToFileURL(fixtures + '/').href)}, read: h => readFile(fileURLToPath(h), 'utf8') },
      });
      await runSource(host, 'cb: import %callbacks.js cb/later func [x] [x] 1', 'x.trb');
      Promise.reject(new Error('foreign'));
      await new Promise(r => setTimeout(r, 50));
      console.log('alive');
    `;
    const r = await exec(process.execPath, ['--unhandled-rejections', 'warn', '--input-type=module', '-e', script]);
    assert.equal(r.stdout.trim(), 'alive');
    assert.equal(r.stderr.match(/^\(node:\d+\) UnhandledPromiseRejectionWarning/gm)?.length ?? 0, 2); // what Node prints alone for one rejection: the error and the hint
  });

  test('a function inside a block crosses as JSON does, as null', async () => {
    assert.equal(await run('cb/kind [1]'), '"object"');
    await assert.rejects(runSource(fsHost(), 'cb: import %callbacks.js cb/twice reduce [:negate] 1', 'x.trb'),
      (e: ObjectCell) => form(errorField(e, 'id')) === 'js-error');
  });
});
