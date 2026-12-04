// The Debug Adapter Protocol on stdio: `Content-Length: n` headers, then a JSON
// message. The session's logic is in `debug-session.ts`.

import { DebugSession, type Request } from './debug-session.ts';

/** Serves one debug session over a pair of streams until the client disconnects. */
export async function serveDebugAdapter(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<void> {
  const session = new DebugSession(msg => {
    const body = Buffer.from(JSON.stringify(msg), 'utf8');
    output.write(`Content-Length: ${body.length}\r\n\r\n`);
    output.write(body);
  });
  let buf = Buffer.alloc(0);
  let queue: Promise<void> = Promise.resolve();
  await new Promise<void>(done => {
    input.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const m = /Content-Length: *(\d+)/i.exec(buf.subarray(0, end).toString('ascii'));
        if (m === null) {
          buf = buf.subarray(end + 4);
          continue;
        }
        const len = Number(m[1]);
        if (buf.length < end + 4 + len) return;
        const req = JSON.parse(buf.subarray(end + 4, end + 4 + len).toString('utf8')) as Request;
        buf = buf.subarray(end + 4 + len);
        // one request at a time, in order
        queue = queue.then(() => session.handle(req)).then(() => {
          if (req.command === 'disconnect') done();
        });
      }
    });
    input.on('end', done);
  });
  await queue;
}
