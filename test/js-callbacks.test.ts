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
    assert.deepEqual(errors, []);
  });

  test('an error nobody handles in JavaScript is reported as a task error', async () => {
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

  test('a function inside a block crosses as JSON does, as null', async () => {
    assert.equal(await run('cb/kind [1]'), '"object"');
    await assert.rejects(runSource(fsHost(), 'cb: import %callbacks.js cb/twice reduce [:negate] 1', 'x.trb'),
      (e: ObjectCell) => form(errorField(e, 'id')) === 'js-error');
  });
});
