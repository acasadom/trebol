// Host tests: tasks, timers and the network against a local server.
// Includes the phase 2 gate: a fetch inside parse does not block the host.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { K, spell, mold, form, errorField, native, value, type ObjectCell } from '../src/core/index.ts';
import { fileHandle, saver, dispositionName } from '../src/host/net.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { startHost, startUi, runSource, output, page } from '../src/host/index.ts';
import { consoleHost } from '../tools/console.ts';

let server: Server;
let base = '';
const lines: string[] = [];
output.line = text => lines.push(text);

/** Minimal WebSocket server side: handshake, then echo text frames back upper-cased. */
function upgrade(req: { headers: Record<string, string | string[] | undefined> }, socket: Duplex): void {
  const key = String(req.headers['sec-websocket-key']);
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const send = (text: string) => {
    const payload = Buffer.from(text);
    socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
  };
  send('{"hello": "world"}');
  socket.on('data', (buf: Buffer) => {
    const op = buf[0]! & 0x0f;
    if (op === 8) {
      socket.end(Buffer.from([0x88, 0]));
      return;
    }
    const len = buf[1]! & 0x7f;
    const mask = buf.subarray(2, 6);
    const data = Buffer.from(buf.subarray(6, 6 + len).map((b, i) => b ^ mask[i % 4]!));
    send(data.toString().toUpperCase());
  });
}

// requests to /slow being answered now, and the most there were at once
let slowNow = 0;
let slowMost = 0;
const streamCalls: Record<string, number> = {};

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    switch (url.pathname) {
      case '/clients':
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('[{"id": 1853920394857203841, "name": "Ana"}, {"id": 2, "name": "Luis"}]');
        return;
      case '/slow':
        slowMost = Math.max(slowMost, ++slowNow);
        setTimeout(() => {
          slowNow--;
          json(200, { word: url.searchParams.get('w') });
        }, 60);
        return;
      case '/never':
        return; // never answers
      case '/missing':
        json(404, { error: 'not here' });
        return;
      case '/big': {
        // 4 parts of 1000 bytes, a little apart, so the progress can be seen
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '4000' });
        let n = 0;
        const part = (): void => {
          res.write(Buffer.alloc(1000, 65));
          if (++n < 4) setTimeout(part, 120); else res.end();
        };
        part();
        return;
      }
      case '/echo': {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => json(200, { method: req.method, type: req.headers['content-type'] ?? '', body, auth: req.headers['authorization'] ?? '', query: url.search }));
        return;
      }
      case '/report': {
        // a POST answered with a file, as a report is
        const name = url.searchParams.get('name');
        const head: Record<string, string> = { 'content-type': 'application/pdf' };
        if (name === 'accents') head['content-disposition'] = `attachment; filename="informe.pdf"; filename*=UTF-8''${encodeURIComponent('Año fiscal.pdf')}`;
        if (name === 'plain') head['content-disposition'] = 'attachment; filename="march \\"A\\".pdf"';
        if (name === 'refused') {
          json(403, { error: 'not allowed' });
          return;
        }
        res.writeHead(200, head);
        res.end(Buffer.from('%PDF-1.7'));
        return;
      }
      case '/typed':
        // bytes that are not UTF-8, with the type asked
        res.writeHead(200, { 'content-type': url.searchParams.get('type')! });
        res.end(Buffer.from([0x50, 0x4b, 0xff, 0x41]));
        return;
      case '/said-json': {
        // a body the server calls JSON, whatever it is, with the status asked
        res.writeHead(Number(url.searchParams.get('status') ?? 200), { 'content-type': 'application/json; charset=utf-8' });
        res.end(url.searchParams.get('body') ?? '');
        return;
      }
      case '/text':
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('plain text');
        return;
      case '/again': {
        // the first stream gives an id and ends; the next ones say the id they were sent and stay open
        const n = streamCalls.again = (streamCalls.again ?? 0) + 1;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        if (n === 1) res.end('retry: 20\nid: 7\ndata: one\n\n');
        else res.write(`data: ${req.headers['last-event-id']}\n\n`);
        return;
      }
      case '/cr-end': {
        // lines that end in CR alone, the last block right at the end of the stream; the next one stays open
        const n = streamCalls.crEnd = (streamCalls.crEnd ?? 0) + 1;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        if (n === 1) res.end('data: a\r\rid: 9\rretry: 20\rdata: last\r\r');
        else res.write(`data: ${req.headers['last-event-id']}\n\n`);
        return;
      }
      case '/refuse':
        res.writeHead(Number(url.searchParams.get('status')));
        res.end();
        return;
      case '/flaky': {
        const n = streamCalls.flaky = (streamCalls.flaky ?? 0) + 1;
        if (n === 1) {
          res.writeHead(503);
          res.end();
          return;
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ok\n\n');
        return;
      }
      case '/echo-events':
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify({ token: req.headers['x-token'], a: url.searchParams.get('a'), last: req.headers['last-event-id'] })}\n\n`);
        return;
      case '/events':
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: {"n": 1}\n\n');
        res.write('event: note\ndata: two\n\n');
        setTimeout(() => res.end('data: 3\n\n'), 20);
        return;
    }
    res.writeHead(500);
    res.end();
  });
  server.on('upgrade', (req, socket) => upgrade(req, socket));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

async function ev(src: string): Promise<string> {
  const host = startHost({ onError: () => {} });
  const v = await runSource(host, `base: ${base}\n${src}`);
  return mold(v);
}

async function evErr(src: string): Promise<string> {
  const host = startHost({ onError: () => {} });
  try {
    const v = await runSource(host, `base: ${base}\n${src}`);
    return assert.fail(`expected an error, got ${mold(v)}`);
  } catch (e) {
    return form(errorField(e as ObjectCell, 'id'));
  }
}

describe('tasks and timers', () => {
  test('a wait of 30 days waits: it does not end at once as a setTimeout of that many milliseconds would', async () => {
    assert.equal(await ev('done: false t: spawn [wait 720:00 done: true] wait 0.05 cancel t done'), 'false');
  });

  test('wait pauses only the task', async () => {
    assert.equal(await ev('t: spawn [wait 0.02 "late"] r: copy [] append r "early" append r wait t r'), '["early" "late"]');
  });

  test('cancel stops a waiting task', async () => {
    assert.equal(await ev('t: spawn [wait 10] cancel t e: try [wait t] e/id'), 'cancelled');
  });

  test('delay and every run blocks later', async () => {
    assert.equal(await ev('n: 0 tm: every 0.005 [n: n + 1] wait 0.06 cancel tm n > 2'), 'true');
    assert.equal(await ev('x: 1 delay 0.01 [x: 2] wait 0.03 x'), '2');
  });

  test('now: whole seconds unless /precise, and one part with a refinement', async () => {
    assert.equal(await ev('t: now/time t = round t'), 'true');
    assert.equal(await ev('d: now all [d/date = now/date d/year = now/year 1 <= now/weekday 7 >= now/weekday]'), 'true');
    assert.equal(await ev('d: now/utc d/zone'), '0:00');
    assert.equal(await ev('d: now/date none? d/time'), 'true');
  });

  test('help explains a function from its spec; ?? and source print a word', async () => {
    lines.length = 0;
    await ev('tax: func ["Adds the tax." amount [money!] "Before tax" /rate pct [percent!] return: [money!]] [amount] help tax');
    assert.deepEqual(lines, [
      'USAGE:', '    TAX amount', '',
      'DESCRIPTION:', '    Adds the tax.', '    TAX is a function! value.', '',
      'ARGUMENTS:', '    amount -- Before tax (money!)', '',
      'REFINEMENTS:', '    /rate', '        pct (percent!)', '',
      'RETURNS:', '    money!',
    ]);
    lines.length = 0;
    await ev('help +  b: [1 2] help b  help nothing-here  ?? b  f: func [x] [x * 2] source f  source add');
    assert.deepEqual(lines.slice(0, 2), ['USAGE:', '    a + b']);
    assert.deepEqual(lines.slice(-5), [
      'B is a block! of value: [1 2]', 'NOTHING-HERE has no value.', 'b: [1 2]',
      'f: func [x] [x * 2]', 'add: native ["The sum of two values." a [number! money! time! pair! date!] b [number! money! time! pair! date!]]',
    ]);
  });

  test('print goes to the host output', async () => {
    lines.length = 0;
    await ev('print ["a" 1 + 1]');
    assert.deepEqual(lines, ['a 2']);
  });
});

describe('http', () => {
  test('fetch returns JSON as maps and blocks, with exact 64-bit ids', async () => {
    assert.equal(await ev('c: fetch base/clients c/1/id'), '1853920394857203841');
    assert.equal(await ev('c: fetch base/clients c/2/name'), '"Luis"');
  });

  test('text answers come back as strings', async () => {
    assert.equal(await ev('fetch base/text'), '"plain text"');
    for (const type of ['application/xml', 'image/svg+xml; charset=utf-8', 'application/atom+xml']) {
      assert.equal(await ev(`string? fetch join base/typed "?type=${encodeURIComponent(type)}"`), 'true', type);
    }
  });

  test('a file whose type only mentions xml comes back as binary', async () => {
    const excel = encodeURIComponent('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(await ev(`fetch join base/typed "?type=${excel}"`), '#{504BFF41}');
  });

  test('fetch/with: method, JSON body and headers', async () => {
    const r = await ev(`r: fetch/with base/echo [
      method: 'post body: make map! [name "Ana"]
      headers: reduce ["Authorization" rejoin ["Bearer " "t0k"]]
    ] reduce [r/method r/type r/body r/auth]`);
    assert.equal(r, '["POST" "application/json" {{"name":"Ana"}} "Bearer t0k"]');
  });

  test('files the user chose: read-file and multipart', async () => {
    native('test-file', '["A file handle for the tests." ]', () => value(fileHandle(new File(['hello'], 'note.txt', { type: 'text/plain' }))));
    assert.equal(await ev('to string! read-file test-file'), '"hello"');
    const r = await ev(`f: test-file  r: fetch/with base/echo [multipart: reduce ['doc f 'title "Notes"]] reduce [r/type r/body]`);
    assert.match(r, /multipart\/form-data/);
    assert.match(r, /name="doc"; filename="note.txt"[^]*hello[^]*name="title"[^]*Notes/);
    assert.equal(await evErr('read-file none'), 'expect-arg');
  });

  test('to-csv/language writes dates and amounts as the language does', async () => {
    const rows = '[#(id: 12345 due: 11-Nov-2026 at: 11-Nov-2026/9:30 total: EUR$1250.5 rate: 1.5)]';
    assert.equal(await ev(`to-csv/language ${rows} 'es`), '{id;due;at;total;rate\n12345;11/11/2026;11/11/2026 9:30;1250,50\u00a0€;1,5\n}');
    assert.equal(await ev(`to-csv/language ${rows} "en-GB"`), '{id,due,at,total,rate\n12345,11/11/2026,11/11/2026 9:30,"€1,250.50",1.5\n}');
    assert.equal(await ev(`to-csv/language/with ${rows} 'es #"|"`), '{id|due|at|total|rate\n12345|11/11/2026|11/11/2026 9:30|1250,50\u00a0€|1,5\n}');
    assert.equal(await ev(`to-csv/language [["a" 1]] 'es`), '{a;1\n}');
  });

  test('browse opens an address and the clipboard takes and gives text', async () => {
    const was = { ...page };
    const opened: string[] = [];
    let board: string | null = null;
    page.open = url => opened.push(url) > 0;
    page.writeClipboard = s => { board = s; return Promise.resolve(true); };
    page.readClipboard = () => Promise.resolve(board);
    try {
      assert.equal(await ev('read-clipboard'), 'none');
      assert.equal(await ev('browse https://example.org/a?b=1 browse %help.html'), '');
      assert.deepEqual(opened, ['https://example.org/a?b=1', 'help.html']);
      // an address that would run code in the page is refused; a file! named like one stays a file
      assert.equal(await evErr('browse to url! "javascript:alert(1)"'), 'no-browse');
      assert.equal(await evErr('browse to url! "JavaScript:alert(1)"'), 'no-browse');
      assert.equal(await evErr('browse to url! "data:text/html,<b>x</b>"'), 'no-browse');
      assert.equal(await ev('browse mailto:ana@example.org browse to file! "javascript:alert(1)"'), '');
      assert.deepEqual(opened.slice(2), ['mailto:ana@example.org', './javascript:alert(1)']);
      assert.equal(await ev('write-clipboard "Año 2026"'), 'true');
      assert.equal(await ev('read-clipboard'), '"Año 2026"');
      page.writeClipboard = () => Promise.resolve(false);
      assert.equal(await ev('write-clipboard "x"'), 'false');
      page.open = () => false;
      page.readClipboard = () => null;
      assert.equal(await evErr('browse http://x.es'), 'no-browse');
      assert.equal(await evErr('read-clipboard'), 'no-clipboard');
    } finally {
      Object.assign(page, was);
    }
  });

  test('download hands the browser a file', async () => {
    const saved: Array<[string, Blob]> = [];
    const save = saver.save;
    saver.save = (name, blob) => saved.push([name, blob]) > 0;
    try {
      assert.equal(await ev('download %out/clients.csv to-csv [["Name"] ["Ávila"]]'), '%out/clients.csv');
      assert.equal(await ev('download "logo.png" #{89504E47}'), '"logo.png"');
      assert.equal(saved[0]![0], 'clients.csv');
      assert.equal(saved[0]![1].type, 'text/csv;charset=utf-8');
      // a byte order mark first, so spreadsheets read the accent
      assert.deepEqual([...new Uint8Array(await saved[0]![1].arrayBuffer())].slice(0, 3), [0xef, 0xbb, 0xbf]);
      // text() drops the mark
      assert.equal(await saved[0]![1].text(), 'Name\nÁvila\n');
      assert.equal(saved[1]![1].type, 'image/png');
      assert.equal(saved[1]![1].size, 4);
      assert.equal(await evErr('download "" "x"'), 'bad-file');
    } finally {
      saver.save = save;
    }
    assert.equal(await evErr('download %a.txt "x"'), 'no-download');
  });

  test('save gives the user a file that load reads back, written as its suffix says', async () => {
    const saved: Array<[string, Blob]> = [];
    const save = saver.save;
    saver.save = (name, blob) => saved.push([name, blob]) > 0;
    try {
      await ev('save %board.trb [order 7 #[none] 12-Nov-2026]');
      await ev('save/all %one.trb "x"');
      await ev('save %board.JSON #(bike: "Road")');
      await ev('save %rows.csv [["a" 1]]');
      await ev('save %p.xml [part "Chain" none]');
      assert.deepEqual(await Promise.all(saved.map(([n, b]) => b.text().then(t => `${n}: ${t}`))), [
        'board.trb: order 7 #[none] 12-Nov-2026\n',
        'one.trb: "x"\n',
        'board.JSON: {"bike":"Road"}',
        'rows.csv: a,1\n',
        'p.xml: <part>Chain</part>',
      ]);
      assert.equal(saved[0]![1].type, 'text/plain;charset=utf-8');
    } finally {
      saver.save = save;
    }
    assert.equal(await ev('load save none [a #[none] $1.50]'), '[a none $1.50]');
    assert.equal(await ev('none? second load save none [a #[none]]'), 'true');
  });

  test('compress and decompress give the bytes back, and read what R3 writes', async () => {
    for (const m of ['gzip', 'zlib', 'deflate']) {
      assert.equal(await ev(`to string! decompress compress "ñandú ñandú" '${m} '${m}`), '"ñandú ñandú"');
      assert.equal(await ev(`(decompress compress #{00FF01} '${m} '${m}) = #{00FF01}`), 'true');
    }
    assert.equal(await ev(`binary? compress "x" 'gzip`), 'true');
    // written by R3 (Oldes): compress "hola hola hola" 'gzip
    assert.equal(await ev(`to string! decompress #{1F8B08000000000002FFCBC8CF4954C880110047EE085A0E000000} 'gzip`), '"hola hola hola"');
    assert.equal(await evErr(`decompress #{0102} 'zlib`), 'bad-compression');
    assert.equal(await evErr(`compress "x" 'lzma`), 'bad-method');
  });

  test('download saves an answer of the server under the name it gives', async () => {
    const saved: Array<[string, Blob]> = [];
    const save = saver.save;
    saver.save = (name, blob) => saved.push([name, blob]) > 0;
    const post = (q: string) => `fetch/with join base/report "?name=${q}" [method: 'post body: #(year: 2026) full: true]`;
    try {
      assert.equal(await ev(`download %informe.pdf ${post('accents')}`), '%Año%20fiscal.pdf');
      assert.equal(saved[0]![0], 'Año fiscal.pdf');
      assert.equal(saved[0]![1].type, 'application/pdf');
      assert.equal(await saved[0]![1].text(), '%PDF-1.7');
      assert.equal(await ev(`download "x.pdf" ${post('plain')}`), '{march "A".pdf}');
      // no name from the server: the one given
      assert.equal(await ev(`download %out/informe.pdf ${post('none')}`), '%out/informe.pdf');
      assert.equal(saved[2]![0], 'informe.pdf');
      assert.equal(await evErr(`download %x.pdf ${post('refused')}`), 'http');
      assert.equal(saved.length, 3);
      assert.equal(await evErr('download %x.pdf make object! [a: 1]'), 'bad-answer');
    } finally {
      saver.save = save;
    }
  });

  test('content-disposition names', () => {
    assert.equal(dispositionName(`attachment; filename*=UTF-8''%C3%B1u.pdf; filename="nu.pdf"`), 'ñu.pdf');
    assert.equal(dispositionName(`attachment; filename*=iso-8859-1'es'%F1u.pdf`), 'ñu.pdf');
    assert.equal(dispositionName('attachment; filename=plain.csv'), 'plain.csv');
    assert.equal(dispositionName('inline'), '');
  });

  test('query adds names and values to the URL', async () => {
    assert.equal(await ev('r: fetch/with base/echo [query: #(q: "café ñ" page: 2)] r/query'), '"?q=caf%C3%A9%20%C3%B1&page=2"');
    assert.equal(await ev('r: fetch/with join base/echo "?a=1#top" [query: [b 2]] r/query'), '"?a=1&b=2"');
    assert.equal(await ev('r: fetch/with base/echo [query: #()] r/query'), '""');
    assert.equal(await evErr('fetch/with base/echo [query: [1 2]]'), 'bad-query');
  });

  test('cookies go to the server of the page, to every server, or to none', async () => {
    const sent: Array<RequestCredentials | undefined> = [];
    const real = globalThis.fetch;
    globalThis.fetch = (url, init) => { sent.push(init?.credentials); return real(url, init); };
    try {
      for (const o of ['[]', '[cookies: yes]', '[cookies: no]']) await ev(`fetch/with base/echo ${o}`);
    } finally {
      globalThis.fetch = real;
    }
    assert.deepEqual(sent, ['same-origin', 'include', 'omit']);
  });

  test('progress runs a block with done and total, and fills a face', async () => {
    const r = await ev(`
      seen: copy []
      data: fetch/with base/big [progress: [append/only seen reduce [done total]]]
      wait 0.05
      reduce [length? data first seen last seen 2 < length? seen]`);
    assert.equal(r, '[4000 [0 4000] [4000 4000] true]');
    const f = await ev(`
      bar: make object! [style: 'progress value: none]
      up: make object! [style: 'upload sent: none]
      fetch/with base/big [progress: bar]
      fetch/with base/big [progress: up]
      wait 0.05
      reduce [bar/value up/sent]`);
    // a bar stays full; an upload hides its bar once the request is over
    assert.equal(f, '[1.0 none]');
  });

  test('form posts', async () => {
    assert.equal(await ev('r: fetch/with base/echo [form: [a 1 b "x y"]] r/body'), '"a=1&b=x+y"');
  });

  test('a timeout of 30 days does not end the request at once', async () => {
    assert.equal(await ev('done: false t: spawn [attempt [fetch/with base/never [timeout: 720:00]] done: true] wait 0.05 cancel t done'), 'false');
  });

  test('HTTP errors, timeouts and cancellation are catchable errors', async () => {
    assert.equal(await evErr('fetch base/missing'), 'http');
    assert.equal(await evErr('fetch/with base/never [timeout: 0.05]'), 'timeout');
    assert.equal(await ev('t: spawn [fetch base/never] wait 0.02 cancel t e: try [wait t] e/id'), 'cancelled');
    assert.equal(await ev('r: fetch/with base/missing [full: true] r/status'), '404');
    assert.equal(await evErr('fetch/with base/missing [full: false]'), 'http');
  });

  test('a body said to be JSON that is not is an error, an empty one is an empty string', async () => {
    const said = (body: string, status = 200) => `(join base {/said-json?status=${status}&body=${encodeURIComponent(body)}})`;
    for (const body of ['{"a": 1,,', '<html>oops</html>', '[1 2]', '"open']) {
      assert.equal(await evErr(`fetch ${said(body)}`), 'bad-json', body);
      assert.equal(await evErr(`fetch/with ${said(body)} [full: true]`), 'bad-json', body);
    }
    assert.match(await ev(`e: try [fetch ${said('{"a": 1,,')}] e/message`), /says it is JSON but is not: invalid JSON at/);
    assert.equal(await ev(`fetch ${said('')}`), '""');
    assert.equal(await ev(`fetch ${said('  ')}`), '"  "');
    assert.equal(await ev(`r: fetch/with ${said('', 204)} [full: true] r/body`), '""');
    assert.equal(await ev(`fetch ${said('{"a": 1}')}`), '#(a: 1)');
    // a failed answer: its status is the error; with full the text stays to be read
    assert.equal(await evErr(`fetch ${said('<html>down</html>', 502)}`), 'http');
    assert.equal(await ev(`r: fetch/with ${said('<html>down</html>', 502)} [full: true] r/body`), '"<html>down</html>"');
  });

  test('requests run concurrently', async () => {
    // counted by the server, not timed: a slow machine (coverage, CI) must not make it fail
    slowMost = 0;
    await ev('a: spawn [fetch base/slow] b: spawn [fetch base/slow] wait [a b]');
    assert.equal(slowMost, 2, 'the two requests should be open at the same time');
  });
});

describe('streams', () => {
  test('server-sent events', async () => {
    const r = await ev(`got: copy []
      feed: open-events base/events
      on-message feed [append/only got reduce [event value]]
      wait 0.08 close feed got`);
    assert.equal(r, '[[message #(n: 1)] [note "two"] [message "3"]]');
  });

  test('a stream that ends opens again on the same handle, with Last-Event-ID, and on-open says so', async () => {
    const r = await ev(`got: copy []
      s: open-events base/again
      on-open s [append got reconnected]
      on-message s [append/only got reduce [value id]]
      wait 0.15 close-stream s got`);
    assert.equal(r, '[false ["one" "7"] true ["7" "7"]]');
  });

  test('a block that ends in CR at the very end of a stream is delivered, with its id kept for the next one', async () => {
    const r = await ev(`got: copy []
      s: open-events base/cr-end
      on-message s [append/only got reduce [value id]]
      wait 0.15 close-stream s got`);
    assert.equal(r, '[["a" none] ["last" "9"] ["9" "9"]]');
  });

  test('a 4xx stops the stream with on-error and on-close; a 204 only closes it', async () => {
    const r = await ev(`got: copy []
      s: open-events base/refuse?status=401
      on-error s [append got reduce [status attempt]]
      on-close s [append got 'closed]
      t: open-events base/refuse?status=204
      on-error t [append got 'error]
      on-close t [append got value]
      wait 0.1 got`);
    assert.ok(r === '[401 1 closed 204]' || r === '[204 401 1 closed]', r);
  });

  test('a server error is one failed attempt: on-error, then it tries again after a second', async () => {
    const r = await ev(`got: copy []
      s: open-events base/flaky
      on-error s [append got reduce [status attempt]]
      on-open s [append got reconnected]
      on-message s [append got value]
      wait 1.3 close-stream s got`);
    assert.equal(r, '[503 1 false "ok"]');
  });

  test('open-events/with sends headers, query and last-id; reconnect: no ends it with on-close', async () => {
    const r = await ev(`got: copy []
      s: open-events/with base/echo-events [headers: [x-token "abc"] query: [a 1] last-id: 5 reconnect: no]
      on-message s [append got value]
      on-close s [append got 'closed]
      wait 0.08 got`);
    assert.equal(r, '[#(token: "abc" a: "1" last: "5") closed]');
  });

  test('close-stream runs on-close of a stream of events', async () => {
    const r = await ev(`got: copy []
      s: open-events base/again
      on-close s [append got 'closed]
      wait 0.03 close-stream s wait 0.01 got`);
    assert.equal(r, '[closed]');
  });

  test('websocket: messages, send and JSON', async () => {
    const ws = base.replace('http', 'ws');
    const r = await ev(`got: copy []
      live: open-socket ${ws}/live
      on-message live [append/only got value]
      wait 0.02
      send live "ping"
      wait 0.03 close live got`);
    assert.equal(r, '[#(hello: "world") "PING"]');
  });
});

describe('modules and storage', () => {
  const fixtures = join(import.meta.dirname, 'fixtures');
  const fsHost = () => startHost({
    onError: () => {},
    loader: { base: pathToFileURL(fixtures + '/').href, read: href => readFile(fileURLToPath(href), 'utf8') },
  });

  test('import loads each file once, resolves relative paths and sets exports', async () => {
    const host = fsHost();
    const src = await readFile(join(fixtures, 'main.trb'), 'utf8');
    const v = await runSource(host, src, 'main.trb');
    assert.equal(mold(v), '[$121.00 21% 1 1]');
  });

  test('an export that is not defined is an error', async () => {
    const host = fsHost();
    await assert.rejects(runSource(host, 'import %broken.trb', 'x.trb'), (e: ObjectCell) => form(errorField(e, 'id')) === 'bad-export');
    await assert.rejects(runSource(host, 'import %missing.trb', 'x.trb'), (e: ObjectCell) => form(errorField(e, 'id')) === 'cannot-open');
  });

  test('import of a word is a package from node_modules, found going up from the importing file', async () => {
    const files: Record<string, string> = {
      'http://site/node_modules/trebol-x/package.json': '{"name": "trebol-x", "trebol": "lib/x.trb"}',
      'http://site/node_modules/trebol-x/lib/x.trb': 'Trebol [exports: [hello]]\nparts: import %parts.trb\nhello: does [rejoin ["hi " parts/n]]',
      'http://site/node_modules/trebol-x/lib/parts.trb': 'Trebol []\nn: 7',
      'http://site/app/node_modules/plain/package.json': '{"name": "plain"}',
      'http://site/app/node_modules/broken/package.json': '{',
    };
    const asked: string[] = [];
    const host = startHost({
      onError: () => {},
      loader: {
        base: 'http://site/app/page.html',
        read: async href => {
          asked.push(href);
          const src = files[href];
          if (src === undefined) throw new Error('HTTP 404');
          return src;
        },
      },
    });
    const v = await runSource(host, `m: import 'trebol-x  reduce [hello  same? m import 'trebol-x]`, 'http://site/app/sub/main.trb');
    assert.equal(mold(v), '["hi 7" true]');
    // the folder of the file first, then each one above it
    assert.deepEqual(asked.slice(0, 3), [
      'http://site/app/sub/node_modules/trebol-x/package.json',
      'http://site/app/node_modules/trebol-x/package.json',
      'http://site/node_modules/trebol-x/package.json',
    ]);
    const message = async (src: string) => {
      try {
        await runSource(host, src, 'http://site/app/main.trb');
        return 'no error';
      } catch (e) {
        return form(errorField(e as ObjectCell, 'message'));
      }
    };
    assert.equal(await message(`import 'plain`), 'plain is not a Trebol package: its package.json has no "trebol" file');
    assert.equal(await message(`import 'broken`), 'the package.json of broken is not JSON');
    assert.equal(await message(`import 'nope`), 'cannot find the package nope: no node_modules/nope/package.json');
    assert.equal(await message(`import 'Bad!`), 'Bad! is not the name of a package');
  });

  test('parts: in a module header are files of the same module, each part first and then its own body', async () => {
    const files: Record<string, string> = {
      'http://site/shop.trb': 'Trebol [exports: [total] parts: [%shop/prices.trb %shop/sum.trb]]\nready: tax? 10',
      'http://site/shop/prices.trb': 'Trebol [title: "Prices"]\nprices: [3 4]\ntax?: func [n] [n + rate]',
      'http://site/shop/sum.trb': 'rate: 1\nexport total: does [(add prices/1 prices/2) + ready]',
      'http://site/bad.trb': 'Trebol [parts: %one.trb]\n1',
      'http://site/fails.trb': 'Trebol [parts: [%fails/part.trb]]\n1',
      'http://site/fails/part.trb': 'x: 1\nx / 0',
    };
    const host = startHost({
      onError: () => {},
      loader: { base: 'http://site/', read: async href => files[href] ?? Promise.reject(new Error('HTTP 404')) },
    });
    const v = await runSource(host, 'm: import %shop.trb reduce [total m/ready m/rate]', 'http://site/main.trb');
    assert.equal(mold(v), '[18 11 1]');
    await assert.rejects(runSource(host, 'import %bad.trb', 'http://site/main.trb'),
      (e: ObjectCell) => form(errorField(e, 'message')) === 'parts: takes a block of files');
    await assert.rejects(runSource(host, 'import %nope.trb', 'http://site/main.trb'), (e: ObjectCell) => form(errorField(e, 'id')) === 'cannot-open');
    // an error in a part says the part's file and line
    await assert.rejects(runSource(host, 'import %fails.trb', 'http://site/main.trb'),
      (e: ObjectCell) => form(errorField(e, 'at')) === 'http://site/fails/part.trb:2:1');
  });

  test('export marks words in the module body, as R3', async () => {
    const host = fsHost();
    const v = await runSource(host, 'm: import %marked.trb reduce [double 2 triple 2 m/hidden value? \'hidden words-of m]', 'x.trb');
    assert.equal(mold(v), '[4 6 7 false [double triple hidden]]');
  });

  test('import of a .js gives its functions, named as Trebol names words, and its values', async () => {
    const host = fsHost();
    const v = await runSource(host, `js: import %tools.js
      reduce [js/add-up 2 3 js/shout "hi" js/later [1 "a"] js/nothing js/version js/limits/high
        js/described "x" words-of js same? js import %tools.js]`, 'x.trb');
    assert.equal(mold(v), '[5 "HI!" #(got: [1 "a"] items: [1 2.5 "x" none true]) none "1.2" 9 "x" '
      + '[add-up described fails later limits nothing rejects shout version] true]');
    const spec = await runSource(host, 'js: import %tools.js reduce [spec-of :js/add-up spec-of :js/described]', 'x.trb');
    assert.equal(mold(spec), '[[a b] ["Gives back what it is given." file [file! string!]]]');
  });

  test('values a .js module exports keep integers past 2^53 with every digit', async () => {
    const host = fsHost();
    const v = await runSource(host, 'js: import %big.js reduce [js/id js/rows js/small words-of js]', 'x.trb');
    assert.equal(mold(v), '[9007199254740993 [9007199254740993 #(id: -9223372036854775808)] 1 [id rows small]]');
  });

  test('a JavaScript exception or rejection is a Trebol error; lib gains no word', async () => {
    const host = fsHost();
    const id = (e: ObjectCell) => form(errorField(e, 'id')) === 'js-error';
    await assert.rejects(runSource(host, 'js: import %tools.js js/fails', 'x.trb'), id);
    await assert.rejects(runSource(host, 'js: import %tools.js js/rejects', 'x.trb'), id);
    await assert.rejects(runSource(host, 'js: import %tools.js js/described 1', 'x.trb'));
    await assert.rejects(runSource(host, 'import %nothere.js', 'x.trb'), (e: ObjectCell) => form(errorField(e, 'id')) === 'cannot-open');
    assert.equal(mold(await runSource(host, "value? 'js-function", 'x.trb')), 'false');
  });

  test('do runs a script file each time; a module is imported', async () => {
    const host = fsHost();
    const v = await runSource(host, 'a: do %script.trb b: do %script.trb m: do %marked.trb reduce [a b greeting same? m import %marked.trb]', 'x.trb');
    assert.equal(mold(v), '[10 20 "hello" true]');
    await assert.rejects(runSource(host, 'do %nothere.trb', 'x.trb'), (e: ObjectCell) => form(errorField(e, 'id')) === 'cannot-open');
  });

  test('read gives the text of a file, load its values without the header', async () => {
    const host = fsHost();
    assert.equal(mold(await runSource(host, 'copy/part read %script.trb 6', 'x.trb')), '"Trebol"');
    assert.equal(mold(await runSource(host, 'first load %script.trb', 'x.trb')), 'runs:');
    assert.equal(mold(await runSource(host, 'reduce [load {Trebol [title: "x"] 1 2} do "Trebol [] 5"]', 'x.trb')), '[[1 2] 5]');
  });

  test('local storage keeps values exact', async () => {
    assert.equal(await ev('save-local "k" reduce [$1.10 30-Oct-2026 #(a: 1)] load-local "k"'), '[$1.10 30-Oct-2026 #(a: 1)]');
    assert.equal(await ev('remove-local "k" load-local "k"'), 'none');
  });
});

describe('phase 2 gate', () => {
  test('a fetch inside parse does not block the host or other tasks', async () => {
    let hostTicks = 0;
    const timer = setInterval(() => hostTicks++, 5);
    const r = await ev(`
      ticks: 0
      ticker: spawn [loop 1000 [ticks: ticks + 1 wait 0.005]]
      words: copy []
      ok: parse ["uno" "dos" "tres"] [
          some [set w string! (append words select fetch rejoin [base "/slow?w=" w] 'word)]
      ]
      cancel ticker
      reduce [ok words ticks > 10]
    `);
    clearInterval(timer);
    assert.equal(r, '[true ["uno" "dos" "tres"] true]');
    assert.ok(hostTicks > 10, `host timer ticked ${hostTicks} times during the parse`);
  });
});

test('every function of the library says what it does, for help and the reference', async () => {
  const host = consoleHost();
  await startUi(host);
  const names: string[] = [];
  for (const ctx of [host.rt.lib, host.rt.user]) {
    ctx.keys.forEach((k, i) => {
      const t = ctx.vals[i]!.t;
      if ((t === K.Function || t === K.Native) && /^[a-z]/.test(spell(k))) names.push(spell(k));
    });
  }
  const missing = await runSource(host, `collect [foreach w [${[...new Set(names)].map(n => `'${n}`).join(' ')}] [
    unless string? first spec-of get w [keep w]
  ]]`);
  assert.equal(mold(missing), '[]');
});
